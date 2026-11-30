/**
 * The memory-backed database directories test runs leave in `/dev/shm`.
 *
 * `test/env.ts` keeps each run's databases in
 * `/dev/shm/codehood-test-<hash>`, the hash taken from the run's
 * `<checkout>/test/.tmp/<port>`, and `test/run.ts` removes it when the run
 * ends. A run that is killed (a mutant that times out, a cancelled job) leaves
 * it behind, and every Stryker sandbox is a checkout of its own, so mutation
 * runs leave many. This module finds them again from the checkout path.
 *
 * Run as a script, it removes the directories of checkouts that no longer
 * exist: `node scripts/mutation/test-dirs.mjs [--dry-run]`.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SHM = "/dev/shm";
const PREFIX = "codehood-test-";
/// The lock files `test/run.ts` holds while a run uses a port.
const LOCK_DIR = path.join(SHM, "codehood-test-ports");
/// `DEFAULT_TEST_PORT` of `test/default-port.ts` and the 200 ports `test/run.ts` scans from it.
const FIRST_PORT = 4322;
const PORTS = 200;

/** The directory `test/env.ts` derives for a run of `checkout` on `port`. */
export function testDbDir(checkout, port) {
	const tmp = path.resolve(checkout, "test", ".tmp", String(port));
	const hash = createHash("sha1").update(tmp).digest("hex").slice(0, 12);
	return path.join(SHM, `${PREFIX}${hash}`);
}

/// Whether a live process holds the lock of `port`, whichever checkout it runs in.
function portInUse(port) {
	try {
		const pid = Number(
			readFileSync(path.join(LOCK_DIR, `${port}.lock`), "utf8"),
		);
		if (!Number.isInteger(pid)) return false;
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error?.code === "EPERM";
	}
}

/**
 * Removes the directories runs of `checkout` left, except those of ports a
 * live run holds: that run may be one of this checkout's.
 *
 * @returns The directories removed.
 */
export function removeTestDbDirs(checkout) {
	if (!existsSync(SHM)) return [];
	const removed = [];
	for (let port = FIRST_PORT; port < FIRST_PORT + PORTS; port++) {
		const dir = testDbDir(checkout, port);
		if (!existsSync(dir) || portInUse(port)) continue;
		rmSync(dir, { recursive: true, force: true });
		removed.push(dir);
	}
	return removed;
}

/// The checkouts on this machine runs can belong to: every git worktree of the repository and the Stryker sandboxes inside them.
function knownCheckouts(repository) {
	const worktrees = execFileSync("git", ["worktree", "list", "--porcelain"], {
		cwd: repository,
		encoding: "utf8",
	})
		.split("\n")
		.filter((line) => line.startsWith("worktree "))
		.map((line) => line.slice("worktree ".length));
	return worktrees.flatMap((worktree) => {
		const sandboxes = path.join(worktree, ".stryker-tmp");
		return [
			worktree,
			...(existsSync(sandboxes)
				? readdirSync(sandboxes).map((name) => path.join(sandboxes, name))
				: []),
		];
	});
}

/// How long a directory must sit untouched before it counts as abandoned.
const IDLE_MS = 60 * 60 * 1000;

/**
 * The directories in `/dev/shm` that belong to no checkout of the repository
 * on this machine and were not touched for an hour: a run of a checkout
 * elsewhere would be using its files.
 */
export function staleTestDbDirs(repository) {
	if (!existsSync(SHM)) return [];
	const live = new Set();
	for (const checkout of knownCheckouts(repository)) {
		for (let port = FIRST_PORT; port < FIRST_PORT + PORTS; port++) {
			live.add(testDbDir(checkout, port));
		}
	}
	const now = Date.now();
	return readdirSync(SHM)
		.filter((name) => name.startsWith(PREFIX) && name !== "codehood-test-ports")
		.map((name) => path.join(SHM, name))
		.filter((dir) => !live.has(dir))
		.filter((dir) => {
			const times = [
				dir,
				...readdirSync(dir).map((f) => path.join(dir, f)),
			].map((file) => statSync(file).mtimeMs);
			return now - Math.max(...times) > IDLE_MS;
		});
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const dryRun = process.argv.includes("--dry-run");
	const repository = path.resolve(
		path.dirname(fileURLToPath(import.meta.url)),
		"../..",
	);
	for (const dir of staleTestDbDirs(repository)) {
		console.log(`${dryRun ? "would remove" : "removed"} ${dir}`);
		if (!dryRun) rmSync(dir, { recursive: true, force: true });
	}
}
