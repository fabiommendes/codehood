/**
 * Runs `codehood-components build` over a component source in a child
 * process that is fenced in: minimal environment, optional bubblewrap
 * sandbox, optional cgroup memory limit, and a timeout that kills the whole
 * process group.
 */

import { spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseByteSize } from "@/core/format-bytes";
import { type BuildIndex, readArtifact } from "./artifact";
import { bwrapArgs } from "./sandbox";
import {
	type BuildTools,
	bwrapWorks,
	type ComponentsConfig,
	findExecutable,
	locateTools,
	memoryLimitWorks,
	scopeArgs,
} from "./tools";

/// The most output of a build that is kept, in bytes.
const LOG_LIMIT = 64 * 1024;

/** Where a build reads its source and writes its artifact. */
export interface BuildJob {
	sourceDir: string;
	outDir: string;
	/// Passes `--frozen-lockfile`: the build fails instead of resolving packages anew.
	frozenLockfile?: boolean;
}

/** What a build came to. `unavailable` means it did not run, and may be retried later. */
export type BuildOutcome =
	| { kind: "ok"; index: BuildIndex; log: string }
	| { kind: "failed"; log: string }
	| { kind: "unavailable"; reason: string };

/**
 * The version of the installed `codehood-components`, or null when it or `elm` is missing.
 *
 * The version names a build: a different version builds again.
 */
export function builderVersion(
	config: ComponentsConfig,
	tools: BuildTools = locateTools(config),
): string | null {
	return tools.cli && tools.elm ? tools.cliVersion : null;
}

/** What the server can do about builds, for the log at startup. */
export interface BuildCapabilities {
	/// The builder version, or null when builds cannot run at all.
	version: string | null;
	/// `bwrap`: builds are sandboxed. `off`: the configuration turns it off.
	/// `missing`: wanted but unusable, so builds are unavailable.
	sandbox: "bwrap" | "off" | "missing";
	/// Whether builds have a memory limit.
	memoryLimit: boolean;
}

/** Reports whether builds can run, in which sandbox mode and with which limit. */
export async function buildCapabilities(
	config: ComponentsConfig,
	tools: BuildTools = locateTools(config),
): Promise<BuildCapabilities> {
	const sandbox = !config.sandbox
		? "off"
		: tools.bwrap && (await bwrapWorks(tools.bwrap))
			? "bwrap"
			: "missing";
	return {
		version: builderVersion(config, tools),
		sandbox,
		memoryLimit:
			tools.systemdRun !== null &&
			(await memoryLimitWorks(tools.systemdRun, parseByteSize(config.memory))),
	};
}

/// The root of the package that holds `file`.
function packageRoot(file: string): string {
	let dir = path.dirname(file);
	while (!existsSync(path.join(dir, "package.json"))) {
		const parent = path.dirname(dir);
		if (parent === dir) return path.dirname(file);
		dir = parent;
	}
	return dir;
}

/// The folders of the installed CLI a sandbox must show: the package, its
/// pnpm store when it lives in one, and a `codehood-elm` checkout beside it.
function cliMounts(cli: string): string[] {
	const root = packageRoot(cli);
	const mounts = [root];
	const store = root.indexOf(`${path.sep}node_modules${path.sep}.pnpm`);
	if (store >= 0) {
		mounts.push(
			root.slice(0, store + `${path.sep}node_modules${path.sep}.pnpm`.length),
		);
	}
	const sibling = path.join(path.dirname(root), "codehood-elm");
	if (existsSync(sibling)) mounts.push(sibling);
	return mounts;
}

/// The install prefix of a binary: its folder, or the folder above `bin`.
function prefixOf(binary: string): string {
	const dir = path.dirname(binary);
	return path.basename(dir) === "bin" && path.dirname(dir) !== path.sep
		? path.dirname(dir)
		: dir;
}

/// Kills every process of the group led by `pid`.
function killGroup(pid: number | undefined): void {
	if (pid === undefined) return;
	try {
		process.kill(-pid, "SIGKILL");
	} catch {}
}

/// Formats a duration in milliseconds as seconds, as in "0.3 s".
function seconds(ms: number): string {
	return `${Number((ms / 1000).toFixed(1))} s`;
}

/**
 * Builds the component in `job.sourceDir` into `job.outDir`.
 *
 * The child gets only `PATH`, `HOME`, `TMPDIR`, `ELM_HOME` and
 * `CODEHOOD_ELM_BIN`. With `config.sandbox` it runs in bubblewrap and sees
 * the build folders, the compiler's cache, the system and the CLI package,
 * with network access; without `bwrap` the build is `unavailable`. A
 * timeout kills the whole process group and is a failure of the build.
 *
 * @param tools overrides the programs found on the machine.
 */
export async function runBuild(
	job: BuildJob,
	config: ComponentsConfig,
	tools: Partial<BuildTools> = {},
): Promise<BuildOutcome> {
	const t = { ...locateTools(config), ...tools };
	if (!config.enabled) {
		return { kind: "unavailable", reason: "components.enabled is false" };
	}
	if (!t.cli) {
		return {
			kind: "unavailable",
			reason: "the codehood-components package is not installed",
		};
	}
	if (!t.elm) {
		return {
			kind: "unavailable",
			reason: `the Elm compiler "${config.elm}" was not found`,
		};
	}
	if (config.sandbox && !(t.bwrap && (await bwrapWorks(t.bwrap)))) {
		return {
			kind: "unavailable",
			reason:
				"bubblewrap (bwrap) is not installed or cannot create namespaces; install it, or set components.sandbox to false in development",
		};
	}

	const sourceDir = path.resolve(job.sourceDir);
	const outDir = path.resolve(job.outDir);
	const elmHome = path.resolve(config.elmHome);
	await mkdir(outDir, { recursive: true });
	await mkdir(elmHome, { recursive: true });
	const scratch = await mkdtemp(path.join(os.tmpdir(), "codehood-build-"));
	try {
		const elm = realpathSync(t.elm);
		const tmp = path.join(scratch, "tmp");
		await mkdir(tmp);
		const env = {
			PATH: [path.dirname(t.node), "/usr/local/bin", "/usr/bin", "/bin"].join(
				path.delimiter,
			),
			HOME: scratch,
			TMPDIR: tmp,
			ELM_HOME: elmHome,
			CODEHOOD_ELM_BIN: elm,
		};
		const inner = [
			t.node,
			t.cli,
			"build",
			sourceDir,
			"--out",
			outDir,
			"--elm-home",
			elmHome,
			...(job.frozenLockfile ? ["--frozen-lockfile"] : []),
		];
		let command: string[];
		if (config.sandbox) {
			command = [
				t.bwrap as string,
				...bwrapArgs({
					writable: [sourceDir, outDir, elmHome, scratch],
					readonly: [prefixOf(t.node), path.dirname(elm), ...cliMounts(t.cli)],
					cwd: scratch,
					env,
				}),
				...inner,
			];
		} else {
			const envBin = findExecutable("env") ?? "/usr/bin/env";
			command = [
				envBin,
				"-i",
				...Object.entries(env).map(([k, v]) => `${k}=${v}`),
				...inner,
			];
		}
		const bytes = parseByteSize(config.memory);
		const limited =
			t.systemdRun !== null && (await memoryLimitWorks(t.systemdRun, bytes));
		// systemd-run needs to find the user's bus; the build never sees it.
		const spawnEnv: Record<string, string> = {};
		if (limited && t.systemdRun) {
			command = [t.systemdRun, ...scopeArgs(bytes), ...command];
			for (const name of ["XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"]) {
				const value = process.env[name];
				if (value) spawnEnv[name] = value;
			}
		}
		const result = await execute(command, spawnEnv, scratch, config.timeoutMs);
		const log = result.log;
		if (result.timedOut) {
			return {
				kind: "failed",
				log: `${log}\nbuild took longer than ${seconds(config.timeoutMs)}`.trim(),
			};
		}
		if (result.code !== 0) {
			const how =
				result.code === null
					? `build was killed by ${result.signal}${limited ? ` (memory limit ${config.memory})` : ""}`
					: `build exited with code ${result.code}`;
			return { kind: "failed", log: `${log}\n${how}`.trim() };
		}
		const artifact = await readArtifact(outDir);
		if (!artifact.ok) {
			return { kind: "failed", log: `${log}\n${artifact.reason}`.trim() };
		}
		return { kind: "ok", index: artifact.index, log };
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
}

/// What a finished child left behind.
export interface Execution {
	code: number | null;
	signal: NodeJS.Signals | null;
	timedOut: boolean;
	log: string;
}

/// Runs `command` as the leader of a process group, kills the group on timeout and on exit.
export function execute(
	command: string[],
	env: Record<string, string>,
	cwd: string,
	timeoutMs: number,
): Promise<Execution> {
	return new Promise((resolve) => {
		const [file, ...args] = command as [string, ...string[]];
		const chunks: Buffer[] = [];
		let size = 0;
		let truncated = false;
		const collect = (chunk: Buffer) => {
			if (size >= LOG_LIMIT) {
				truncated = true;
				return;
			}
			const kept = chunk.subarray(0, LOG_LIMIT - size);
			truncated ||= kept.length < chunk.length;
			chunks.push(kept);
			size += kept.length;
		};
		const child = spawn(file, args, {
			cwd,
			env,
			detached: true,
			stdio: ["ignore", "pipe", "pipe"],
		});
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			killGroup(child.pid);
		}, timeoutMs);
		child.stdout.on("data", collect);
		child.stderr.on("data", collect);
		const finish = (code: number | null, signal: NodeJS.Signals | null) => {
			clearTimeout(timer);
			killGroup(child.pid);
			let log = Buffer.concat(chunks).toString("utf8");
			if (truncated) log += "\n[output truncated]";
			resolve({ code, signal, timedOut, log: log.trim() });
		};
		child.on("error", (error) => {
			chunks.push(Buffer.from(`${error.message}\n`));
			finish(127, null);
		});
		child.on("close", finish);
	});
}
