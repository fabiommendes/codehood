import { z } from "zod";
import { FULL_ACCESS } from "@/auth/actor";
import { dummyPasswordHash, verifyPassword } from "@/auth/password";
import { clearSessionCookie } from "@/auth/session-cookie";
import { SESSION_COOKIE, SESSION_COOKIE_OPTIONS } from "@/config/instance";
import { NotAllowed } from "@/core/error";
import { usernameOrEmail } from "@/core/schemas/user";
import { db } from "@/db";
import { m } from "@/i18n";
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

/**
 * POST /api/auth/logout — logs out the current user by invalidating their
 * session, Bearer key or cookie alike, and clears the session cookie if set.
 * @model AuthLifecycle.LogoutEverywhere
 * @model AuthLifecycle.ApiLogoutByKey
 */
export const logout = POST("/api/auth/logout", {
	out: z.object({ success: z.boolean() }).openapi("LogoutResponse"),
	summary: "Logs out the current user.",
	description:
		"Logs out the current user by invalidating their sessions and revoking the API key the request used, if any.",
	tags: ["Authentication"],
	operationId: "logout",
	handler: async ({ actor, cookies, apiKey }) => {
		await db.session.delete({ username: actor.username }, { actor });
		if (apiKey) await db.apiKey.delete({ id: apiKey.id }, { actor });
		clearSessionCookie(cookies);
		return { success: true };
	},
});

/**
 * POST /api/auth/login — exchanges email/password for a CLI API key, and
 * also sets a session cookie so a browser client (e.g. Swagger UI's "Try it
 * out") is authenticated for subsequent same-origin requests without having
 * to paste the token into the Bearer auth dialog.
 * @model AuthLifecycle.ApiLogin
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
	tags: ["Authentication"],
	operationId: "login",
	errors: {
		401: {
			description: "The login or password is incorrect.",
			schema: invalidCredentials,
		},
	},
	handler: async ({ body, cookies }) => {
		// TODO: move it to a service method
		const { login, password } = body;

		const user = await db.user.findOne({ login }, FULL_ACCESS);
		// Verify against a dummy hash for an unknown login so both paths cost the same.
		const passwordHash = user?.passwordHash ?? (await dummyPasswordHash());
		const valid = await verifyPassword(passwordHash, password);
		if (!user || !valid) {
			throw new NotAllowed("session.create", {
				message: m.errors_invalid_login(),
				status: 401,
			});
		}

		const { token } = await db.apiKey.create(
			{
				createdBy: { username: user.username, name: user.name },
				name: "Login token",
				kind: "CLI",
			},
			{ actor: user },
		);

		const session = await db.session.create(
			{ username: user.username },
			{ actor: user },
		);
		cookies.set(SESSION_COOKIE, session.token, {
			...SESSION_COOKIE_OPTIONS,
			expires: session.session.expiresAt,
		});

		return { token };
	},
});
