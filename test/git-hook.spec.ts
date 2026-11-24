import { chmod, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
	assertHookExecutable,
	assertPreReceiveHookRuns,
	installPreReceiveHook,
	probePreReceiveHook,
} from "@/services/git/hook";

/// The shared `pre-receive` hook fails closed: it keeps its execute bit, and
/// a hook that git would skip is caught before a push goes through without it.

const executable = async (file: string) =>
	((await stat(file)).mode & 0o111) !== 0;

let scratch: string;

test.beforeAll(async () => {
	scratch = await mkdtemp(path.join(tmpdir(), "codehood-hook-"));
});

test.afterAll(async () => {
	await rm(scratch, { recursive: true, force: true });
	await installPreReceiveHook();
});

test("installing again restores the execute bit of a hook whose content did not change", async () => {
	const hook = path.join(await installPreReceiveHook(), "pre-receive");
	await chmod(hook, 0o644);
	expect(await executable(hook)).toBe(false);

	await installPreReceiveHook();

	expect(await executable(hook)).toBe(true);
});

test("the installed hook passes the probe", async () => {
	await expect(assertPreReceiveHookRuns()).resolves.toBeUndefined();
});

test("a hook without the execute bit fails the probe and the check before a push", async () => {
	const dir = await installPreReceiveHook();
	const hook = path.join(dir, "pre-receive");
	await chmod(hook, 0o644);
	try {
		await expect(probePreReceiveHook(hook)).rejects.toThrow(/noexec/);
		await expect(assertHookExecutable(dir)).rejects.toThrow(/noexec/);
	} finally {
		await chmod(hook, 0o755);
	}
});

test("a hook that runs but applies no rules fails the probe", async () => {
	const hook = path.join(scratch, "pre-receive");
	await writeFile(hook, "#!/bin/sh\nexit 0\n", { mode: 0o755 });

	await expect(probePreReceiveHook(hook)).rejects.toThrow(/exited with 0/);
});
