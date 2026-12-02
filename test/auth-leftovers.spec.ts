import { FULL_ACCESS } from "@/auth/actor";
import { dummyPasswordHash, verifyPassword } from "@/auth/password";
import { SESSION_COOKIE } from "@/config/instance";
import { inviteCreate, inviteUpdate } from "@/core/schemas/invite";
import { db } from "@/db";
import { persistedCourseFactory } from "@/fixtures/course.factory";
import { userFactory } from "@/fixtures/user.factory";
import { type APIRequestContext, expect, test } from "./fixtures";

// Regressions for small auth gaps. API-level, no page behind them.

const ADMIN_PASSWORD = "correct horse battery staple";

/// Logs in a fresh admin, so a parallel logout of the seeded one cannot revoke the token.
async function adminToken(request: APIRequestContext) {
	const admin = userFactory.build({ role: "ADMIN", password: ADMIN_PASSWORD });
	await db.user.create(admin, FULL_ACCESS);
	const login = await request.post("/api/auth/login", {
		data: { login: admin.username, password: ADMIN_PASSWORD },
	});
	expect(login.ok()).toBe(true);
	return (await login.json()).token;
}

test("personal invite: the email match ignores case", async () => {
	const admin = await db.user.create(
		userFactory.build({ role: "ADMIN", username: "leftover-admin" }),
		FULL_ACCESS,
	);
	const { token } = await db.invite.create(
		{
			kind: "PERSONAL",
			maxUses: 1,
			email: "Mixed.Case@codehood.test",
			invitedRole: "STUDENT",
		},
		{ actor: admin },
	);
	// biome-ignore lint/style/noNonNullAssertion: create() always sets a token
	const invite = await db.invite.findOne({ token: token! }, FULL_ACCESS);
	// biome-ignore lint/style/noNonNullAssertion: just created
	const found = invite!;
	expect(
		db.invite.checkRedeemable(found, "mixed.case@CODEHOOD.test"),
	).toBeUndefined();
	expect(db.invite.checkRedeemable(found, "other@codehood.test")).toBe(
		"email_mismatch",
	);
});

test("InviteService.redeem only maps the unique violation to already_redeemed", async () => {
	const admin = await db.user.create(
		userFactory.build({ role: "ADMIN", username: "leftover-admin2" }),
		FULL_ACCESS,
	);
	const course = await persistedCourseFactory.create();
	const { token } = await db.invite.create(
		{
			kind: "CLASSROOM",
			course: course.id,
			maxUses: 5,
			invitedRole: "STUDENT",
			email: null,
		},
		{ actor: admin },
	);
	// biome-ignore lint/style/noNonNullAssertion: create() always sets a token
	const inviteToken = token!;

	// No such user: the insert fails on the foreign key, not the unique index.
	const error = await db.invite
		.redeem(inviteToken, "ghost-user", "ghost@codehood.test", FULL_ACCESS)
		.catch((e: unknown) => e);
	expect(error).toBeInstanceOf(Error);
	expect((error as { code?: string }).code).not.toBe("already_redeemed");
});

test("inviteUpdate is strict and maxUses is an integer >= 1", () => {
	expect(inviteUpdate.safeParse({ maxUses: 3 }).success).toBe(true);
	expect(inviteUpdate.safeParse({ maxUses: null }).success).toBe(true);
	for (const maxUses of [0, -1, 1.5]) {
		expect(inviteUpdate.safeParse({ maxUses }).success).toBe(false);
	}
	expect(inviteUpdate.safeParse({ role: "ADMIN" }).success).toBe(false);
	expect(inviteUpdate.safeParse({ kind: "PERSONAL" }).success).toBe(false);
});

test("API login does the same hashing work for an unknown user", async ({
	request,
}) => {
	const user = userFactory.build({ role: "STUDENT" });
	await db.user.create(user, FULL_ACCESS);

	expect(await verifyPassword(await dummyPasswordHash(), "anything")).toBe(
		false,
	);

	const fastest = async (login: string) => {
		let best = Number.POSITIVE_INFINITY;
		for (let i = 0; i < 5; i++) {
			const start = performance.now();
			const res = await request.post("/api/auth/login", {
				data: { login, password: "wrong-password" },
			});
			best = Math.min(best, performance.now() - start);
			expect(res.status()).toBe(401);
		}
		return best;
	};
	const known = await fastest(user.username);
	const unknown = await fastest("nobody-by-this-name");
	expect(unknown).toBeGreaterThan(known * 0.5);
});

test("POST /api/user refuses a weak password", async ({ request }) => {
	const token = await adminToken(request);
	const headers = { Authorization: `Bearer ${token}`, Cookie: "" };

	const weak = userFactory.build({ role: "INSTRUCTOR", password: "short" });
	const refused = await request.post("/api/user", { headers, data: weak });
	expect(refused.status()).toBe(400);
	expect(await db.user.findOne({ username: weak.username }, FULL_ACCESS)).toBe(
		null,
	);

	const strong = userFactory.build({
		role: "INSTRUCTOR",
		password: "correct horse battery staple",
	});
	const created = await request.post("/api/user", { headers, data: strong });
	expect(created.status()).toBe(200);
});

test("deleting an unknown API key is a NotFound, not a 403", async ({
	request,
}) => {
	const admin = await db.user.create(
		userFactory.build({ role: "ADMIN" }),
		FULL_ACCESS,
	);
	await expect(
		db.apiKey.delete({ publicId: "does-not-exist" }, { actor: admin }),
	).rejects.toMatchObject({ code: "not-found" });

	// The generic REST delete is idempotent: NotFound answers 200 `deleted: false`.
	const token = await adminToken(request);
	const res = await request.delete("/api/api-key/does-not-exist", {
		headers: { Authorization: `Bearer ${token}`, Cookie: "" },
	});
	expect(res.status()).toBe(200);
	expect((await res.json()).deleted).toBe(false);
});

test("an admin issues no API key for another user, but revokes one", async ({
	request,
}) => {
	const admin = await db.user.create(
		userFactory.build({ role: "ADMIN" }),
		FULL_ACCESS,
	);
	const owner = await db.user.create(
		userFactory.build({ role: "STUDENT" }),
		FULL_ACCESS,
	);
	const createdBy = { username: owner.username, name: owner.name };
	const input = { name: "not-mine", kind: "CLI" as const, createdBy };

	await expect(db.apiKey.create(input, { actor: admin })).rejects.toMatchObject(
		{ code: "not-allowed" },
	);

	const token = await adminToken(request);
	const headers = { Authorization: `Bearer ${token}`, Cookie: "" };
	// The route takes no `createdBy` at all.
	const res = await request.post("/api/api-key", { headers, data: input });
	expect(res.status()).toBe(400);
	expect(
		await db.apiKey.findMany({ createdBy: owner.username }, FULL_ACCESS),
	).toEqual([]);

	// Revoking someone else's key stays an admin's job.
	const own = await db.apiKey.create(input, { actor: owner });
	await db.apiKey.delete({ publicId: own.publicId }, { actor: admin });
	expect(await db.apiKey.validate(own.token as string)).toBe(null);
});

/// An account with two browser sessions and two API keys, and the headers each credential sends.
async function accountWithCredentials(role: "STUDENT" | "ADMIN" = "STUDENT") {
	const input = userFactory.build({ role, password: ADMIN_PASSWORD });
	const user = await db.user.create(input, FULL_ACCESS);
	const credentials = { login: user.username, password: ADMIN_PASSWORD };
	const browsers = [
		(await db.auth.login(credentials)).session.token,
		(await db.auth.login(credentials)).session.token,
	];
	const mint = (name: string) =>
		db.auth.createApiKey({ name, kind: "CLI" }, { actor: user });
	const keys = [
		(await mint("first")).token as string,
		(await mint("second")).token as string,
	];
	return {
		user,
		browsers,
		keys,
		cookie: (token: string) => ({ Cookie: `${SESSION_COOKIE}=${token}` }),
		bearer: (token: string) => ({
			Authorization: `Bearer ${token}`,
			Cookie: "",
		}),
		/// Which of the sessions and of the keys still authenticate.
		alive: async () => ({
			browsers: await Promise.all(
				browsers.map(async (t) => (await db.session.validate(t)) !== null),
			),
			keys: await Promise.all(
				keys.map(async (t) => (await db.apiKey.validate(t)) !== null),
			),
		}),
	};
}

test("logging out with a Bearer key revokes that key and nothing else", async ({
	request,
}) => {
	const account = await accountWithCredentials();
	const headers = account.bearer(account.keys[0] as string);

	const out = await request.post("/api/auth/logout", { headers });
	expect(out.status()).toBe(200);
	expect(await account.alive()).toEqual({
		browsers: [true, true],
		keys: [false, true],
	});

	const again = await request.post("/api/auth/logout", { headers });
	expect(again.status()).toBe(401);
});

test("logging out of the API with a cookie ends that session and nothing else", async ({
	request,
}) => {
	const account = await accountWithCredentials();
	const headers = account.cookie(account.browsers[0] as string);

	const out = await request.post("/api/auth/logout", { headers, data: {} });
	expect(out.status()).toBe(200);
	expect(await account.alive()).toEqual({
		browsers: [false, true],
		keys: [true, true],
	});
});

test("revoke-sessions ends every session and no key; revoke-api-keys the reverse", async ({
	request,
}) => {
	const account = await accountWithCredentials();
	const headers = account.bearer(account.keys[0] as string);

	const sessions = await request.post("/api/auth/revoke-sessions", {
		headers,
		data: {},
	});
	expect(sessions.status()).toBe(200);
	expect(await account.alive()).toEqual({
		browsers: [false, false],
		keys: [true, true],
	});

	const fresh = (
		await db.auth.login({
			login: account.user.username,
			password: ADMIN_PASSWORD,
		})
	).session.token;
	const keys = await request.post("/api/auth/revoke-api-keys", {
		headers,
		data: {},
	});
	expect(keys.status()).toBe(200);
	expect(await keys.json()).toEqual({ revoked: 2 });
	expect((await account.alive()).keys).toEqual([false, false]);
	expect(await db.session.validate(fresh)).not.toBe(null);
});

test("only the owner or an admin revokes the sessions or the keys of an account", async ({
	request,
}) => {
	const account = await accountWithCredentials();
	const stranger = await accountWithCredentials();
	const admin = await accountWithCredentials("ADMIN");
	const data = { username: account.user.username };
	const everything = { browsers: [true, true], keys: [true, true] };

	for (const path of ["revoke-sessions", "revoke-api-keys"]) {
		const refused = await request.post(`/api/auth/${path}`, {
			headers: stranger.bearer(stranger.keys[0] as string),
			data,
		});
		expect(refused.status(), path).toBe(403);
	}
	expect(await account.alive()).toEqual(everything);

	const headers = admin.bearer(admin.keys[0] as string);
	const keys = await request.post("/api/auth/revoke-api-keys", {
		headers,
		data,
	});
	expect(await keys.json()).toEqual({ revoked: 2 });
	expect(await account.alive()).toEqual({
		...everything,
		keys: [false, false],
	});

	const sessions = await request.post("/api/auth/revoke-sessions", {
		headers,
		data,
	});
	expect(sessions.status()).toBe(200);
	expect((await account.alive()).browsers).toEqual([false, false]);
	// The admin's own credentials are untouched.
	expect(await admin.alive()).toEqual(everything);
});

test("inviteCreate enforces the rules of each invite kind", () => {
	const course = { discipline: "cs101", instructor: "ada", edition: "2026-1" };
	const classroom = {
		kind: "CLASSROOM",
		invitedRole: "STUDENT",
		email: null,
		course,
		maxUses: null,
	} as const;
	const personal = {
		kind: "PERSONAL",
		invitedRole: "STUDENT",
		email: "someone@example.edu",
		maxUses: 1,
	} as const;

	expect(inviteCreate.safeParse(classroom).success).toBe(true);
	expect(inviteCreate.safeParse(personal).success).toBe(true);

	for (const invalid of [
		{ ...classroom, invitedRole: "INSTRUCTOR" },
		{ ...classroom, course: undefined },
		{ ...classroom, email: "someone@example.edu" },
		{ ...classroom, maxUses: 0 },
		{ ...personal, email: null },
		{ ...personal, maxUses: null },
		{ ...personal, maxUses: 5 },
	]) {
		expect(
			inviteCreate.safeParse(invalid).success,
			JSON.stringify(invalid),
		).toBe(false);
	}
});
