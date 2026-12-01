import type { ActionAPIContext } from "astro:actions";
import { ActionError, defineAction } from "astro:actions";
import { requireUser } from "@/auth/require-user";
import { clearSessionCookie, setSessionCookie } from "@/auth/session-cookie";
import { SESSION_COOKIE } from "@/config/instance";
import { FieldError, NotAllowed, NotFound } from "@/core/error";
import { apiKeyForm, apiKeyRevoke } from "@/core/schemas/api-key";
import {
	inviteAccept,
	inviteClassroom,
	inviteJoin,
	invitePersonal,
} from "@/core/schemas/invite";
import { sessionLogin } from "@/core/schemas/session";
import { db, InviteError, type SignedIn, type User } from "@/db";
import { m } from "@/i18n";
import { parseCourseParams } from "@/urls";
import {
	uniqueConstraintError,
	withActionErrors,
	withServiceErrors,
} from "./helpers";

export type PublicUser = Omit<User, "passwordHash" | "createdAt">;

export const auth = {
	login: defineAction({
		accept: "form",
		input: sessionLogin,
		handler: async (input, context) => {
			let signedIn: SignedIn;
			try {
				signedIn = await db.auth.login(input);
			} catch (error) {
				if (!(error instanceof NotAllowed)) throw error;
				throw new ActionError({
					code: "UNAUTHORIZED",
					message: m.errors_invalid_credentials(),
				});
			}
			setSessionCookie(context.cookies, signedIn.session);
			return publicUser(signedIn.user);
		},
	}),

	logout: defineAction({
		accept: "form",
		handler: async (_input, context) => {
			const token = context.cookies.get(SESSION_COOKIE)?.value;
			if (token) await db.auth.logout({ token });
			clearSessionCookie(context.cookies);
		},
	}),

	acceptInvite: defineAction({
		accept: "form",
		input: inviteAccept,
		handler: withActionErrors(async (input, context) => {
			let signedIn: SignedIn;
			try {
				signedIn = await db.auth.acceptInvite(input);
			} catch (error) {
				if (error instanceof NotFound) {
					throw new ActionError({
						code: "NOT_FOUND",
						message: m.errors_invite_not_found_or_expired(),
					});
				}
				if (error instanceof InviteError) throw inviteRefusal(error.code);
				throw uniqueConstraintError(error) ?? error;
			}
			setSessionCookie(context.cookies, signedIn.session);
			return { role: signedIn.user.role };
		}),
	}),

	/**
	 * Enrolls the logged-in user in the course a classroom or personal invite
	 * carries; see `db.auth.joinWithInvite`.
	 */
	joinWithInvite: defineAction({
		accept: "form",
		input: inviteJoin,
		handler: withActionErrors(async (input, context) => {
			const actor = requireUser(context);
			try {
				return await db.auth.joinWithInvite(input, { actor });
			} catch (error) {
				if (error instanceof NotFound) {
					throw new ActionError({
						code: "NOT_FOUND",
						message: m.errors_invite_not_found_or_expired(),
					});
				}
				if (error instanceof InviteError) {
					throw new ActionError({
						code: "BAD_REQUEST",
						message: inviteErrorMessage(error.code, actor),
					});
				}
				throw error;
			}
		}),
	}),

	createPersonalInvite: defineAction({
		accept: "form",
		input: invitePersonal,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			const course =
				input.discipline && input.course
					? parseCourseParams({
							discipline: input.discipline,
							course: input.course,
						})
					: undefined;
			const { token } = await db.invite.create(
				{
					email: input.email,
					invitedRole: input.role,
					course,
					kind: "PERSONAL",
					maxUses: 1,
				},
				{ actor },
			);
			return { token };
		}),
	}),

	createClassroomInvite: defineAction({
		input: inviteClassroom,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			const course = parseCourseParams({
				discipline: input.discipline,
				course: input.course,
			});
			const { token } = await db.invite.create(
				{
					email: null,
					course,
					maxUses: input.maxUses ?? null,
					kind: "CLASSROOM",
					invitedRole: "STUDENT",
				},
				{ actor },
			);
			return { token };
		}),
	}),

	createApiKey: defineAction({
		accept: "form",
		input: apiKeyForm,
		handler: withActionErrors(async (input, context) => {
			const actor = requireUser(context);
			const { token } = await db.auth.createApiKey(input, { actor });
			return { token };
		}),
	}),

	revokeApiKey: defineAction({
		accept: "form",
		input: apiKeyRevoke,
		handler: withActionErrors(async (input, context) => {
			const actor = requireUser(context);
			await db.auth.revokeApiKey({ publicId: input.publicId }, { actor });
		}),
	}),

	/** Revokes every API key of the logged-in user; the sessions stay. */
	revokeApiKeys: defineAction({
		accept: "form",
		handler: withActionErrors(
			async (_input: unknown, context: ActionAPIContext) => {
				const actor = requireUser(context);
				await db.auth.revokeApiKeys({ username: actor.username }, { actor });
			},
		),
	}),
};

/// The error an invite refusal shows: on the email field when the address is wrong, else on the form.
function inviteRefusal(code: InviteError["code"]): FieldError | ActionError {
	const message = inviteErrorMessage(code);
	return code === "email_mismatch"
		? new FieldError("email", message)
		: new ActionError({ code: "BAD_REQUEST", message });
}

/// What an invite refusal says. `actor` is who a `not_student` refusal names.
function inviteErrorMessage(
	code: InviteError["code"],
	actor?: { name: string },
): string {
	switch (code) {
		case "creates_account":
			return m.errors_invite_creates_account();
		case "not_student":
			return m.errors_not_student_account({ name: actor?.name ?? "" });
		case "not_found":
			return m.errors_invite_not_found();
		case "expired":
			return m.errors_invite_expired();
		case "email_mismatch":
			return m.errors_invite_email_mismatch();
		case "exhausted":
			return m.errors_invite_exhausted();
		case "already_redeemed":
			return m.errors_invite_already_redeemed();
	}
}

/**
 * Strips a `User` down to what an action may safely return to the browser.
 */
export function publicUser(user: User): PublicUser {
	return {
		email: user.email,
		name: user.name,
		username: user.username,
		role: user.role,
		githubId: user.githubId,
		schoolId: user.schoolId,
	};
}
