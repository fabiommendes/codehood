// Mutation testing with StrykerJS: `pnpm run test:mutation`. Each mutant
// costs about a minute of unit specs, so the whole set takes a day on one
// machine: CI runs it weekly in shards (.github/workflows/mutation.yml,
// scripts/mutation/shards.ts). Locally, pass `--mutate` with one file.
import { availableParallelism } from "node:os";

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
	// The code the formal model and the core rules cover. Pass `--mutate` to
	// look at one file: `pnpm run test:mutation --mutate src/services/exam-state.ts`.
	mutate: [
		"src/services/exam-state.ts",
		"src/db/services/exam.service.ts",
		"src/db/services/response.service.ts",
		"src/db/services/exam-exception.service.ts",
		"src/db/services/{session,user,invite,api-key}.service.ts",
		"src/auth/**/*.ts",
	],

	// The specs run on Playwright Test through test/run.ts, which no Stryker
	// runner plugin drives. The command runner runs a script once per mutant
	// that picks the unit specs whose imports reach the mutated file.
	testRunner: "command",
	commandRunner: {
		command: "node_modules/.bin/tsx scripts/mutation/run-mutant.ts",
	},
	// The command runner cannot report which test covers which mutant.
	coverageAnalysis: "off",

	// Each run starts Playwright with MUTATION_WORKERS workers (2 by default).
	concurrency: Math.max(1, Math.floor(availableParallelism() / 2)),
	// A run pushes the schema and seeds a database before any test starts, and
	// side by side runs are slower than the dry run Stryker times.
	timeoutMS: 60_000,
	// A mutant that times out counts as killed, so a slow run must not pass
	// for one: the dry run runs alone, mutants share the machine.
	timeoutFactor: 3,
	// The dry run runs every selected spec, a hundred or more per file.
	dryRunTimeoutMinutes: 120,

	// Reuses the results of mutants whose code did not change. The command
	// runner reports no test files, so a change to a spec alone does not
	// invalidate a result: run with `--force` now and then (CI does monthly).
	incremental: true,
	incrementalFile: "reports/mutation/stryker-incremental.json",

	// The last one only removes the `/dev/shm` databases the runs in the
	// sandbox left (scripts/mutation/stryker-plugin.mjs).
	reporters: [
		"html",
		"json",
		"clear-text",
		"progress",
		"codehood-test-dir-cleanup",
	],
	appendPlugins: ["./scripts/mutation/stryker-plugin.mjs"],
	htmlReporter: { fileName: "reports/mutation/index.html" },
	jsonReporter: { fileName: "reports/mutation/mutation.json" },
	clearTextReporter: {
		allowColor: false,
		reportScoreTable: true,
		maxTestsToLog: 0,
	},

	// A baseline: report the score, never fail on it yet.
	thresholds: { high: 80, low: 60, break: null },

	// Kept out of the sandbox copy: build output, databases, scratch and the
	// Python environments. The seed and some specs read `cli/` and `workers/`.
	ignorePatterns: [
		"dist",
		"tmp",
		"storage",
		"reports",
		"coverage",
		"playwright-report",
		"test/.tmp",
		"packages/*/test/.tmp",
		"**/.venv",
		"**/.mypy_cache",
		"**/.pytest_cache",
		"**/__pycache__",
		"deploy",
		"handoff",
		".claude",
		".impeccable",
		".serena",
		".vscode",
		"*.db",
		"*.db-wal",
		"*.db-shm",
	],
	tempDirName: ".stryker-tmp",
	// Stryker rewrites relative `extends` and `references` of this file for the
	// sandbox with the TypeScript compiler API, which TypeScript 7 no longer
	// has. Ours has neither, so it points at no file and the step is skipped.
	tsconfigFile: "tsconfig.stryker-skip.json",
};
