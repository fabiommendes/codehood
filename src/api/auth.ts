import { z } from "zod";
import { clearSessionCookie } from "@/auth/session-cookie";
import { SESSION_COOKIE } from "@/config/instance";
import { username } from "@/core/schemas/base";
import { usernameOrEmail } from "@/core/schemas/user";
import { db } from "@/db";
import { POST } from "./registry";

const invalidCredentials = z
	.object({
		type: z.literal("error"),
		code: z.literal("not-allowed"),
		status: z.literal(401),
		message: z.string(),
		action: z.string(),
		timestamp: z.coerce.date(),
	})
	.openapi("InvalidCredentials");

/// Whose credentials to revoke; the caller's own when `username` is left out.
const revokeTarget = z
	.object({
		username: username.optional().openapi({
			description:
				"The account to revoke from. Defaults to the caller; only an admin may name someone else.",
		}),
	})
	.openapi("RevokeCredentialsRequest");

/**
 * POST /api/auth/logout — ends the credential the request came with and
 * nothing else: the Bearer key, or the session of the cookie.
 */
export const logout = POST("/api/auth/logout", {
	out: z.object({ success: z.boolean() }).openapi("LogoutResponse"),
	summary: "Logs out the current client.",
	description:
		"Ends only the credential the request authenticated with: a Bearer key is revoked and no session is touched; a session cookie ends that session and no API key is touched. Other browsers and other keys stay signed in; see `revoke-sessions` and `revoke-api-keys` for those.",
	tags: ["Authentication"],
	operationId: "logout",
	handler: async ({ actor, cookies, apiKey }) => {
		if (apiKey) {
			await db.auth.logoutByKey({ id: apiKey.id }, { actor });
		} else {
			const token = cookies.get(SESSION_COOKIE)?.value;
			if (token) await db.auth.logout({ token });
		}
		clearSessionCookie(cookies);
		return { success: true };
	},
});

/**
 * POST /api/auth/revoke-sessions — "log out everywhere": ends every session
 * of an account, and none of its API keys.
 */
export const revokeSessions = POST("/api/auth/revoke-sessions", {
	in: revokeTarget,
	out: z.object({ success: z.boolean() }).openapi("RevokeSessionsResponse"),
	summary: "Ends every session of an account.",
	description:
		"Logs the account out of every browser. API keys are left alone. The account is the caller's own unless an admin names another.",
	tags: ["Authentication"],
	operationId: "revokeSessions",
	handler: async ({ actor, body, cookies }) => {
		const username = body.username ?? actor.username;
		await db.auth.revokeSessions({ username }, { actor });
		if (username === actor.username) clearSessionCookie(cookies);
		return { success: true };
	},
});

/**
 * POST /api/auth/revoke-api-keys — revokes every API key of an account, and
 * none of its sessions.
 */
export const revokeApiKeys = POST("/api/auth/revoke-api-keys", {
	in: revokeTarget,
	out: z
		.object({
			revoked: z
				.number()
				.int()
				.openapi({ description: "How many keys were revoked." }),
		})
		.openapi("RevokeApiKeysResponse"),
	summary: "Revokes every API key of an account.",
	description:
		"Revokes all the API keys of the account, the one the request came with included. Sessions are left alone. The account is the caller's own unless an admin names another.",
	tags: ["Authentication"],
	operationId: "revokeApiKeys",
	handler: async ({ actor, body }) => {
		const username = body.username ?? actor.username;
		const revoked = await db.auth.revokeApiKeys({ username }, { actor });
		return { revoked };
	},
});

/**
 * POST /api/auth/login — exchanges email/password for a CLI API key, and
 * nothing else: no session cookie is set.
 *
 * A browser client such as Swagger UI pastes the token into "Authorize", or
 * is already authenticated by the session cookie of the web login.
 */
export const login = POST("/api/auth/login", {
	isPublic: true,
	in: z
		.object({
			login: usernameOrEmail,
			password: z.string().min(1),
		})
		.openapi("LoginRequest"),
	out: z
		.object({
			token: z.string().openapi({
				description:
					"The raw API key. Shown once; it can't be recovered later.",
			}),
		})
		.openapi("LoginResponse"),
	summary: "Exchanges a login and password for an API key.",
	description:
		'Issues a CLI API key named "Login token" and answers its raw token, to send as `Authorization: Bearer <token>`. No session cookie is set. In Swagger UI, paste the token into "Authorize"; a browser already signed in to the web app is authenticated by its session cookie and needs no token (sending both is refused). `POST /api/auth/logout` with the token revokes it.',
	tags: ["Authentication"],
	operationId: "login",
	errors: {
		401: {
			description: "The login or password is incorrect.",
			schema: invalidCredentials,
		},
	},
	handler: async ({ body }) => {
		const { key } = await db.auth.apiLogin(body);
		return { token: key.token as string };
	},
});
