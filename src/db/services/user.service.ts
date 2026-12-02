import type { z } from "zod";
import { type Actor, SYSTEM } from "@/auth/actor";
import {
	hashPassword,
	passwordStrengthIssues,
	verifyPassword,
} from "@/auth/password";
import { ensurePerm } from "@/auth/permissions";
import { SCHOOL_ID_PATTERN } from "@/config/instance";
import { FieldError, NotAllowed, NotFound, WeakPassword } from "@/core/error";
import {
	type Page,
	type PageParams,
	pageOf,
	pageParams,
} from "@/core/schemas/page";
import {
	passwordChange,
	passwordReset,
	userCreate,
	userFilter,
	userPK,
	userSchema,
	userUpdate,
} from "@/core/schemas/user";
import type { ServiceOptsWithoutTx } from "@/db/base-service";
import { defineService, op, ownTransaction } from "@/db/define-service";
import { m } from "@/i18n";
import type { FillUndefineds } from "@/typing";
import { cutPage, seekOf } from "@/utils/cursor";
import type { User as DbUser, Prisma, PrismaTx } from "../client";
import { makeSessionService } from "./session.service";

export type { UserId } from "@/core/schemas/base";

//
// Type definitions
//
export type UserCreate = z.infer<typeof userCreate>;
export type User = z.infer<typeof userSchema>;
export type UserFilter = z.infer<typeof userFilter>;
export type UserPK = z.infer<typeof userPK>;
export type UserUpdate = z.infer<typeof userUpdate>;
export type PasswordChange = z.infer<typeof passwordChange>;
export type PasswordReset = z.infer<typeof passwordReset>;

declare const prepared: unique symbol;
/**
 * A new account checked and with its password hashed by `user.prepare`, ready
 * for `user.insert` inside a transaction. Only `prepare` makes one.
 */
export type PreparedUser = Omit<UserCreate, "password"> & {
	passwordHash: string;
	readonly [prepared]: true;
};

/// The CRUD shape of the user service.
type UserT = {
	entity: User;
	pkFilter: UserPK;
	create: UserCreate;
	filter: UserFilter;
	update: UserUpdate;
};

/** The user service of `client` (the shared client by default). */
export const makeUserService = defineService<UserT>()((client) => {
	/// Session sweep on a password change.
	const sessions = makeSessionService(client);

	/**
	 * Checks a new account and hashes its password, with no write.
	 *
	 * The slow half of `create` (Argon2id and the strength check), split out
	 * so a caller that creates the account inside its own transaction
	 * (`auth.acceptInvite`) runs it before opening one: inside, it would hold
	 * the adapter's single transaction lock while every other transaction of
	 * the process waits.
	 *
	 * @throws NotAllowed when the actor lacks `user.create`.
	 * @throws FieldError when a student has no `githubId` or `schoolId`, or the school id has the wrong format.
	 * @throws WeakPassword when the password is weak and the actor is not SYSTEM.
	 */
	const prepare = op({
		transaction: false,
		args: [userCreate],
		run: async (
			_tx: PrismaTx,
			input: UserCreate,
			opts: ServiceOptsWithoutTx,
		): Promise<PreparedUser> => {
			ensurePerm(opts.actor, "user.create");

			// Grades and pushed grade files match students by these; staff may skip them.
			const isStudent = input.role === "STUDENT";
			if (!input.githubId && isStudent)
				throw new FieldError("githubId", m.errors_required_for_students());
			if (!input.schoolId && isStudent)
				throw new FieldError("schoolId", m.errors_required_for_students());
			assertSchoolIdFormat(input.schoolId);
			// Seeds and imports run as SYSTEM with throwaway passwords; skip, not warn.
			if (opts.actor !== SYSTEM) {
				await assertPasswordStrength(
					input.username,
					input.password,
					opts,
					"password",
				);
			}

			const { password, ...account } = input;
			return {
				...account,
				passwordHash: await hashPassword(password),
			} as PreparedUser;
		},
	});

	/**
	 * Stores an account `prepare` checked: one `INSERT`, no hashing.
	 *
	 * @throws NotAllowed when the actor lacks `user.create`.
	 * @internal Use `db.user.create`, or `prepare` and then this inside a transaction.
	 */
	const insert = op({
		transaction: false,
		returns: userSchema,
		run: async (
			tx: PrismaTx,
			account: PreparedUser,
			opts: ServiceOptsWithoutTx,
		): Promise<User> => {
			ensurePerm(opts.actor, "user.create");
			return toUser(
				await tx.user.create({
					data: {
						email: account.email,
						name: account.name,
						username: account.username,
						role: account.role,
						passwordHash: account.passwordHash,
						githubId: account.githubId ?? nullSentinel(account.username),
						schoolId: account.schoolId ?? nullSentinel(account.username),
					},
				}),
			);
		},
	});

	/**
	 * Create a new user: `prepare`, then `insert`.
	 *
	 * Runs outside a transaction of its own: the password hash is slow, and the
	 * write is one `INSERT`, atomic by itself. A caller's `opts.tx` is still
	 * used, and then the hash runs inside it; such a caller should `prepare`
	 * first instead.
	 */
	const create = op({
		transaction: false,
		args: [userCreate],
		returns: userSchema,
		run: async (
			tx: PrismaTx,
			input: UserCreate,
			opts: ServiceOptsWithoutTx,
		): Promise<User> => insert(tx, await prepare(tx, input, opts), opts),
	});

	/**
	 * Finds a single user by one of the unique search fields.
	 *
	 * It accepts a single filter at a time, can search by email, username,
	 * githubId, schoolId or login (email or username).
	 */
	const findOne = op({
		transaction: false,
		args: [userPK],
		returns: userSchema.nullable(),
		run: async (
			tx: PrismaTx,
			filter: UserPK,
			opts: ServiceOptsWithoutTx,
		): Promise<User | null> => {
			let user: DbUser | null = null;
			const by = filter as FillUndefineds<UserPK>; // zod doesn't narrow to a single field, so we do it here

			if (by.email) {
				user = await tx.user.findUnique({
					where: { email: by.email },
				});
			} else if (by.username) {
				user = await tx.user.findUnique({
					where: { username: by.username },
				});
			} else if (by.githubId) {
				user = await tx.user.findUnique({
					where: { githubId: by.githubId },
				});
			} else if (by.schoolId) {
				user = await tx.user.findUnique({
					where: { schoolId: by.schoolId },
				});
			} else if (by.login) {
				user = await tx.user.findFirst({
					where: {
						OR: [
							{ email: by.login },
							{ username: by.login.trim().toLowerCase() },
						],
					},
				});
			}

			if (!user) return null;
			ensurePerm(opts.actor, "user.read", user);
			return toUser(user);
		},
	});

	/**
	 * Find many users by some search criteria, narrowed to what `actor` may
	 * see. Newest first.
	 */
	const findMany = op({
		transaction: false,
		returns: userSchema.array(),
		run: async (
			tx: PrismaTx,
			by: UserFilter,
			opts: ServiceOptsWithoutTx,
		): Promise<User[]> => {
			const users = await tx.user.findMany({
				where: listWhere(by, opts.actor),
				orderBy: { createdAt: "desc" },
				...(by.take !== undefined && { take: by.take }),
			});
			for (const user of users) ensurePerm(opts.actor, "user.read", user);
			return users.map(toUser);
		},
	});

	/**
	 * Lists one page of the users `actor` may read, by username.
	 *
	 * A cursor is the username of the user at that end of the page.
	 */
	const findPage = op({
		transaction: false,
		args: [userFilter.extend(pageParams.shape)],
		returns: pageOf(userSchema),
		run: async (
			tx: PrismaTx,
			by: UserFilter & PageParams,
			opts: ServiceOptsWithoutTx,
		): Promise<Page<User>> => {
			const seek = seekOf({ ...by, limit: by.limit ?? by.take });
			const rows = await tx.user.findMany({
				where: {
					AND: [
						listWhere(by, opts.actor),
						seek.cursor === undefined
							? {}
							: {
									username: seek.back
										? { lt: seek.cursor }
										: { gt: seek.cursor },
								},
					],
				},
				orderBy: { username: seek.back ? "desc" : "asc" },
				take: seek.limit + 1,
			});
			for (const user of rows) ensurePerm(opts.actor, "user.read", user);
			const { page, next, prev } = cutPage(rows, seek, (row) => row.username);
			return { items: page.map(toUser), next, prev };
		},
	});

	/** Counts the users `actor` may read that match `by`. */
	const count = op({
		transaction: false,
		args: [userFilter],
		run: async (
			tx: PrismaTx,
			by: UserFilter,
			opts: ServiceOptsWithoutTx,
		): Promise<number> => tx.user.count({ where: listWhere(by, opts.actor) }),
	});

	/** Counts the users `actor` may read, by role. */
	const countByRole = op({
		transaction: false,
		run: async (
			tx: PrismaTx,
			opts: ServiceOptsWithoutTx,
		): Promise<Record<User["role"], number>> => {
			const groups = await tx.user.groupBy({
				by: ["role"],
				where: userWhere(opts.actor),
				_count: { _all: true },
			});
			const counts = { ADMIN: 0, INSTRUCTOR: 0, STUDENT: 0 };
			for (const group of groups) counts[group.role] = group._count._all;
			return counts;
		},
	});

	/**
	 * Updates the editable profile fields for a user.
	 *
	 * The password is not one of them: {@link changePassword} handles it, and
	 * demands the current password first.
	 */
	const update = op({
		args: [userPK, userUpdate],
		returns: userSchema,
		run: async (
			tx: PrismaTx,
			filter: UserPK,
			payload: UserUpdate,
			opts: ServiceOptsWithoutTx,
		): Promise<User> => {
			const target = await findOne(tx, filter, opts);

			if (!target) throw new Error("user not found");
			ensurePerm(opts.actor, "user.update", target);

			const { name, email, githubId, schoolId } = payload;
			assertSchoolIdFormat(schoolId);

			return toUser(
				await tx.user.update({
					where: { username: target.username },
					data: {
						...(name !== undefined && { name }),
						...(email !== undefined && { email }),
						...(githubId !== undefined && {
							githubId: mask(githubId, target.username),
						}),
						...(schoolId !== undefined && {
							schoolId: mask(schoolId, target.username),
						}),
					},
				}),
			);
		},
	});

	/**
	 * Upserts a user keyed on `username`: creates one if absent, else updates
	 * `name`/`email`/`githubId`/`schoolId`.
	 *
	 * PUT semantics: admin-only whether creating or updating, because the
	 * create permission is enforced on the update branch too, so a student
	 * cannot reach a wider write through `upsert` than `update` already
	 * grants for their own profile. `password` is only read on the create
	 * branch: an existing user's stored one is left alone, and is changed
	 * through {@link changePassword} instead.
	 *
	 * No transaction of its own, so a new account's password is hashed
	 * outside one; the update branch writes in a transaction.
	 */
	const upsert = op({
		transaction: false,
		args: [userCreate],
		returns: userSchema,
		run: async (
			tx: PrismaTx,
			input: UserCreate,
			opts: ServiceOptsWithoutTx,
		): Promise<User> => {
			assertSchoolIdFormat(input.schoolId);

			const pk = { username: input.username };
			let existing: User | null;
			try {
				existing = await findOne(tx, pk, opts);
			} catch (error) {
				throw error instanceof NotAllowed ? error.as("user.create") : error;
			}
			if (!existing) return create(tx, input, opts);

			ensurePerm(opts.actor, "user.create");
			const fields = {
				name: input.name,
				email: input.email,
				githubId: input.githubId,
				schoolId: input.schoolId,
			};
			return ownTransaction(client, tx, (inner) =>
				update(inner, pk, fields, opts),
			);
		},
	});

	/**
	 * Deletes a user. Only SYSTEM can delete users, and it is irreversible.
	 * @model AuthLifecycle.DeleteUser
	 */
	const remove = op({
		args: [userPK],
		run: async (
			tx: PrismaTx,
			filter: UserPK,
			opts: ServiceOptsWithoutTx,
		): Promise<void> => {
			if (opts.actor !== SYSTEM) throw new NotAllowed("user.delete");

			const user = await findOne(tx, filter, opts);

			// TODO: define an error for NotFound entities
			if (!user) throw new Error("user not found");

			// TODO: delete or soft delete? design decision
			await tx.user.delete({ where: { username: user.username } });
		},
	});

	/**
	 * Sets a user's password without proof of the current one.
	 *
	 * Returns the password hash. A user changes their own password through
	 * `changePassword`, which proves the current one.
	 *
	 * @throws NotAllowed when the actor lacks `user.reset-password`.
	 * @model AuthLifecycle.ManageResetPassword
	 * @internal Use `db.auth.resetPassword`, which also ends the sessions.
	 */
	const updatePassword = op({
		transaction: false,
		args: [userSchema],
		run: async (
			tx: PrismaTx,
			user: User,
			password: string,
			opts: ServiceOptsWithoutTx,
		): Promise<{ hash: string }> => {
			ensurePerm(opts.actor, "user.reset-password");
			const hash = await newPasswordHash(user.username, password, opts);
			await storePasswordHash(tx, user.username, hash);
			return { hash };
		},
	});

	/**
	 * Replaces a user's password once the current one is proven, and revokes
	 * every session they hold.
	 *
	 * Proving the current password is what separates a password change from a
	 * password reset: without it, a session or API key held for a moment
	 * becomes permanent ownership of the account. `updatePassword` is the
	 * reset, and stays SYSTEM/admin territory. The session sweep makes a change
	 * useful as incident response; `auth.changePassword` mints a fresh one for
	 * the browser the change came from. API keys survive, since revoking
	 * every robot on a routine password change is its own outage; `/profile`
	 * lists them for revoking one by one.
	 *
	 * @throws NotAllowed when `currentPassword` does not match.
	 * @model AuthLifecycle.ChangePassword
	 * @model AuthLifecycle.ApiChangePassword
	 * @model AuthLifecycle.ChangePasswordWithWrongPassword
	 * @internal Use `db.auth.changePassword` or `db.auth.apiChangePassword`.
	 */
	const changePassword = op({
		transaction: false,
		args: [userSchema, passwordChange],
		run: async (
			tx: PrismaTx,
			user: User,
			input: PasswordChange,
			opts: ServiceOptsWithoutTx,
		): Promise<void> => {
			ensurePerm(opts.actor, "user.update", user);

			if (!(await verifyPassword(user.passwordHash, input.currentPassword))) {
				throw new NotAllowed("user.update", {
					message: m.errors_current_password_incorrect(),
					status: 401,
				});
			}

			const hash = await newPasswordHash(
				user.username,
				input.newPassword,
				opts,
			);
			await ownTransaction(client, tx, async (inner) => {
				await storePasswordHash(inner, user.username, hash);
				await sessions.delete(
					{ username: user.username },
					{ ...opts, tx: inner },
				);
			});
		},
	});

	/**
	 * Replaces a user's password without proof of the current one, and revokes every session they hold.
	 *
	 * This is how an admin lets a locked-out user back in, so it takes a
	 * permission no user holds over their own account.
	 *
	 * @throws NotFound when no account has `input.username`.
	 * @model AuthLifecycle.ResetPassword
	 * @internal Use `db.auth.resetPassword`.
	 */
	const resetPassword = op({
		transaction: false,
		args: [passwordReset],
		run: async (
			tx: PrismaTx,
			input: PasswordReset,
			opts: ServiceOptsWithoutTx,
		): Promise<void> => {
			ensurePerm(opts.actor, "user.reset-password");
			const user = await findOne(tx, { username: input.username }, opts);
			if (!user) throw new NotFound("user", input.username);

			const hash = await newPasswordHash(
				user.username,
				input.newPassword,
				opts,
			);
			await ownTransaction(client, tx, async (inner) => {
				await storePasswordHash(inner, user.username, hash);
				await sessions.delete(
					{ username: user.username },
					{ ...opts, tx: inner },
				);
			});
		},
	});

	return {
		prepare,
		insert,
		create,
		findOne,
		findMany,
		findPage,
		count,
		countByRole,
		update,
		upsert,
		delete: remove,
		updatePassword,
		changePassword,
		resetPassword,
	};
});

/** The user service, as built by {@link makeUserService}. */
export type UserService = ReturnType<typeof makeUserService>;

/**
 * Checks the strength of `password` and hashes it, with no permission check.
 *
 * The slow half of a password write (Argon2id), which the operations run
 * before opening a transaction.
 */
async function newPasswordHash(
	username: string,
	password: string,
	opts: ServiceOptsWithoutTx,
): Promise<string> {
	await assertPasswordStrength(username, password, opts);
	return hashPassword(password);
}

/// Stores a password hash `newPasswordHash` made, with no permission check.
async function storePasswordHash(
	tx: PrismaTx,
	username: string,
	hash: string,
): Promise<void> {
	await tx.user.update({ where: { username }, data: { passwordHash: hash } });
}

//
// Auxiliary functions
//

/// The users that match `by` among those `actor` may read.
function listWhere(by: UserFilter, actor: Actor): Prisma.UserWhereInput {
	return {
		AND: [
			by.usernames ? { username: { in: by.usernames } } : {},
			userWhere(actor),
		],
	};
}

/** Prisma `where` fragment implementing the same rule as the `user.read` permission. */
export function userWhere(actor: Actor): Prisma.UserWhereInput {
	if (actor === SYSTEM || actor.role === "ADMIN") return {};
	return { username: actor.username };
}

/**
 * Rejects a school id outside the instance's `SCHOOL_ID_PATTERN`.
 *
 * @throws {FieldError} When the id is present and does not match.
 */
function assertSchoolIdFormat(schoolId: string | null | undefined): void {
	if (schoolId && SCHOOL_ID_PATTERN && !SCHOOL_ID_PATTERN.test(schoolId))
		throw new FieldError("schoolId", m.errors_school_id_format());
}

/// Refuses a weak password; SYSTEM may set any, but it is logged.
async function assertPasswordStrength(
	username: string,
	password: string,
	opts: { actor: unknown },
	field = "newPassword",
): Promise<void> {
	const issues = await passwordStrengthIssues(password);
	if (!issues) return;
	if (opts.actor !== SYSTEM) throw new WeakPassword(issues, field);
	for (const issue of issues) {
		console.warn(`[password-${issue.code}] for ${username}: ${issue.message}`);
	}
}

// The `schoolId`/`githubId` columns are NOT NULL @unique, so an account with
// no real value stores this sentinel instead — see the comment on `User` in
// schema.prisma. `unmask` reverses it back to `undefined` on the way out.
function nullSentinel(username: string): string {
	return `!${username}`;
}

function unmask(value: string, username: string): string | null {
	return value === nullSentinel(username) ? null : value;
}

/**
 * Maps a cleared external id back onto the sentinel the NOT NULL column holds:
 * `null` means "clear it" and becomes the sentinel. A field the payload leaves
 * out never gets here, so the update skips it.
 */
function mask(value: string | null, username: string): string {
	return value ?? nullSentinel(username);
}

// Convert a database user record to the public-facing user type.
export function toUser(dbUser: DbUser): User {
	return {
		email: dbUser.email,
		name: dbUser.name,
		username: dbUser.username,
		createdAt: dbUser.createdAt,
		role: dbUser.role,
		passwordHash: dbUser.passwordHash,
		githubId: unmask(dbUser.githubId, dbUser.username),
		schoolId: unmask(dbUser.schoolId, dbUser.username),
	};
}
