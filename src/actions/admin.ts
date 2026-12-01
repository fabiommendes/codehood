import { defineAction } from "astro:actions";
import { requireUser } from "@/auth/require-user";
import { SESSION_COOKIE, SESSION_COOKIE_OPTIONS } from "@/config/instance";
import { FieldError } from "@/core/error";
import {
	disciplineCreate,
	disciplineEdit,
	disciplinePK,
} from "@/core/schemas/discipline";
import { editionForm, editionPK } from "@/core/schemas/edition";
import { inviteRevoke } from "@/core/schemas/invite";
import {
	passwordReset,
	userByUsername,
	userCreateForm,
} from "@/core/schemas/user";
import { db } from "@/db";
import { m } from "@/i18n";
import { publicUser } from "./auth";
import { withServiceErrors } from "./helpers";

export const admin = {
	createEdition: defineAction({
		accept: "form",
		input: editionForm,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			return db.edition.create(input, { actor });
		}),
	}),

	updateEdition: defineAction({
		accept: "form",
		input: editionForm,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			const { slug, ...fields } = input;
			return db.edition.update({ slug }, fields, { actor });
		}),
	}),

	deleteEdition: defineAction({
		accept: "form",
		input: editionPK,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			await db.edition.delete({ slug: input.slug }, { actor });
		}),
	}),

	/** @model AuthLifecycle.ForceLogout */
	forceLogout: defineAction({
		accept: "form",
		input: userByUsername,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			await db.session.delete({ username: input.username }, { actor });
		}),
	}),

	/** @model AuthLifecycle.ResetPassword */
	resetPassword: defineAction({
		accept: "form",
		input: passwordReset,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			await db.user.resetPassword(input, { actor });

			// The reset revoked every session of the account. When it is the
			// admin's own, keep this device signed in, as a password change does.
			if (input.username === actor.username) {
				const { token, session } = await db.session.create(
					{ username: actor.username },
					{ actor },
				);
				context.cookies.set(SESSION_COOKIE, token, {
					...SESSION_COOKIE_OPTIONS,
					expires: session.expiresAt,
				});
			}
		}),
	}),

	createDiscipline: defineAction({
		accept: "form",
		input: disciplineCreate,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			return db.discipline.create(input, { actor });
		}),
	}),

	updateDiscipline: defineAction({
		accept: "form",
		input: disciplineEdit,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			return db.discipline.update(
				{ slug: input.slug },
				{ name: input.name },
				{ actor, expectedUpdatedAt: input.updatedAt },
			);
		}),
	}),

	deleteDiscipline: defineAction({
		accept: "form",
		input: disciplinePK,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			await db.discipline.delete({ slug: input.slug }, { actor });
		}),
	}),

	revokeInvite: defineAction({
		accept: "form",
		input: inviteRevoke,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			await db.invite.delete({ publicId: input.publicId }, { actor });
		}),
	}),

	createUser: defineAction({
		accept: "form",
		input: userCreateForm,
		handler: withServiceErrors(async (input, context) => {
			const actor = requireUser(context);
			// db.user.create has no uniqueness pre-check of its own (see
			// manage create-user, which does this same check before calling it)
			// — without it, a collision surfaces as a raw Prisma constraint error
			// instead of a message naming the field that collided.
			if (await db.user.findOne({ email: input.email }, { actor })) {
				throw new FieldError(
					"email",
					m.errors_user_email_exists({ email: input.email }),
				);
			}
			if (await db.user.findOne({ username: input.username }, { actor })) {
				throw new FieldError(
					"username",
					m.errors_user_username_exists({ username: input.username }),
				);
			}
			const user = await db.user.create(input, { actor });
			return publicUser(user);
		}),
	}),
};
