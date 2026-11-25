import { FULL_ACCESS } from "@/auth/actor";
import { db } from "@/db";
import { type PrismaClient, prisma } from "@/db/client";
import { codeAt } from "@/services/roll-call-code";
import { courseHref, urls } from "@/urls";

/// What no page links to: a URL that carries a token, or one a person types.
const DAY_MS = 24 * 60 * 60 * 1000;

async function inviteUrl(expiresInMs?: number): Promise<string> {
	const course = await prisma.course.findFirstOrThrow({
		where: { instructorId: "ada" },
		orderBy: { endDate: "desc" },
	});
	const { token } = await db.invite.create(
		{
			kind: "CLASSROOM",
			invitedRole: "STUDENT",
			email: null,
			course: course.id,
			maxUses: null,
			createdBy: { username: "ada", name: "Ada" },
			...(expiresInMs === undefined ? {} : { expiresInMs }),
		},
		FULL_ACCESS,
	);
	return `/invite/${token}`;
}

/// The check-in link of the roll call that closes last, with the code it
/// shows now, or a wrong one.
async function rollCallUrl(
	valid: boolean,
	client: PrismaClient,
): Promise<string> {
	const rollCall = await client.rollCall.findFirstOrThrow({
		orderBy: { closesAt: "desc" },
	});
	const code = valid ? codeAt(rollCall.secret, new Date()).code : "WRONG1";
	return `/c/${rollCall.id}/${code}`;
}

/// The attempt page of a graded exam whose answers have an edit history, so
/// the crawl reaches the replay it links to: the attempt pages it finds first,
/// in the gradebook, have none, and their budget runs out on them.
export async function attemptWithHistoryUrl(
	client: PrismaClient = prisma,
): Promise<string> {
	const attempt = await client.response.findFirstOrThrow({
		where: {
			editHistory: { fields: { some: {} } },
			exam: { type: { not: "PRACTICE" }, course: { instructorId: "ada" } },
		},
		orderBy: { id: "asc" },
		include: { exam: { include: { course: true } } },
	});
	const { course } = attempt.exam;
	return urls
		.course({
			discipline: course.disciplineSlug,
			instructor: course.instructorId,
			edition: course.editionSlug,
		})
		.exam(attempt.exam.slug)
		.attempt(attempt.authorId);
}

async function hrefOf(where: object, client: PrismaClient): Promise<string> {
	const course = await client.course.findFirstOrThrow({
		where,
		orderBy: { endDate: "desc" },
	});
	return courseHref({
		discipline: course.disciplineSlug,
		instructor: course.instructorId,
		edition: course.editionSlug,
	});
}

/**
 * Start URLs of `role` that must be minted in the database of the server
 * under test: invite tokens, check-in codes, and pages no link leads to.
 *
 * `client` reads the rows the URLs point to; invites are created through
 * the services, in the worker's database.
 */
export async function dynamicStarts(
	role: string,
	client: PrismaClient = prisma,
): Promise<string[]> {
	switch (role) {
		case "visitor":
			return [
				await inviteUrl(),
				await inviteUrl(-7 * DAY_MS),
				await rollCallUrl(false, client),
				await rollCallUrl(true, client),
			];
		case "student":
			return [
				"/check-in",
				await rollCallUrl(true, client),
				// A course the student is not in answers with 403.
				await hrefOf(
					{ enrollments: { none: { username: "student" } } },
					client,
				),
			];
		case "instructor":
			return [
				`${await hrefOf({ instructorId: "ada" }, client)}/manage`,
				await attemptWithHistoryUrl(client),
			];
		default:
			return [];
	}
}
