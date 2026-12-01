/// The abstraction function and the action table of
/// `dev/models/auth-lifecycle/AuthLifecycle.tla`.
///
/// The handlers of `src/actions/` and `src/api/` cannot be imported here (they
/// need Astro). Each of them calls one operation of the auth service
/// (`db.auth`) and handles the cookie, so each row of the table calls that
/// operation, with the actor the middleware would build from the cookie or
/// from the Bearer key.

import { randomBytes } from "node:crypto";
import { hash } from "@node-rs/argon2";
import { FULL_ACCESS, type UserActor } from "@/auth/actor";
import { verifyPassword } from "@/auth/password";
import { hashToken } from "@/auth/token";
import { db, type User } from "@/db";
import { prisma } from "@/db/client";
import { userFactory } from "@/fixtures/user.factory";
import { DAY, type TestClock } from "./clock";
import { type ActionEntry, attempt, type Scenario } from "./replay";

const SLOTS = ["laptop", "phone"] as const;
type Slot = (typeof SLOTS)[number];

/// The state of `AuthLifecycle`, without its ghost variables.
export interface AuthState {
	user: "active" | "deleted";
	sess: Record<Slot, "none" | "fresh" | "aging" | "expired">;
	key: "none" | "live";
}

/// `REFRESH_THRESHOLD_MS` of `session.service.ts`: under it, the next use renews the session.
const REFRESH_THRESHOLD = 15 * DAY;
/// The step of the model's `Wait`.
const WAIT = 16 * DAY;

/// The model's name for a session with `remaining` milliseconds left.
function sessionAge(remaining: number): AuthState["sess"][Slot] {
	if (remaining < 0) return "expired";
	return remaining > REFRESH_THRESHOLD ? "fresh" : "aging";
}

/// A session past its expiry is `UseExpiredSession`'s to try: any request with that cookie drops the row.
const unlessExpired = (s: AuthState, slot: string | undefined) =>
	s.sess[slot as Slot] === "expired" ? "skip" : "refuse";

/// Argon2id parameters weak enough to verify in well under a millisecond.
const CHEAP_HASH = { algorithm: 2, memoryCost: 8, timeCost: 1, parallelism: 1 };

/**
 * Swaps the stored hash of `username` for a cheap hash of the same `password`.
 *
 * The paths log in hundreds of times, and each login verifies a hash that is
 * slow on purpose. `verifyPassword` reads the cost from the stored hash, so
 * the same password still gets in and any other is still refused. The swap
 * first checks that the hash the code stored is of `password`, so it cannot
 * hide a change that stored something else.
 */
async function cheapenHash(username: string, password: string): Promise<void> {
	const row = await prisma.user.findUnique({ where: { username } });
	if (!row) return;
	if (!(await verifyPassword(row.passwordHash, password))) {
		throw new Error("The stored hash is not of the password just set.");
	}
	await prisma.user.update({
		where: { username },
		data: { passwordHash: await hash(password, CHEAP_HASH) },
	});
}

/// A password the strength check accepts.
function newPassword(): string {
	return `pw-${randomBytes(12).toString("base64url")}`;
}

/// How `sessionMiddleware` turns a cookie into an actor.
async function actorOfSession(
	token: string | undefined,
): Promise<UserActor | null> {
	if (!token) return null;
	const session = await db.session.validate(token);
	if (!session) return null;
	const { role, name, username } = session.user;
	return { role, name, username };
}

/// How `apiKeyMiddleware` turns a Bearer key into an actor and its key.
async function actorOfKey(token: string | undefined) {
	if (!token) return null;
	const apiKey = await db.apiKey.validate(token);
	if (!apiKey) return null;
	const { role, name, username } = apiKey.createdBy;
	return { actor: { role, name, username }, id: apiKey.id };
}

let ADMIN: Promise<User> | undefined;

/// One admin for every scenario of this worker.
function admin(): Promise<User> {
	ADMIN ??= db.user.create(userFactory.build({ role: "ADMIN" }), FULL_ACCESS);
	return ADMIN;
}

/**
 * A new account with no session and no API key, and what its two browsers
 * and its CLI hold.
 */
export async function startAuthScenario(clock: TestClock): Promise<Scenario> {
	const adminActor = await admin();
	let password = newPassword();
	let previousPassword: string | undefined;
	const account = await db.user.create(
		userFactory.build({ role: "STUDENT", password }),
		FULL_ACCESS,
	);
	const { username, email } = account;
	/// The session cookie of each browser.
	const cookies: Partial<Record<Slot, string>> = {};
	/// The API key the owner was shown, and how to name it when revoking.
	let key: { token: string; publicId: string } | undefined;

	await cheapenHash(username, password);

	const findUser = () => db.user.findOne({ username }, FULL_ACCESS);
	/// Records that the code accepted `next` as the new password.
	const rotate = async (next: string) => {
		previousPassword = password;
		password = next;
		await cheapenHash(username, next);
	};

	/// The abstraction function. `unheld` only shows up when it has something:
	/// a live session or a key of the account that no browser or CLI holds.
	async function state(): Promise<AuthState & { unheld?: string[] }> {
		const user = await prisma.user.findUnique({ where: { username } });
		const sess: AuthState["sess"] = { laptop: "none", phone: "none" };
		const unheld: string[] = [];
		const now = Date.now();
		for (const row of await prisma.session.findMany({ where: { username } })) {
			const remaining = row.expiresAt.getTime() - now;
			const slot = SLOTS.find(
				(name) =>
					cookies[name] && hashToken(cookies[name] as string) === row.tokenHash,
			);
			if (slot) sess[slot] = sessionAge(remaining);
			else if (remaining >= 0) unheld.push(`session ${row.id}`);
		}
		const keys = await prisma.apiKey.findMany({
			where: { createdById: username },
		});
		for (const row of keys) {
			if (!key || hashToken(key.token) !== row.keyHash) {
				unheld.push(`API key ${row.name}`);
			}
		}
		return {
			user: user ? "active" : "deleted",
			sess,
			key:
				keys.length > unheld.filter((u) => u.startsWith("API")).length
					? "live"
					: "none",
			...(unheld.length > 0 && { unheld }),
		};
	}

	/// `auth.login` on the browser `slot`, with `tried` as the password typed.
	async function webLogin(slot: Slot, tried: string) {
		const { session } = await db.auth.login({
			login: username,
			password: tried,
		});
		cookies[slot] = session.token;
	}

	/// `POST /api/auth/login`, with `tried` as the password sent.
	async function apiLogin(tried: string) {
		const issued = await db.auth.apiLogin({ login: username, password: tried });
		key = { token: issued.key.token as string, publicId: issued.key.publicId };
	}

	/// What a password change sends, with a new password.
	const passwordChange = (currentPassword: string) => ({
		currentPassword,
		newPassword: newPassword(),
	});

	const actions: Record<string, ActionEntry> = {
		WebLogin: {
			run: (slot) => attempt(() => webLogin(slot as Slot, password)),
			// The model has one browser on the form; the code would open a second session.
			whenDisabled: (s: AuthState) => (s.user === "active" ? "skip" : "refuse"),
		},
		ApiLogin: {
			run: () => attempt(() => apiLogin(password)),
			whenDisabled: (s: AuthState) => (s.user === "active" ? "skip" : "refuse"),
		},
		LoginWithWrongPassword: {
			run: async () => {
				const tried = previousPassword ?? "not-the-password";
				const web = await attempt(() => webLogin("laptop", tried));
				return web === "refused" ? attempt(() => apiLogin(tried)) : web;
			},
		},
		UseSession: {
			run: (slot) => attempt(() => actorOfSession(cookies[slot as Slot])),
			whenDisabled: unlessExpired,
		},
		// Carried out when the code turns the cookie down.
		UseExpiredSession: {
			run: async (slot) => {
				const token = cookies[slot as Slot];
				if (!token) return "refused";
				return (await db.session.validate(token)) === null
					? "accepted"
					: "refused";
			},
			// A live session is `UseSession`'s; with no row left there is nothing to drop.
			whenDisabled: (s: AuthState, slot) =>
				s.sess[slot as Slot] === "none" ? "noop" : "skip",
		},
		UseKey: {
			run: () => attempt(() => actorOfKey(key?.token)),
		},
		Wait: {
			run: async () => {
				clock.advance(WAIT);
				return "accepted";
			},
			whenDisabled: () => "skip",
		},
		// `auth.logout`, and the REST logout with the cookie: no actor, the token is the proof.
		Logout: {
			run: (slot) =>
				attempt(async () => {
					const token = cookies[slot as Slot];
					if (token) await db.auth.logout({ token });
				}),
			whenDisabled: () => "noop",
		},
		// The REST logout with a Bearer key.
		LogoutByKey: {
			run: () =>
				attempt(async () => {
					const bearer = await actorOfKey(key?.token);
					if (!bearer) return null;
					return db.auth.logoutByKey(
						{ id: bearer.id },
						{ actor: bearer.actor },
					);
				}),
		},
		// `profile.logoutEverywhere`, and `POST /api/auth/revoke-sessions`.
		LogoutEverywhere: {
			run: (slot) =>
				attempt(async () => {
					const actor = await actorOfSession(cookies[slot as Slot]);
					if (!actor) return null;
					return db.auth.revokeSessions({ username }, { actor });
				}),
			whenDisabled: unlessExpired,
		},
		// `admin.forceLogout`.
		ForceLogout: {
			run: () =>
				attempt(() =>
					db.auth.revokeSessions({ username }, { actor: adminActor }),
				),
		},
		// `auth.revokeApiKeys`, and `POST /api/auth/revoke-api-keys`.
		RevokeAllApiKeys: {
			run: (slot) =>
				attempt(async () => {
					const actor = await actorOfSession(cookies[slot as Slot]);
					if (!actor) return null;
					return db.auth.revokeApiKeys({ username }, { actor });
				}),
			whenDisabled: unlessExpired,
		},
		// `POST /api/auth/revoke-api-keys` by an admin, with the account's username.
		ForceRevokeApiKeys: {
			run: () =>
				attempt(() =>
					db.auth.revokeApiKeys({ username }, { actor: adminActor }),
				),
		},
		// `auth.createApiKey`.
		CreateApiKey: {
			run: (slot) =>
				attempt(async () => {
					const actor = await actorOfSession(cookies[slot as Slot]);
					if (!actor) return null;
					const created = await db.auth.createApiKey(
						{ name: "A key of the owner", kind: "CLI" },
						{ actor },
					);
					key = { token: created.token as string, publicId: created.publicId };
					return created;
				}),
			// With a session, only the model's single key slot stands in the way.
			whenDisabled: (s: AuthState, slot) =>
				s.sess[slot as Slot] === "none" ? "refuse" : "skip",
		},
		// `auth.revokeApiKey`, here by the admin, who needs no session of the account.
		RevokeApiKey: {
			run: () =>
				attempt(() =>
					db.auth.revokeApiKey(
						{ publicId: key?.publicId ?? "no-such-key" },
						{ actor: adminActor },
					),
				),
		},
		// `profile.changePassword`: the change, and a new session for this browser.
		ChangePassword: {
			run: (slot) =>
				attempt(async () => {
					const actor = await actorOfSession(cookies[slot as Slot]);
					if (!actor) return null;
					const input = passwordChange(password);
					const { token } = await db.auth.changePassword(input, { actor });
					await rotate(input.newPassword);
					cookies[slot as Slot] = token;
					return token;
				}),
			whenDisabled: unlessExpired,
		},
		// `POST /api/user/me/change-password`, by cookie or by Bearer key.
		ApiChangePassword: {
			run: () =>
				attempt(async () => {
					const actor =
						(await actorOfSession(cookies.laptop)) ??
						(await actorOfSession(cookies.phone)) ??
						(await actorOfKey(key?.token))?.actor;
					if (!actor) return null;
					const input = passwordChange(password);
					await db.auth.apiChangePassword(input, { actor });
					await rotate(input.newPassword);
					return actor;
				}),
			// Trying an expired cookie here would drop its row.
			whenDisabled: (s: AuthState) =>
				SLOTS.some((slot) => s.sess[slot] === "expired") ? "skip" : "refuse",
		},
		// Tried as the account itself: the password is all that can be wrong.
		ChangePasswordWithWrongPassword: {
			run: async () => {
				const actor = await findUser();
				if (!actor) return "refused";
				const wrong = previousPassword ?? "not-the-password";
				const web = await attempt(() =>
					db.auth.changePassword(passwordChange(wrong), { actor }),
				);
				if (web !== "refused") return web;
				return attempt(() =>
					db.auth.apiChangePassword(passwordChange(wrong), { actor }),
				);
			},
		},
		// `admin.resetPassword`.
		ResetPassword: {
			run: () =>
				attempt(async () => {
					const next = newPassword();
					await db.auth.resetPassword(
						{ username, newPassword: next },
						{ actor: adminActor },
					);
					await rotate(next);
				}),
		},
		// `manage reset-password`: the command finds the account by its email.
		ManageResetPassword: {
			run: () =>
				attempt(async () => {
					const user = await db.user.findOne({ email }, FULL_ACCESS);
					if (!user) return null;
					const next = newPassword();
					await db.auth.resetPassword(
						{ username: user.username, newPassword: next },
						FULL_ACCESS,
					);
					await rotate(next);
					return user;
				}),
		},
		DeleteUser: {
			run: () => attempt(() => db.user.delete({ username }, FULL_ACCESS)),
		},
	};

	return { state, actions };
}
