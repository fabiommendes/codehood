import { expect, test } from "@playwright/test";
import { FULL_ACCESS } from "@/auth/actor";
import { db } from "@/db";
import { prisma } from "@/db/client";
import { discoverRoutes, matchRoute } from "./tour/routes";
import { attemptWithHistoryUrl, dynamicStarts } from "./tour/starts";

// The tour reaches the replay of an answer only through the link on the
// attempt page, which the page shows for an answer with a recorded history.
test("the instructor's tour starts on an attempt page that links to a replay", async () => {
	const url = await attemptWithHistoryUrl();
	expect(await dynamicStarts("instructor")).toContain(url);
	expect(matchRoute(discoverRoutes(), url)?.pattern).toBe(
		"/[discipline]/[course]/exams/[slug]/attempts/[username]",
	);

	const [, discipline, ref = "", , exam = "", , author = ""] = url.split("/");
	const [instructor, edition] = ref.split("_");
	const course = await prisma.course.findFirstOrThrow({
		where: {
			disciplineSlug: discipline,
			instructorId: instructor,
			editionSlug: edition,
		},
	});
	const { questions } = await db.answerEdit.summary(
		{ course: course.id, exam, author },
		FULL_ACCESS,
	);
	expect(questions.some(({ summary }) => summary.firstAt !== null)).toBe(true);
});
