import { expect, test } from "@playwright/test";
import { FULL_ACCESS } from "@/auth/actor";
import { db } from "@/db";
import type { PrismaClient } from "@/db/client";
import { openSeededDatabase, type SeededDatabase } from "./seed-support";
import { discoverRoutes, matchRoute } from "./tour/routes";
import { attemptWithHistoryUrl, dynamicStarts } from "./tour/starts";

// The tour runs on a freshly seeded database, while the worker's database is
// shared with other spec files, so the seed is read from a private copy.
let seeded: SeededDatabase;
let prisma: PrismaClient;

test.beforeAll(() => {
	seeded = openSeededDatabase();
	prisma = seeded.prisma;
});

test.afterAll(() => seeded.close());

// The tour reaches the replay of an answer only through the link on the
// attempt page, which the page shows for an answer with a recorded history.
test("the instructor's tour starts on an attempt page that links to a replay", async () => {
	const url = await attemptWithHistoryUrl(prisma);
	expect(await dynamicStarts("instructor", prisma)).toContain(url);
	expect(matchRoute(discoverRoutes(), url)?.pattern).toBe(
		"/[discipline]/[course]/exams/[slug]/attempts/[username]",
	);

	const [, discipline = "", ref = "", , exam = "", , author = ""] =
		url.split("/");
	const [instructor = "", edition = ""] = ref.split("_");
	const course = await prisma.course.findFirstOrThrow({
		where: {
			disciplineSlug: discipline,
			instructorId: instructor,
			editionSlug: edition,
		},
	});
	const { questions } = await db.answerEdit.summary(
		{ course: course.id, exam, author },
		{ ...FULL_ACCESS, tx: prisma },
	);
	expect(questions.some(({ summary }) => summary.firstAt !== null)).toBe(true);
});
