import {
	cp,
	mkdir,
	mkdtemp,
	readFile,
	rm,
	stat,
	symlink,
	writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { defineConfig } from "@/config";
import {
	artifactContentType,
	type BuildOutcome,
	type BuildTools,
	buildCapabilities,
	builderVersion,
	type ComponentsConfig,
	locateTools,
	runBuild,
} from "@/services/component-build";
import { bwrapArgs, systemLinkArgs } from "@/services/component-build/sandbox";

const FAKE_CLI = path.resolve("test/fixtures/fake-codehood-components");

/// What the machine offers, to skip the tests that need `bwrap` or a cgroup.
const real = locateTools(defineConfig({}).components);
let hasBwrap = false;

test.beforeAll(async () => {
	hasBwrap =
		(await buildCapabilities(defineConfig({}).components)).sandbox === "bwrap";
});

/// A throwaway folder with the fake CLI package, a source folder and an output folder.
interface Box {
	root: string;
	source: string;
	out: string;
	tools: Partial<BuildTools>;
	config: (settings?: Record<string, unknown>) => ComponentsConfig;
}

const roots: string[] = [];

test.afterAll(async () => {
	await Promise.all(
		roots.map((root) => rm(root, { recursive: true, force: true })),
	);
});

/// Prepares a build whose fake CLI follows `script`.
async function box(script: Record<string, unknown>): Promise<Box> {
	const root = await mkdtemp(path.join(os.tmpdir(), "component-build-spec-"));
	roots.push(root);
	await cp(FAKE_CLI, path.join(root, "pkg"), { recursive: true });
	const source = path.join(root, "source");
	await mkdir(source);
	await writeFile(path.join(source, "fake.json"), JSON.stringify(script));
	return {
		root,
		source,
		out: path.join(root, "out"),
		tools: {
			cli: path.join(root, "pkg/bin/codehood-components.js"),
			cliVersion: "9.9.9",
			elm: "/usr/bin/true",
		},
		config: (settings = {}) =>
			defineConfig({
				components: {
					sandbox: false,
					elmHome: path.join(root, "elm-home"),
					...settings,
				},
			}).components,
	};
}

function run(
	b: Box,
	config: ComponentsConfig,
	tools = b.tools,
): Promise<BuildOutcome> {
	return runBuild({ sourceDir: b.source, outDir: b.out }, config, tools);
}

async function probeOf(
	b: Box,
): Promise<{ env: string[]; reads: Record<string, string> }> {
	return JSON.parse(await readFile(path.join(b.out, "probe.json"), "utf8"));
}

/// Waits for `ms` milliseconds.
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test.describe("runBuild", () => {
	test("a build that passes returns the validated index and its output", async () => {
		const b = await box({ log: "compiled 3 modules" });
		const outcome = await run(b, b.config());
		expect(outcome.kind).toBe("ok");
		if (outcome.kind !== "ok") return;
		expect(outcome.index).toMatchObject({
			name: "demo",
			tag: "codehood-u-0123456789ab",
			files: ["component.js", "index.json"],
		});
		expect(outcome.log).toContain("compiled 3 modules");
	});

	test("a build that exits with an error fails and keeps its output", async () => {
		const b = await box({ stderr: "-- TYPE MISMATCH", exit: 3 });
		const outcome = await run(b, b.config());
		expect(outcome).toMatchObject({ kind: "failed" });
		const log = (outcome as { log: string }).log;
		expect(log).toContain("-- TYPE MISMATCH");
		expect(log).toContain("exited with code 3");
	});

	test("output beyond 64 KiB is cut", async () => {
		const b = await box({ flood: 300_000, exit: 1 });
		const outcome = await run(b, b.config());
		expect(outcome.kind).toBe("failed");
		const log = (outcome as { log: string }).log;
		expect(log.length).toBeLessThan(64 * 1024 + 200);
		expect(log).toContain("[output truncated]");
	});

	test.describe("an index.json that is not acceptable fails the build even when the exit code is 0", () => {
		const cases: [string, Record<string, unknown>, RegExp][] = [
			["missing", { noIndex: true }, /no index\.json/],
			["not JSON", { rawIndex: "{nope" }, /not valid JSON/],
			[
				"a name that is not a slug",
				{ index: { name: "Bad Name" } },
				/index\.json is invalid/,
			],
			[
				"a tag outside the custom element form",
				{ index: { tag: "div" } },
				/index\.json is invalid/,
			],
			[
				"a file path that climbs out",
				{ index: { files: ["component.js", "../x"] } },
				/index\.json is invalid/,
			],
			[
				"an asset path that is absolute",
				{ index: { assets: [{ path: "/etc/passwd", bytes: 1 }] } },
				/index\.json is invalid/,
			],
			[
				"no component.js listed",
				{ index: { files: ["index.json"] } },
				/component\.js/,
			],
			[
				"a listed file that does not exist",
				{ index: { files: ["component.js", "ghost.css"] } },
				/ghost\.css.*not a regular file/,
			],
			[
				"a listed file that is a symlink",
				{ linkScriptTo: "/etc/hostname" },
				/component\.js.*not a regular file/,
			],
		];
		for (const [title, script, message] of cases) {
			test(title, async () => {
				const b = await box(script);
				const outcome = await run(b, b.config());
				expect(outcome.kind).toBe("failed");
				expect((outcome as { log: string }).log).toMatch(message);
			});
		}
	});

	test("the child sees only the listed variables, none of the server's", async () => {
		const b = await box({});
		const before = process.env.DATABASE_URL;
		process.env.DATABASE_URL = "file:secret.db";
		try {
			expect((await run(b, b.config())).kind).toBe("ok");
		} finally {
			if (before === undefined) delete process.env.DATABASE_URL;
			else process.env.DATABASE_URL = before;
		}
		expect((await probeOf(b)).env).toEqual(
			["CODEHOOD_ELM_BIN", "ELM_HOME", "HOME", "PATH", "TMPDIR"].sort(),
		);
	});

	test("a build that outlives the timeout fails and its whole process group dies", async () => {
		const b = await box({});
		const heartbeat = path.join(b.out, "heartbeat");
		await writeFile(
			path.join(b.source, "fake.json"),
			JSON.stringify({ sleepMs: 30_000, grandchild: heartbeat }),
		);
		const started = Date.now();
		const outcome = await run(b, b.config({ timeoutMs: 800 }));
		expect(Date.now() - started).toBeLessThan(10_000);
		expect(outcome.kind).toBe("failed");
		expect((outcome as { log: string }).log).toContain(
			"build took longer than 0.8 s",
		);
		// The grandchild appended to the file every 50 ms until the kill.
		expect((await stat(heartbeat)).size).toBeGreaterThan(0);
		await sleep(300);
		const size = (await stat(heartbeat)).size;
		await sleep(400);
		expect((await stat(heartbeat)).size).toBe(size);
	});

	test("a build that is not installed is unavailable", async () => {
		const b = await box({});
		for (const missing of ["cli", "elm"] as const) {
			const outcome = await run(b, b.config(), { ...b.tools, [missing]: null });
			expect(outcome.kind).toBe("unavailable");
		}
		await expect(stat(path.join(b.out, "index.json"))).rejects.toThrow();
	});

	test("with components turned off, a build is unavailable", async () => {
		const b = await box({});
		const outcome = await run(b, b.config({ enabled: false }));
		expect(outcome).toMatchObject({ kind: "unavailable" });
	});

	test("with the sandbox on and no bwrap, a build is unavailable and says what to do", async () => {
		const b = await box({});
		const outcome = await run(b, b.config({ sandbox: true }), {
			...b.tools,
			bwrap: null,
		});
		expect(outcome.kind).toBe("unavailable");
		expect((outcome as { reason: string }).reason).toMatch(
			/bwrap.*components\.sandbox/,
		);
	});

	test("a bwrap that cannot start is unavailable, not a failed build", async () => {
		const b = await box({});
		const outcome = await run(b, b.config({ sandbox: true }), {
			...b.tools,
			bwrap: "/usr/bin/false",
		});
		expect(outcome.kind).toBe("unavailable");
	});

	test("a build that uses more memory than the limit is killed", async () => {
		const caps = await buildCapabilities(
			defineConfig({ components: { memory: "100mb" } }).components,
		);
		test.skip(!caps.memoryLimit, "no cgroup memory limit on this machine");
		const b = await box({ allocMb: 400 });
		const outcome = await run(
			b,
			b.config({ memory: "100mb", timeoutMs: 20_000 }),
			{
				...b.tools,
				systemdRun: real.systemdRun,
			},
		);
		expect(outcome.kind).toBe("failed");
		expect((outcome as { log: string }).log).toMatch(
			/killed by SIGKILL.*memory limit 100mb/,
		);
	});
});

test.describe("runBuild in the sandbox", () => {
	test.beforeEach(() => {
		test.skip(!hasBwrap, "bwrap is not usable on this machine");
	});

	test("a build passes inside bwrap and writes the artifact", async () => {
		const b = await box({});
		const outcome = await run(b, b.config({ sandbox: true }), {
			...b.tools,
			bwrap: real.bwrap,
		});
		expect(outcome.kind).toBe("ok");
		expect((await probeOf(b)).env.filter((name) => name !== "PWD")).toEqual(
			["CODEHOOD_ELM_BIN", "ELM_HOME", "HOME", "PATH", "TMPDIR"].sort(),
		);
	});

	test("the child cannot read a file outside the folders it was given", async () => {
		const b = await box({});
		const secret = path.join(b.root, "secret.txt");
		await writeFile(secret, "do not read");
		const targets = [
			secret,
			path.resolve(".env"),
			path.resolve("package.json"),
		];
		await writeFile(
			path.join(b.source, "fake.json"),
			JSON.stringify({ tryRead: targets }),
		);

		// Without the sandbox the same child reads them: the probe works.
		expect((await run(b, b.config())).kind).toBe("ok");
		expect((await probeOf(b)).reads[secret]).toBe("read");
		expect((await probeOf(b)).reads[path.resolve("package.json")]).toBe("read");

		await rm(b.out, { recursive: true, force: true });
		const outcome = await run(b, b.config({ sandbox: true }), {
			...b.tools,
			bwrap: real.bwrap,
		});
		expect(outcome.kind).toBe("ok");
		const { reads } = await probeOf(b);
		for (const target of targets) expect(reads[target]).toBe("ENOENT");
	});

	test("a timeout in the sandbox stops everything the build started", async () => {
		const b = await box({});
		const heartbeat = path.join(b.out, "heartbeat");
		await writeFile(
			path.join(b.source, "fake.json"),
			JSON.stringify({ sleepMs: 30_000, grandchild: heartbeat }),
		);
		const outcome = await run(b, b.config({ sandbox: true, timeoutMs: 1500 }), {
			...b.tools,
			bwrap: real.bwrap,
		});
		expect(outcome.kind).toBe("failed");
		await sleep(300);
		const size = (await stat(heartbeat)).size;
		await sleep(400);
		expect((await stat(heartbeat)).size).toBe(size);
	});
});

test.describe("bwrapArgs", () => {
	test("exposes only the given folders, shares the network and clears the environment", () => {
		const args = bwrapArgs({
			writable: ["/work/out", "/work/out/inner", "/work/home"],
			readonly: ["/opt/node", "/usr/lib/node", "/opt/cli"],
			cwd: "/work/home",
			env: { HOME: "/work/home" },
		});
		const binds = (flag: string) =>
			args.flatMap((arg, i) => (arg === flag ? [args[i + 1]] : []));
		expect(args).toContain("--unshare-all");
		expect(args).toContain("--share-net");
		expect(args).toContain("--clearenv");
		expect(binds("--bind")).toEqual(["/work/out", "/work/home"]);
		expect(binds("--ro-bind")).toEqual(
			expect.arrayContaining(["/usr", "/opt/node", "/opt/cli"]),
		);
		expect(binds("--ro-bind")).not.toContain("/usr/lib/node");
		expect(args.join(" ")).not.toMatch(/\.env|dev\.db|storage/);
	});
});

test.describe("systemLinkArgs", () => {
	test("recreates each link into /usr where the machine points it", async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), "system-links-"));
		try {
			await mkdir(path.join(root, "sbin"));
			await symlink("usr/bin", path.join(root, "bin"));
			await symlink("usr/lib", path.join(root, "lib"));
			await symlink("usr/lib64", path.join(root, "lib64"));
			expect(systemLinkArgs(root)).toEqual([
				"--symlink",
				"usr/bin",
				"/bin",
				"--ro-bind",
				"/sbin",
				"/sbin",
				"--symlink",
				"usr/lib",
				"/lib",
				"--symlink",
				"usr/lib64",
				"/lib64",
			]);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});
});

test.describe("builderVersion", () => {
	test("is the CLI's version when the CLI and elm are there, and null otherwise", async () => {
		const b = await box({});
		const config = b.config();
		const tools = { ...locateTools(config), ...b.tools } as BuildTools;
		expect(builderVersion(config, tools)).toBe("9.9.9");
		expect(builderVersion(config, { ...tools, cli: null })).toBeNull();
		expect(builderVersion(config, { ...tools, elm: null })).toBeNull();
	});
});

test.describe("artifactContentType", () => {
	test("types the script and the assets of a closed list, and nothing else", () => {
		expect(artifactContentType("component.js")).toBe(
			"text/javascript; charset=utf-8",
		);
		expect(artifactContentType("assets/a.PNG")).toBe("image/png");
		expect(artifactContentType("assets/sub/a.woff2")).toBe("font/woff2");
		expect(artifactContentType("assets/a.svg")).toBe("image/svg+xml");
		for (const path of [
			"assets/a.js",
			"assets/a.mjs",
			"assets/a.html",
			"assets/a.css",
			"assets/noext",
			"sub/component.js",
			"assets/a.constructor",
			"index.json.js",
		]) {
			expect(artifactContentType(path), path).toBeNull();
		}
	});
});
