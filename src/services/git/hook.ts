import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import {
	access,
	chmod,
	mkdir,
	readFile,
	rename,
	rm,
	writeFile,
} from "node:fs/promises";
import path from "node:path";
import { REPOSITORY_ROOT } from "@/config/instance";

/// The shared `pre-receive` hook of team repositories: the rules it enforces,
/// and the files that put it on disk.

/// The messages a refused push shows. `{path}`, `{limit}` and `{room}` are replaced.
export type PushMessages = {
	wrongRef: string;
	/// A push that rewrites `main`: refused here, before git would keep its objects without a ref.
	nonFastForward: string;
	closed: string;
	notEnrolled: string;
	fileTooLarge: string;
	pathDenied: string;
	repositoryFull: string;
	/// A pack larger than the room left, which git refuses before the hook runs.
	pushTooLarge: string;
};

/// What the hook enforces on one push.
export type PushRules = {
	/// The assignment no longer accepts pushes.
	closed: boolean;
	/// The student pushing has an active enrollment.
	enrolled: boolean;
	/// Largest accepted new file, in bytes.
	maxFileBytes: number;
	/// Largest the repository may grow to, in bytes.
	maxRepoBytes: number;
	/// Globs of paths no push may add.
	deny: string[];
	messages: PushMessages;
};

/// The environment variable that carries the JSON of {@link PushRules}.
export const PUSH_RULES_ENV = "CODEHOOD_PUSH_RULES";

/// The Node script with the rules. It imports only `node:` modules.
const HOOK_SCRIPT = String.raw`import { spawnSync } from "node:child_process";
import path from "node:path";

const ZERO = "0".repeat(40);
const GIT = ["-c", "core.quotePath=false"];

function fail(text) {
	process.stderr.write(text + "\n");
	process.exit(1);
}

let rules;
try {
	rules = JSON.parse(process.env.${PUSH_RULES_ENV} ?? "");
} catch {
	fail("push rules are missing");
}
if (!rules || typeof rules !== "object") fail("push rules are missing");

function size(bytes) {
	// Binary units, as the instance configuration reads them ("10mb").
	const MB = 1024 * 1024;
	if (bytes >= MB) return (bytes / MB).toFixed(bytes % MB ? 1 : 0) + " MB";
	if (bytes >= 1024) return (bytes / 1024).toFixed(bytes % 1024 ? 1 : 0) + " kB";
	return bytes + " B";
}

function refuse(key, vars = {}) {
	const template = rules.messages?.[key] ?? "push refused";
	fail(
		template
			.replaceAll("{path}", () => vars.path ?? "")
			.replaceAll("{limit}", () => vars.limit ?? ""),
	);
}

function git(args, input) {
	const result = spawnSync("git", [...GIT, ...args], {
		input,
		maxBuffer: 1 << 30,
	});
	if (result.status !== 0) {
		fail("git " + args[0] + " failed: " + (result.stderr ?? "").toString("utf8"));
	}
	return result.stdout.toString("utf8");
}

if (!rules.enrolled) refuse("notEnrolled");
if (rules.closed) refuse("closed");

let stdin = "";
for await (const chunk of process.stdin) stdin += chunk;
const updates = stdin
	.split("\n")
	.filter(Boolean)
	.map((line) => {
		const [old, next, ref] = line.split(" ");
		return { old, next, ref };
	});

for (const update of updates) {
	if (update.ref !== "refs/heads/main") refuse("wrongRef");
}

// git refuses a rewrite too (receive.denyNonFastForwards), but only after the
// hook, once the pack has left the quarantine: its objects would stay with no ref.
for (const update of updates) {
	if (update.old === ZERO || update.next === ZERO) continue;
	const check = spawnSync("git", [
		...GIT, "merge-base", "--is-ancestor", update.old, update.next,
	]);
	if (check.status === 1) refuse("nonFastForward");
	if (check.status !== 0) {
		fail("git merge-base failed: " + (check.stderr ?? "").toString("utf8"));
	}
}

const tips = updates.map((update) => update.next).filter((sha) => sha !== ZERO);
if (tips.length === 0) process.exit(0);

// Objects that arrive with this push: not reachable from any existing ref.
const fresh = git(["rev-list", "--objects", ...tips, "--not", "--all"])
	.split("\n")
	.filter(Boolean)
	.map((line) => {
		const space = line.indexOf(" ");
		return space < 0
			? { sha: line, path: "" }
			: { sha: line.slice(0, space), path: line.slice(space + 1) };
	});

const named = fresh.filter((object) => object.path);
if (named.length > 0) {
	const checked = git(
		["cat-file", "--batch-check"],
		named.map((object) => object.sha).join("\n") + "\n",
	)
		.split("\n")
		.filter(Boolean);
	named.forEach((object, index) => {
		const [, type, bytes] = checked[index].split(" ");
		if (type === "blob" && Number(bytes) > rules.maxFileBytes) {
			refuse("fileTooLarge", {
				path: object.path,
				limit: size(rules.maxFileBytes),
			});
		}
	});
}

function denied(file) {
	const parts = file.split("/");
	for (let end = 1; end <= parts.length; end++) {
		const prefix = parts.slice(0, end).join("/");
		if (rules.deny.some((glob) => path.matchesGlob(prefix, glob))) return true;
	}
	return false;
}

const commits = git(["rev-list", ...tips, "--not", "--all"]).split("\n").filter(Boolean);
for (const commit of commits) {
	const raw = git([
		"diff-tree", "-r", "-z", "-m", "--root", "--no-renames", "--no-commit-id", "--raw", commit,
	]).split("\0");
	for (let index = 0; index + 1 < raw.length; index += 2) {
		const meta = raw[index];
		const file = raw[index + 1];
		if (meta.endsWith(" D")) continue;
		if (denied(file)) refuse("pathDenied", { path: file });
	}
}
`;

/// Wraps `value` in single quotes for `sh`.
function shellQuote(value: string): string {
	return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** The folder with the shared hooks, which every receive call points git at. */
export function hooksDirectory(): string {
	// Absolute: git resolves a relative `core.hooksPath` against the repository,
	// would find no hook there and accept the push with no rules.
	return path.resolve(REPOSITORY_ROOT, "_hooks");
}

/// Mode of the hook files: git skips a hook that is not executable.
const HOOK_MODE = 0o755;

/// Writes `content` to `target` unless it already holds exactly that, and
/// gives it {@link HOOK_MODE} either way.
async function ensureFile(target: string, content: string): Promise<void> {
	let current: string | null = null;
	try {
		current = await readFile(target, "utf8");
	} catch {
		// Missing or unreadable: write it.
	}
	if (current === content) {
		await chmod(target, HOOK_MODE);
		return;
	}
	const temporary = `${target}.${randomBytes(6).toString("hex")}.tmp`;
	try {
		await writeFile(temporary, content, { mode: HOOK_MODE });
		// `mode` above passes through the umask.
		await chmod(temporary, HOOK_MODE);
		await rename(temporary, target);
	} catch (error) {
		await rm(temporary, { force: true });
		throw error;
	}
}

/** Installs the shared `pre-receive` hook and returns its folder. */
export async function installPreReceiveHook(): Promise<string> {
	const dir = hooksDirectory();
	await mkdir(dir, { recursive: true });
	const script = path.join(dir, "pre-receive.mjs");
	await ensureFile(script, HOOK_SCRIPT);
	await ensureFile(
		path.join(dir, "pre-receive"),
		`#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(script)} "$@"\n`,
	);
	return dir;
}

/// The refusal the probe asks the hook for, to tell a hook that ran from one git would skip.
const PROBE_MESSAGE = "codehood pre-receive probe";

/// Explains how to fix a hook that cannot run.
function hookFailure(file: string, reason: string): Error {
	return new Error(
		`The pre-receive hook ${file} cannot run (${reason}). Every push would be accepted with no rules: keep the repository root on a volume mounted without noexec.`,
	);
}

/**
 * Checks that the hook in `dir` is still executable, as git requires to run it.
 *
 * @throws Error when it is missing or not executable, as on a `noexec` mount.
 */
export async function assertHookExecutable(dir: string): Promise<void> {
	const file = path.join(dir, "pre-receive");
	try {
		await access(file, constants.X_OK);
	} catch (error) {
		throw hookFailure(file, (error as Error).message);
	}
}

/**
 * Runs the hook at `file` on a synthetic push its rules refuse, and checks the refusal came from it.
 *
 * @throws Error when the hook does not run, or exits without the refusal.
 */
export async function probePreReceiveHook(file: string): Promise<void> {
	const rules: PushRules = {
		closed: false,
		enrolled: false,
		maxFileBytes: 0,
		maxRepoBytes: 0,
		deny: [],
		messages: {
			wrongRef: PROBE_MESSAGE,
			nonFastForward: PROBE_MESSAGE,
			closed: PROBE_MESSAGE,
			notEnrolled: PROBE_MESSAGE,
			fileTooLarge: PROBE_MESSAGE,
			pathDenied: PROBE_MESSAGE,
			repositoryFull: PROBE_MESSAGE,
			pushTooLarge: PROBE_MESSAGE,
		},
	};
	const result = await new Promise<{ code: number | null; stderr: string }>(
		(resolve, reject) => {
			const child = spawn(file, [], {
				env: {
					PATH: process.env.PATH,
					[PUSH_RULES_ENV]: JSON.stringify(rules),
				},
				stdio: ["ignore", "ignore", "pipe"],
			});
			const err: Buffer[] = [];
			child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
			child.on("error", (error) => reject(hookFailure(file, error.message)));
			child.on("close", (code) =>
				resolve({ code, stderr: Buffer.concat(err).toString("utf8") }),
			);
		},
	);
	if (result.code !== 1 || !result.stderr.includes(PROBE_MESSAGE)) {
		throw hookFailure(
			file,
			`it exited with ${result.code} and said "${result.stderr.trim()}"`,
		);
	}
}

/**
 * Installs the shared hook and proves it runs.
 *
 * @throws Error when the hook cannot run.
 */
export async function assertPreReceiveHookRuns(): Promise<void> {
	const dir = await installPreReceiveHook();
	await probePreReceiveHook(path.join(dir, "pre-receive"));
}
