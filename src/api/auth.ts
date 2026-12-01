import { z } from "zod";
import { clearSessionCookie, setSessionCookie } from "@/auth/session-cookie";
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

/**
 * POST /api/auth/logout — logs out the current user by invalidating their
 * session, Bearer key or cookie alike, and clears the session cookie if set.
 */
export const logout = POST("/api/auth/logout", {
	out: z.object({ success: z.boolean() }).openapi("LogoutResponse"),
	summary: "Logs out the current user.",
	description:
		"Logs out the current user by invalidating their sessions and revoking the API key the request used, if any.",
	tags: ["Authentication"],
	operationId: "logout",
	handler: async ({ actor, cookies, apiKey }) => {
		await db.auth.apiLogout({ apiKey }, { actor });
		clearSessionCookie(cookies);
		return { success: true };
	},
});

/**
 * POST /api/auth/login — exchanges email/password for a CLI API key, and
 * also sets a session cookie so a browser client (e.g. Swagger UI's "Try it
 * out") is authenticated for subsequent same-origin requests without having
 * to paste the token into the Bearer auth dialog.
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
		const { key, session } = await db.auth.apiLogin(body);
		setSessionCookie(cookies, session);
		return { token: key.token as string };
	},
});
