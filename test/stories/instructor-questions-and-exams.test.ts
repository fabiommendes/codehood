import { FULL_ACCESS } from "@/auth/actor";
import { db } from "@/db";
import { prisma } from "@/db/client";
import { persistedCourseFactory } from "@/fixtures/course.factory";
import { persistedExamFactory } from "@/fixtures/exam.factory";
import { capitalChoice, idempotenceEssay } from "@/mdq/fixtures";
import { courseHref } from "@/urls";
import { expect, test } from "../fixtures";
import {
	attachmentsWith,
	blobOf,
	createQuestion,
	download,
	filesOf,
	isAbove,
	link,
} from "./attachment-support";
import {
	fillField,
	futureDate,
	logInAs,
	openTab,
	resetDatabase,
	seedUser,
} from "./helpers";

test.beforeEach(resetDatabase);

const MINUTE = 60_000;

test("instructor: preview the files attached to a question and an exam", async ({
	page,
}) => {
	const course = await persistedCourseFactory.create();
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});
	const oldCsv = blobOf("version,1\nold,1\n");
	const newCsv = blobOf("version,2\nnew,2\n");
	const sheet = blobOf("formula,value\nE,mc2\n");
	const snippet = 'print("hello attachments")';
	const preamble = "Read all the instructions before you start.";
	const attachments = (csv: string) => [
		link(csv),
		{ name: "helper.py", format: "py", text: snippet },
	];

	await createQuestion({
		course: course.id,
		slug: "plain",
		version: "v1",
		stem: "A question that comes with nothing.",
		attachments: [],
		blobs: {},
	});
	await createQuestion({
		course: course.id,
		slug: "with-files",
		version: "v1",
		stem: "Analyse the attached dataset.",
		attachments: attachments("data.csv"),
		blobs: { "data.csv": oldCsv },
	});
	await db.question.update(
		{ course: course.id, slug: "with-files" },
		{
			version: "v2",
			question: {
				type: "multiple-choice",
				title: "with-files",
				stem: "Analyse the attached dataset.",
				choices: [
					{ id: "a", text: "Alpha", score: 1 },
					{ id: "b", text: "Beta" },
				],
				attachments: attachments("data.csv"),
			},
			...filesOf({ "data.csv": newCsv }),
		} as Parameters<typeof db.question.update>[1],
		FULL_ACCESS,
	);
	// Closed to students for days: the author sees the files anyway.
	await db.exam.create(
		{
			course: course.id,
			slug: "files-exam",
			title: "Files exam",
			type: "EXAM",
			status: "SCHEDULED",
			scheduledAt: new Date(Date.now() + 3 * 24 * 60 * MINUTE),
			duration: { hours: 2 },
			preamble,
			questions: [{ slug: "with-files", version: "v1" }, { slug: "plain" }],
			attachments: [link("formulas.csv")],
			...filesOf({ "formulas.csv": sheet }),
		} as Parameters<typeof db.exam.create>[0],
		FULL_ACCESS,
	);

	await logInAs(page, course.instructor);

	await test.step("a question without files shows no list", async () => {
		await page.goto(`${href}/questions/plain`);

		await expect(
			page.getByText("A question that comes with nothing."),
		).toBeVisible();
		await expect(
			page.getByRole("region", { name: "Attachments", exact: true }),
		).toHaveCount(0);
	});

	await test.step("the question page lists the newest files under the statement and downloads them", async () => {
		await page.goto(`${href}/questions/with-files`);

		const list = attachmentsWith(page, "data.csv");
		await expect(list).toBeVisible();
		expect(
			await isAbove(page.getByText("Analyse the attached dataset."), list),
		).toBe(true);

		const saved = await download(page, list, "data.csv");
		expect(saved.filename).toBe("data.csv");
		expect(saved.bytes.equals(newCsv.bytes)).toBe(true);

		const block = list.locator("details").filter({ hasText: "hello" });
		await expect(block.getByText(snippet)).toBeHidden();
		await block.locator("summary").click();
		await expect(block.getByText(snippet)).toBeVisible();
	});

	await test.step("the exam page lists the exam's files under its instructions before it opens", async () => {
		await page.goto(`${href}/exams/files-exam`);

		const list = attachmentsWith(page, "formulas.csv");
		await expect(list).toBeVisible();
		expect(await isAbove(page.getByText(preamble), list)).toBe(true);

		const saved = await download(page, list, "formulas.csv");
		expect(saved.bytes.equals(sheet.bytes)).toBe(true);
	});

	await test.step("the exam preview offers the files of the version the exam pinned", async () => {
		await page.goto(`${href}/exams/files-exam/preview`);
		await page.getByRole("button", { name: "Start exam" }).click();

		const list = attachmentsWith(page, "data.csv");
		await expect(list).toBeVisible();
		// The exam's own list and the one question with files; the other question adds none.
		await expect(
			page.getByRole("region", { name: "Attachments", exact: true }),
		).toHaveCount(2);

		const saved = await download(page, list, "data.csv");
		expect(saved.filename).toBe("data.csv");
		expect(saved.bytes.equals(oldCsv.bytes)).toBe(true);
	});
});

test("instructor: simulate an exam as a student", async ({ page }) => {
	const teacher = await seedUser({
		role: "INSTRUCTOR",
		username: "sim-teacher",
		name: "Tess Simulator",
	});
	const ana = await seedUser({
		role: "STUDENT",
		username: "sim-ana",
		name: "Ana Prado",
	});
	const course = await persistedCourseFactory.create({
		instructor: teacher.username,
	});
	await db.enrollment.create(
		{ course: course.id, username: ana.username },
		FULL_ACCESS,
	);
	const href = `${courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	})}`;
	for (const [slug, question] of [
		["capital", capitalChoice],
		["idempotence", idempotenceEssay],
	] as const) {
		await db.question.create(
			{
				status: "PUBLISHED",
				version: "1",
				course: course.id,
				slug,
				question,
			},
			FULL_ACCESS,
		);
	}
	await persistedExamFactory.create({
		course: course.id,
		slug: "simulated",
		title: "Simulated exam",
		type: "EXAM",
		status: "ONGOING",
		duration: { hours: 1 },
		questions: [{ slug: "capital" }, { slug: "idempotence" }],
	});
	await db.response.submit(
		{
			course: course.id,
			exam: "simulated",
			question: "capital",
			payload: "brasilia",
		},
		{ actor: ana },
	);
	await db.response.finish(
		{ course: course.id, exam: "simulated" },
		{ actor: ana },
	);
	await logInAs(page, teacher);

	const exam = `${href}/exams/simulated`;
	const banner = page.getByTestId("preview-banner");
	const choice = page
		.getByRole("region", { name: "Question 1" })
		.getByRole("radio", { name: "Brasília" });

	await test.step("the Preview tab opens the student's screen under a banner that says it counts for nothing", async () => {
		await page.goto(exam);
		await page.getByRole("link", { name: "Preview" }).first().click();

		await expect(page).toHaveURL(`${exam}/preview`);
		await expect(banner).toContainText("does not count toward any grade");
		await page.getByRole("button", { name: "Start exam" }).click();
		await expect(choice).toBeEnabled();
		await expect(page.getByText(/\bleft\b/).first()).toBeVisible();
	});

	await test.step("answers save as they change", async () => {
		await choice.check();
		await expect(
			page.getByText("Saved", { exact: true }).first(),
		).toBeVisible();
		await page
			.getByRole("region", { name: "Question 2" })
			.getByRole("textbox")
			.fill("Applying it twice changes nothing.");
	});

	await test.step("submitting shows the result at once, with the essay left to manual grading", async () => {
		await page.getByRole("button", { name: "Submit exam" }).first().click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: "Submit exam" })
			.click();

		await expect(
			page.getByText("Score", { exact: true }).first(),
		).toBeVisible();
		await expect(page.getByText("Manual grading")).toBeVisible();
		await expect(banner).toBeVisible();
	});

	await test.step("the simulation does not show in the exam's results nor in the course grades", async () => {
		await page.goto(`${exam}/results`);
		const rows = page.getByRole("row");
		await expect(rows.filter({ hasText: "Ana Prado" })).toHaveCount(1);
		await expect(rows.filter({ hasText: teacher.name ?? "" })).toHaveCount(0);

		await page.goto(`${href}/grades`);
		await expect(
			page.getByRole("row").filter({ hasText: teacher.name ?? "" }),
		).toHaveCount(0);
	});

	await test.step("restarting discards the answers and starts a new simulation", async () => {
		await page.goto(`${exam}/preview`);
		page.once("dialog", (dialog) => dialog.accept());
		await page.getByRole("button", { name: "Restart" }).click();

		await expect(choice).toBeEnabled();
		await expect(choice).not.toBeChecked();
		await expect(banner).toBeVisible();
		await expect(
			prisma.response.count({ where: { preview: true } }),
		).resolves.toBe(1);
		await expect(
			prisma.response.count({ where: { preview: false } }),
		).resolves.toBe(1);
	});
});

test("instructor: browse the question bank", async ({ page }) => {
	const course = await persistedCourseFactory.create();
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});

	await logInAs(page, course.instructor);

	await test.step("before anything is pushed, the list says so", async () => {
		await page.goto(`${href}/questions`);
		await expect(page.getByText("No questions yet.")).toBeVisible();
	});

	await db.question.create(
		{
			course: course.id,
			slug: "recursion-basics",
			status: "PUBLISHED",
			version: "v1",
			question: {
				type: "multiple-choice",
				title: "Recursion basics",
				stem: "Which of the following is required for a recursive function to terminate?",
				tags: ["recursion"],
				choices: [
					{ id: "base-case", text: "A base case", score: 1 },
					{ id: "tail-call", text: "A tail call" },
				],
			},
		},
		FULL_ACCESS,
	);
	await db.question.create(
		{
			course: course.id,
			slug: "linked-list-invariants",
			status: "DRAFT",
			version: "v1",
			question: {
				type: "essay",
				title: "Linked list invariants",
				stem: "Describe the invariant your `insert` implementation must preserve.",
				tags: ["data-structures"],
				content: "text",
			},
		},
		FULL_ACCESS,
	);

	await test.step("the list shows every question pushed to the course", async () => {
		await page.goto(`${href}/questions`);

		await expect(page.getByText("Recursion basics")).toBeVisible();
		await expect(page.getByText("Linked list invariants")).toBeVisible();
		await expect(page.getByText("2 questions")).toBeVisible();
	});

	await test.step("each question's status reads as a word, not as the stored enum", async () => {
		// The status filter buttons carry the same words as the badges.
		const rows = page.getByRole("row");
		await expect(
			rows.getByText("Published", { exact: true }).first(),
		).toBeVisible();
		await expect(
			rows.getByText("Draft", { exact: true }).first(),
		).toBeVisible();
		for (const raw of ["PUBLISHED", "DRAFT"]) {
			await expect(page.getByText(raw, { exact: true })).toHaveCount(0);
		}
	});

	await test.step("so does an archived one", async () => {
		await db.question.create(
			{
				course: course.id,
				slug: "retired-question",
				status: "ARCHIVED",
				version: "v1",
				question: {
					type: "essay",
					title: "Retired question",
					stem: "No longer used.",
					tags: ["retired"],
					content: "text",
				},
			},
			FULL_ACCESS,
		);
		await page.goto(`${href}/questions`);
		await expect(page.getByText("Retired question")).toBeVisible();
		await expect(
			page.getByRole("row").getByText("Archived", { exact: true }).first(),
		).toBeVisible();
		await expect(page.getByText("ARCHIVED", { exact: true })).toHaveCount(0);
	});

	await test.step("a hidden one offers to publish it again", async () => {
		await db.question.create(
			{
				course: course.id,
				slug: "withdrawn-question",
				status: "HIDDEN",
				version: "v1",
				question: {
					type: "essay",
					title: "Withdrawn question",
					stem: "Published by mistake.",
					tags: ["withdrawn"],
					content: "text",
				},
			},
			FULL_ACCESS,
		);
		await page.goto(`${href}/questions`);
		const row = page.getByRole("row", { name: /Withdrawn question/ });
		await expect(row.getByText("Hidden", { exact: true })).toBeVisible();
		await expect(row.getByRole("button", { name: "Publish" })).toBeVisible();
		await expect(page.getByText("HIDDEN", { exact: true })).toHaveCount(0);
	});

	await test.step("opening one shows its title, type and status", async () => {
		await page.goto(`${href}/questions`);
		await page.getByText("Recursion basics").click();
		await expect(page).toHaveURL(`${href}/questions/recursion-basics`);

		await expect(
			page.getByRole("heading", { level: 2, name: "Recursion basics" }),
		).toBeVisible();
		await expect(page.getByText("Multiple choice").first()).toBeVisible();
		await expect(
			page.getByText("Published", { exact: true }).first(),
		).toBeVisible();
	});
});

test("instructor: browse the exam list", async ({ page }) => {
	const course = await persistedCourseFactory.create();
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});

	await db.exam.create(
		{
			course: course.id,
			slug: "alpha-quiz",
			title: "Alpha quiz",
			type: "QUIZ",
		},
		FULL_ACCESS,
	);
	await db.exam.create(
		{
			course: course.id,
			slug: "zulu-final",
			title: "Zulu final",
			type: "EXAM",
		},
		FULL_ACCESS,
	);
	await db.exam.create(
		{
			course: course.id,
			slug: "middle-quiz",
			title: "Middle quiz",
			type: "QUIZ",
			status: "ONGOING",
		},
		FULL_ACCESS,
	);

	await logInAs(page, course.instructor);

	// Regression coverage for a bug where the table's hydrated island failed
	// silently: the server-rendered rows looked fine, but every header click
	// was dead because a module it imported threw during hydration.
	const consoleErrors: string[] = [];
	page.on("console", (message) => {
		if (message.type() === "error") consoleErrors.push(message.text());
	});

	await page.goto(`${href}/exams`);

	const titleCells = page.locator("table tbody tr td:first-child");

	await test.step("an open exam comes before the drafts by default", async () => {
		await expect(titleCells.first()).toHaveText("Middle quiz");
	});

	await test.step("clicking Title sorts the exams by title", async () => {
		await page.getByRole("button", { name: "Title" }).click();

		await expect(titleCells.first()).toHaveText("Alpha quiz");
		await expect(titleCells.last()).toHaveText("Zulu final");
	});

	await test.step("clicking Title again reverses the order", async () => {
		await page.getByRole("button", { name: "Title" }).click();

		await expect(titleCells.first()).toHaveText("Zulu final");
		await expect(titleCells.last()).toHaveText("Alpha quiz");
	});

	expect(consoleErrors).toEqual([]);
});

test("instructor: Let a bot grade for me", async ({ page, request }) => {
	const instructor = await seedUser({ role: "INSTRUCTOR" });
	await logInAs(page, instructor);

	await test.step("the instructor issues a key of kind Bot", async () => {
		await page.goto("/profile");
		await openTab(page, "API keys");
		await fillField(page, "Key name", "grading-bot");
		await page
			.getByRole("group", { name: "Kind", exact: true })
			.getByRole("combobox")
			.selectOption("BOT");
		await page.getByRole("button", { name: "Create key" }).click();
	});

	await expect(
		page.getByText("New key created. Copy it now. It won't be shown again."),
	).toBeVisible();
	await expect(page.getByText("bot", { exact: true })).toBeVisible();

	const token = (await page.getByRole("code").innerText()).trim();

	await test.step("and the bot acts as the instructor who issued it", async () => {
		const res = await request.get("/api/user/me", {
			headers: { Authorization: `Bearer ${token}` },
		});
		expect(res.ok()).toBe(true);
		expect(await res.json()).toMatchObject({
			username: instructor.username,
			role: "INSTRUCTOR",
		});
	});

	await test.step("while an unissued key is refused", async () => {
		const res = await request.get("/api/user/me", {
			headers: { Authorization: "Bearer not-a-real-key" },
		});
		expect(res.ok()).toBe(false);
	});
});

test("instructor: Give a student extra time or a makeup exam", async ({
	page,
}) => {
	const course = await persistedCourseFactory.create();
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});
	const ana = await seedUser({
		role: "STUDENT",
		username: "exc-ana",
		name: "Ana Accommodated",
	});
	const bia = await seedUser({
		role: "STUDENT",
		username: "exc-bia",
		name: "Bia Absent",
	});
	for (const student of [ana, bia]) {
		await db.enrollment.create(
			{ course: course.id, username: student.username },
			FULL_ACCESS,
		);
	}

	const exam = await persistedExamFactory.create({
		course: course.id,
		slug: "exc-midterm",
		title: "Exception midterm",
		type: "EXAM",
		status: "ONGOING",
	});
	// Ana's attempt is closed with nothing to grade, so only timing can block the release.
	const attempt = await db.response.create(
		{ course: course.id, exam: exam.slug, author: ana.username },
		FULL_ACCESS,
	);
	await db.response.update(
		{ publicId: attempt.publicId },
		{ acceptingSubmissions: false },
		FULL_ACCESS,
	);
	// Closed for the class an hour ago: scheduled two hours back, 60 minutes long.
	await prisma.exam.update({
		where: { id: exam.id },
		data: {
			status: "SCHEDULED",
			scheduledAt: new Date(Date.now() - 120 * MINUTE),
			durationMs: 60 * MINUTE,
		},
	});

	await logInAs(page, course.instructor);
	const examUrl = `${href}/exams/${exam.slug}`;
	const exceptionsUrl = `${examUrl}/exceptions`;
	const exceptions = page.locator("main");
	const dialog = page.getByRole("dialog");
	const releaseButton = page.getByRole("button", { name: "Release results" });

	const exceptionOf = (username: string) =>
		db.examException.findOne(
			{ course: course.id, exam: exam.slug, username },
			FULL_ACCESS,
		);

	async function pickStudent(username: string) {
		await dialog
			.getByRole("group", { name: "Student", exact: true })
			.getByRole("combobox")
			.selectOption(username);
	}

	await test.step("with no exceptions, the closed exam can be released", async () => {
		await page.goto(examUrl);
		await expect(releaseButton).toBeVisible();
		await page.goto(exceptionsUrl);
		await expect(
			exceptions.getByRole("button", { name: "Add exception" }),
		).toBeVisible();
	});

	await test.step("saving an exception that grants nothing is refused and stores nothing", async () => {
		await exceptions.getByRole("button", { name: "Add exception" }).click();
		await expect(dialog).toBeVisible();
		await pickStudent(ana.username);
		await dialog.getByRole("button", { name: "Save" }).click();

		await expect(dialog.getByRole("alert")).toBeVisible();
		await expect(dialog).toBeVisible();
		expect(await exceptionOf(ana.username)).toBeNull();
	});

	await test.step("extra time is added to one student and shown in the exam's exception list", async () => {
		await fillField(page, "Extra time (minutes)", "90");
		await fillField(page, "Note", "special accommodation");
		await dialog.getByRole("button", { name: "Save" }).click();
		await expect(dialog).toBeHidden();

		const row = exceptions
			.getByRole("row")
			.filter({ hasText: "Ana Accommodated" });
		await expect(row).toContainText("+90 min");
		expect(await exceptionOf(ana.username)).toMatchObject({
			note: "special accommodation",
		});
	});

	await test.step("a makeup date is added to another student", async () => {
		await exceptions.getByRole("button", { name: "Add exception" }).click();
		await pickStudent(bia.username);
		await fillField(page, "New date and time", `${futureDate(2).date}T14:00`);
		await dialog.getByRole("button", { name: "Save" }).click();
		await expect(dialog).toBeHidden();

		await expect(
			exceptions.getByRole("row").filter({ hasText: "Bia Absent" }),
		).toBeVisible();
		const stored = await exceptionOf(bia.username);
		expect(stored?.scheduledAt?.getTime()).toBeGreaterThan(
			Date.now() + 24 * 60 * MINUTE,
		);
	});

	await test.step("while personal windows are pending, the release is blocked and the page says why", async () => {
		await page.goto(examUrl);
		await expect(
			page.getByText("2 students with an exception can still answer."),
		).toBeVisible();
		await expect(releaseButton).toHaveCount(0);
	});

	await test.step("the attempt page shows the exception and reopens a closed attempt inside the personal window", async () => {
		await page.goto(`${examUrl}/attempts/${ana.username}`);
		await expect(page.getByText("+90 min")).toBeVisible();
		await expect(
			page.getByRole("link", { name: "Edit exception" }),
		).toBeVisible();

		await page.getByRole("button", { name: "Reopen attempt" }).click();

		await expect(
			page.getByRole("button", { name: "Reopen attempt" }),
		).toHaveCount(0);
		await expect(page.getByText("In progress").first()).toBeVisible();
		await expect(
			prisma.response.findUniqueOrThrow({ where: { id: attempt.id } }),
		).resolves.toMatchObject({ acceptingSubmissions: true });
	});

	await test.step("removing an exception asks for confirmation and takes the student back to the exam's timing", async () => {
		await page.goto(exceptionsUrl);
		for (const name of ["Ana Accommodated", "Bia Absent"]) {
			await exceptions
				.getByRole("row")
				.filter({ hasText: name })
				.getByRole("button", { name: "Remove" })
				.click();
			await expect(
				dialog.getByRole("heading", { name: "Remove exception?" }),
			).toBeVisible();
			await dialog.getByRole("button", { name: "Remove" }).click();
			await expect(dialog).toBeHidden();
			await expect(
				exceptions.getByRole("row").filter({ hasText: name }),
			).toHaveCount(0);
		}
		expect(await exceptionOf(ana.username)).toBeNull();
		expect(await exceptionOf(bia.username)).toBeNull();

		await page.goto(examUrl);
		await expect(releaseButton).toBeVisible();
	});
});

test("instructor: let one student paste on an exam that blocks pasting", async ({
	page,
}) => {
	const course = await persistedCourseFactory.create();
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});
	const pia = await seedUser({
		role: "STUDENT",
		username: "paste-pia",
		name: "Pia Pasting",
	});
	const raul = await seedUser({
		role: "STUDENT",
		username: "paste-raul",
		name: "Raul Regular",
	});
	for (const student of [pia, raul]) {
		await db.enrollment.create(
			{ course: course.id, username: student.username },
			FULL_ACCESS,
		);
	}
	const exam = await persistedExamFactory.create({
		course: course.id,
		slug: "locked-midterm",
		title: "Locked midterm",
		type: "EXAM",
		status: "SCHEDULED",
		scheduledAt: new Date(Date.now() + 3 * 24 * 60 * MINUTE),
		duration: { hours: 1 },
		blockCopy: true,
		blockPaste: true,
	});
	const examUrl = `${href}/exams/${exam.slug}`;
	const main = page.locator("main");
	const dialog = page.getByRole("dialog");
	const row = main.getByRole("row").filter({ hasText: "Pia Pasting" });
	const exceptionOf = () =>
		db.examException.findOne(
			{ course: course.id, exam: exam.slug, username: pia.username },
			FULL_ACCESS,
		);

	await logInAs(page, course.instructor);

	await test.step("the exam page says that copying and pasting are blocked", async () => {
		await page.goto(examUrl);

		await expect(page.getByText("Copy blocked", { exact: true })).toBeVisible();
		await expect(
			page.getByText("Paste blocked", { exact: true }),
		).toBeVisible();
	});

	await test.step("an exception that changes nothing is refused and stores nothing", async () => {
		await page.goto(`${examUrl}/exceptions`);
		await main.getByRole("button", { name: "Add exception" }).click();
		await dialog
			.getByRole("group", { name: "Student", exact: true })
			.getByRole("combobox")
			.selectOption(pia.username);
		await expect(
			dialog.getByRole("checkbox", { name: "Allow pasting" }),
		).not.toBeChecked();
		await expect(
			dialog.getByRole("checkbox", { name: "Allow copying" }),
		).not.toBeChecked();
		await dialog.getByRole("button", { name: "Save" }).click();

		await expect(dialog.getByRole("alert")).toBeVisible();
		expect(await exceptionOf()).toBeNull();
	});

	await test.step("releasing the paste alone is saved and the list says so", async () => {
		await dialog.getByRole("checkbox", { name: "Allow pasting" }).check();
		await dialog.getByRole("button", { name: "Save" }).click();
		await expect(dialog).toBeHidden();

		await expect(row).toContainText("paste allowed");
		await expect(row).not.toContainText("copy allowed");
		expect(await exceptionOf()).toMatchObject({
			allowPaste: true,
			allowCopy: false,
		});
		await expect(
			main.getByRole("row").filter({ hasText: "Raul Regular" }),
		).toHaveCount(0);
	});

	await test.step("editing the exception shows the box checked, and clearing it blocks the student again", async () => {
		await row.getByRole("button", { name: "Edit" }).click();
		const paste = dialog.getByRole("checkbox", { name: "Allow pasting" });
		await expect(paste).toBeChecked();
		await expect(
			dialog.getByRole("checkbox", { name: "Allow copying" }),
		).not.toBeChecked();

		await paste.uncheck();
		await fillField(page, "Extra time (minutes)", "10");
		await dialog.getByRole("button", { name: "Save" }).click();
		await expect(dialog).toBeHidden();

		await expect(row).toContainText("+10 min");
		await expect(row).not.toContainText("paste allowed");
		expect(await exceptionOf()).toMatchObject({ allowPaste: false });
	});
});

test("instructor: Close an exam with no deadline", async ({ page }) => {
	const course = await persistedCourseFactory.create();
	const href = courseHref({
		discipline: course.discipline.slug,
		instructor: course.instructor.username,
		edition: course.edition.slug,
	});
	const students = [
		await seedUser({ role: "STUDENT", username: "cls-ana" }),
		await seedUser({ role: "STUDENT", username: "cls-bia" }),
	];
	for (const student of students) {
		await db.enrollment.create(
			{ course: course.id, username: student.username },
			FULL_ACCESS,
		);
	}
	const exam = await persistedExamFactory.create({
		course: course.id,
		slug: "cls-midterm",
		title: "Midterm with no end",
		type: "EXAM",
		status: "ONGOING",
	});
	for (const student of students) {
		await db.response.create(
			{ course: course.id, exam: exam.slug, author: student.username },
			FULL_ACCESS,
		);
	}

	await logInAs(page, course.instructor);
	const dialog = page.getByRole("dialog");
	const closeButton = page.getByRole("button", { name: "Close exam" });

	await test.step("the page warns that the exam has no deadline and counts the attempts in progress", async () => {
		await page.goto(`${href}/exams/${exam.slug}`);
		await expect(page.getByTestId("no-deadline")).toContainText(
			"no deadline and stays open until you close it. 2 attempts in progress.",
		);
		await expect(page.getByTestId("release-status")).toContainText(
			"Close it with the",
		);
	});

	await test.step("cancelling the confirmation changes nothing", async () => {
		await closeButton.click();
		await expect(dialog).toContainText("2 attempts in progress will be closed");
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect(dialog).toBeHidden();
		await expect(
			prisma.response.count({ where: { acceptingSubmissions: true } }),
		).resolves.toBe(2);
	});

	await test.step("confirming ends the exam and its attempts, and the grades can be released", async () => {
		await closeButton.click();
		await dialog.getByRole("button", { name: "Close exam" }).click();
		await expect(page.getByTestId("no-deadline")).toHaveCount(0);
		await expect(
			page.getByRole("button", { name: "Release results" }),
		).toBeVisible();
		const closed = await prisma.response.findMany({
			where: { exam: { slug: exam.slug } },
		});
		expect(closed).toHaveLength(2);
		for (const attempt of closed) {
			expect(attempt.acceptingSubmissions).toBe(false);
			expect(attempt.closedAt).not.toBeNull();
		}
	});
});
