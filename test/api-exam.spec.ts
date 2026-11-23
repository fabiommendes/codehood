import { FULL_ACCESS } from "@/auth/actor";
import { isoDate } from "@/core/schemas/base";
import { db } from "@/db";
import { type APIRequestContext, expect, test } from "./fixtures";

/**
 * Exams are addressed under their course's natural key,
 * `/api/course/<discipline>/<instructor>_<edition>/exam[/<slug>]`. Lengths of
 * time travel as `{ hours, minutes }` rather than milliseconds.
 */

function tag(prefix: string): string {
	return `${prefix}${Math.random().toString(36).slice(2, 10)}`;
}

const PASSWORD = "correct-horse-battery-staple";

async function makeInstructor(role: "INSTRUCTOR" | "STUDENT" = "INSTRUCTOR") {
	const username = tag(role.toLowerCase());
	return db.user.create(
		{
			email: `${username}@codehood.test`,
			username,
			name: username,
			role,
			password: PASSWORD,
			githubId: username,
			schoolId: username,
		},
		FULL_ACCESS,
	);
}

async function tokenFor(request: APIRequestContext, username: string) {
	const login = await request.post("/api/auth/login", {
		data: { login: username, password: PASSWORD },
	});
	expect(login.ok()).toBe(true);
	const { token } = await login.json();
	return { Authorization: `Bearer ${token}`, Cookie: "" };
}

/** A fresh course taught by a fresh instructor, its exam URL and auth headers. */
async function makeCourse(request: APIRequestContext) {
	const instructor = await makeInstructor();
	const discipline = tag("disc");
	await db.discipline.create(
		{ slug: discipline, name: discipline },
		FULL_ACCESS,
	);
	if (!(await db.edition.findOne({ slug: "2026-1" }, FULL_ACCESS))) {
		await db.edition.create(
			{
				slug: "2026-1",
				name: "2026-1",
				startDate: isoDate.parse("2026-01-01"),
				endDate: isoDate.parse("2030-12-31"),
			},
			FULL_ACCESS,
		);
	}
	const course = await db.course.create(
		{
			discipline,
			instructor: instructor.username,
			edition: "2026-1",
			startDate: isoDate.parse("2026-01-01"),
			endDate: isoDate.parse("2030-05-01"),
		},
		FULL_ACCESS,
	);
	const url = `/api/course/${discipline}/${instructor.username}_2026-1/exam`;
	const headers = await tokenFor(request, instructor.username);
	return { instructor, course, url, headers };
}

test("POST defaults format to MARKDOWN and leaves an exam untimed with no extra time", async ({
	request,
}) => {
	const { url, headers } = await makeCourse(request);

	const res = await request.post(url, {
		headers,
		data: { slug: "quiz-1", title: "Quiz 1" },
	});
	expect(res.status()).toBe(200);
	const exam = await res.json();
	expect(exam.format).toBe("MARKDOWN");
	expect(exam.duration).toBeNull();
	expect(exam.extraTime).toBeNull();
	expect(exam).not.toHaveProperty("durationMs");
	expect(exam).not.toHaveProperty("extraTimeMs");
});

test("POST takes a duration as hours and minutes and reads it back normalized", async ({
	request,
}) => {
	const { url, headers } = await makeCourse(request);

	const created = await request.post(url, {
		headers,
		data: { slug: "final", title: "Final", duration: { minutes: 150 } },
	});
	expect(created.status()).toBe(200);
	expect((await created.json()).duration).toEqual({ hours: 2, minutes: 30 });

	const read = await request.get(`${url}/final`, { headers });
	expect((await read.json()).duration).toEqual({ hours: 2, minutes: 30 });
});

test("POST and PATCH take scheduledAt as the ISO string of a JSON body", async ({
	request,
}) => {
	const { url, headers } = await makeCourse(request);

	const created = await request.post(url, {
		headers,
		data: { slug: "mid", title: "Mid", scheduledAt: "2026-06-01T13:00:00Z" },
	});
	expect(created.status()).toBe(200);
	expect((await created.json()).scheduledAt).toBe("2026-06-01T13:00:00.000Z");

	const patched = await request.patch(`${url}/mid`, {
		headers,
		data: { scheduledAt: "2026-06-02T10:00:00-03:00" },
	});
	expect(patched.status()).toBe(200);
	const read = await request.get(`${url}/mid`, { headers });
	expect((await read.json()).scheduledAt).toBe("2026-06-02T13:00:00.000Z");
});

test("POST refuses a scheduledAt without a timezone offset", async ({
	request,
}) => {
	const { url, headers } = await makeCourse(request);

	const res = await request.post(url, {
		headers,
		data: { slug: "local", title: "Local", scheduledAt: "2026-06-01T13:00" },
	});
	expect(res.status()).toBe(400);
});

test("POST refuses a zero-length duration", async ({ request }) => {
	const { url, headers } = await makeCourse(request);

	const res = await request.post(url, {
		headers,
		data: { slug: "empty", title: "Empty", duration: { hours: 0 } },
	});
	expect(res.status()).toBe(400);
});

test("POST ignores extraTime: it is only granted on update", async ({
	request,
}) => {
	const { url, headers } = await makeCourse(request);

	const res = await request.post(url, {
		headers,
		data: { slug: "quiz-2", title: "Quiz 2", extraTime: { minutes: 10 } },
	});
	expect(res.status()).toBe(200);
	expect((await res.json()).extraTime).toBeNull();
});

test("answerHistory is output only: POST and PATCH cannot set it", async ({
	request,
}) => {
	const { url, headers } = await makeCourse(request);

	const created = await request.post(url, {
		headers,
		data: { slug: "quiz-3", title: "Quiz 3", answerHistory: false },
	});
	expect(created.status()).toBe(200);
	expect((await created.json()).answerHistory).toBeNull();

	const patched = await request.patch(`${url}/quiz-3`, {
		headers,
		data: { title: "Quiz 3b", answerHistory: true },
	});
	expect(patched.status()).toBe(200);
	const body = await patched.json();
	expect(body.title).toBe("Quiz 3b");
	expect(body.answerHistory).toBeNull();
});

test("PATCH sets and clears duration and extraTime", async ({ request }) => {
	const { url, headers } = await makeCourse(request);
	await request.post(url, {
		headers,
		data: { slug: "midterm", title: "Midterm", duration: { hours: 1 } },
	});

	const granted = await request.patch(`${url}/midterm`, {
		headers,
		data: { duration: { hours: 1, minutes: 30 }, extraTime: { minutes: 15 } },
	});
	expect(granted.status()).toBe(200);
	const withExtra = await granted.json();
	expect(withExtra.duration).toEqual({ hours: 1, minutes: 30 });
	expect(withExtra.extraTime).toEqual({ hours: 0, minutes: 15 });

	const cleared = await request.patch(`${url}/midterm`, {
		headers,
		data: { duration: null, extraTime: null },
	});
	expect(cleared.status()).toBe(200);
	const untimed = await cleared.json();
	expect(untimed.duration).toBeNull();
	expect(untimed.extraTime).toBeNull();
});

test("GET narrows the list with ?exams=", async ({ request }) => {
	const { url, headers } = await makeCourse(request);
	for (const slug of ["alpha", "beta", "gamma"]) {
		await request.post(url, { headers, data: { slug, title: slug } });
	}

	const res = await request.get(`${url}?exams=alpha&exams=gamma`, {
		headers,
	});
	expect(res.status()).toBe(200);
	const body = await res.json();
	expect(body.items.map((e: { slug: string }) => e.slug)).toEqual([
		"alpha",
		"gamma",
	]);
	expect(body.next).toBeNull();
});

test("GET list query cannot redirect to another course", async ({
	request,
}) => {
	const mine = await makeCourse(request);
	const other = await makeCourse(request);
	await db.exam.create(
		{ course: other.course.id, slug: "theirs", title: "Theirs" },
		FULL_ACCESS,
	);

	const qs = new URLSearchParams({
		discipline: other.course.discipline.slug,
		instructor: other.instructor.username,
		edition: "2026-1",
		courseId: String(other.course.id),
	}).toString();
	const res = await request.get(`${mine.url}?${qs}`, { headers: mine.headers });
	expect(res.status()).toBe(200);
	expect(await res.json()).toEqual({ items: [], next: null, prev: null });
});

test("service findMany narrows by exams within a course given by id", async () => {
	const instructor = await makeInstructor();
	const course = await db.course.create(
		{
			discipline: (
				await db.discipline.create(
					{ slug: tag("disc"), name: "d" },
					FULL_ACCESS,
				)
			).slug,
			instructor: instructor.username,
			edition: "2026-1",
			startDate: isoDate.parse("2026-01-01"),
			endDate: isoDate.parse("2030-05-01"),
		},
		FULL_ACCESS,
	);
	for (const slug of ["one", "two"]) {
		await db.exam.create({ course: course.id, slug, title: slug }, FULL_ACCESS);
	}

	const found = await db.exam.findMany(
		{ course: course.id, exams: ["two"] },
		FULL_ACCESS,
	);
	expect(found.map((e) => e.slug)).toEqual(["two"]);
});

test("allowCodeRun is null on creation without it, and true or false when given", async ({
	request,
}) => {
	const { url, headers } = await makeCourse(request);

	const bare = await request.post(url, {
		headers,
		data: { slug: "bare", title: "Bare" },
	});
	expect((await bare.json()).allowCodeRun).toBeNull();

	for (const [slug, value] of [
		["on", true],
		["off", false],
	] as const) {
		const res = await request.post(url, {
			headers,
			data: { slug, title: slug, allowCodeRun: value },
		});
		expect((await res.json()).allowCodeRun).toBe(value);
		const read = await request.get(`${url}/${slug}`, { headers });
		expect((await read.json()).allowCodeRun).toBe(value);
	}
});

test("PATCH changes allowCodeRun, null resets it and an absent field keeps it", async ({
	request,
}) => {
	const { url, headers } = await makeCourse(request);
	await request.post(url, { headers, data: { slug: "e", title: "E" } });
	const patch = async (data: object) =>
		(await (await request.patch(`${url}/e`, { headers, data })).json())
			.allowCodeRun;

	expect(await patch({ allowCodeRun: true })).toBe(true);
	expect(await patch({ title: "Renamed" })).toBe(true);
	expect(await patch({ allowCodeRun: false })).toBe(false);
	expect(await patch({ allowCodeRun: null })).toBeNull();
});

test("blockCopy and blockPaste are false on POST without them, and PUT and PATCH read back through GET", async ({
	request,
}) => {
	const { url, headers } = await makeCourse(request);

	const bare = await (
		await request.post(url, { headers, data: { slug: "bare", title: "Bare" } })
	).json();
	expect(bare).toMatchObject({ blockCopy: false, blockPaste: false });

	const put = await request.put(url, {
		headers,
		data: { slug: "clip", title: "Clip", blockCopy: true, blockPaste: false },
	});
	expect(put.ok()).toBe(true);
	const afterPut = await (await request.get(`${url}/clip`, { headers })).json();
	expect(afterPut).toMatchObject({ blockCopy: true, blockPaste: false });

	const patched = await request.patch(`${url}/clip`, {
		headers,
		data: { blockPaste: true },
	});
	expect(patched.ok()).toBe(true);
	const afterPatch = await (
		await request.get(`${url}/clip`, { headers })
	).json();
	expect(afterPatch).toMatchObject({ blockCopy: true, blockPaste: true });

	await request.patch(`${url}/clip`, { headers, data: { title: "Renamed" } });
	const kept = await (await request.get(`${url}/clip`, { headers })).json();
	expect(kept).toMatchObject({ blockCopy: true, blockPaste: true });
});

test("blockCopy null is a 400 invalid-data", async ({ request }) => {
	const { url, headers } = await makeCourse(request);
	await request.post(url, { headers, data: { slug: "e", title: "E" } });
	const res = await request.patch(`${url}/e`, {
		headers,
		data: { blockCopy: null },
	});
	expect(res.status()).toBe(400);
	expect((await res.json()).code).toBe("invalid-data");
});

test("OpenAPI documents allowCodeRun on the exam", async ({ request }) => {
	const doc = await (await request.get("/openapi.json")).json();
	expect(JSON.stringify(doc.components.schemas)).toContain("allowCodeRun");
});

test("OpenAPI list operation documents exams but no course keys", async ({
	request,
}) => {
	const doc = await (await request.get("/openapi.json")).json();
	const params: { name: string }[] =
		doc.paths["/api/course/{discipline}/{course}/exam"].get.parameters;
	const query = params
		.filter((p) => (p as { in?: string }).in === "query")
		.map((p) => p.name);
	expect(query).toContain("exams");
	expect(query).not.toContain("slugs");
	for (const key of ["courseId", "discipline", "instructor", "edition"]) {
		expect(query).not.toContain(key);
	}
});

test("GET hides the preamble and the questions of an upcoming exam from a student, and shows them to the instructor", async ({
	request,
}) => {
	const { course, url, headers } = await makeCourse(request);
	const student = await makeInstructor("STUDENT");
	await db.enrollment.create(
		{ course: course.id, username: student.username },
		FULL_ACCESS,
	);
	const created = await request.post(url, {
		headers,
		data: {
			slug: "upcoming",
			title: "Upcoming",
			type: "EXAM",
			status: "SCHEDULED",
			scheduledAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
			duration: { minutes: 60 },
			preamble: "Secret instructions",
		},
	});
	expect(created.status()).toBe(200);

	const studentHeaders = await tokenFor(request, student.username);
	const read = await request.get(`${url}/upcoming`, {
		headers: studentHeaders,
	});
	expect(read.status()).toBe(200);
	expect(await read.json()).toMatchObject({
		title: "Upcoming",
		preamble: null,
		questions: [],
	});
	const listed = await request.get(url, { headers: studentHeaders });
	expect((await listed.json()).items[0]).toMatchObject({
		preamble: null,
		questions: [],
	});

	const own = await request.get(`${url}/upcoming`, { headers });
	expect((await own.json()).preamble).toBe("Secret instructions");
});
