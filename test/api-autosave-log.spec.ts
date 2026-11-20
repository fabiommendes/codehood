import { FULL_ACCESS } from "@/auth/actor";
import { db } from "@/db";
import { persistedCourseFactory } from "@/fixtures/course.factory";
import { persistedEditionFactory } from "@/fixtures/edition.factory";
import { persistedExamFactory } from "@/fixtures/exam.factory";
import { persistedQuestionFactory } from "@/fixtures/question.factory";
import { autosaveLog } from "@/services/autosave-log";
import { type APIRequestContext, expect, test } from "./fixtures";

/// `GET .../exam/[slug]/autosaves` over HTTP: the autosave log of an exam as NDJSON, for whoever corrects it.

const PASSWORD = "correct-horse-battery-staple";

function tag(prefix: string): string {
	return `${prefix}${Math.random().toString(36).slice(2, 10)}`;
}

async function makeUser(role: "INSTRUCTOR" | "STUDENT") {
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

async function loginHeaders(request: APIRequestContext, username: string) {
	const login = await request.post("/api/auth/login", {
		data: { login: username, password: PASSWORD },
	});
	expect(login.ok()).toBe(true);
	const { token } = await login.json();
	return { Authorization: `Bearer ${token}`, Cookie: "" };
}

async function keyHeaders(owner: Awaited<ReturnType<typeof makeUser>>) {
	const key = await db.apiKey.create(
		{
			name: "autosaves",
			kind: "CLI",
			createdBy: { username: owner.username, name: owner.name },
		},
		{ actor: owner },
	);
	return { Authorization: `Bearer ${key.token}`, Cookie: "" };
}

const ndjson = (body: string) =>
	body
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line));

test("the instructor downloads the log of an exam in file order, narrowed by author and question; a student is refused; a missing exam is 404; an exam with no saves is an empty 200", async ({
	request,
}) => {
	const instructor = await makeUser("INSTRUCTOR");
	const alice = await makeUser("STUDENT");
	const bob = await makeUser("STUDENT");
	const course = await persistedCourseFactory.create({
		instructor: instructor.username,
		edition: (await persistedEditionFactory.create()).slug,
	});
	for (const student of [alice, bob]) {
		await db.enrollment.create(
			{ course: course.id, username: student.username },
			FULL_ACCESS,
		);
	}
	const q1 = await persistedQuestionFactory.create(
		{ course: course.id },
		{ transient: { type: "essay" } },
	);
	const q2 = await persistedQuestionFactory.create(
		{ course: course.id },
		{ transient: { type: "essay" } },
	);
	const make = () =>
		persistedExamFactory.create({
			course: course.id,
			slug: tag("exam-"),
			type: "EXAM",
			status: "ONGOING",
			questions: [{ slug: q1.slug }, { slug: q2.slug }],
		});
	const exam = await make();
	const quiet = await make();
	const save = (student: typeof alice, question: typeof q1, payload: string) =>
		db.response.answer(
			{ course: course.id, exam: exam.slug, question: question.slug, payload },
			{ actor: student },
		);
	await save(alice, q1, "a1");
	await save(bob, q1, "b1");
	await save(alice, q2, "a2");
	await save(bob, q2, "b2");
	await save(alice, q1, "a1-again");
	await autosaveLog.flush();
	const base = `/api/course/${course.discipline.slug}/${course.instructor.username}_${course.edition.slug}/exam`;
	const url = `${base}/${exam.slug}/autosaves`;
	const headers = await keyHeaders(instructor);

	await test.step("an API key of the instructor gets every line, in the order saved", async () => {
		const res = await request.get(url, { headers });
		expect(res.status()).toBe(200);
		expect(res.headers()["content-type"]).toContain("application/x-ndjson");
		const lines = ndjson(await res.text());
		expect(lines.map((l) => l.payload)).toEqual([
			"a1",
			"b1",
			"a2",
			"b2",
			"a1-again",
		]);
		expect(lines[0]).toMatchObject({
			author: alice.username,
			question: q1.slug,
			kind: "AUTOSAVE",
		});
	});

	await test.step("a session of the instructor gets the same", async () => {
		const session = await loginHeaders(request, instructor.username);
		const res = await request.get(url, { headers: session });
		expect(res.status()).toBe(200);
		expect(ndjson(await res.text())).toHaveLength(5);
	});

	await test.step("author and question narrow the lines and combine", async () => {
		const byAuthor = await request.get(`${url}?author=${alice.username}`, {
			headers,
		});
		expect(ndjson(await byAuthor.text()).map((l) => l.payload)).toEqual([
			"a1",
			"a2",
			"a1-again",
		]);
		const both = await request.get(
			`${url}?author=${alice.username}&question=${q1.slug}`,
			{ headers },
		);
		expect(ndjson(await both.text()).map((l) => l.payload)).toEqual([
			"a1",
			"a1-again",
		]);
	});

	await test.step("a student is refused with 403", async () => {
		const res = await request.get(url, {
			headers: await loginHeaders(request, alice.username),
		});
		expect(res.status()).toBe(403);
	});

	await test.step("an exam that does not exist is 404", async () => {
		const res = await request.get(`${base}/${tag("nope-")}/autosaves`, {
			headers,
		});
		expect(res.status()).toBe(404);
	});

	await test.step("an exam nobody saved answers is an empty 200", async () => {
		const res = await request.get(`${base}/${quiet.slug}/autosaves`, {
			headers,
		});
		expect(res.status()).toBe(200);
		expect(await res.text()).toBe("");
	});
});
