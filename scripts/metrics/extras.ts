/**
 * Cheap numbers read without running anything: test files and cases counted
 * statically, and the score of the last Stryker report, if there is one.
 */

import fs from "node:fs";
import path from "node:path";

export const TEST_FILE = /\.(spec|test)\.[cm]?[jt]sx?$/;

/// `test("…"`, `it("…"`, `test.skip("…"` and friends; not `test.describe`.
const TEST_CASE =
	/\b(?:test|it)(?:\.(?:only|skip|fixme|fail|todo|concurrent|slow))?\s*\(\s*["'`]/g;

export type TestCount = { files: number; cases: number };

export function countTests(repoRoot: string, files: string[]): TestCount {
	// The graph was read a while ago: a file may be gone since.
	const tests = files.filter(
		(file) => TEST_FILE.test(file) && fs.existsSync(path.join(repoRoot, file)),
	);
	let cases = 0;
	for (const file of tests) {
		const source = fs.readFileSync(path.join(repoRoot, file), "utf8");
		cases += source.match(TEST_CASE)?.length ?? 0;
	}
	return { files: tests.length, cases };
}

export type MutationScore = {
	/** Detected over valid mutants, in percent (Stryker's "mutation score"). */
	score: number | null;
	mutants: number;
	killed: number;
	timeout: number;
	survived: number;
	noCoverage: number;
	files: number;
	/** When the report was written (its modification time). */
	reportDate: string;
};

type StrykerReport = {
	files: Record<string, { mutants: { status: string }[] }>;
};

export const MUTATION_REPORT = "reports/mutation/mutation.json";

export function mutationScore(repoRoot: string): MutationScore | null {
	const file = path.join(repoRoot, MUTATION_REPORT);
	if (!fs.existsSync(file)) return null;
	const report = JSON.parse(fs.readFileSync(file, "utf8")) as StrykerReport;
	const mutants = Object.values(report.files).flatMap((f) => f.mutants);
	const count = (status: string) =>
		mutants.filter((m) => m.status === status).length;
	const killed = count("Killed");
	const timeout = count("Timeout");
	const survived = count("Survived");
	const noCoverage = count("NoCoverage");
	const valid = killed + timeout + survived + noCoverage;
	return {
		score:
			valid === 0
				? null
				: Math.round((10000 * (killed + timeout)) / valid) / 100,
		mutants: mutants.length,
		killed,
		timeout,
		survived,
		noCoverage,
		files: Object.keys(report.files).length,
		reportDate: fs.statSync(file).mtime.toISOString().slice(0, 10),
	};
}
