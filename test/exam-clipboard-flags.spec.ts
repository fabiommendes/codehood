import { expect, test } from "@playwright/test";
import { FULL_ACCESS } from "@/auth/actor";
import { InvalidData } from "@/core/error";
import { db } from "@/db";
import { persistedCourseFactory } from "@/fixtures/course.factory";
import { persistedExamFactory } from "@/fixtures/exam.factory";
import { persistedUserFactory } from "@/fixtures/user.factory";

// R4, R21: `Exam.blockCopy` and `Exam.blockPaste` on the exam schemas and the
// service. Both are plain booleans: `false` when absent, never `null`.

function tag(prefix: string): string {
	return `${prefix}${Math.random().toString(36).slice(2, 10)}`;
}

async function makeCourse() {
	const instructor = await persistedUserFactory.create({ role: "INSTRUCTOR" });
	const course = await persistedCourseFactory.create({
		instructor: instructor.username,
	});
	return { instructor, course };
}

test("create without the keys stores both as false", async () => {
	const { course } = await makeCourse();
	const created = await db.exam.create(
		{ course: course.id, slug: tag("exam-"), title: "T" },
		FULL_ACCESS,
	);
	expect(created.blockCopy).toBe(false);
	expect(created.blockPaste).toBe(false);

	const found = await db.exam.findOne(
		{ course: course.id, slug: created.slug },
		FULL_ACCESS,
	);
	expect(found?.blockCopy).toBe(false);
	expect(found?.blockPaste).toBe(false);
});

test("create stores the given values", async () => {
	const { course } = await makeCourse();
	const created = await db.exam.create(
		{
			course: course.id,
			slug: tag("exam-"),
			title: "T",
			blockCopy: true,
			blockPaste: false,
		},
		FULL_ACCESS,
	);
	expect(created).toMatchObject({ blockCopy: true, blockPaste: false });
});

test("a partial update changes one key and an update without it keeps it", async () => {
	const { course } = await makeCourse();
	const exam = await db.exam.create(
		{ course: course.id, slug: tag("exam-"), title: "T", blockCopy: true },
		FULL_ACCESS,
	);
	const pk = { course: course.id, slug: exam.slug };

	const pasted = await db.exam.update(pk, { blockPaste: true }, FULL_ACCESS);
	expect(pasted).toMatchObject({ blockCopy: true, blockPaste: true });

	const renamed = await db.exam.update(pk, { title: "Renamed" }, FULL_ACCESS);
	expect(renamed).toMatchObject({ blockCopy: true, blockPaste: true });

	const reread = await db.exam.findOne(pk, FULL_ACCESS);
	expect(reread).toMatchObject({ blockCopy: true, blockPaste: true });

	const cleared = await db.exam.update(
		pk,
		{ blockCopy: false, blockPaste: false },
		FULL_ACCESS,
	);
	expect(cleared).toMatchObject({ blockCopy: false, blockPaste: false });
});

test("null is refused on create and on update, and nothing changes", async () => {
	const { course } = await makeCourse();
	for (const key of ["blockCopy", "blockPaste"] as const) {
		await expect(
			db.exam.create(
				{
					course: course.id,
					slug: tag("exam-"),
					title: "T",
					[key]: null,
				} as never,
				FULL_ACCESS,
			),
		).rejects.toBeInstanceOf(InvalidData);
	}

	const exam = await db.exam.create(
		{ course: course.id, slug: tag("exam-"), title: "T", blockCopy: true },
		FULL_ACCESS,
	);
	const pk = { course: course.id, slug: exam.slug };
	for (const key of ["blockCopy", "blockPaste"] as const) {
		await expect(
			db.exam.update(pk, { [key]: null } as never, FULL_ACCESS),
		).rejects.toBeInstanceOf(InvalidData);
	}
	expect(await db.exam.findOne(pk, FULL_ACCESS)).toMatchObject({
		blockCopy: true,
		blockPaste: false,
	});
});

test("a student reads an open exam with both keys", async () => {
	const { course } = await makeCourse();
	const student = await persistedUserFactory.create({ role: "STUDENT" });
	await db.enrollment.create(
		{ course: course.id, username: student.username },
		FULL_ACCESS,
	);
	const exam = await persistedExamFactory.create({
		course: course.id,
		slug: tag("exam-"),
		type: "EXAM",
		status: "ONGOING",
		blockCopy: true,
		blockPaste: true,
	});
	const seen = await db.exam.findOne(
		{ course: course.id, slug: exam.slug },
		{ actor: student },
	);
	expect(seen).toMatchObject({ blockCopy: true, blockPaste: true });
});
