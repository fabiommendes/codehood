import { type ChildProcess, execFile, spawn } from "node:child_process";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough, pipeline, type Readable } from "node:stream";
import { deflateSync } from "node:zlib";
import { REPOSITORY_ROOT } from "@/config/instance";
import { formatBytes } from "@/core/format-bytes";
import {
	assertHookExecutable,
	installPreReceiveHook,
	PUSH_RULES_ENV,
	type PushRules,
} from "./hook";
import { type GitObjectKind, objectHeader, objectSha } from "./objects";
import { discardBody, PackTooLargeNotice, refuseCommands } from "./refusal";

/// Bare repositories of teams on disk, driven by the `git` binary: creation,
/// seeding, reading and the smart HTTP services.

/// Operations that may run at once in this process.
const MAX_OPERATIONS = 4;

/// Longest an operation may run, in milliseconds.
const DEFAULT_TIMEOUT_MS = 60_000;

/// How long a stopped git process has to exit before it is killed, in
/// milliseconds.
const KILL_GRACE_MS = 2_000;

/// Most bytes of a refused push's pack read and dropped so that the client
/// gets the whole refusal. Past it the response ends with the rest unread,
/// and the connection closes under a client still sending: git prints the
/// message, then curl's "RPC failed" and "Everything up-to-date".
///
/// Above the default `storage.assignment.maxRepoBytes` (50 MB), the size the
/// proxy must let a push body reach, so any pack that fits an empty
/// repository of the default size gets the clean answer; and small enough
/// to arrive within the 60 s timeout at about 1 MB/s.
export const MAX_DISCARDED_BYTES = 64 * 1024 * 1024;

/// What a refused caller is told to wait, in seconds.
const RETRY_AFTER_SECONDS = 2;

/// Oldest git this server works with.
const MIN_GIT = { major: 2, minor: 30 };

/** Thrown when the ceiling of simultaneous git operations is reached. */
export class GitBusyError extends Error {
	readonly retryAfterSeconds = RETRY_AFTER_SECONDS;

	constructor() {
		super("Too many git operations in progress");
		this.name = "GitBusyError";
	}
}

/** Emitted by the output stream of an operation that ran out of time. */
export class GitTimeoutError extends Error {
	constructor(timeoutMs: number) {
		super(`Git operation timed out after ${timeoutMs} ms`);
		this.name = "GitTimeoutError";
	}
}

/** Options of a git operation. */
export type GitOperationOptions = { timeoutMs?: number };

/** An object to write into a new repository. */
export type SeedObject = { kind: GitObjectKind; body: Buffer };

/** The objects of a template commit and the sha `main` must point to. */
export type RepositorySeed = {
	head: string;
	objects: AsyncIterable<SeedObject> | Iterable<SeedObject>;
};

//
// Paths and environment
//

/** The folder of the repository of team `teamId`. */
export function bareRepositoryPath(teamId: number): string {
	if (!Number.isSafeInteger(teamId) || teamId <= 0) {
		throw new Error(`Invalid team id: ${String(teamId)}`);
	}
	// Absolute: git resolves a relative path against its own working directory.
	return path.resolve(REPOSITORY_ROOT, `${teamId}.git`);
}

/// The environment of every git process: nothing of the user's or system's
/// configuration, and no inherited `GIT_*` variables.
function gitEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
	return {
		PATH: process.env.PATH,
		LC_ALL: "C",
		GIT_CONFIG_NOSYSTEM: "1",
		GIT_CONFIG_GLOBAL: "/dev/null",
		GIT_TERMINAL_PROMPT: "0",
		...extra,
	};
}

type GitOutput = { code: number; stdout: Buffer; stderr: string };

/// Runs git with an argument list and waits for it to finish.
function runGit(
	args: string[],
	options: { input?: Buffer; cwd?: string } = {},
): Promise<GitOutput> {
	return new Promise((resolve, reject) => {
		const child = spawn("git", args, {
			env: gitEnv(),
			cwd: options.cwd,
			stdio: ["pipe", "pipe", "pipe"],
		});
		const out: Buffer[] = [];
		const err: Buffer[] = [];
		child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
		child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
		child.stdin.on("error", () => {});
		child.stdin.end(options.input);
		child.on("error", reject);
		child.on("close", (code) =>
			resolve({
				code: code ?? -1,
				stdout: Buffer.concat(out),
				stderr: Buffer.concat(err).toString("utf8"),
			}),
		);
	});
}

/// Like {@link runGit}, but throws when git exits non-zero.
async function mustGit(
	args: string[],
	options: { input?: Buffer; cwd?: string } = {},
): Promise<Buffer> {
	const result = await runGit(args, options);
	if (result.code !== 0) {
		throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`);
	}
	return result.stdout;
}

//
// Lifecycle
//

/**
 * Creates the bare repository of a team, optionally seeded with a commit.
 *
 * @throws Error when the team already has a repository or the seed is incomplete.
 */
export async function createBareRepository(
	teamId: number,
	seed?: RepositorySeed,
): Promise<void> {
	const dir = bareRepositoryPath(teamId);
	await mkdir(REPOSITORY_ROOT, { recursive: true });
	// Fails with EEXIST when the repository is already there, and leaves it alone.
	await mkdir(dir);
	try {
		await mustGit([
			"init",
			"--bare",
			"--quiet",
			"--template=",
			"--object-format=sha1",
			"--initial-branch=main",
			dir,
		]);
		const settings: [string, string][] = [
			["receive.fsckObjects", "true"],
			["receive.denyNonFastForwards", "true"],
			["receive.denyDeletes", "true"],
			["receive.autogc", "false"],
			["pack.threads", "1"],
		];
		for (const [key, value] of settings) {
			await mustGit(["config", key, value], { cwd: dir });
		}
		if (seed) await seedRepository(dir, seed);
	} catch (error) {
		await rm(dir, { recursive: true, force: true });
		throw error;
	}
}

/// Writes the seed objects, checks `head` is complete and points `main` at it.
async function seedRepository(
	dir: string,
	seed: RepositorySeed,
): Promise<void> {
	// Loose objects written directly: a process per object would take seconds
	// on a template with thousands of files.
	for await (const { kind, body } of seed.objects) {
		const sha = objectSha(kind, body);
		const folder = path.join(dir, "objects", sha.slice(0, 2));
		await mkdir(folder, { recursive: true });
		await writeFile(
			path.join(folder, sha.slice(2)),
			deflateSync(Buffer.concat([objectHeader(kind, body.length), body])),
		);
	}
	await mustGit(["rev-list", "--objects", seed.head], { cwd: dir });
	await mustGit(["fsck", "--no-dangling"], { cwd: dir });
	await mustGit(["update-ref", "refs/heads/main", seed.head], { cwd: dir });
}

/** Deletes the repository of a team, if it exists. */
export async function removeBareRepository(teamId: number): Promise<void> {
	await rm(bareRepositoryPath(teamId), { recursive: true, force: true });
}

//
// Reading
//

/** The sha `main` points to, or null when it does not exist yet. */
export async function readMain(teamId: number): Promise<string | null> {
	const result = await runGit([
		"--git-dir",
		bareRepositoryPath(teamId),
		"rev-parse",
		"--verify",
		"--quiet",
		"refs/heads/main",
	]);
	if (result.code === 1) return null;
	if (result.code !== 0)
		throw new Error(`git rev-parse failed: ${result.stderr}`);
	return result.stdout.toString("utf8").trim();
}

/**
 * Lists every file path of the tree at `revision`, raw and without a checkout.
 *
 * @throws Error when the revision does not exist.
 */
export async function listPaths(
	teamId: number,
	revision: string,
): Promise<string[]> {
	if (!revision || revision.startsWith("-")) {
		throw new Error(`Invalid revision: ${revision}`);
	}
	const out = await mustGit([
		"--git-dir",
		bareRepositoryPath(teamId),
		"ls-tree",
		"-r",
		"-z",
		"--name-only",
		revision,
	]);
	return out.toString("utf8").split("\0").filter(Boolean);
}

/**
 * The subject line of each commit in `shas`, by sha, read without a checkout.
 *
 * A sha the repository lacks is left out of the result.
 */
export async function commitSubjects(
	teamId: number,
	shas: readonly string[],
): Promise<Map<string, string>> {
	const subjects = new Map<string, string>();
	const wanted = [...new Set(shas)].filter((sha) => /^[0-9a-f]{40}$/.test(sha));
	await Promise.all(
		wanted.map(async (sha) => {
			const result = await runGit([
				"--git-dir",
				bareRepositoryPath(teamId),
				"log",
				"--no-walk",
				"--format=%s",
				sha,
				"--",
			]);
			if (result.code === 0) {
				subjects.set(sha, result.stdout.toString("utf8").split("\n")[0] ?? "");
			}
		}),
	);
	return subjects;
}

/** The total size in bytes of every file of the repository of a team. */
export async function repositoryBytes(teamId: number): Promise<number> {
	return directoryBytes(bareRepositoryPath(teamId));
}

async function directoryBytes(dir: string): Promise<number> {
	let total = 0;
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) total += await directoryBytes(full);
		else if (entry.isFile()) total += (await stat(full)).size;
	}
	return total;
}

//
// Git version
//

/** Reads major and minor from the output of `git --version`, or null. */
export function parseGitVersion(
	text: string,
): { major: number; minor: number } | null {
	const match = /git version (\d+)\.(\d+)/.exec(text);
	if (!match) return null;
	return { major: Number(match[1]), minor: Number(match[2]) };
}

/**
 * Checks that the git binary exists and is 2.30 or newer.
 *
 * @throws Error when git is missing, unreadable or too old.
 */
export async function assertGitVersion(binary = "git"): Promise<void> {
	const text = await new Promise<string>((resolve, reject) => {
		execFile(binary, ["--version"], { env: gitEnv() }, (error, stdout) => {
			if (error) {
				reject(
					new Error(
						`The git binary (${binary}) is not available: ${error.message}`,
					),
				);
			} else resolve(stdout);
		});
	});
	const version = parseGitVersion(text);
	if (!version)
		throw new Error(`Cannot read the git version from "${text.trim()}"`);
	const old =
		version.major < MIN_GIT.major ||
		(version.major === MIN_GIT.major && version.minor < MIN_GIT.minor);
	if (old) {
		throw new Error(
			`git ${MIN_GIT.major}.${MIN_GIT.minor} or newer is required, found ${version.major}.${version.minor}`,
		);
	}
}

//
// Ceilings
//

let running = 0;
const runningKeys = new Set<string>();

/// Takes a slot for `key` and returns the function that frees it.
function acquire(key: string): () => void {
	if (running >= MAX_OPERATIONS || runningKeys.has(key)) {
		throw new GitBusyError();
	}
	running++;
	runningKeys.add(key);
	let freed = false;
	return () => {
		if (freed) return;
		freed = true;
		running--;
		runningKeys.delete(key);
	};
}

/// Repositories with a push in progress, by team id.
///
/// In memory: the server is a single process over SQLite, so nothing outside
/// this process pushes to these folders. A second process would need a lock
/// on disk.
const pushing = new Set<number>();

/// Takes the push lock of a repository and returns the function that frees it.
function lockPush(teamId: number): () => void {
	if (pushing.has(teamId)) throw new GitBusyError();
	pushing.add(teamId);
	let freed = false;
	return () => {
		if (freed) return;
		freed = true;
		pushing.delete(teamId);
	};
}

/** Whether a push to the repository of a team is in progress in this process. */
export function pushInProgress(teamId: number): boolean {
	return pushing.has(teamId);
}

//
// Quarantine
//

/// The prefix of the folders where `receive-pack` keeps the objects of a
/// push until its hook accepts it.
const QUARANTINE_PREFIX = "tmp_objdir-incoming-";

/**
 * Deletes every quarantine folder of a repository and returns how many there were.
 *
 * Only safe under the push lock: with no push running, each one is the
 * leftover of a `receive-pack` that was killed before it could remove it.
 */
export async function removeQuarantines(teamId: number): Promise<number> {
	const objects = path.join(bareRepositoryPath(teamId), "objects");
	let names: string[];
	try {
		names = await readdir(objects);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
		throw error;
	}
	const leftovers = names.filter((name) => name.startsWith(QUARANTINE_PREFIX));
	await Promise.all(
		leftovers.map((name) =>
			rm(path.join(objects, name), { recursive: true, force: true }),
		),
	);
	return leftovers.length;
}

//
// Smart HTTP
//

/// A git process to run.
type Spec = { args: string[]; env: NodeJS.ProcessEnv };

/// An answer given without git, from the request body; after it, at most
/// `discard` more bytes of the body are read and dropped.
type Reply = {
	reply: (input: Readable | undefined) => Promise<Buffer>;
	discard?: number;
};

/// Sends `signal` to the process group of `proc`, or to the process alone.
function signalGroup(proc: ChildProcess, signal: NodeJS.Signals): void {
	if (!proc.pid) return;
	try {
		process.kill(-proc.pid, signal);
	} catch {
		try {
			proc.kill(signal);
		} catch {
			// Already gone.
		}
	}
}

/// Ends the process group of `proc` (git, its children and the hook): SIGTERM
/// first, so each can exit on its own, then SIGKILL for whatever outlives the
/// grace. Neither makes `receive-pack` remove its quarantine (git 2.56), so
/// the caller does.
function stop(proc: ChildProcess): void {
	if (proc.exitCode !== null || proc.signalCode !== null) return;
	signalGroup(proc, "SIGTERM");
	const grace = setTimeout(() => signalGroup(proc, "SIGKILL"), KILL_GRACE_MS);
	proc.once("close", () => clearTimeout(grace));
}

/// Runs one stateless git service under the ceilings and the timeout.
///
/// The slot is freed on the first of: the process closing, the output stream
/// closing (normal end, error or destroyed by the consumer) and the timeout.
/// `settle`, when given, runs once the work is over and the process is gone,
/// whatever the outcome, and before the output ends.
function operate(
	key: string,
	timeoutMs: number,
	prepare: () => Promise<Spec | Reply>,
	input?: Readable,
	settle?: () => Promise<void>,
): Readable {
	const release = acquire(key);
	const out = new PassThrough();
	let child: ChildProcess | undefined;
	let replying = false;
	let bytes = 0;

	const timer = setTimeout(() => {
		out.destroy(new GitTimeoutError(timeoutMs));
		release();
	}, timeoutMs);
	const finish = () => {
		clearTimeout(timer);
		release();
	};
	out.once("close", () => {
		if (child) {
			// Drained, so the process can close once it is stopped.
			child.stdout?.unpipe(out);
			child.stdout?.resume();
			stop(child);
		}
		// A reply still reading the body would wait for it forever.
		if (replying) input?.destroy();
		finish();
	});
	// A failing request body fails the response; without a listener the
	// error would be thrown at the process.
	input?.on("error", (error) => out.destroy(error));

	/// Spawns git and resolves once it is gone.
	const run = (spec: Spec) =>
		new Promise<void>((resolve) => {
			const proc = spawn("git", spec.args, {
				env: spec.env,
				detached: true,
				stdio: [input ? "pipe" : "ignore", "pipe", "pipe"],
			});
			child = proc;
			const stderr: Buffer[] = [];
			proc.stderr?.on("data", (chunk: Buffer) => {
				stderr.push(chunk);
				if (stderr.length > 64) stderr.shift();
			});
			proc.stdout?.on("data", (chunk: Buffer) => {
				bytes += chunk.length;
			});
			proc.stdout?.pipe(out, { end: false });
			proc.once("error", (error) => {
				out.destroy(error);
				// Never started: no close will come.
				if (proc.pid === undefined) resolve();
			});
			proc.once("close", (code) => {
				// A refusal travels in the body, so only an empty failure is an error.
				if (!out.destroyed && code !== 0 && bytes === 0) {
					out.destroy(
						new Error(
							`git exited with ${code}: ${Buffer.concat(stderr).toString("utf8").trim()}`,
						),
					);
				}
				resolve();
			});
			if (input && proc.stdin) {
				const stdin = proc.stdin;
				stdin.on("error", () => {});
				input.pipe(stdin);
				const closeStdin = () => {
					if (!input.readableEnded) stdin.end();
				};
				if (input.destroyed) closeStdin();
				else input.once("close", closeStdin);
			}
		});

	void (async () => {
		try {
			const plan = await prepare();
			if (out.destroyed) return;
			if ("reply" in plan) {
				replying = true;
				const answer = await plan.reply(input);
				if (!out.destroyed) out.write(answer);
				// The client reads the answer only once it has sent the whole body:
				// ending the response with the body still arriving resets the
				// connection, and the report is lost.
				if (input && plan.discard !== undefined && !out.destroyed) {
					await discardBody(input, plan.discard);
				}
				replying = false;
			} else {
				await run(plan);
			}
		} catch (error) {
			out.destroy(error as Error);
		} finally {
			finish();
			if (settle) {
				await settle().catch((error) =>
					console.error("git operation could not settle:", error),
				);
			}
			if (!out.destroyed) out.end();
		}
	})();
	return out;
}

/// Reads a whole stream into a buffer.
async function collect(stream: Readable): Promise<Buffer> {
	const chunks: Buffer[] = [];
	for await (const chunk of stream) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks);
}

/** The ref advertisement of a smart HTTP `info/refs` response. */
export async function advertiseRefs(
	teamId: number,
	service: "git-upload-pack" | "git-receive-pack",
	key: string,
	options: GitOperationOptions = {},
): Promise<Buffer> {
	const dir = bareRepositoryPath(teamId);
	const output = operate(
		key,
		options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
		async () => ({
			args: [service.slice(4), "--stateless-rpc", "--advertise-refs", dir],
			env: gitEnv(),
		}),
	);
	const body = await collect(output);
	const line = `# service=${service}\n`;
	const length = (line.length + 4).toString(16).padStart(4, "0");
	return Buffer.concat([Buffer.from(`${length}${line}0000`), body]);
}

/**
 * Serves a fetch or clone request: `input` is the request body, the result the response.
 *
 * @throws GitBusyError when the ceilings are reached.
 */
export function uploadPack(
	teamId: number,
	input: Readable,
	key: string,
	options: GitOperationOptions = {},
): Readable {
	const dir = bareRepositoryPath(teamId);
	return operate(
		key,
		options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
		async () => ({
			args: ["upload-pack", "--stateless-rpc", dir],
			env: gitEnv(),
		}),
		input,
	);
}

/** Options of a push. */
export type PushOptions = GitOperationOptions & {
	/// Runs under the push lock before git starts, as soon as the quarantine is clean.
	beforePush?: () => Promise<void>;
	/// Runs under the push lock once git is gone, whatever the outcome, and
	/// before the response ends.
	afterPush?: () => Promise<void>;
	/// Most bytes of a refused pack to read and drop; {@link MAX_DISCARDED_BYTES} by default.
	maxDiscardedBytes?: number;
};

/**
 * Receives a push under `rules`: `input` is the request body, the result the response.
 *
 * One push per repository runs at a time, from `beforePush` until `afterPush`
 * has run. A push the rules refuse before any object matters (not enrolled,
 * closed, or no room left) is answered here, from the commands at the start
 * of the body, and its pack is read only to be dropped, up to
 * {@link MAX_DISCARDED_BYTES}; past that the response ends with the rest
 * unread. A pack larger than the room left is refused by git itself
 * (`receive.maxInputSize`), and the student also gets the `pushTooLarge`
 * message of the rules.
 *
 * @throws GitBusyError when the ceilings are reached or the repository is taking another push.
 */
export function receivePack(
	teamId: number,
	input: Readable,
	key: string,
	rules: PushRules,
	options: PushOptions = {},
): Readable {
	const dir = bareRepositoryPath(teamId);
	const unlock = lockPush(teamId);
	let began = false;
	let tooLarge: string | null = null;
	const settle = async () => {
		try {
			// A push killed by the timeout or a client that went away leaves
			// its quarantine behind.
			await removeQuarantines(teamId);
			if (began) await options.afterPush?.();
		} finally {
			unlock();
		}
	};
	try {
		const output = operate(
			key,
			options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
			async () => {
				await removeQuarantines(teamId);
				began = true;
				await options.beforePush?.();
				const room = rules.maxRepoBytes - (await repositoryBytes(teamId));
				const refusal = earlyRefusal(rules, room);
				if (refusal) {
					const message = rules.messages[refusal];
					return {
						reply: (body) => refuseCommands(body, message),
						discard: options.maxDiscardedBytes ?? MAX_DISCARDED_BYTES,
					};
				}
				tooLarge = rules.messages.pushTooLarge
					.replaceAll("{room}", () => formatBytes(room))
					.replaceAll("{limit}", () => formatBytes(rules.maxRepoBytes));
				const hooks = await installPreReceiveHook();
				// The mount or the mode may have changed since boot; git would only warn.
				await assertHookExecutable(hooks);
				return {
					args: [
						"-c",
						`core.hooksPath=${hooks}`,
						"-c",
						`receive.maxInputSize=${room}`,
						"receive-pack",
						"--stateless-rpc",
						dir,
					],
					env: gitEnv({ [PUSH_RULES_ENV]: JSON.stringify(rules) }),
				};
			},
			input,
			settle,
		);
		// Destroying either end destroys the other, so the route's abort still
		// stops git, and a timeout still fails the response.
		return pipeline(output, new PackTooLargeNotice(() => tooLarge), () => {});
	} catch (error) {
		unlock();
		throw error;
	}
}

/// The refusal that does not depend on what the push carries, in the order
/// the hook checks them, or null.
function earlyRefusal(
	rules: PushRules,
	room: number,
): "notEnrolled" | "closed" | "repositoryFull" | null {
	if (!rules.enrolled) return "notEnrolled";
	if (rules.closed) return "closed";
	// Also what keeps `receive.maxInputSize` positive: zero would turn the check off.
	if (room <= 0) return "repositoryFull";
	return null;
}
