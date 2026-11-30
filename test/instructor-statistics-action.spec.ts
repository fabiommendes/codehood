import { buildOpenApiDocument } from "@/api/registry/openapi-document";
import { FULL_ACCESS } from "@/auth/actor";
import { db } from "@/db";
import { persistedCourseFactory } from "@/fixtures/course.factory";
import { persistedEditionFactory } from "@/fixtures/edition.factory";
import { type APIRequestContext, expect, test } from "./fixtures";
import { parseDevalue } from "./helpers/devalue-lite";
import { findRawIdOrHashKeys } from "./helpers/raw-ids";

/**
 * `course.instructorStatistics` is an Astro Action and nothing else: the
 * course's instructor reads the counts of their courses through it, anyone
 * else is refused, and no REST route serves them.
 */

const PASSWORD = "correct-horse-battery-staple";

function tag(prefix: string): string {
	return `${prefix}${Math.random().toString(36).slice(2, 10)}`;
}

async function instructorWithCourse() {
	const username = tag("instructor");
	await db.user.create(
		{
			email: `${username}@codehood.test`,
			username,
			name: username,
			role: "INSTRUCTOR",
			password: PASSWORD,
			githubId: username,
			schoolId: username,
		},
		FULL_ACCESS,
	);
	const edition = await persistedEditionFactory.create();
	const course = await persistedCourseFactory.create({
		instructor: username,
		edition: edition.slug,
	});
	return {
		username,
		course,
		params: {
			discipline: course.discipline.slug,
			course: `${username}_${course.edition.slug}`,
		},
	};
}

async function headersFor(request: APIRequestContext, username: string) {
	const login = await request.post("/api/auth/login", {
		data: { login: username, password: PASSWORD },
	});
	expect(login.ok(), await login.text()).toBe(true);
	const { token } = await login.json();
	return { Authorization: `Bearer ${token}`, Cookie: "" };
}

test("the instructor reads the statistics of their courses, with no raw id", async ({
	request,
}) => {
	const own = await instructorWithCourse();
	const headers = await headersFor(request, own.username);

	for (const data of [{}, { courses: [own.params] }]) {
		const res = await request.post("/_actions/course.instructorStatistics", {
			headers,
			data,
		});
		const text = await res.text();
		expect(res.status(), text).toBe(200);
		const result = parseDevalue(text);
		expect(result).toEqual([
			{
				course: {
					discipline: own.course.discipline.slug,
					instructor: own.username,
					edition: own.course.edition.slug,
				},
				enrolled: 0,
				questionsWithProblems: 0,
				exams: [],
				regrades: [],
			},
		]);
		expect(findRawIdOrHashKeys(result), text).toEqual([]);
	}
});

test("another instructor is refused the statistics of a course they do not teach", async ({
	request,
}) => {
	const own = await instructorWithCourse();
	const other = await instructorWithCourse();
	const res = await request.post("/_actions/course.instructorStatistics", {
		headers: await headersFor(request, other.username),
		data: { courses: [own.params] },
	});
	expect(res.status(), await res.text()).toBe(403);
});

test("no REST route serves the statistics", async ({ request }) => {
	const own = await instructorWithCourse();
	const headers = await headersFor(request, own.username);
	const res = await request.get(
		`/api/course/${own.params.discipline}/${own.params.course}/instructor-statistics`,
		{ headers },
	);
	expect(res.status()).toBe(404);
	expect(JSON.stringify(buildOpenApiDocument())).not.toMatch(/statistics/i);
});
