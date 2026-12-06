import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { defineConfig, env } from "@/config";
import { configPath } from "@/config/path";
import { defaultRunners } from "@/runner/plugins";

/// Prints `expression` over `src/config/instance.ts` from a fresh Node process.
function constantsIn(
	vars: Record<string, string | undefined>,
	expression: string,
): string {
	return execFileSync(
		"node_modules/.bin/tsx",
		[
			"-e",
			`import("@/config/instance").then((m) => console.log(JSON.stringify(${expression})));`,
		],
		{ env: { ...process.env, ...vars }, encoding: "utf8" },
	).trim();
}

test.describe("defineConfig", () => {
	test("an empty configuration takes every default", () => {
		expect(defineConfig({})).toEqual({
			instance: {
				publicUrl: "http://localhost:4321",
				locale: "en",
				timeZone: "America/Sao_Paulo",
				schoolIdPattern: "",
			},
			storage: {
				resourceRoot: "./storage/resources",
				attachmentLinkMode: "symlink",
				quota: { instructor: "1gb", student: "200mb" },
				repositoryRoot: "./storage/repos",
				autosaveRoot: "./storage/autosaves",
				assignment: { maxRepoBytes: "50mb", maxFileBytes: "10mb" },
			},
			runner: { origin: null, languages: defaultRunners() },
			components: {
				enabled: true,
				elm: "elm",
				elmHome: "./storage/elm-home",
				timeoutMs: 120_000,
				memory: "1gb",
				concurrency: 1,
				sandbox: true,
			},
			exam: { autosaveIntervalMs: 30_000 },
		});
	});

	test("the component build settings may come from the environment as text", () => {
		const config = defineConfig({
			components: { timeoutMs: "5000", concurrency: "2" },
		});
		expect(config.components.timeoutMs).toBe(5000);
		expect(config.components.concurrency).toBe(2);
	});

	test("an Elm cache inside the resource root is refused, since the proxy serves that one", () => {
		expect(() =>
			defineConfig({
				storage: { resourceRoot: "./storage/resources" },
				components: { elmHome: "./storage/resources/elm" },
			}),
		).toThrow(/components\.elmHome/);
	});

	test("the autosave interval may come from the environment as text", () => {
		const config = defineConfig({ exam: { autosaveIntervalMs: "500" } });
		expect(config.exam.autosaveIntervalMs).toBe(500);
	});

	test("an autosave interval that is not a positive number is refused", () => {
		expect(() =>
			defineConfig({ exam: { autosaveIntervalMs: "soon" } }),
		).toThrow(/exam\.autosaveIntervalMs/);
		expect(() => defineConfig({ exam: { autosaveIntervalMs: 0 } })).toThrow(
			/exam\.autosaveIntervalMs/,
		);
	});

	test("an autosave root inside the resource root is refused, since the proxy serves that one", () => {
		for (const autosaveRoot of [
			"./storage/resources/autosaves",
			"./storage/resources",
			"./storage/resources/../resources/log",
		]) {
			expect(() =>
				defineConfig({
					storage: { resourceRoot: "./storage/resources", autosaveRoot },
				}),
			).toThrow(/storage\.autosaveRoot/);
		}
	});

	test("an autosave root beside the resource root is accepted, even when the names share a prefix", () => {
		const config = defineConfig({
			storage: {
				resourceRoot: "./storage/resources",
				autosaveRoot: "./storage/resources-log",
			},
		});
		expect(config.storage.autosaveRoot).toBe("./storage/resources-log");
	});

	test("the default languages are Python, JavaScript and TypeScript", () => {
		expect(defineConfig({}).runner.languages.map((p) => p.id)).toEqual([
			"python",
			"javascript",
			"typescript",
		]);
	});

	test("the public URL is reduced to its origin", () => {
		const config = defineConfig({
			instance: { publicUrl: "https://codehood.example/some/path" },
		});
		expect(config.instance.publicUrl).toBe("https://codehood.example");
	});

	test("invalid values fail with the path of each key", () => {
		const invalid = () =>
			defineConfig({
				instance: {
					publicUrl: "ftp://codehood.example",
					timeZone: "Mars/Olympus",
					schoolIdPattern: "[0-9",
				},
				storage: { attachmentLinkMode: "teleport" },
			});
		expect(invalid).toThrow(/instance\.publicUrl/);
		expect(invalid).toThrow(/instance\.timeZone/);
		expect(invalid).toThrow(/instance\.schoolIdPattern/);
		expect(invalid).toThrow(/storage\.attachmentLinkMode/);
	});
});

test.describe("env", () => {
	test("a blank variable counts as unset", () => {
		process.env.CODEHOOD_TEST_BLANK = "  ";
		try {
			expect(env("CODEHOOD_TEST_BLANK")).toBeUndefined();
			expect(env("CODEHOOD_TEST_BLANK", "fallback")).toBe("fallback");
		} finally {
			delete process.env.CODEHOOD_TEST_BLANK;
		}
	});
});

test.describe("configPath", () => {
	test("defaults to codehood.config.ts at the root", () => {
		expect(configPath("/srv/app", {})).toBe("/srv/app/codehood.config.ts");
		expect(configPath("/srv/app", { CODEHOOD_CONFIG: " " })).toBe(
			"/srv/app/codehood.config.ts",
		);
	});

	test("CODEHOOD_CONFIG is relative to the root unless absolute", () => {
		expect(configPath("/srv/app", { CODEHOOD_CONFIG: "deploy/c.ts" })).toBe(
			"/srv/app/deploy/c.ts",
		);
		expect(configPath("/srv/app", { CODEHOOD_CONFIG: "/etc/c.ts" })).toBe(
			"/etc/c.ts",
		);
	});
});

test.describe("the default codehood.config.ts", () => {
	test("ignores the old variables of build-time constants", () => {
		const vars = {
			CODEHOOD_CONFIG: "",
			PUBLIC_URL: "https://codehood.example",
			RUNNER_ORIGIN: "https://runner.example",
		};
		expect(constantsIn(vars, "[m.PUBLIC_URL, m.RUNNER_ORIGIN]")).toBe(
			JSON.stringify(["http://localhost:4321", "http://127.0.0.1:4321"]),
		);
	});

	test("reads the boot-time settings from the environment", () => {
		const vars = {
			CODEHOOD_CONFIG: "",
			RESOURCE_ROOT: "/var/blobs",
			BLOB_QUOTA_STUDENT: "1mb",
			REPOSITORY_ROOT: "/var/repos",
			ASSIGNMENT_MAX_REPO: "2mb",
			ASSIGNMENT_MAX_FILE: "1kb",
		};
		expect(
			constantsIn(
				vars,
				"[m.RESOURCE_ROOT, m.BLOB_QUOTA_BY_ROLE.STUDENT, m.REPOSITORY_ROOT, m.ASSIGNMENT_MAX_REPO_BYTES, m.ASSIGNMENT_MAX_FILE_BYTES]",
			),
		).toBe(
			JSON.stringify([
				"/var/blobs",
				1024 * 1024,
				"/var/repos",
				2 * 1024 * 1024,
				1024,
			]),
		);
	});
});
