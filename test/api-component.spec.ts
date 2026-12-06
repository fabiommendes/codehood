import { createHash } from "node:crypto";
import { FULL_ACCESS } from "@/auth/actor";
import { isoDate } from "@/core/schemas/base";
import { db } from "@/db";
import { type APIRequestContext, expect, test } from "./fixtures";

/**
 * Components are addressed under their course's natural key,
 * `/api/course/<discipline>/<instructor>_<edition>/component[/<slug>]`, so the
 * CLI never needs a numeric id (dev/adr/0011-contrato-de-sync-entre-cli-e-servidor.md).
 */

function tag(prefix: string): string {
	return `${prefix}${Math.random().toString(36).slice(2, 10)}`;
}

const PASSWORD = "correct-horse-battery-staple";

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

async function tokenFor(request: APIRequestContext, username: string) {
	const login = await request.post("/api/auth/login", {
		data: { login: username, password: PASSWORD },
	});
	expect(login.ok()).toBe(true);
	const { token } = await login.json();
	return { Authorization: `Bearer ${token}`, Cookie: "" };
}

/** A fresh course taught by a fresh instructor, and its REST collection URL. */
async function makeCourse() {
	const instructor = await makeUser("INSTRUCTOR");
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
			endDate: isoDate.parse("2026-05-01"),
		},
		FULL_ACCESS,
	);
	const url = `/api/course/${discipline}/${instructor.username}_2026-1/component`;
	return { instructor, course, url };
}

/// The sha-256 of `bytes`, the name its multipart part travels under.
function sha256(bytes: Buffer): string {
	return createHash("sha256").update(bytes).digest("hex");
}

/// A multipart request: the JSON body in `json`, one part per file by hash.
function multipart(body: unknown, ...files: Buffer[]) {
	return {
		json: JSON.stringify(body),
		...Object.fromEntries(
			files.map((bytes) => [
				sha256(bytes),
				{ name: "file", mimeType: "application/octet-stream", buffer: bytes },
			]),
		),
	};
}

/// A source of two files: the manifest and one module.
function source(name: string) {
	const manifest = Buffer.from(`{"name":"${name}"}`);
	const module = Buffer.from(`module Main exposing (main)\n-- ${tag("src")}`);
	return {
		manifest,
		module,
		files: [
			{ path: "component.json", hash: sha256(manifest) },
			{ path: "src/Main.elm", hash: sha256(module) },
		],
	};
}

test("PUT multipart upserts a component by slug with its bytes; GET reads it without ids or the build's files", async ({
	request,
}) => {
	const { instructor, url } = await makeCourse();
	const headers = await tokenFor(request, instructor.username);
	const { manifest, module, files } = source("sorting");

	const missing = await request.post("/api/blob/missing", {
		headers,
		data: { hashes: files.map((f) => f.hash) },
	});
	expect((await missing.json()).missing.sort()).toEqual(
		files.map((f) => f.hash).sort(),
	);

	const put = await request.put(url, {
		headers,
		multipart: multipart(
			{ slug: "sorting", files, rev: "r1" },
			manifest,
			module,
		),
	});
	expect(put.status()).toBe(200);
	const created = await put.json();
	expect(created).toMatchObject({ slug: "sorting", rev: "r1" });
	expect(created).not.toHaveProperty("id");
	expect(created).not.toHaveProperty("courseId");
	expect(created.files).toHaveLength(2);
	expect(created.sourceHash).toEqual(expect.any(String));

	const one = await request.get(`${url}/sorting`, { headers });
	expect(one.status()).toBe(200);
	expect((await one.json()).sourceHash).toBe(created.sourceHash);

	// The bytes are now on the server: a JSON PUT of the same tree needs none.
	const again = await request.put(url, {
		headers,
		data: { slug: "sorting", files, rev: "r2" },
	});
	expect(again.status()).toBe(200);
	expect((await again.json()).sourceHash).toBe(created.sourceHash);

	const list = await request.get(url, { headers });
	expect(
		(await list.json()).items.map((c: { slug: string }) => c.slug),
	).toEqual(["sorting"]);
});

test("a hash with no blob is 404, a bad path or a missing manifest is 400", async ({
	request,
}) => {
	const { instructor, url } = await makeCourse();
	const headers = await tokenFor(request, instructor.username);
	const { manifest, files } = source("lost");

	const absent = await request.put(url, {
		headers,
		data: { slug: "lost", files },
	});
	expect(absent.status()).toBe(404);

	const traversal = await request.put(url, {
		headers,
		multipart: multipart(
			{
				slug: "bad",
				files: [
					{ path: "component.json", hash: sha256(manifest) },
					{ path: "../x.elm", hash: sha256(manifest) },
				],
			},
			manifest,
		),
	});
	expect(traversal.status()).toBe(400);

	const noManifest = await request.put(url, {
		headers,
		multipart: multipart(
			{ slug: "bad", files: [{ path: "a.elm", hash: sha256(manifest) }] },
			manifest,
		),
	});
	expect(noManifest.status()).toBe(400);
});

test("PATCH moves the source and DELETE removes the component, idempotently", async ({
	request,
}) => {
	const { instructor, url } = await makeCourse();
	const headers = await tokenFor(request, instructor.username);
	const first = source("pendulum");
	const second = source("pendulum");
	await request.put(url, {
		headers,
		multipart: multipart(
			{ slug: "pendulum", files: first.files },
			first.manifest,
			first.module,
		),
	});

	const patched = await request.patch(`${url}/pendulum`, {
		headers,
		multipart: multipart(
			{ files: second.files },
			second.manifest,
			second.module,
		),
	});
	expect(patched.status()).toBe(200);
	expect((await patched.json()).files).toEqual(second.files);

	expect((await request.delete(`${url}/pendulum`, { headers })).status()).toBe(
		200,
	);
	expect((await request.get(`${url}/pendulum`, { headers })).status()).toBe(
		404,
	);
	expect((await request.delete(`${url}/pendulum`, { headers })).status()).toBe(
		200,
	);
});

test("a student neither reads nor writes components, and the route needs a key", async ({
	request,
}) => {
	const { instructor, course, url } = await makeCourse();
	const student = await makeUser("STUDENT");
	await db.enrollment.create(
		{ course: course.id, username: student.username },
		FULL_ACCESS,
	);
	const mine = await tokenFor(request, instructor.username);
	const theirs = await tokenFor(request, student.username);
	const { manifest, module, files } = source("hidden");
	await request.put(url, {
		headers: mine,
		multipart: multipart({ slug: "hidden", files }, manifest, module),
	});

	expect((await request.get(url, { headers: theirs })).status()).toBe(403);
	expect(
		(await request.get(`${url}/hidden`, { headers: theirs })).status(),
	).toBe(403);
	const put = await request.put(url, {
		headers: theirs,
		multipart: multipart({ slug: "mine", files }, manifest, module),
	});
	expect(put.status()).toBe(403);
	const anonymous = await request.get(url, { headers: { Cookie: "" } });
	expect(anonymous.status()).toBe(401);
});
