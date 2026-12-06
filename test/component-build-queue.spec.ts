import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { FULL_ACCESS, SYSTEM } from "@/auth/actor";
import { rebuildComponents } from "@/commands/components";
import { defineConfig } from "@/config";
import {
	type ComponentBuildId,
	type ComponentId,
	isoDate,
} from "@/core/schemas/base";
import { db } from "@/db";
import { prisma } from "@/db/client";
import { setInstalledBuilder } from "@/db/services/component.service";
import {
	type BuildLoop,
	makeComponentBuildLoop,
	startComponentBuilds,
} from "@/db/services/component-build-loop";
import {
	type BuildOutcome,
	type BuildTools,
	type ComponentsConfig,
	ensureElmRegistry,
	locateTools,
	runBuild,
} from "@/services/component-build";
import { resetDatabase } from "./stories/helpers";

const FAKE_CLI = path.resolve(
	"test/fixtures/fake-codehood-components/bin/codehood-components.js",
);

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function tag(prefix: string): string {
	return `${prefix}${Math.random().toString(36).slice(2, 10)}`;
}

/// What the loop reported, to read instead of printing.
function recorder() {
	const lines: string[] = [];
	const add = (level: string) => (message: string) => {
		lines.push(`${level}: ${message}`);
	};
	return {
		lines,
		log: { info: add("info"), warn: add("warn"), error: add("error") },
	};
}

const roots: string[] = [];

test.afterAll(async () => {
	await Promise.all(
		roots.map((root) => rm(root, { recursive: true, force: true })),
	);
});

test.beforeEach(async () => {
	await resetDatabase();
	setInstalledBuilder("9.9.9");
});

test.afterEach(() => setInstalledBuilder(null));

/// A build setup: settings with a ready `ELM_HOME`, and the fake CLI as the tools.
async function rig(
	settings: Record<string, unknown> = {},
	{ registry = true }: { registry?: boolean } = {},
) {
	const root = await mkdtemp(path.join(os.tmpdir(), "component-queue-spec-"));
	roots.push(root);
	const elmHome = path.join(root, "elm-home");
	if (registry) {
		await mkdir(path.join(elmHome, "0.19.2", "packages"), { recursive: true });
		await writeFile(
			path.join(elmHome, "0.19.2", "packages", "registry.dat"),
			"",
		);
	}
	const config: ComponentsConfig = defineConfig({
		components: { sandbox: false, elmHome, ...settings },
	}).components;
	const tools: BuildTools = {
		...locateTools(config),
		cli: FAKE_CLI,
		cliVersion: "9.9.9",
		elm: "/usr/bin/true",
		bwrap: null,
		systemdRun: null,
	};
	return { root, elmHome, config, tools };
}

/// A teacher and a course of theirs.
async function teacherWithCourse() {
	const username = tag("teacher");
	const teacher = await db.user.create(
		{
			email: `${username}@codehood.test`,
			username,
			name: username,
			role: "INSTRUCTOR",
			password: "x",
			githubId: username,
			schoolId: username,
		},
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
	const discipline = tag("disc");
	await db.discipline.create(
		{ slug: discipline, name: discipline },
		FULL_ACCESS,
	);
	const course = await db.course.create(
		{
			discipline,
			instructor: username,
			edition: "2026-1",
			startDate: isoDate.parse("2026-01-01"),
			endDate: isoDate.parse("2026-05-01"),
		},
		FULL_ACCESS,
	);
	return { teacher, course, opts: { actor: teacher } };
}

type Setup = Awaited<ReturnType<typeof teacherWithCourse>>;

/// Writes a component whose build the fake CLI shapes with `script`. Its bytes are unique unless `unique` is false.
async function component(
	setup: Setup,
	slug: string,
	script: Record<string, unknown> = {},
	{ unique = true, lock = false } = {},
) {
	const manifest = Buffer.from(
		JSON.stringify({ name: slug, ...(unique && { salt: tag("m") }) }),
	);
	const fake = Buffer.from(JSON.stringify({ name: slug, ...script }));
	const files = [
		{ path: "component.json", hash: sha(manifest) },
		{ path: "fake.json", hash: sha(fake) },
	];
	const blobs = { [sha(manifest)]: manifest, [sha(fake)]: fake };
	if (lock) {
		const lockfile = Buffer.from('{"lockVersion":1,"packages":{}}');
		files.push({ path: "component.lock.json", hash: sha(lockfile) });
		blobs[sha(lockfile)] = lockfile;
	}
	return db.component.create(
		{ course: setup.course.id, slug, files, blobs },
		setup.opts,
	);
}

/// The stored rows of a component and of its build.
async function rows(componentId: ComponentId) {
	const row = await prisma.component.findUniqueOrThrow({
		where: { id: componentId },
	});
	const build = await prisma.componentBuild.findFirst({
		where: { sourceHash: row.sourceHash },
		orderBy: { id: "desc" },
	});
	return { component: row, build };
}

function loopOf(
	r: Awaited<ReturnType<typeof rig>>,
	extra: Partial<Parameters<typeof makeComponentBuildLoop>[0]> = {},
) {
	const { log } = recorder();
	return makeComponentBuildLoop({
		build: db.componentBuild,
		blob: db.blob,
		config: r.config,
		tools: r.tools,
		log,
		pollMs: 20,
		...extra,
	});
}

/// Waits until `check` holds, or fails after `ms`.
async function until(check: () => Promise<boolean>, ms = 15_000) {
	const end = Date.now() + ms;
	while (!(await check())) {
		if (Date.now() > end) throw new Error("timed out waiting for the builds");
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

test("a build that passes stores the artifact as blobs of the build and serves it", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo");
	expect(made.build?.state).toBe("QUEUED");

	expect(await loopOf(r).step()).toBe("built");

	const { component: row, build } = await rows(made.id);
	expect(build?.state).toBe("OK");
	expect(build?.tag).toBe("codehood-u-0123456789ab");
	expect(build?.scriptHash).toBe(sha(Buffer.from("// component\n")));
	expect(build?.finishedAt).not.toBeNull();
	expect(JSON.parse(build?.files ?? "[]")).toEqual([
		{ path: "component.js", hash: build?.scriptHash, bytes: 13 },
	]);
	expect(row.servedBuildId).toBe(build?.id);
	const attached = await prisma.attachment.findMany({
		where: { attachedToType: "COMPONENT_BUILD", attachedToId: build?.id ?? 0 },
	});
	expect(attached.map((a) => a.filename)).toEqual(["component.js"]);
	expect(existsSync(db.blob.blobPath(build?.scriptHash as string))).toBe(true);

	const resolved = await db.component.resolve(
		{ course: setup.course.id, names: ["demo"] },
		setup.opts,
	);
	expect(resolved.get("demo")).toEqual({
		kind: "ready",
		tag: "codehood-u-0123456789ab",
		scriptUrl: `/components/${build?.scriptHash}/component.js`,
		assetBase: `/components/${build?.scriptHash}/assets/`,
	});
});

test("assets of the artifact are stored under their path inside the artifact", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo");
	const run = async (
		job: Parameters<typeof runBuild>[0],
		config: ComponentsConfig,
		tools?: Partial<BuildTools>,
	): Promise<BuildOutcome> => {
		const outcome = await runBuild(job, config, tools);
		if (outcome.kind !== "ok") return outcome;
		await mkdir(path.join(job.outDir, "assets", "img"), { recursive: true });
		await writeFile(path.join(job.outDir, "assets", "img", "a.png"), "png");
		const index = {
			...outcome.index,
			assets: [{ path: "img/a.png", bytes: 3 }],
		};
		await writeFile(path.join(job.outDir, "index.json"), JSON.stringify(index));
		return { ...outcome, index };
	};

	await loopOf(r, { run }).step();

	const { build } = await rows(made.id);
	const files = JSON.parse(build?.files ?? "[]") as { path: string }[];
	expect(files.map((f) => f.path)).toEqual([
		"component.js",
		"assets/img/a.png",
	]);
});

test("a build that fails keeps its log and stops serving what it replaces", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo", {
		exit: 1,
		log: "I cannot find Main",
	});

	await loopOf(r).step();

	const { component: row, build } = await rows(made.id);
	expect(build?.state).toBe("FAILED");
	expect(build?.log).toContain("I cannot find Main");
	expect(build?.scriptHash).toBeNull();
	expect(row.servedBuildId).toBeNull();
	const attached = await prisma.attachment.count({
		where: { attachedToType: "COMPONENT_BUILD" },
	});
	expect(attached).toBe(0);
});

test("a name in index.json that differs from the slug fails the build with that message", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo", { index: { name: "other" } });

	await loopOf(r).step();

	const { build } = await rows(made.id);
	expect(build?.state).toBe("FAILED");
	expect(build?.log).toContain('"other"');
	expect(build?.log).toContain('"demo"');
});

test("an index.json with devPackage true fails the build", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo", { index: { devPackage: true } });

	await loopOf(r).step();

	const { component: row, build } = await rows(made.id);
	expect(build?.state).toBe("FAILED");
	expect(build?.log).toContain("devPackage");
	expect(row.servedBuildId).toBeNull();
	expect(
		await prisma.attachment.count({
			where: { attachedToType: "COMPONENT_BUILD" },
		}),
	).toBe(0);
});

test("a build that runs past the timeout fails and is not served", async () => {
	const r = await rig({ timeoutMs: 400 });
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo", { sleepMs: 10_000 });

	await loopOf(r).step();

	const { build } = await rows(made.id);
	expect(build?.state).toBe("FAILED");
	expect(build?.log).toContain("build took longer than");
});

test("an unavailable builder puts the build back in the queue, stores nothing and pauses the loop", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo");
	const loop = loopOf(r, { tools: { ...r.tools, cli: null } });

	expect(await loop.step()).toBe("built");

	const { component: row, build } = await rows(made.id);
	expect(build?.state).toBe("QUEUED");
	expect(build?.startedAt).toBeNull();
	expect(build?.finishedAt).toBeNull();
	expect(build?.log).toBeNull();
	expect(row.servedBuildId).toBeNull();
	expect(loop.paused).toBe(true);
	expect(await loop.step()).toBe("paused");
	expect(await prisma.attachment.count()).toBe(
		await prisma.attachment.count({ where: { attachedToType: "COMPONENT" } }),
	);
});

test("a registry that cannot be created makes the build unavailable, not failed", async () => {
	const r = await rig({}, { registry: false });
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo");

	// `true` is an `elm` that never writes `registry.dat`.
	await loopOf(r).step();

	const { build } = await rows(made.id);
	expect(build?.state).toBe("QUEUED");
});

test("the lockfile is passed as frozen only when the source has one", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	await component(setup, "locked", {}, { lock: true });
	await component(setup, "free");
	const seen: boolean[] = [];
	const run = async (
		job: Parameters<typeof runBuild>[0],
		config: ComponentsConfig,
		tools?: Partial<BuildTools>,
	) => {
		seen.push(job.frozenLockfile === true);
		return runBuild(job, config, tools);
	};
	const loop = loopOf(r, { run });

	await loop.step();
	await loop.step();

	expect(seen).toEqual([true, false]);
});

test("the source is materialized for the build and the scratch folder is gone after it", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	await component(setup, "demo");
	const seen: string[] = [];
	const run = async (
		job: Parameters<typeof runBuild>[0],
		config: ComponentsConfig,
		tools?: Partial<BuildTools>,
	) => {
		seen.push(job.sourceDir);
		expect(existsSync(path.join(job.sourceDir, "component.json"))).toBe(true);
		expect(existsSync(path.join(job.sourceDir, "fake.json"))).toBe(true);
		return runBuild(job, config, tools);
	};

	await loopOf(r, { run }).step();

	expect(seen).toHaveLength(1);
	expect(existsSync(path.dirname(seen[0] as string))).toBe(false);
});

test("two courses with the same source share one build and both are served", async () => {
	const r = await rig();
	const first = await teacherWithCourse();
	const second = await teacherWithCourse();
	const a = await component(first, "demo", {}, { unique: false });
	const b = await component(second, "demo", {}, { unique: false });
	expect(await prisma.componentBuild.count()).toBe(1);

	const loop = loopOf(r);
	expect(await loop.step()).toBe("built");
	expect(await loop.step()).toBe("empty");

	const [one, two] = [await rows(a.id), await rows(b.id)];
	expect(one.build?.state).toBe("OK");
	expect(one.component.servedBuildId).toBe(one.build?.id);
	expect(two.component.servedBuildId).toBe(one.build?.id);
});

test("builds are taken oldest first", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	const a = await component(setup, "aaa");
	const b = await component(setup, "bbb");
	const order: string[] = [];
	const run = async (
		job: Parameters<typeof runBuild>[0],
		config: ComponentsConfig,
		tools?: Partial<BuildTools>,
	) => {
		order.push(path.join(job.sourceDir, "component.json"));
		return runBuild(job, config, tools);
	};
	const loop = loopOf(r, { run });

	await loop.step();
	expect((await rows(a.id)).build?.state).toBe("OK");
	expect((await rows(b.id)).build?.state).toBe("QUEUED");
	await loop.step();
	expect((await rows(b.id)).build?.state).toBe("OK");
});

test("a component removed while its build runs drops the result", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo");
	const run = async (
		job: Parameters<typeof runBuild>[0],
		config: ComponentsConfig,
		tools?: Partial<BuildTools>,
	) => {
		await db.component.delete({ id: made.id }, setup.opts);
		return runBuild(job, config, tools);
	};

	expect(await loopOf(r, { run }).step()).toBe("built");

	expect(await prisma.componentBuild.count()).toBe(0);
	expect(
		await prisma.attachment.count({
			where: { attachedToType: "COMPONENT_BUILD" },
		}),
	).toBe(0);
});

test("garbage collection that deletes the running build does not break the loop", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo");
	const buildId = (await rows(made.id)).build?.id as ComponentBuildId;
	const run = async (
		job: Parameters<typeof runBuild>[0],
		config: ComponentsConfig,
		tools?: Partial<BuildTools>,
	) => {
		await db.component.delete({ id: made.id }, setup.opts);
		await db.blob.collectGarbage({
			actor: SYSTEM,
			olderThan: new Date(Date.now() + 60_000),
		});
		expect(
			await prisma.componentBuild.findUnique({ where: { id: buildId } }),
		).toBeNull();
		return runBuild(job, config, tools);
	};
	const { lines, log } = recorder();

	expect(await loopOf(r, { run, log }).step()).toBe("built");

	expect(await prisma.componentBuild.count()).toBe(0);
	expect(
		await prisma.attachment.count({
			where: { attachedToType: "COMPONENT_BUILD" },
		}),
	).toBe(0);
	expect(lines.filter((line) => line.startsWith("error"))).toEqual([]);
});

test("garbage collection that deletes the running build also drops a failure", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo", { exit: 1 });
	const run = async (
		job: Parameters<typeof runBuild>[0],
		config: ComponentsConfig,
		tools?: Partial<BuildTools>,
	) => {
		await db.component.delete({ id: made.id }, setup.opts);
		await db.blob.collectGarbage({
			actor: SYSTEM,
			olderThan: new Date(Date.now() + 60_000),
		});
		return runBuild(job, config, tools);
	};

	await loopOf(r, { run }).step();

	expect(await prisma.componentBuild.count()).toBe(0);
});

test("a new builder queues every source, keeps serving the old build until the new one passes, and stops when it fails", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo");
	await loopOf(r).step();
	const first = (await rows(made.id)).build;
	expect(first?.state).toBe("OK");

	setInstalledBuilder("10.0.0");
	expect(await db.componentBuild.ensureCurrent("10.0.0", FULL_ACCESS)).toBe(1);
	expect(await db.componentBuild.ensureCurrent("10.0.0", FULL_ACCESS)).toBe(0);
	const queued = await rows(made.id);
	expect(queued.build?.state).toBe("QUEUED");
	expect(queued.component.servedBuildId).toBe(first?.id);
	const resolvedWhileQueued = await db.component.resolve(
		{ course: setup.course.id, names: ["demo"] },
		setup.opts,
	);
	expect(resolvedWhileQueued.get("demo")?.kind).toBe("ready");

	await loopOf(r).step();
	const second = await rows(made.id);
	expect(second.build?.state).toBe("OK");
	expect(second.build?.builder).toBe("10.0.0");
	expect(second.component.servedBuildId).toBe(second.build?.id);

	setInstalledBuilder("11.0.0");
	await db.componentBuild.ensureCurrent("11.0.0", FULL_ACCESS);
	await loopOf(r, {
		run: async () => ({ kind: "failed", log: "the new compiler objects" }),
	}).step();
	const third = await rows(made.id);
	expect(third.build?.state).toBe("FAILED");
	expect(third.component.servedBuildId).toBeNull();
	const resolved = await db.component.resolve(
		{ course: setup.course.id, names: ["demo"] },
		setup.opts,
	);
	expect(resolved.get("demo")?.kind).toBe("failed");
});

test("ensureCurrent drops builds waiting for another builder", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo");
	expect((await rows(made.id)).build?.builder).toBe("9.9.9");

	setInstalledBuilder("10.0.0");
	await db.componentBuild.ensureCurrent("10.0.0", FULL_ACCESS);

	const builders = await prisma.componentBuild.findMany({
		select: { builder: true },
	});
	expect(builders).toEqual([{ builder: "10.0.0" }]);
	expect(r.config.enabled).toBe(true);
});

test("a build only takes builds of the installed builder", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	await component(setup, "demo");
	setInstalledBuilder("10.0.0");

	expect(await loopOf(r).step()).toBe("empty");

	setInstalledBuilder(null);
	expect(await loopOf(r).step()).toBe("empty");
});

test("starting the server puts running builds back in the queue and builds them", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo");
	const id = (await rows(made.id)).build?.id as ComponentBuildId;
	await prisma.componentBuild.update({
		where: { id },
		data: { state: "RUNNING", startedAt: new Date() },
	});
	setInstalledBuilder(null);
	const { lines, log } = recorder();

	const loop = await startComponentBuilds({
		build: db.componentBuild,
		blob: db.blob,
		config: r.config,
		tools: r.tools,
		log,
		pollMs: 20,
	});
	try {
		await until(async () => (await rows(made.id)).build?.state === "OK");
	} finally {
		await loop?.stop();
	}

	expect(lines.join("\n")).toContain("builder 9.9.9, sandbox off");
	expect(lines.join("\n")).toContain("1 resumed");
	expect((await rows(made.id)).component.servedBuildId).toBe(id);
});

test("starting the server queues a build for each source that lacks one by this builder", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo");
	await loopOf(r).step();
	expect((await rows(made.id)).build?.builder).toBe("9.9.9");
	const newer = { ...r.tools, cliVersion: "9.9.10" };
	const { lines, log } = recorder();

	const loop = await startComponentBuilds({
		build: db.componentBuild,
		blob: db.blob,
		config: r.config,
		tools: newer,
		log,
		pollMs: 20,
	});
	try {
		await until(async () => (await rows(made.id)).build?.builder === "9.9.10");
		await until(async () => (await rows(made.id)).build?.state === "OK");
	} finally {
		await loop?.stop();
	}

	expect(lines.join("\n")).toContain("1 queued");
});

test("starting the server without the CLI is not a failure: pages keep serving what passed and nothing is queued", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo");
	await loopOf(r).step();
	const served = (await rows(made.id)).component.servedBuildId;
	const { lines, log } = recorder();

	const loop = await startComponentBuilds({
		build: db.componentBuild,
		blob: db.blob,
		config: r.config,
		tools: { ...r.tools, cli: null, cliVersion: null },
		log,
	});

	expect(loop).toBeNull();
	expect(lines.filter((line) => line.startsWith("warn"))).toHaveLength(1);
	expect(lines.filter((line) => line.startsWith("error"))).toEqual([]);
	// Edits keep working and queue nothing without a builder.
	const edited = await component(setup, "other");
	expect(edited.build).toBeNull();
	expect((await rows(made.id)).component.servedBuildId).toBe(served);
	const resolved = await db.component.resolve(
		{ course: setup.course.id, names: ["demo", "other"] },
		setup.opts,
	);
	expect(resolved.get("demo")?.kind).toBe("ready");
	expect(resolved.get("other")?.kind).toBe("pending");
});

test("with components.enabled false nothing is queued and builds that passed are still served", async () => {
	const r = await rig({ enabled: false });
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo");
	setInstalledBuilder("9.9.9");
	await loopOf(await rig()).step();
	const served = (await rows(made.id)).component.servedBuildId;
	expect(served).not.toBeNull();
	const { lines, log } = recorder();

	const loop = await startComponentBuilds({
		build: db.componentBuild,
		blob: db.blob,
		config: r.config,
		tools: r.tools,
		log,
	});

	expect(loop).toBeNull();
	expect(lines.join("\n")).toContain("builds are off");
	const next = await component(setup, "next");
	expect(next.build).toBeNull();
	expect(
		await prisma.componentBuild.count({ where: { state: "QUEUED" } }),
	).toBe(0);
	const resolved = await db.component.resolve(
		{ course: setup.course.id, names: ["demo"] },
		setup.opts,
	);
	expect(resolved.get("demo")?.kind).toBe("ready");
});

test("starting the server with an unavailable sandbox queues builds and runs none", async () => {
	const r = await rig({ sandbox: true });
	const setup = await teacherWithCourse();
	const made = await component(setup, "demo");
	const { lines, log } = recorder();

	const loop = await startComponentBuilds({
		build: db.componentBuild,
		blob: db.blob,
		config: r.config,
		tools: { ...r.tools, bwrap: null },
		log,
	});

	expect(loop).toBeNull();
	expect(lines.join("\n")).toContain("sandbox missing");
	expect((await rows(made.id)).build?.state).toBe("QUEUED");
});

test("the loop builds several at once up to its concurrency, and one at a time by default", async () => {
	const overlap = async (concurrency: number) => {
		await resetDatabase();
		setInstalledBuilder("9.9.9");
		const r = await rig({ concurrency });
		const setup = await teacherWithCourse();
		const made = [
			await component(setup, "aaa", { sleepMs: 500 }),
			await component(setup, "bbb", { sleepMs: 500 }),
		];
		const loop = loopOf(r);
		loop.start();
		try {
			await until(async () => {
				const states = await Promise.all(made.map((m) => rows(m.id)));
				return states.every((s) => s.build?.state === "OK");
			});
		} finally {
			await loop.stop();
		}
		const [a, b] = (await Promise.all(made.map((m) => rows(m.id)))).map(
			(s) => s.build,
		);
		const at = (date: Date | null | undefined) => date?.getTime() ?? 0;
		return (
			at(b?.startedAt) < at(a?.finishedAt) &&
			at(a?.startedAt) < at(b?.finishedAt)
		);
	};

	expect(await overlap(1)).toBe(false);
	expect(await overlap(2)).toBe(true);
});

test("an idle loop picks up a build queued later and stops when asked", async () => {
	const r = await rig();
	const setup = await teacherWithCourse();
	const loop: BuildLoop = loopOf(r);
	loop.start();
	try {
		const made = await component(setup, "demo");
		await until(async () => (await rows(made.id)).build?.state === "OK");
	} finally {
		await loop.stop();
	}
	const later = await component(setup, "later");
	await new Promise((resolve) => setTimeout(resolve, 150));
	expect((await rows(later.id)).build?.state).toBe("QUEUED");
});

test("a fake elm creates the registry once, outside any build", async () => {
	const r = await rig({}, { registry: false });
	const elm = path.join(r.root, "elm");
	await writeFile(
		elm,
		'#!/bin/sh\nmkdir -p "$ELM_HOME/0.19.2/packages" && echo seeded > "$ELM_HOME/0.19.2/packages/registry.dat"\necho x >> "$ELM_HOME/calls"\n',
	);
	await chmod(elm, 0o755);

	expect(await ensureElmRegistry(r.config, { elm })).toEqual({ ok: true });
	expect(await ensureElmRegistry(r.config, { elm })).toEqual({ ok: true });

	expect(
		existsSync(path.join(r.elmHome, "0.19.2", "packages", "registry.dat")),
	).toBe(true);
	const calls = await import("node:fs/promises").then((fs) =>
		fs.readFile(path.join(r.elmHome, "calls"), "utf8"),
	);
	expect(calls).toBe("x\n");
});

test("a compiler that cannot create the registry, or is missing, is reported and retried", async () => {
	const r = await rig({}, { registry: false });
	const failing = path.join(r.root, "elm");
	await writeFile(
		failing,
		"#!/bin/sh\necho 'no route to package.elm-lang.org'\nexit 1\n",
	);
	await chmod(failing, 0o755);

	const failed = await ensureElmRegistry(r.config, { elm: failing });
	expect(failed.ok).toBe(false);
	expect(JSON.stringify(failed)).toContain("no route to package.elm-lang.org");

	const missing = await ensureElmRegistry(
		defineConfig({
			components: { elm: "/nonexistent/elm", elmHome: r.elmHome },
		}).components,
		{},
	);
	expect(missing.ok).toBe(false);
	expect(JSON.stringify(missing)).toContain("was not found");

	// The failure is not remembered.
	await writeFile(
		failing,
		'#!/bin/sh\nmkdir -p "$ELM_HOME/0.19.2/packages" && : > "$ELM_HOME/0.19.2/packages/registry.dat"\n',
	);
	expect(await ensureElmRegistry(r.config, { elm: failing })).toEqual({
		ok: true,
	});
});

test("an existing registry is not made again", async () => {
	const r = await rig();
	const result = await ensureElmRegistry(r.config, { elm: "/nonexistent/elm" });
	expect(result).toEqual({ ok: true });
});

test("manage components rebuild queues the failed builds again, by course or all", async () => {
	const r = await rig();
	const first = await teacherWithCourse();
	const second = await teacherWithCourse();
	const a = await component(first, "aaa", { exit: 1 });
	const b = await component(second, "bbb", { exit: 1 });
	const c = await component(second, "ccc");
	const loop = loopOf(r);
	await loop.step();
	await loop.step();
	await loop.step();
	expect((await rows(a.id)).build?.state).toBe("FAILED");
	expect((await rows(b.id)).build?.state).toBe("FAILED");
	expect((await rows(c.id)).build?.state).toBe("OK");
	const course = `${second.course.discipline.slug}/${second.course.instructor.username}_${second.course.edition.slug}`;

	const one = await rebuildComponents({ course }, FULL_ACCESS, {
		config: r.config,
		tools: r.tools,
	});
	expect(one).toEqual({
		output: "queued 1 build(s) again for 9.9.9",
		exitCode: 0,
	});
	expect((await rows(a.id)).build?.state).toBe("FAILED");
	expect((await rows(b.id)).build?.state).toBe("QUEUED");
	expect((await rows(c.id)).build?.state).toBe("OK");

	const all = await rebuildComponents({}, FULL_ACCESS, {
		config: r.config,
		tools: r.tools,
	});
	expect(all.output).toBe("queued 1 build(s) again for 9.9.9");
	expect((await rows(a.id)).build?.state).toBe("QUEUED");

	const again = await rebuildComponents({}, FULL_ACCESS, {
		config: r.config,
		tools: r.tools,
	});
	expect(again.output).toBe("queued 0 build(s) again for 9.9.9");
});

test("manage components rebuild fails without a builder or with a malformed course", async () => {
	const r = await rig();

	const none = await rebuildComponents({}, FULL_ACCESS, {
		config: r.config,
		tools: { ...r.tools, cli: null, cliVersion: null },
	});
	expect(none.exitCode).toBe(1);
	expect(none.output).toContain("not available");

	const disabled = await rebuildComponents({}, FULL_ACCESS, {
		config: defineConfig({ components: { enabled: false } }).components,
		tools: r.tools,
	});
	expect(disabled.exitCode).toBe(1);

	const bad = await rebuildComponents({ course: "nonsense" }, FULL_ACCESS, {
		config: r.config,
		tools: r.tools,
	});
	expect(bad.exitCode).toBe(1);
	expect(bad.output).toContain("is not a course");
});
