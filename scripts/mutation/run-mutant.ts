/**
 * The test command of the mutation run (`stryker.config.mjs`).
 *
 * Stryker's `command` runner runs this once per mutant, inside its sandbox,
 * with the id of the active mutant in `__STRYKER_ACTIVE_MUTANT__`. It knows
 * nothing else about the mutant, so this script finds the file the mutant is
 * in and runs only the `unit` specs whose imports reach that file, stopping at
 * the first failure: one failing test is enough to kill a mutant.
 *
 * Most services are reached by a hundred specs or more, through the services
 * that call them. The specs that import the file directly, or through one
 * other file, run first; the others only when those all pass, so a mutant the
 * nearby specs kill is not charged for the whole set.
 *
 * Without a mutant (Stryker's dry run) it runs every spec any mutated file
 * selects in one go: every one of them must pass before a mutant means
 * anything.
 *
 * The map from mutant ids to files and from files to specs is built once per
 * sandbox and kept in `.mutation-map.json` there.
 */
import { spawnSync } from "node:child_process";
import {
	existsSync,
	globSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";
import { build, type Metafile } from "esbuild";
import { e2eSpecs } from "../../test/scope";
import { removeTestDbDirs } from "./test-dirs.mjs";

/// The helper Stryker's instrumenter wraps every mutant in, with its id.
const MUTANT_CALL = /stryMutAct_9fa48\("(\d+)"\)/g;

const MAP_FILE = ".mutation-map.json";

/// Import hops from a spec within which it is one of the nearby specs: the
/// spec itself imports the file, or imports a helper or service that does.
const NEAR = 2;

interface SpecSet {
	/// Specs within `NEAR` imports of the file, run first.
	near: string[];
	/// Specs that reach the file through more files, run when `near` passes.
	far: string[];
}

interface MutationMap {
	/// Mutant id to the file it is in, relative to the sandbox.
	mutants: Record<string, string>;
	/// Mutated file to the `unit` specs whose imports reach it.
	specs: Record<string, SpecSet>;
}

/// The source files Stryker instrumented, by the ids of their mutants.
function instrumentedFiles(): Record<string, string> {
	const mutants: Record<string, string> = {};
	for (const file of globSync("src/**/*.{ts,tsx}")) {
		const source = readFileSync(file, "utf8");
		if (!source.includes("stryMutAct_9fa48")) continue;
		for (const [, id] of source.matchAll(MUTANT_CALL)) {
			if (id !== undefined) mutants[id] = path.normalize(file);
		}
	}
	return mutants;
}

/// The project files `spec` imports, directly or not, with the fewest import
/// hops it takes to reach each.
async function importDistances(spec: string): Promise<Map<string, number>> {
	const result = await build({
		entryPoints: [spec],
		bundle: true,
		write: false,
		metafile: true,
		platform: "node",
		format: "esm",
		outdir: "out",
		// Only the project's own files matter; `@/` paths still resolve
		// through tsconfig.json before this applies.
		packages: "external",
		external: ["astro:*", "codehood:*", "*.astro"],
		loader: { ".css": "empty", ".svg": "empty", ".wasm": "empty" },
		logLevel: "silent",
	});
	return distancesFrom(path.normalize(spec), result.metafile.inputs);
}

function distancesFrom(
	start: string,
	inputs: Metafile["inputs"],
): Map<string, number> {
	const distance = new Map([[start, 0]]);
	const queue = [start];
	for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
		const hops = distance.get(file) ?? 0;
		for (const { path: imported, external } of inputs[file]?.imports ?? []) {
			const next = path.normalize(imported);
			if (external || distance.has(next)) continue;
			distance.set(next, hops + 1);
			queue.push(next);
		}
	}
	return distance;
}

async function buildMap(): Promise<MutationMap> {
	const mutants = instrumentedFiles();
	const files = [...new Set(Object.values(mutants))];
	const e2e = new Set(e2eSpecs());
	const unitSpecs = globSync("test/**/*.spec.ts", {
		exclude: (name) => /(^|\/)\./.test(name),
	})
		.filter((spec) => !e2e.has(path.resolve(spec)))
		.sort();

	const specs: Record<string, SpecSet> = Object.fromEntries(
		files.map((file) => [file, { near: [], far: [] }]),
	);
	const distances = await Promise.all(
		unitSpecs.map(async (spec) => {
			try {
				return await importDistances(spec);
			} catch (error) {
				// esbuild resolves some paths differently from Playwright: the
				// spec may still reach any file, so it runs with the far ones.
				console.error(
					`[mutation] cannot follow the imports of ${spec}, running it for every file:`,
				);
				console.error(error instanceof Error ? error.message : error);
				return null;
			}
		}),
	);
	unitSpecs.forEach((spec, index) => {
		for (const file of files) {
			const reached = distances[index];
			const hops =
				reached === null ? Number.POSITIVE_INFINITY : reached?.get(file);
			if (hops === undefined) continue;
			specs[file]?.[hops <= NEAR ? "near" : "far"].push(spec);
		}
	});
	return { mutants, specs };
}

/// The map of this sandbox, built by the first run that needs it.
async function loadMap(): Promise<MutationMap> {
	if (existsSync(MAP_FILE)) {
		return JSON.parse(readFileSync(MAP_FILE, "utf8")) as MutationMap;
	}
	const map = await buildMap();
	// Runs start side by side and may all build it: each writes a complete
	// file and renames it into place, so no run reads half of one.
	const partial = `${MAP_FILE}.${process.pid}`;
	writeFileSync(partial, JSON.stringify(map, null, "\t"));
	renameSync(partial, MAP_FILE);
	return map;
}

/// Runs the `unit` specs given and returns the exit status.
function runSpecs(specs: string[], stopAtFirstFailure: boolean): number {
	if (specs.length === 0) return 0;
	const result = spawnSync(
		"node_modules/.bin/tsx",
		[
			"test/run.ts",
			"--scope=unit",
			"--reporter=dot",
			// Stryker already runs several of these side by side.
			`--workers=${process.env.MUTATION_WORKERS ?? 2}`,
			// A flaky test must neither stop the dry run nor kill a mutant:
			// a test fails only when it fails twice.
			"--retries=1",
			...(stopAtFirstFailure ? ["--max-failures=1"] : []),
			...specs,
		],
		{ stdio: "inherit" },
	);
	return result.status ?? 1;
}

// A run Stryker killed on a timeout left its database in /dev/shm; the
// reporter in stryker-plugin.mjs sweeps the rest once every mutant ran.
removeTestDbDirs(process.cwd());

// `node_modules` is the main checkout's, linked into the sandbox. The only
// thing a run writes there is the jiti cache of prisma.config.ts, one file per
// sandbox path that nothing removes. jiti reads this variable as a boolean (a
// path counts as "on"), so turn the cache off: the file is a few lines.
process.env.JITI_FS_CACHE = "false";

const map = await loadMap();
const mutant = process.env.__STRYKER_ACTIVE_MUTANT__;

if (mutant === undefined) {
	const sets = Object.values(map.specs);
	const all = new Set(sets.flatMap(({ near, far }) => [...near, ...far]));
	const unreached = Object.entries(map.specs)
		.filter(([, { near, far }]) => near.length + far.length === 0)
		.map(([file]) => file);
	if (unreached.length > 0) {
		console.error(
			`[mutation] no unit spec imports ${unreached.join(", ")}: every mutant there survives.`,
		);
	}
	process.exit(runSpecs([...all].sort(), false));
}

const file = map.mutants[mutant];
if (file === undefined) {
	console.error(`[mutation] mutant ${mutant} is in no instrumented file.`);
	process.exit(2);
}
// A file no spec reaches leaves both lists empty: the mutant survives.
const { near, far } = map.specs[file] ?? { near: [], far: [] };
const status = runSpecs(near, true);
process.exit(status === 0 ? runSpecs(far, true) : status);
