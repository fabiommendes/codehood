/**
 * Prepares the compiler's package cache for builds: the CLI seeds a private
 * `ELM_HOME` from a registry, and a sandboxed build has no `~/.elm` to read it
 * from.
 */

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execute } from "./run";
import {
	type BuildTools,
	type ComponentsConfig,
	findExecutable,
} from "./tools";

/// The Elm version the CLI builds with, which names the folder inside `ELM_HOME`.
const ELM_VERSION = "0.19.2";

/// An Elm application with no dependency but `elm/core` and `elm/json`, the smallest project `elm make` accepts.
const PROJECT_ELM_JSON = {
	type: "application",
	"source-directories": ["src"],
	"elm-version": "0.19.1",
	dependencies: {
		direct: { "elm/core": "1.0.5", "elm/json": "1.1.3" },
		indirect: {},
	},
	"test-dependencies": { direct: {}, indirect: {} },
};

/// A module the compiler accepts without a `main`.
const PROJECT_MAIN =
	"module Main exposing (answer)\n\nanswer : Int\nanswer =\n    42\n";

/** Whether the compiler's package cache is ready, and why not when it is not. */
export type ElmHomeStatus = { ok: true } | { ok: false; reason: string };

/// In-flight and finished preparations, by cache folder. A failure is dropped so a later call tries again.
const preparing = new Map<string, Promise<ElmHomeStatus>>();

/// The file the CLI looks for before it seeds a private cache.
function registryFile(elmHome: string): string {
	return path.join(elmHome, ELM_VERSION, "packages", "registry.dat");
}

/// Compiles a tiny project with `ELM_HOME` set to `elmHome`, so the compiler fetches `registry.dat`.
async function seedRegistry(
	elmHome: string,
	elm: string,
	timeoutMs: number,
): Promise<ElmHomeStatus> {
	await mkdir(elmHome, { recursive: true });
	const scratch = await mkdtemp(path.join(os.tmpdir(), "codehood-elm-seed-"));
	try {
		await mkdir(path.join(scratch, "src"));
		await writeFile(
			path.join(scratch, "elm.json"),
			JSON.stringify(PROJECT_ELM_JSON),
		);
		await writeFile(path.join(scratch, "src", "Main.elm"), PROJECT_MAIN);
		const result = await execute(
			[elm, "make", "src/Main.elm", "--output=/dev/null"],
			{
				PATH: [path.dirname(elm), "/usr/local/bin", "/usr/bin", "/bin"].join(
					path.delimiter,
				),
				HOME: scratch,
				TMPDIR: scratch,
				ELM_HOME: elmHome,
			},
			scratch,
			timeoutMs,
		);
		if (existsSync(registryFile(elmHome))) return { ok: true };
		const why = result.timedOut
			? "timed out (is package.elm-lang.org reachable?)"
			: result.log || `elm exited with code ${result.code}`;
		return {
			ok: false,
			reason: `the Elm compiler could not create ${registryFile(elmHome)}: ${why}`,
		};
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
}

/**
 * Makes sure `components.elmHome` holds the package registry, creating it once with the compiler.
 *
 * Runs outside the build sandbox and needs network access the first time.
 * A failure is reported, not thrown, and the next call tries again.
 */
export function ensureElmRegistry(
	config: ComponentsConfig,
	tools: Partial<BuildTools> = {},
): Promise<ElmHomeStatus> {
	const elmHome = path.resolve(config.elmHome);
	if (existsSync(registryFile(elmHome))) return Promise.resolve({ ok: true });
	const running = preparing.get(elmHome);
	if (running) return running;

	const elm = tools.elm ?? findExecutable(config.elm);
	const status: Promise<ElmHomeStatus> = elm
		? seedRegistry(elmHome, elm, config.timeoutMs).catch((error: unknown) => ({
				ok: false as const,
				reason: `the package registry could not be prepared: ${error instanceof Error ? error.message : String(error)}`,
			}))
		: Promise.resolve({
				ok: false as const,
				reason: `the Elm compiler "${config.elm}" was not found`,
			});
	preparing.set(elmHome, status);
	void status.then(() => preparing.delete(elmHome));
	return status;
}
