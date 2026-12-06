/**
 * Finds the programs a build needs: the `codehood-components` CLI, `elm`,
 * `bwrap` and `systemd-run`.
 */

import { spawn } from "node:child_process";
import { accessSync, constants, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { CodehoodConfig } from "@/config";

/** The settings of the `components` block of the instance configuration. */
export type ComponentsConfig = CodehoodConfig["components"];

/** The programs a build runs, as absolute paths; null when not found. */
export interface BuildTools {
	/// The node binary that runs the CLI.
	node: string;
	/// Entry script of `codehood-components`.
	cli: string | null;
	/// Version of the installed `codehood-components` package.
	cliVersion: string | null;
	elm: string | null;
	bwrap: string | null;
	systemdRun: string | null;
}

/** Resolves a program to an absolute path, or null; links stay, since some programs act on the name they are called by. */
export function findExecutable(name: string): string | null {
	const candidates = name.includes("/")
		? [path.resolve(name)]
		: (process.env.PATH ?? "")
				.split(path.delimiter)
				.filter(Boolean)
				.map((dir) => path.join(dir, name));
	for (const candidate of candidates) {
		try {
			accessSync(candidate, constants.X_OK);
			return candidate;
		} catch {}
	}
	return null;
}

/// The installed `codehood-components` package: its entry script and version.
function findCli(): { cli: string; version: string } | null {
	try {
		const require = createRequire(path.join(process.cwd(), "package.json"));
		const manifest = require.resolve("codehood-components/package.json");
		const pkg = JSON.parse(readFileSync(manifest, "utf8")) as {
			version?: string;
			bin?: string | Record<string, string>;
		};
		const bin =
			typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.["codehood-components"];
		if (!bin || !pkg.version) return null;
		return {
			cli: realpathSync(path.resolve(path.dirname(manifest), bin)),
			version: pkg.version,
		};
	} catch {
		return null;
	}
}

/** Locates every program of a build, for the settings in `config`. */
export function locateTools(config: ComponentsConfig): BuildTools {
	const cli = findCli();
	return {
		node: realpathSync(process.execPath),
		cli: cli?.cli ?? null,
		cliVersion: cli?.version ?? null,
		elm: findExecutable(config.elm),
		bwrap: findExecutable("bwrap"),
		systemdRun: findExecutable("systemd-run"),
	};
}

/// Runs a program and tells whether it exited with code 0 in time.
function succeeds(file: string, args: string[]): Promise<boolean> {
	return new Promise((resolve) => {
		const child = spawn(file, args, { stdio: "ignore", timeout: 10_000 });
		child.on("error", () => resolve(false));
		child.on("close", (code) => resolve(code === 0));
	});
}

/// Probes run once per program and arguments: they do not change while the server runs.
const probes = new Map<string, Promise<boolean>>();

function probe(file: string, args: string[]): Promise<boolean> {
	const key = [file, ...args].join("\0");
	let result = probes.get(key);
	if (!result) {
		result = succeeds(file, args);
		probes.set(key, result);
	}
	return result;
}

/// Arguments of a bubblewrap run that does nothing but start.
export const BWRAP_PROBE_ARGS = [
	"--unshare-all",
	"--ro-bind",
	"/usr",
	"/usr",
	"--symlink",
	"usr/bin",
	"/bin",
	"--symlink",
	"usr/lib",
	"/lib",
	"--symlink",
	"usr/lib",
	"/lib64",
	"/usr/bin/true",
];

/** Whether `bwrap` can create the namespaces a build needs on this machine. */
export function bwrapWorks(bwrap: string): Promise<boolean> {
	return probe(bwrap, BWRAP_PROBE_ARGS);
}

/** The arguments that put a command in a cgroup scope limited to `bytes` of memory. */
export function scopeArgs(bytes: number): string[] {
	return [
		"--user",
		"--scope",
		"--quiet",
		"--collect",
		"-p",
		`MemoryMax=${bytes}`,
		"-p",
		"MemorySwapMax=0",
		"--",
	];
}

/** Whether `systemd-run --user` can set a memory limit on this machine. */
export function memoryLimitWorks(
	systemdRun: string,
	bytes: number,
): Promise<boolean> {
	return probe(systemdRun, [...scopeArgs(bytes), "/usr/bin/true"]);
}
