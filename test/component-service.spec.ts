import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { FULL_ACCESS, SYSTEM } from "@/auth/actor";
import { NotAllowed, NotFound, PreconditionFailed } from "@/core/error";
import { isoDate } from "@/core/schemas/base";
import { componentFiles, componentPath } from "@/core/schemas/component";
import { db } from "@/db";
import { prisma } from "@/db/client";
import { setInstalledBuilder } from "@/db/services/component.service";
import {
	chooseServedBuild,
	componentSourceHash,
	type ServedBuildCandidate,
} from "@/services/component-source";

// A random suffix, not an incrementing counter: sibling spec files share the
// worker's database.
function tag(prefix: string): string {
	return `${prefix}${Math.random().toString(36).slice(2, 10)}`;
}

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function makeUser(role: "ADMIN" | "INSTRUCTOR" | "STUDENT") {
	const username = tag(role.toLowerCase());
	return db.user.create(
		{
			email: `${username}@codehood.test`,
			username,
			name: username,
			role,
			password: "x",
			githubId: username,
			schoolId: username,
		},
		FULL_ACCESS,
	);
}

async function makeCourse(instructor: string) {
	const edition = "2026-1";
	if (!(await db.edition.findOne({ slug: edition }, FULL_ACCESS))) {
		await db.edition.create(
			{
				slug: edition,
				name: edition,
				startDate: isoDate.parse("2026-01-01"),
				endDate: isoDate.parse("2030-12-31"),
			},
			FULL_ACCESS,
		);
	}
	const discipline = tag("disc");
	await db.discipline.create(
		{ slug: discipline, name: discipline },
		FULL_ACCESS,
	);
	return db.course.create(
		{
			discipline,
			instructor,
			edition,
			startDate: isoDate.parse("2026-01-01"),
			endDate: isoDate.parse("2026-05-01"),
		},
		FULL_ACCESS,
	);
}

/// A teacher with a course, and a source whose bytes are unique to this call.
async function setup() {
	const teacher = await makeUser("INSTRUCTOR");
	const course = await makeCourse(teacher.username);
	return { teacher, course, opts: { actor: teacher } };
}

function source(extra = "") {
	const manifest = Buffer.from(`{"name":"sorting"}${tag("m")}${extra}`);
	const main = Buffer.from(`module Main exposing (main)${tag("e")}${extra}`);
	return {
		manifest,
		main,
		files: [
			{ path: "component.json", hash: sha(manifest) },
			{ path: "src/Main.elm", hash: sha(main) },
		],
		blobs: { [sha(manifest)]: manifest, [sha(main)]: main },
	};
}

test.afterEach(() => setInstalledBuilder(null));

test("componentPath accepts relative paths of up to 8 plain segments and refuses the rest", () => {
	for (const ok of ["a", "src/Main.elm", "a/b/c/d/e/f/g/h", "_x/a.b-c"]) {
		expect(componentPath.safeParse(ok).success, ok).toBe(true);
	}
	for (const bad of [
		"",
		"/a",
		"a//b",
		"a/",
		"../a",
		"a/../b",
		"./a",
		".hidden",
		"a/b/c/d/e/f/g/h/i",
		"a b",
		`${"x".repeat(201)}`,
	]) {
		expect(componentPath.safeParse(bad).success, bad).toBe(false);
	}
});

test("componentFiles needs component.json at the root, no repeated path and at most 500 files", () => {
	const hash = sha(Buffer.from("x"));
	const manifest = { path: "component.json", hash };
	expect(componentFiles.safeParse([manifest]).success).toBe(true);
	expect(componentFiles.safeParse([{ path: "a.elm", hash }]).success).toBe(
		false,
	);
	expect(
		componentFiles.safeParse([{ path: "sub/component.json", hash }]).success,
	).toBe(false);
	expect(componentFiles.safeParse([manifest, manifest]).success).toBe(false);
	const many = Array.from({ length: 500 }, (_, i) => ({ path: `f${i}`, hash }));
	expect(componentFiles.safeParse([manifest, ...many]).success).toBe(false);
	expect(componentFiles.safeParse([manifest, ...many.slice(1)]).success).toBe(
		true,
	);
});

test("componentSourceHash ignores the order of the files and changes with a path or a hash", () => {
	const a = { path: "a", hash: sha(Buffer.from("1")) };
	const b = { path: "b", hash: sha(Buffer.from("2")) };
	expect(componentSourceHash([a, b])).toBe(componentSourceHash([b, a]));
	expect(componentSourceHash([a, b])).not.toBe(
		componentSourceHash([{ ...a, path: "c" }, b]),
	);
	expect(componentSourceHash([a, b])).not.toBe(
		componentSourceHash([{ ...a, hash: b.hash }, b]),
	);
});

test("chooseServedBuild follows the rule for every state of the current and the served build", () => {
	const states = ["QUEUED", "RUNNING", "OK", "FAILED"] as const;
	const build = (id: number, state: ServedBuildCandidate["state"]) => ({
		id,
		state,
	});
	for (const served of [null, ...states.map((s) => build(1, s))]) {
		expect(chooseServedBuild(build(2, "OK"), served)).toBe(2);
		expect(chooseServedBuild(build(2, "FAILED"), served)).toBeNull();
		for (const current of [null, build(2, "QUEUED"), build(2, "RUNNING")]) {
			expect(chooseServedBuild(current, served)).toBe(
				served?.state === "OK" ? 1 : null,
			);
		}
	}
});

test("create stores the source, queues one build and shows it in the read model", async () => {
	const { course, opts } = await setup();
	setInstalledBuilder("1.0.0");
	const s = source();

	const made = await db.component.create(
		{ course: course.id, slug: "sorting", files: s.files, blobs: s.blobs },
		opts,
	);

	expect(made.slug).toBe("sorting");
	expect(made.files.map((f) => f.path)).toEqual([
		"component.json",
		"src/Main.elm",
	]);
	expect(made.sourceHash).toBe(componentSourceHash(s.files));
	expect(made.build).toMatchObject({
		state: "QUEUED",
		builder: "1.0.0",
		tag: null,
	});
	const row = await prisma.component.findUniqueOrThrow({
		where: { id: made.id },
	});
	expect(row.servedBuildId).toBeNull();
	expect(
		await prisma.attachment.count({
			where: { attachedToType: "COMPONENT", attachedToId: made.id },
		}),
	).toBe(2);
	// The names are never linked beside the bytes.
	expect(existsSync(db.blob.attachmentPath(sha(s.main), "Main.elm"))).toBe(
		false,
	);
	expect(await db.component.findOne({ id: made.id }, opts)).toEqual(made);
	expect(await db.component.findMany({ course: course.id }, opts)).toEqual([
		made,
	]);

	await expect(
		db.component.create(
			{ course: course.id, slug: "sorting", files: s.files },
			opts,
		),
	).rejects.toThrow();
});

test("the bytes of the source are charged to the instructor's quota", async () => {
	const { teacher, course, opts } = await setup();
	const before = await db.attachment.usageBytes(teacher.username, opts);
	const s = source();
	await db.component.create(
		{ course: course.id, slug: "sorting", files: s.files, blobs: s.blobs },
		opts,
	);
	expect(await db.attachment.usageBytes(teacher.username, opts)).toBe(
		before + s.manifest.length + s.main.length,
	);
});

test("a hash with no blob, bytes that do not hash to their name and a source over 20 MB are refused", async () => {
	const { course, opts } = await setup();
	const s = source();
	await expect(
		db.component.create(
			{ course: course.id, slug: "missing", files: s.files },
			opts,
		),
	).rejects.toBeInstanceOf(NotFound);

	await expect(
		db.component.create(
			{
				course: course.id,
				slug: "liar",
				files: s.files,
				blobs: { ...s.blobs, [sha(s.main)]: Buffer.from("other") },
			},
			opts,
		),
	).rejects.toThrow(/do not hash/);

	const big = Buffer.alloc(11 * 1024 * 1024, 1);
	const big2 = Buffer.alloc(10 * 1024 * 1024, 2);
	await expect(
		db.component.create(
			{
				course: course.id,
				slug: "big",
				files: [
					...s.files,
					{ path: "a.bin", hash: sha(big) },
					{ path: "b.bin", hash: sha(big2) },
				],
				blobs: { ...s.blobs, [sha(big)]: big, [sha(big2)]: big2 },
			},
			FULL_ACCESS,
		),
	).rejects.toThrow(/limit/);
});

test("a student and an outsider can neither write nor read the read model", async () => {
	const { teacher, course, opts } = await setup();
	const s = source();
	const made = await db.component.create(
		{ course: course.id, slug: "sorting", files: s.files, blobs: s.blobs },
		opts,
	);
	const student = await makeUser("STUDENT");
	await db.enrollment.create(
		{ course: course.id, username: student.username },
		FULL_ACCESS,
	);
	const outsider = await makeUser("INSTRUCTOR");

	for (const actor of [student, outsider]) {
		const as = { actor };
		await expect(
			db.component.create(
				{ course: course.id, slug: "other", files: s.files },
				as,
			),
		).rejects.toBeInstanceOf(NotAllowed);
		await expect(
			db.component.findOne({ id: made.id }, as),
		).rejects.toBeInstanceOf(NotAllowed);
		await expect(
			db.component.findOne({ course: course.id, slug: "sorting" }, as),
		).rejects.toBeInstanceOf(NotAllowed);
		await expect(
			db.component.findMany({ course: course.id }, as),
		).rejects.toBeInstanceOf(NotAllowed);
		await expect(
			db.component.update({ id: made.id }, { rev: "x" }, as),
		).rejects.toBeInstanceOf(NotAllowed);
		await expect(
			db.component.delete({ id: made.id }, as),
		).rejects.toBeInstanceOf(NotAllowed);
	}
	expect(teacher.username).not.toBe(outsider.username);
});

test("upsert with the same files keeps the version and queues no new build", async () => {
	const { course, opts } = await setup();
	setInstalledBuilder("1.0.0");
	const s = source();
	const input = {
		course: course.id,
		slug: "sorting",
		files: s.files,
		rev: "r1",
	};
	const first = await db.component.upsert({ ...input, blobs: s.blobs }, opts);

	const again = await db.component.upsert(input, opts);

	expect(again).toEqual(first);
	expect(
		await prisma.componentBuild.count({
			where: { sourceHash: first.sourceHash },
		}),
	).toBe(1);
	// The same files in another order are the same source.
	const reordered = await db.component.upsert(
		{ ...input, files: [...s.files].reverse() },
		opts,
	);
	expect(reordered.updatedAt).toEqual(first.updatedAt);
});

test("a new source moves the version, queues its own build and detaches the old files", async () => {
	const { course, opts } = await setup();
	setInstalledBuilder("1.0.0");
	const s = source();
	const first = await db.component.create(
		{ course: course.id, slug: "sorting", files: s.files, blobs: s.blobs },
		opts,
	);
	const next = source("v2");

	const second = await db.component.upsert(
		{
			course: course.id,
			slug: "sorting",
			files: next.files,
			blobs: next.blobs,
		},
		opts,
	);

	expect(second.id).toBe(first.id);
	expect(second.sourceHash).not.toBe(first.sourceHash);
	expect(second.updatedAt.getTime()).toBeGreaterThan(first.updatedAt.getTime());
	expect(second.build?.state).toBe("QUEUED");
	const attached = await prisma.attachment.findMany({
		where: { attachedToType: "COMPONENT", attachedToId: first.id },
	});
	expect(attached.map((a) => a.hash).sort()).toEqual(
		next.files.map((f) => f.hash).sort(),
	);
	expect(
		await prisma.componentBuild.count({
			where: { sourceHash: { in: [first.sourceHash, second.sourceHash] } },
		}),
	).toBe(2);
});

test("two courses with the same source share one build, and the second is served as soon as the first build passed", async () => {
	const a = await setup();
	const b = await setup();
	setInstalledBuilder("1.0.0");
	const s = source();
	const first = await db.component.create(
		{ course: a.course.id, slug: "sorting", files: s.files, blobs: s.blobs },
		a.opts,
	);
	const build = await prisma.componentBuild.findFirstOrThrow({
		where: { sourceHash: first.sourceHash },
	});
	await prisma.componentBuild.update({
		where: { id: build.id },
		data: {
			state: "OK",
			tag: "codehood-u-abc",
			scriptHash: sha(Buffer.from("js")),
		},
	});

	const second = await db.component.create(
		{ course: b.course.id, slug: "sorting", files: s.files },
		b.opts,
	);

	expect(second.sourceHash).toBe(first.sourceHash);
	expect(
		await prisma.componentBuild.count({
			where: { sourceHash: first.sourceHash },
		}),
	).toBe(1);
	expect(
		(await prisma.component.findUniqueOrThrow({ where: { id: second.id } }))
			.servedBuildId,
	).toBe(build.id);
	expect(second.build).toMatchObject({ state: "OK", tag: "codehood-u-abc" });
});

test("a source change keeps serving the old build until the new one passes, and nothing once it fails", async () => {
	const { course, opts } = await setup();
	setInstalledBuilder("1.0.0");
	const s = source();
	const first = await db.component.create(
		{ course: course.id, slug: "sorting", files: s.files, blobs: s.blobs },
		opts,
	);
	const old = await prisma.componentBuild.findFirstOrThrow({
		where: { sourceHash: first.sourceHash },
	});
	await prisma.componentBuild.update({
		where: { id: old.id },
		data: {
			state: "OK",
			tag: "codehood-u-old",
			scriptHash: sha(Buffer.from("old")),
		},
	});
	await db.component.update({ id: first.id }, { rev: "poke" }, opts);

	const next = source("v2");
	await db.component.update(
		{ id: first.id },
		{ files: next.files, blobs: next.blobs },
		opts,
	);
	const served = async () =>
		(await prisma.component.findUniqueOrThrow({ where: { id: first.id } }))
			.servedBuildId;
	expect(await served()).toBe(old.id);

	// The build fails, then the same source is written again.
	await prisma.componentBuild.updateMany({
		where: { sourceHash: componentSourceHash(next.files) },
		data: { state: "FAILED", log: "boom" },
	});
	await db.component.update({ id: first.id }, { files: next.files }, opts);
	expect(await served()).toBeNull();
	expect(
		(await db.component.findOne({ id: first.id }, opts))?.build,
	).toMatchObject({
		state: "FAILED",
		log: "boom",
	});
});

test("without an installed builder nothing is queued and the read model has no build", async () => {
	const { course, opts } = await setup();
	const s = source();
	const made = await db.component.create(
		{ course: course.id, slug: "sorting", files: s.files, blobs: s.blobs },
		opts,
	);
	expect(made.build).toBeNull();
	expect(
		await prisma.componentBuild.count({
			where: { sourceHash: made.sourceHash },
		}),
	).toBe(0);
});

test("a stale expectedUpdatedAt is refused, also when the files did not change", async () => {
	const { course, opts } = await setup();
	const s = source();
	const made = await db.component.create(
		{ course: course.id, slug: "sorting", files: s.files, blobs: s.blobs },
		opts,
	);
	await expect(
		db.component.update(
			{ id: made.id },
			{ files: s.files },
			{ ...opts, expectedUpdatedAt: new Date(0) },
		),
	).rejects.toBeInstanceOf(PreconditionFailed);
	await db.component.update(
		{ id: made.id },
		{ files: s.files },
		{ ...opts, expectedUpdatedAt: made.updatedAt },
	);
});

test("delete releases the source's blobs and can be repeated", async () => {
	const { course, opts } = await setup();
	const s = source();
	const made = await db.component.create(
		{ course: course.id, slug: "sorting", files: s.files, blobs: s.blobs },
		opts,
	);

	await db.component.delete({ id: made.id }, opts);
	await db.component.delete({ id: made.id }, opts);
	await db.component.delete({ course: course.id, slug: "sorting" }, opts);

	expect(await db.component.findOne({ id: made.id }, opts)).toBeNull();
	expect(
		await prisma.attachment.count({
			where: { attachedToType: "COMPONENT", attachedToId: made.id },
		}),
	).toBe(0);
});

test("resolve embeds the served build, tells writers pending and failed and hides them from everyone else", async () => {
	const { course, opts } = await setup();
	setInstalledBuilder("1.0.0");
	const make = async (slug: string) => {
		const s = source(slug);
		return db.component.create(
			{ course: course.id, slug, files: s.files, blobs: s.blobs },
			opts,
		);
	};
	const ready = await make("ready");
	await make("waiting");
	const failed = await make("failed");
	const scriptHash = sha(Buffer.from("js"));
	await prisma.componentBuild.updateMany({
		where: { sourceHash: ready.sourceHash },
		data: { state: "OK", tag: "codehood-u-1", scriptHash },
	});
	await db.component.update({ id: ready.id }, { rev: "again" }, opts);
	await prisma.componentBuild.updateMany({
		where: { sourceHash: failed.sourceHash },
		data: { state: "FAILED" },
	});
	const student = await makeUser("STUDENT");
	await db.enrollment.create(
		{ course: course.id, username: student.username },
		FULL_ACCESS,
	);
	const names = ["ready", "waiting", "failed", "nope"];

	const asTeacher = await db.component.resolve(
		{ course: course.id, names },
		opts,
	);
	const asStudent = await db.component.resolve(
		{ course: course.id, names },
		{ actor: student },
	);

	const embed = {
		kind: "ready",
		tag: "codehood-u-1",
		scriptUrl: `/components/${scriptHash}/component.js`,
		assetBase: `/components/${scriptHash}/assets/`,
	};
	expect([...asTeacher]).toEqual([
		["ready", embed],
		["waiting", { kind: "pending" }],
		["failed", { kind: "failed" }],
		["nope", { kind: "unknown" }],
	]);
	expect([...asStudent]).toEqual([
		["ready", embed],
		["waiting", { kind: "unknown" }],
		["failed", { kind: "unknown" }],
		["nope", { kind: "unknown" }],
	]);

	const outsider = await makeUser("INSTRUCTOR");
	await expect(
		db.component.resolve({ course: course.id, names }, { actor: outsider }),
	).rejects.toBeInstanceOf(NotAllowed);
});

test("the garbage collector takes the builds no component has or serves, and the attachments of gone owners", async () => {
	const { course, opts } = await setup();
	setInstalledBuilder("1.0.0");
	const kept = source("kept");
	const lost = source("lost");
	const keptC = await db.component.create(
		{ course: course.id, slug: "kept", files: kept.files, blobs: kept.blobs },
		opts,
	);
	const lostC = await db.component.create(
		{ course: course.id, slug: "lost", files: lost.files, blobs: lost.blobs },
		opts,
	);
	const lostBuild = await prisma.componentBuild.findFirstOrThrow({
		where: { sourceHash: lostC.sourceHash },
	});
	const keptBuild = await prisma.componentBuild.findFirstOrThrow({
		where: { sourceHash: keptC.sourceHash },
	});
	await db.attachment.create(
		{
			filename: "component.js",
			buffer: Buffer.from(`artifact ${tag("b")}`),
			attachedTo: { type: "COMPONENT_BUILD", id: lostBuild.id as never },
		},
		{ actor: SYSTEM },
	);

	await db.component.delete({ id: lostC.id }, opts);
	await db.blob.collectGarbage(FULL_ACCESS);

	expect(
		await prisma.componentBuild.findUnique({ where: { id: lostBuild.id } }),
	).toBeNull();
	expect(
		await prisma.componentBuild.findUnique({ where: { id: keptBuild.id } }),
	).not.toBeNull();
	expect(
		await prisma.attachment.count({
			where: { attachedToType: "COMPONENT_BUILD", attachedToId: lostBuild.id },
		}),
	).toBe(0);

	// A course deleted behind the service's back leaves attachments, then reaped.
	await prisma.course.delete({ where: { id: course.id } });
	await db.blob.collectGarbage(FULL_ACCESS);
	expect(
		await prisma.attachment.count({
			where: { attachedToType: "COMPONENT", attachedToId: keptC.id },
		}),
	).toBe(0);
	expect(
		await prisma.componentBuild.findUnique({ where: { id: keptBuild.id } }),
	).toBeNull();
});

test("a build's files are attached without an uploader, so no quota is charged for them", async () => {
	const { teacher, course, opts } = await setup();
	setInstalledBuilder("1.0.0");
	const s = source();
	const made = await db.component.create(
		{ course: course.id, slug: "sorting", files: s.files, blobs: s.blobs },
		opts,
	);
	const build = await prisma.componentBuild.findFirstOrThrow({
		where: { sourceHash: made.sourceHash },
	});
	const before = await db.attachment.usageBytes(teacher.username, opts);

	const bytes = Buffer.from(`artifact ${tag("c")}`);
	const stored = await db.attachment.create(
		{
			filename: "component.js",
			buffer: bytes,
			attachedTo: { type: "COMPONENT_BUILD", id: build.id as never },
		},
		{ actor: SYSTEM },
	);

	expect(stored.uploader).toBeNull();
	expect(stored.attachedTo).toEqual({ type: "COMPONENT_BUILD", id: build.id });
	expect(await db.attachment.usageBytes(teacher.username, opts)).toBe(before);
	expect(existsSync(db.blob.attachmentPath(sha(bytes), "component.js"))).toBe(
		false,
	);
});
