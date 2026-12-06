/**
 * The loop that runs queued component builds in the server's own process.
 *
 * The queue is the `ComponentBuild` table (see `component-build.service.ts`).
 * The loop claims a build, materializes its source in a scratch folder next to
 * the blobs, runs the CLI in its fence (`@/services/component-build`), stores
 * the artifact as blobs and records the outcome. Other processes (a push, the
 * `manage` command) queue builds by writing rows, so an idle loop looks at the
 * table every few seconds.
 */

import { copyFile, mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { SYSTEM } from "@/auth/actor";
import {
	type BuildOutcome,
	type BuildTools,
	buildCapabilities,
	type ComponentsConfig,
	ensureElmRegistry,
	locateTools,
	runBuild,
} from "@/services/component-build";
import type { BlobService } from "./blob.service";
import { setInstalledBuilder } from "./component.service";
import type {
	ArtifactFile,
	ClaimedBuild,
	ComponentBuildService,
} from "./component-build.service";

/// The file whose presence makes a build refuse to resolve packages anew.
const LOCKFILE = "component.lock.json";

/// How often an idle loop looks at the queue, in milliseconds.
const IDLE_POLL_MS = 2000;

/** What the loop needs from the rest of the server. */
export interface BuildLoopDeps {
	build: ComponentBuildService;
	blob: BlobService;
	config: ComponentsConfig;
	/// Overrides the programs found on the machine.
	tools?: Partial<BuildTools>;
	/// Runs one build; `runBuild` unless a test replaces it.
	run?: typeof runBuild;
	/// How often an idle loop looks at the queue, in milliseconds.
	pollMs?: number;
	/// Where the loop reports; the console unless a test replaces it.
	log?: Pick<Console, "info" | "warn" | "error">;
}

/** What one step of the loop did. */
export type StepResult = "built" | "empty" | "paused";

/** A running build loop. */
export interface BuildLoop {
	/// Claims and runs one build, if any is queued and the loop is not paused.
	step(): Promise<StepResult>;
	/// Starts `config.concurrency` workers that step until stopped or paused.
	start(): void;
	/// Wakes idle workers to look at the queue now.
	wake(): void;
	/// Stops the workers once their builds finish.
	stop(): Promise<void>;
	/// Whether a build could not run and the loop stopped taking builds.
	readonly paused: boolean;
}

/// Why a path cannot be a place in the source folder: it leaves the folder.
function outside(root: string, target: string): boolean {
	const relative = path.relative(root, target);
	return relative.startsWith("..") || path.isAbsolute(relative);
}

/// A copy of the source tree of `job` in `sourceDir`, or the reason a file is missing.
async function materialize(
	blob: BlobService,
	job: ClaimedBuild,
	sourceDir: string,
): Promise<string | null> {
	for (const { path: file, hash } of job.files) {
		const target = path.resolve(sourceDir, file);
		if (outside(sourceDir, target)) return `the path ${file} leaves the source`;
		await mkdir(path.dirname(target), { recursive: true });
		try {
			await copyFile(blob.blobPath(hash), target);
		} catch {
			return `the source file ${file} is missing on the server`;
		}
	}
	return null;
}

/// Moves the files of a finished artifact into the blob store.
async function storeArtifact(
	blob: BlobService,
	outDir: string,
	index: Extract<BuildOutcome, { kind: "ok" }>["index"],
): Promise<{ scriptHash: string; files: ArtifactFile[] }> {
	const wanted = [
		"component.js",
		...index.assets.map((asset) => `assets/${asset.path}`),
	];
	const files: ArtifactFile[] = [];
	for (const file of wanted) {
		const source = path.join(outDir, file);
		const { size } = await stat(source);
		const stored = await blob.createFromFile(source, { actor: SYSTEM });
		files.push({ path: file, hash: stored.hash, bytes: size });
	}
	const script = files.find((file) => file.path === "component.js");
	return { scriptHash: script?.hash ?? "", files };
}

/// The reason a build that succeeded is refused, or null.
function refusal(
	index: Extract<BuildOutcome, { kind: "ok" }>["index"],
	slugs: string[],
): string | null {
	if (index.devPackage) {
		return "the build used a development copy of fabiommendes/codehood-component (devPackage), which the server does not accept";
	}
	const stray = slugs.find((slug) => slug !== index.name);
	if (stray !== undefined) {
		return `the name "${index.name}" in the manifest differs from the component name "${stray}"`;
	}
	return null;
}

/**
 * The build loop of `deps`.
 *
 * Nothing runs until {@link BuildLoop.start} (or {@link BuildLoop.step}) is called.
 */
export function makeComponentBuildLoop(deps: BuildLoopDeps): BuildLoop {
	const { build, blob, config } = deps;
	const run = deps.run ?? runBuild;
	const log = deps.log ?? console;
	const pollMs = deps.pollMs ?? IDLE_POLL_MS;

	let paused = false;
	let stopped = false;
	const sleepers = new Set<() => void>();
	const workers: Promise<void>[] = [];

	/// Runs the build of `job` in a scratch folder and says what came of it.
	async function runJob(job: ClaimedBuild): Promise<BuildOutcome> {
		const workdir = await blob.tempPath();
		const sourceDir = path.join(workdir, "source");
		// Inside the source folder, which the build owns: the CLI replaces its
		// output folder, and a folder mounted on its own cannot be replaced. A
		// source path cannot start with a dot, so it never collides with a file.
		const outDir = path.join(sourceDir, ".out");
		try {
			await mkdir(sourceDir, { recursive: true });
			const missing = await materialize(blob, job, sourceDir);
			if (missing) return { kind: "failed", log: missing };
			const registry = await ensureElmRegistry(config, deps.tools);
			if (!registry.ok) {
				return { kind: "unavailable", reason: registry.reason };
			}
			const outcome = await run(
				{
					sourceDir,
					outDir,
					frozenLockfile: job.files.some((file) => file.path === LOCKFILE),
				},
				config,
				deps.tools,
			);
			if (outcome.kind !== "ok") return outcome;
			const refused = refusal(outcome.index, job.slugs);
			if (refused) {
				return { kind: "failed", log: `${outcome.log}\n${refused}`.trim() };
			}
			const stored = await storeArtifact(blob, outDir, outcome.index);
			await build.complete(
				job.id,
				{
					kind: "ok",
					tag: outcome.index.tag,
					scriptHash: stored.scriptHash,
					files: stored.files,
					log: outcome.log,
				},
				{ actor: SYSTEM },
			);
			return outcome;
		} finally {
			await rm(workdir, { recursive: true, force: true });
		}
	}

	/// Records the outcome of `job` and pauses the loop when the build could not run.
	async function settle(
		job: ClaimedBuild,
		settled: () => Promise<BuildOutcome>,
	): Promise<void> {
		let outcome: BuildOutcome;
		try {
			outcome = await settled();
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			log.error(
				`components: build ${job.id} broke the server side: ${message}`,
			);
			outcome = {
				kind: "failed",
				log: `the server failed while building: ${message}`,
			};
		}
		if (outcome.kind === "unavailable") {
			await build.requeue(job.id, { actor: SYSTEM });
			paused = true;
			log.warn(
				`components: builds are unavailable, so the queue waits for the next start: ${outcome.reason}`,
			);
		} else if (outcome.kind === "failed") {
			await build.complete(
				job.id,
				{ kind: "failed", log: outcome.log },
				{ actor: SYSTEM },
			);
		}
	}

	async function step(): Promise<StepResult> {
		if (paused) return "paused";
		const job = await build.claimNext({ actor: SYSTEM });
		if (!job) return "empty";
		await settle(job, () => runJob(job));
		return "built";
	}

	/// Resolves after `ms`, or when woken or stopped.
	function sleep(ms: number): Promise<void> {
		return new Promise((resolve) => {
			const done = () => {
				clearTimeout(timer);
				sleepers.delete(done);
				resolve();
			};
			const timer = setTimeout(done, ms);
			sleepers.add(done);
		});
	}

	async function work(): Promise<void> {
		while (!stopped && !paused) {
			try {
				if ((await step()) === "empty") await sleep(pollMs);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				log.error(`components: the build queue failed: ${message}`);
				await sleep(pollMs);
			}
		}
	}

	return {
		step,
		start() {
			stopped = false;
			for (let i = 0; i < config.concurrency; i++) workers.push(work());
		},
		wake() {
			for (const wake of [...sleepers]) wake();
		},
		async stop() {
			stopped = true;
			for (const wake of [...sleepers]) wake();
			await Promise.all(workers.splice(0));
		},
		get paused() {
			return paused;
		},
	};
}

/**
 * Starts the builds of one server: finds the builder, queues what lacks a
 * build by it, and starts the loop.
 *
 * Logs which build mode is active. A missing CLI, `elm` or sandbox is not an
 * error: builds stay queued and pages serve what already passed. Returns the
 * loop, or `null` when nothing runs.
 */
export async function startComponentBuilds(
	deps: BuildLoopDeps,
): Promise<BuildLoop | null> {
	const log = deps.log ?? console;
	if (!deps.config.enabled) {
		setInstalledBuilder(null);
		log.info("components: builds are off (components.enabled is false)");
		return null;
	}
	try {
		const tools = { ...locateTools(deps.config), ...deps.tools };
		const capabilities = await buildCapabilities(deps.config, tools);
		setInstalledBuilder(capabilities.version);
		const recovered = await deps.build.recoverInterrupted({ actor: SYSTEM });
		if (capabilities.version === null) {
			log.warn(
				"components: codehood-components or the Elm compiler is not installed; builds wait in the queue",
			);
			return null;
		}
		const queued = await deps.build.ensureCurrent(capabilities.version, {
			actor: SYSTEM,
		});
		log.info(
			`components: builder ${capabilities.version}, sandbox ${capabilities.sandbox}, memory limit ${capabilities.memoryLimit ? deps.config.memory : "off (timeout only)"}; ${queued} queued, ${recovered} resumed`,
		);
		if (capabilities.sandbox === "missing") {
			log.warn(
				"components: bubblewrap (bwrap) is missing or cannot create namespaces; builds wait in the queue",
			);
			return null;
		}
		const registry = await ensureElmRegistry(deps.config, tools);
		if (!registry.ok) {
			log.warn(`components: ${registry.reason}; builds wait in the queue`);
			return null;
		}
		const loop = makeComponentBuildLoop({ ...deps, tools });
		loop.start();
		return loop;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		log.error(`components: the builds could not start: ${message}`);
		return null;
	}
}

const booted = Symbol.for("codehood.components.boot");

/**
 * Calls {@link startComponentBuilds} once per process, even if the module
 * that calls it is loaded again (as in development).
 */
export function bootComponentBuilds(deps: BuildLoopDeps): void {
	const scope = globalThis as Record<symbol, unknown>;
	if (scope[booted]) return;
	scope[booted] = true;
	void startComponentBuilds(deps);
}
