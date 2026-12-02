/**
 * The auth service: every way a credential of an account is issued, used up
 * or revoked, and the two ways an invite link lets a person in.
 *
 * Each operation is one action of `dev/models/auth-lifecycle/`, and the path
 * tests (`test/model-paths-*.spec.ts`) replay the models against these
 * operations. A handler of `src/actions/` or `src/api/` reads the cookie,
 * calls one operation and sets or clears the cookie; a step that issues or
 * revokes a credential anywhere else is not seen by the path tests.
 */
import type { z } from "zod";
import { type Actor, FULL_ACCESS, SYSTEM, type UserActor } from "@/auth/actor";
import { dummyPasswordHash, verifyPassword } from "@/auth/password";
import {
	type ActionCode,
	FieldError,
	NotAllowed,
	NotFound,
} from "@/core/error";
import type { apiKeyForm } from "@/core/schemas/api-key";
import type { CourseId } from "@/core/schemas/base";
import type { inviteAccept, inviteJoin } from "@/core/schemas/invite";
import type { sessionLogin } from "@/core/schemas/session";
import { userByUsername, type userSignUp } from "@/core/schemas/user";
import type { ServiceOptsWithoutTx } from "@/db/base-service";
import { defineService, op } from "@/db/define-service";
import { m } from "@/i18n";
import { type PrismaClient, type PrismaTx, prisma } from "../client";
import {
	type ApiKey,
	type ApiKeyId,
	type ApiKeyPK,
	makeApiKeyService,
} from "./api-key.service";
import { makeEnrollmentService } from "./enrollment.service";
import {
	checkRedeemable,
	InviteError,
	makeInviteService,
} from "./invite.service";
import {
	makeSessionService,
	type SessionCreateResult,
} from "./session.service";
import {
	makeUserService,
	type PasswordChange,
	type PasswordReset,
	type User,
} from "./user.service";

//
// Type definitions
//
export type Credentials = z.infer<typeof sessionLogin>;
export type InviteAccept = z.infer<typeof inviteAccept>;
export type InviteJoin = z.infer<typeof inviteJoin>;
export type OwnApiKeyCreate = z.infer<typeof apiKeyForm>;
export type StudentSignUp = z.infer<typeof userSignUp>;
export type UserByUsername = z.infer<typeof userByUsername>;

/// An account and the session just opened for it.
export type SignedIn = { user: User; session: SessionCreateResult };

/// The services the auth operations orchestrate, all on one client.
function collaborators(client: PrismaClient) {
	return {
		users: makeUserService(client),
		sessions: makeSessionService(client),
		apiKeys: makeApiKeyService(client),
		invites: makeInviteService(client),
		enrollments: makeEnrollmentService(client),
	};
}

/// The operations an actor asks for.
const defineAuthService = defineService()((client) => {
	const { users, sessions, apiKeys, invites, enrollments } =
		collaborators(client);

	/**
	 * Revokes every session of `target.username`, on every browser. API keys are left alone.
	 *
	 * The account is the actor's own ("log out everywhere") or, for an admin,
	 * anyone's. An account with no session, or no account at all, is not an
	 * error.
	 *
	 * @throws NotAllowed when the actor lacks `session.manage` over the account.
	 * @model AuthLifecycle.LogoutEverywhere
	 * @model AuthLifecycle.ForceLogout
	 */
	const revokeSessions = op({
		args: [userByUsername],
		run: async (
			tx: PrismaTx,
			target: UserByUsername,
			opts: ServiceOptsWithoutTx,
		): Promise<void> => {
			await sessions.delete({ username: target.username }, { ...opts, tx });
		},
	});

	/**
	 * Revokes every API key of `target.username` and returns how many there were. Sessions are left alone.
	 *
	 * The account is the actor's own or, for an admin, anyone's. An account
	 * with no key, or no account at all, is not an error.
	 *
	 * @throws NotAllowed when the actor lacks `api-key.manage` over the account.
	 * @model AuthLifecycle.RevokeAllApiKeys
	 * @model AuthLifecycle.ForceRevokeApiKeys
	 */
	const revokeApiKeys = op({
		args: [userByUsername],
		run: async (
			tx: PrismaTx,
			target: UserByUsername,
			opts: ServiceOptsWithoutTx,
		): Promise<number> => {
			return apiKeys.deleteMany(
				{ createdBy: target.username },
				{ ...opts, tx },
			);
		},
	});

	/**
	 * Logs out a client that authenticated with the API key `key`: revokes that key and nothing else.
	 *
	 * The sessions of the account stay open, so logging out of the CLI leaves
	 * the browser signed in. A request that came with a session cookie logs
	 * out through `logout`.
	 *
	 * @throws NotFound when there is no such key.
	 * @throws NotAllowed when the actor lacks `api-key.manage` over its owner.
	 * @model AuthLifecycle.LogoutByKey
	 */
	const logoutByKey = op({
		run: async (
			tx: PrismaTx,
			key: { id: ApiKeyId },
			opts: ServiceOptsWithoutTx,
		): Promise<void> => {
			await apiKeys.delete({ id: key.id }, { ...opts, tx });
		},
	});

	/**
	 * Issues an API key that acts as the actor and returns it with its raw token, shown only here.
	 *
	 * @throws NotAllowed when the actor is not a user.
	 * @model AuthLifecycle.CreateApiKey
	 */
	const createApiKey = op({
		run: async (
			tx: PrismaTx,
			input: OwnApiKeyCreate,
			opts: ServiceOptsWithoutTx,
		): Promise<ApiKey> => {
			const { username, name } = userBehind(opts.actor, "api-key.create");
			return apiKeys.create(
				{ ...input, createdBy: { username, name } },
				{ ...opts, tx },
			);
		},
	});

	/**
	 * Revokes one API key, the actor's own or, for an admin, anyone's.
	 *
	 * @throws NotFound when there is no such key.
	 * @throws NotAllowed when the actor lacks `api-key.manage` over its owner.
	 * @model AuthLifecycle.RevokeApiKey
	 */
	const revokeApiKey = op({
		run: async (
			tx: PrismaTx,
			key: ApiKeyPK,
			opts: ServiceOptsWithoutTx,
		): Promise<void> => {
			await apiKeys.delete(key, { ...opts, tx });
		},
	});

	/**
	 * Changes the actor's password, revokes every session of the account and
	 * opens a new one for the browser the change came from.
	 *
	 * Returns that session; the other browsers have to log in again. API keys
	 * are left alone.
	 *
	 * No transaction around the whole: the password and the sweep commit
	 * together after the hash (`user.changePassword`), then the new session
	 * opens. A failure in between leaves this browser signed out too, never an
	 * old session alive.
	 *
	 * @throws NotAllowed when `input.currentPassword` is not the current one.
	 * @model AuthLifecycle.ChangePassword
	 * @model AuthLifecycle.ChangePasswordWithWrongPassword
	 */
	const changePassword = op({
		transaction: false,
		run: async (
			tx: PrismaTx,
			input: PasswordChange,
			opts: ServiceOptsWithoutTx,
		): Promise<SessionCreateResult> => {
			const user = await changeOwnPassword(tx, input, opts);
			return sessions.create({ username: user.username }, { ...opts, tx });
		},
	});

	/**
	 * Changes the actor's password and revokes every session of the account, opening none.
	 *
	 * This is the REST change: a client with a cookie has to log in again, and
	 * one with a Bearer key keeps using it, since API keys are left alone.
	 *
	 * @throws NotAllowed when `input.currentPassword` is not the current one.
	 * @model AuthLifecycle.ApiChangePassword
	 * @model AuthLifecycle.ChangePasswordWithWrongPassword
	 */
	const apiChangePassword = op({
		transaction: false,
		run: async (
			tx: PrismaTx,
			input: PasswordChange,
			opts: ServiceOptsWithoutTx,
		): Promise<void> => {
			await changeOwnPassword(tx, input, opts);
		},
	});

	/**
	 * Sets the password of `input.username` without proof of the current one
	 * and revokes every session of the account.
	 *
	 * Returns a new session when the account is the actor's own, so the
	 * browser the reset came from stays signed in, and `null` otherwise. API
	 * keys are left alone.
	 *
	 * @throws NotAllowed when the actor lacks `user.reset-password`.
	 * @throws NotFound when no account has `input.username`.
	 * @model AuthLifecycle.ResetPassword
	 * @model AuthLifecycle.ManageResetPassword
	 */
	const resetPassword = op({
		transaction: false,
		run: async (
			tx: PrismaTx,
			input: PasswordReset,
			opts: ServiceOptsWithoutTx,
		): Promise<SessionCreateResult | null> => {
			await users.resetPassword(input, { ...opts, tx });
			const own =
				opts.actor !== SYSTEM && opts.actor.username === input.username;
			if (!own) return null;
			return sessions.create({ username: input.username }, { ...opts, tx });
		},
	});

	/**
	 * Enrolls the actor in the course a classroom or personal invite carries,
	 * redeeming the invite, instead of creating a new account.
	 *
	 * Only a student invite bound to a course can be used this way; an invite
	 * without a course exists to create an account. Already being enrolled is
	 * not an error, and redeems nothing.
	 *
	 * @throws NotFound when there is no such invite.
	 * @throws InviteError when the invite cannot be used this way or by this account.
	 * @model InviteLifecycle.JoinWithInvite
	 */
	const joinWithInvite = op({
		run: async (
			tx: PrismaTx,
			input: InviteJoin,
			opts: ServiceOptsWithoutTx,
		): Promise<{ courseId: CourseId }> => {
			const actor = userBehind(opts.actor, "enrollment.create");
			const trusted = { ...FULL_ACCESS, tx };
			const user = await users.findOne({ username: actor.username }, trusted);
			const invite = await invites.findOne({ token: input.token }, trusted);
			if (!invite || !user) throw new NotFound("invite");
			if (!invite.courseId || invite.invitedRole !== "STUDENT") {
				throw new InviteError("creates_account");
			}
			if (user.role !== "STUDENT") throw new InviteError("not_student");

			const courseId = invite.courseId;
			const enrollment = { course: courseId, username: user.username };
			const enrolled = await enrollments.findOne(enrollment, { ...opts, tx });
			if (enrolled?.status === "ACTIVE") return { courseId };

			const refusal = checkRedeemable(invite, user.email);
			if (refusal) throw new InviteError(refusal);
			await invites.redeem(input.token, user.username, user.email, trusted);
			await enrollments.create(enrollment, trusted);
			return { courseId };
		},
	});

	return {
		revokeSessions,
		revokeApiKeys,
		logoutByKey,
		createApiKey,
		revokeApiKey,
		changePassword,
		apiChangePassword,
		resetPassword,
		joinWithInvite,
	};

	// Private utilities -------------------------------------------------------

	/// Changes the password of the account behind the actor and returns the account.
	async function changeOwnPassword(
		tx: PrismaTx,
		input: PasswordChange,
		opts: ServiceOptsWithoutTx,
	): Promise<User> {
		const { username } = userBehind(opts.actor, "user.update");
		const user = await users.findOne({ username }, { ...opts, tx });
		if (!user) throw new NotFound("user", { id: username });
		await users.changePassword(user, input, { ...opts, tx });
		return user;
	}
});

/**
 * The operations a credential asks for: a password, a session token or an
 * invite link.
 *
 * Plain functions rather than service operations (ADR 0005): they take no
 * actor, because presenting the credential is how the actor gets established
 * (or, for `logout`, the proof that the session is the caller's to end).
 */
function credentialOperations(client: PrismaClient) {
	const { users, sessions, apiKeys, invites, enrollments } =
		collaborators(client);

	/**
	 * Opens a session for the account `credentials` name, as the login form does.
	 *
	 * @throws NotAllowed (401) when the login or the password is wrong.
	 * @model AuthLifecycle.WebLogin
	 * @model AuthLifecycle.LoginWithWrongPassword
	 */
	async function login(credentials: Credentials): Promise<SignedIn> {
		const user = await authenticate(credentials);
		const session = await sessions.create(
			{ username: user.username },
			{ actor: user },
		);
		return { user, session };
	}

	/**
	 * Issues a CLI API key for the account `credentials` name, as `POST /api/auth/login` does.
	 *
	 * The key carries its raw token, shown only here. No session is opened: a
	 * browser signs in through `login`, and the key ends when its holder logs
	 * out with it (`logoutByKey`) or revokes it.
	 *
	 * @throws NotAllowed (401) when the login or the password is wrong.
	 * @model AuthLifecycle.ApiLogin
	 * @model AuthLifecycle.LoginWithWrongPassword
	 */
	async function apiLogin(
		credentials: Credentials,
	): Promise<{ user: User; key: ApiKey }> {
		const user = await authenticate(credentials);
		const { username, name } = user;
		const key = await apiKeys.create(
			{ createdBy: { username, name }, name: "Login token", kind: "CLI" },
			{ actor: user },
		);
		return { user, key };
	}

	/**
	 * Logs out a browser: ends the session `credential.token` names and nothing else.
	 *
	 * The other sessions and the API keys of the account stay. Asks for no
	 * valid session: an expired or unknown token is not an error. A request
	 * that came with a Bearer key logs out through `logoutByKey`.
	 * @model AuthLifecycle.Logout
	 */
	async function logout(credential: { token: string }): Promise<void> {
		await sessions.delete({ token: credential.token }, FULL_ACCESS);
	}

	/**
	 * Creates the account an invite link allows, redeems the invite, enrolls
	 * the new student when the invite carries a course, and opens a session.
	 *
	 * The account, the redemption and the enrollment are one transaction: a
	 * refused redemption (a race on `maxUses`, say) leaves no account behind.
	 * A unique-constraint violation on the new account surfaces as the Prisma
	 * error it is.
	 *
	 * @throws NotFound when there is no such invite.
	 * @throws FieldError when a student signs up without `githubId` or `schoolId`.
	 * @throws InviteError when the invite is expired, exhausted or sent to another address.
	 * @model InviteLifecycle.AcceptInvite
	 */
	async function acceptInvite(input: InviteAccept): Promise<SignedIn> {
		const invite = await invites.findOne({ token: input.token }, FULL_ACCESS);
		if (!invite) throw new NotFound("invite");
		if (invite.invitedRole === "STUDENT") {
			if (!input.githubId) {
				throw new FieldError("githubId", m.errors_required_for_students());
			}
			if (!input.schoolId) {
				throw new FieldError("schoolId", m.errors_required_for_students());
			}
		}
		const refusal = checkRedeemable(invite, input.email);
		if (refusal) throw new InviteError(refusal);

		// Hashed before the transaction, which then holds the lock only for the writes.
		const account = await users.prepare(
			{
				email: input.email,
				username: input.username,
				name: input.name,
				role: invite.invitedRole,
				password: input.password,
				githubId: input.githubId || undefined,
				schoolId: input.schoolId || undefined,
			},
			FULL_ACCESS,
		);
		const user = await client.$transaction(async (tx) => {
			const trusted = { ...FULL_ACCESS, tx };
			const created = await users.insert(account, trusted);
			await invites.redeem(input.token, created.username, input.email, trusted);
			if (invite.courseId) {
				await enrollments.create(
					{ course: invite.courseId, username: created.username },
					trusted,
				);
			}
			return created;
		});

		const session = await sessions.create(
			{ username: user.username },
			FULL_ACCESS,
		);
		return { user, session };
	}

	/**
	 * Creates a student account and opens a session for it, as a roll call
	 * that acts as an invite does (`checkIn.signUp`).
	 *
	 * The credential is the claim cookie a valid scan left, which the action
	 * checks before calling this. Not in the auth model yet. A
	 * unique-constraint violation on the new account surfaces as the Prisma
	 * error it is.
	 */
	async function rollCallSignUp(input: StudentSignUp): Promise<SignedIn> {
		const user = await users.create({ ...input, role: "STUDENT" }, FULL_ACCESS);
		const session = await sessions.create(
			{ username: user.username },
			FULL_ACCESS,
		);
		return { user, session };
	}

	return { login, apiLogin, logout, acceptInvite, rollCallSignUp };

	// Private utilities -------------------------------------------------------

	/// The account `credentials` name, once the password is proven.
	async function authenticate(credentials: Credentials): Promise<User> {
		const user = await users.findOne({ login: credentials.login }, FULL_ACCESS);
		// Verify against a dummy hash for an unknown login so both paths cost the same.
		const passwordHash = user?.passwordHash ?? (await dummyPasswordHash());
		const valid = await verifyPassword(passwordHash, credentials.password);
		if (!user || !valid) {
			throw new NotAllowed("session.create", {
				message: m.errors_invalid_login(),
				status: 401,
			});
		}
		return user;
	}
}

/**
 * The auth service of `client` (the shared client by default).
 *
 * Besides the operations it carries `login`, `apiLogin`, `logout`,
 * `acceptInvite` and `rollCallSignUp`, bound to the same client; see {@link credentialOperations}.
 */
export function makeAuthService(client: PrismaClient = prisma) {
	return { ...defineAuthService(client), ...credentialOperations(client) };
}

/** The auth service, as built by {@link makeAuthService}. */
export type AuthService = ReturnType<typeof makeAuthService>;

// Private utilities -------------------------------------------------------

/**
 * The user behind `actor`, for an operation that acts on the actor's own account.
 *
 * @throws NotAllowed (as `action`) when the actor is SYSTEM, which has no account.
 */
function userBehind(actor: Actor, action: ActionCode): UserActor {
	if (actor === SYSTEM) throw new NotAllowed(action);
	return actor;
}
