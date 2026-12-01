/// The abstraction function and the action table of
/// `dev/models/auth-lifecycle/AuthLifecycle.tla`.
///
/// The handlers of `src/actions/` and `src/api/auth.ts` cannot be imported
/// here (they need Astro), so each action repeats the service calls of its
/// handler, in the same order. A change to a handler that leaves the services
/// alone is therefore not seen by this test.

import { randomBytes } from "node:crypto";
import { hash } from "@node-rs/argon2";
import { FULL_ACCESS, type UserActor } from "@/auth/actor";
import { dummyPasswordHash, verifyPassword } from "@/auth/password";
import { hashToken } from "@/auth/token";
import { db, type User } from "@/db";
import { prisma } from "@/db/client";
import { userFactory } from "@/fixtures/user.factory";
import { DAY, type TestClock } from "./clock";
import { type ActionEntry, attempt, type Scenario } from "./replay";

const SLOTS = ["web", "api"] as const;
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
		const sess: AuthState["sess"] = { web: "none", api: "none" };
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

	/// `auth.login`, with `tried` as the password typed.
	async function webLogin(tried: string) {
		const user = await db.user.findOne({ login: username }, FULL_ACCESS);
		if (!user || !(await verifyPassword(user.passwordHash, tried))) return null;
		const { token } = await db.session.create({ username }, FULL_ACCESS);
		cookies.web = token;
		return token;
	}

	/// `POST /api/auth/login`, with `tried` as the password sent.
	async function apiLogin(tried: string) {
		const user = await db.user.findOne({ login: username }, FULL_ACCESS);
		const hash = user?.passwordHash ?? (await dummyPasswordHash());
		const valid = await verifyPassword(hash, tried);
		if (!user || !valid) return null;
		const created = await db.apiKey.create(
			{
				createdBy: { username: user.username, name: user.name },
				name: "Login token",
				kind: "CLI",
			},
			{ actor: user },
		);
		const session = await db.session.create({ username }, { actor: user });
		key = { token: created.token as string, publicId: created.publicId };
		cookies.api = session.token;
		return created;
	}

	/// `user.changePassword()` as `actor`, to a new password.
	async function changePassword(actor: UserActor) {
		const user = await db.user.findOne({ username }, { actor });
		if (!user) return null;
		const next = newPassword();
		await db.user.changePassword(
			user,
			{ currentPassword: password, newPassword: next },
			{ actor },
		);
		await rotate(next);
		return user;
	}

	const actions: Record<string, ActionEntry> = {
		WebLogin: {
			run: () => attempt(() => webLogin(password)),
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
				const web = await attempt(() => webLogin(tried));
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
		// `auth.logout`: no actor, the token is the proof.
		Logout: {
			run: (slot) =>
				attempt(async () => {
					const token = cookies[slot as Slot];
					if (token) await db.session.delete({ token }, FULL_ACCESS);
				}),
			whenDisabled: () => "noop",
		},
		// `profile.logoutEverywhere`, and the REST logout with the cookie.
		LogoutEverywhere: {
			run: (slot) =>
				attempt(async () => {
					const actor = await actorOfSession(cookies[slot as Slot]);
					if (!actor) return null;
					return db.session.delete({ username: actor.username }, { actor });
				}),
			whenDisabled: unlessExpired,
		},
		// The REST logout with a Bearer key.
		ApiLogoutByKey: {
			run: () =>
				attempt(async () => {
					const bearer = await actorOfKey(key?.token);
					if (!bearer) return null;
					const { actor, id } = bearer;
					await db.session.delete({ username: actor.username }, { actor });
					return db.apiKey.delete({ id }, { actor });
				}),
		},
		// `admin.forceLogout`.
		ForceLogout: {
			run: () =>
				attempt(() => db.session.delete({ username }, { actor: adminActor })),
		},
		// `auth.createApiKey`.
		CreateApiKey: {
			run: (slot) =>
				attempt(async () => {
					const actor = await actorOfSession(cookies[slot as Slot]);
					if (!actor) return null;
					const created = await db.apiKey.create(
						{
							createdBy: { username: actor.username, name: actor.name },
							name: "A key of the owner",
							kind: "CLI",
						},
						{ actor },
					);
					key = { token: created.token as string, publicId: created.publicId };
					return created;
				}),
			// With a session, only the model's single key slot stands in the way.
			whenDisabled: (s: AuthState, slot) =>
				s.sess[slot as Slot] === "none" ? "refuse" : "skip",
		},
		// `POST /api/api-key` by an admin, with `createdBy` set to the account.
		AdminCreatesApiKey: {
			run: () =>
				attempt(async () => {
					const created = await db.apiKey.create(
						{
							createdBy: { username, name: account.name },
							name: "A key the admin issued",
							kind: "CLI",
						},
						{ actor: adminActor },
					);
					key = { token: created.token as string, publicId: created.publicId };
					return created;
				}),
			whenDisabled: (s: AuthState) => (s.user === "active" ? "skip" : "refuse"),
		},
		// `auth.revokeApiKey`, here by the admin, who needs no session of the account.
		RevokeApiKey: {
			run: () =>
				attempt(() =>
					db.apiKey.delete(
						{ publicId: key?.publicId ?? "no-such-key" },
						{ actor: adminActor },
					),
				),
		},
		// `profile.changePassword`: the change, then a new session for this browser.
		ChangePassword: {
			run: (slot) =>
				attempt(async () => {
					const actor = await actorOfSession(cookies[slot as Slot]);
					if (!actor || !(await changePassword(actor))) return null;
					const { token } = await db.session.create({ username }, { actor });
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
						(await actorOfSession(cookies.web)) ??
						(await actorOfSession(cookies.api)) ??
						(await actorOfKey(key?.token))?.actor;
					return actor ? changePassword(actor) : null;
				}),
			// Trying an expired cookie here would drop its row.
			whenDisabled: (s: AuthState) =>
				SLOTS.some((slot) => s.sess[slot] === "expired") ? "skip" : "refuse",
		},
		ChangePasswordWithWrongPassword: {
			run: () =>
				attempt(async () => {
					const user = await findUser();
					if (!user) return null;
					return db.user.changePassword(
						user,
						{
							currentPassword: previousPassword ?? "not-the-password",
							newPassword: newPassword(),
						},
						{ actor: user },
					);
				}),
		},
		// `admin.resetPassword`.
		ResetPassword: {
			run: () =>
				attempt(async () => {
					const next = newPassword();
					await db.user.resetPassword(
						{ username, newPassword: next },
						{ actor: adminActor },
					);
					await rotate(next);
				}),
		},
		// `manage reset-password`.
		ManageResetPassword: {
			run: () =>
				attempt(async () => {
					const user = await db.user.findOne({ email }, FULL_ACCESS);
					if (!user) return null;
					const next = newPassword();
					await db.user.resetPassword(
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
