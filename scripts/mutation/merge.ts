/**
 * Merges the reports of the CI shards (scripts/mutation/shards.ts) into one:
 * `mutation.json`, which is also the incremental file of the next run, and
 * an `index.html` like the one Stryker writes.
 *
 *   pnpm exec tsx scripts/mutation/merge.ts <shards dir> <out dir>
 *
 * `<shards dir>` holds one directory per shard with its `mutation.json` and
 * the `shard.json` (`{ "mutate": "..." }`) it ran with. Each shard reports
 * the mutants of its own ranges and carries the others over from the previous
 * run unchanged, so only the mutants inside the shard's ranges are taken from
 * it.
 */
import { globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

interface Position {
	line: number;
	column: number;
}

interface Mutant {
	location: { start: Position; end: Position };
	[key: string]: unknown;
}

interface FileResult {
	mutants: Mutant[];
	[key: string]: unknown;
}

interface Report {
	files: Record<string, FileResult>;
	[key: string]: unknown;
}

/// One entry of `--mutate`: a file, whole or from line `start` to line `end`.
interface Scope {
	file: string;
	start: number;
	end: number;
}

function scopesOf(mutate: string): Scope[] {
	return mutate.split(",").map((entry) => {
		const match = /^(.*):(\d+)-(\d+)$/.exec(entry);
		return match
			? {
					file: path.normalize(match[1] ?? ""),
					start: Number(match[2]),
					end: Number(match[3]),
				}
			: {
					file: path.normalize(entry),
					start: 1,
					end: Number.POSITIVE_INFINITY,
				};
	});
}

function inScope(file: string, mutant: Mutant, scopes: Scope[]): boolean {
	const { start, end } = mutant.location;
	return scopes.some(
		(scope) =>
			scope.file === path.normalize(file) &&
			start.line >= scope.start &&
			end.line <= scope.end,
	);
}

const [shardsDir, outDir] = process.argv.slice(2);
if (!shardsDir || !outDir) {
	console.error("usage: merge.ts <shards dir> <out dir>");
	process.exit(2);
}

let merged: Report | undefined;
const files: Record<string, FileResult> = {};
for (const shardFile of globSync(path.join(shardsDir, "*/shard.json")).sort()) {
	const dir = path.dirname(shardFile);
	const { mutate } = JSON.parse(readFileSync(shardFile, "utf8")) as {
		mutate: string;
	};
	let report: Report;
	try {
		report = JSON.parse(
			readFileSync(path.join(dir, "mutation.json"), "utf8"),
		) as Report;
	} catch {
		console.error(`[mutation] ${dir} has no report: its mutants are missing.`);
		continue;
	}
	merged ??= report;
	const scopes = scopesOf(mutate);
	for (const [name, result] of Object.entries(report.files)) {
		const mine = result.mutants.filter((m) => inScope(name, m, scopes));
		if (mine.length === 0) continue;
		const target = files[name] ?? { ...result, mutants: [] };
		target.mutants.push(...mine);
		files[name] = target;
	}
}

if (merged === undefined) {
	console.error("[mutation] no shard left a report.");
	process.exit(1);
}

const report: Report = { ...merged, files };
// Test files are per shard and the command runner reports none.
delete report.testFiles;

mkdirSync(outDir, { recursive: true });
writeFileSync(path.join(outDir, "mutation.json"), JSON.stringify(report));

// The same page Stryker's HTML reporter writes, from its own bundle.
const fromProject = createRequire(import.meta.url);
const fromStryker = createRequire(fromProject.resolve("@stryker-mutator/core"));
const elements = readFileSync(
	fromStryker.resolve(
		"mutation-testing-elements/dist/mutation-test-elements.js",
	),
	"utf8",
);
writeFileSync(
	path.join(outDir, "index.html"),
	`<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Mutation report</title>
<script>${elements}</script>
</head>
<body>
<mutation-test-report-app titlePostfix="codehood"></mutation-test-report-app>
<script>
const app = document.querySelector("mutation-test-report-app");
app.report = ${JSON.stringify(report).replace(/</g, '<"+"')};
function updateTheme() { document.body.style.backgroundColor = app.themeBackgroundColor; }
app.addEventListener("theme-changed", updateTheme);
updateTheme();
</script>
</body>
</html>
`,
);
