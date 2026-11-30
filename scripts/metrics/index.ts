/**
 * `pnpm run metrics`: a snapshot of the code's size, complexity and coupling.
 *
 *   pnpm run metrics                        # writes tmp/metrics/{summary,files}.json
 *   pnpm run metrics -- --snapshot          # also dev/metrics/<version>.json
 *   pnpm run metrics -- --compare 0.7.1     # fresh run against a snapshot
 *   pnpm run metrics -- --compare 0.7.0 --to 0.7.1   # two snapshots, no run
 *   pnpm run metrics -- --install-scc       # only fetch the pinned scc
 *
 * `--version x.y.z` names the snapshot (default: package.json's version);
 * the release passes the version it is about to tag. Sources: scc (lines),
 * FTA (cyclomatic, Halstead, FTA score; `.astro` through its generated TSX),
 * type-coverage, and the module graph of `scripts/deps/`. See
 * `dev/metrics/README.md` for what each field means.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { analyze } from "../deps/analyze";
import { CONFIG } from "../deps/config";
import { extract } from "../deps/extract";
import { collapse, fileModules } from "../deps/modules";
import { compare } from "./compare";
import { countTests, mutationScore } from "./extras";
import { FTA_VERSION, runFta } from "./fta";
import { installScc, locateScc, runScc, SCC_VERSION } from "./scc";
import { buildSnapshot, type Snapshot } from "./snapshot";
import type { FileMetrics, FileType } from "./stats";
import { TYPE_COVERAGE_VERSION, typeCoverage } from "./type-coverage";

const repoRoot = path.resolve(fileURLToPath(import.meta.url), "../../..");
const OUT_DIR = path.join(repoRoot, "tmp/metrics");
const HISTORY_DIR = path.join(repoRoot, "dev/metrics");

const { values: args } = parseArgs({
	// `pnpm run metrics -- --compare x` hands the script a literal `--`.
	args: process.argv.slice(2).filter((arg) => arg !== "--"),
	options: {
		snapshot: { type: "boolean", default: false },
		version: { type: "string" },
		compare: { type: "string" },
		to: { type: "string" },
		"install-scc": { type: "boolean", default: false },
	},
});

const snapshotPath = (version: string) =>
	path.join(HISTORY_DIR, `${version}.json`);

function readSnapshot(version: string): Snapshot {
	const file = snapshotPath(version);
	if (!fs.existsSync(file)) {
		const known = fs
			.readdirSync(HISTORY_DIR)
			.filter((f) => f.endsWith(".json"))
			.map((f) => f.slice(0, -5));
		throw new Error(
			`No snapshot ${path.relative(repoRoot, file)}. Known: ${known.join(", ") || "none"}`,
		);
	}
	return JSON.parse(fs.readFileSync(file, "utf8")) as Snapshot;
}

const TYPES: [RegExp, FileType][] = [
	[/\.astro$/, "astro"],
	[/\.tsx$/, "tsx"],
	[/\.[cm]?ts$/, "ts"],
	[/\.[cm]?jsx?$/, "js"],
];
const typeOf = (file: string) => TYPES.find(([re]) => re.test(file))?.[1];

function git(...gitArgs: string[]): string {
	return spawnSync("git", gitArgs, {
		cwd: repoRoot,
		encoding: "utf8",
	}).stdout.trim();
}

/// Times each step, so a slow tool shows up in the output.
async function step<T>(label: string, work: () => Promise<T> | T): Promise<T> {
	const start = performance.now();
	const result = await work();
	const seconds = ((performance.now() - start) / 1000).toFixed(1);
	console.info(`metrics: ${label} (${seconds}s)`);
	return result;
}

async function measure(version: string): Promise<Snapshot> {
	const scc = await step("located scc", locateScc);
	const { graph } = await step("import graph", () => extract(repoRoot));
	const modules = collapse(graph);
	const analysis = analyze(graph, modules);
	const moduleOf = fileModules(modules);
	const moduleById = new Map(modules.modules.map((m) => [m.id, m]));

	const sources = graph.files.filter((f) => typeOf(f.id));
	const sccFiles = await step("scc", () => runScc(scc, repoRoot));
	const loc = new Map(sccFiles.map((f) => [f.file, f]));
	const fta = await step("fta", () =>
		runFta(
			repoRoot,
			sources.map((f) => f.id),
			path.join(OUT_DIR, "fta"),
		),
	);
	const types = await step("type coverage", () => typeCoverage(repoRoot));

	const files: FileMetrics[] = sources.map((node) => {
		const module = moduleOf.get(node.id) ?? ".";
		const tier = moduleById.get(module)?.tier ?? -1;
		const tierName = CONFIG.tiers[tier]?.name;
		const product = (CONFIG.architectureGroups as string[]).includes(
			node.group,
		);
		const lines = loc.get(node.id);
		const f = fta.results.get(node.id);
		const t = types.files.get(node.id);
		return {
			file: node.id,
			type: typeOf(node.id) ?? "ts",
			module,
			layer: product
				? tierName
					? `${tier} ${tierName}`
					: "sem camada"
				: node.group,
			group: node.group,
			code: lines?.code ?? 0,
			comment: lines?.comment ?? 0,
			blank: lines?.blank ?? 0,
			cyclo: f?.cyclo ?? null,
			halsteadVolume: f?.halstead.volume ?? null,
			halsteadEffort: f?.halstead.effort ?? null,
			halsteadBugs: f?.halstead.bugs ?? null,
			fta: f?.fta_score ?? null,
			assessment: f?.assessment ?? null,
			typed: t?.typed ?? null,
			identifiers: t?.identifiers ?? null,
		};
	});

	const missingLoc = files.filter((f) => !loc.has(f.file)).length;
	const ftaMissing = files.filter((f) => f.fta === null).map((f) => f.file);
	if (missingLoc) console.warn(`metrics: ${missingLoc} files unknown to scc`);
	if (ftaMissing.length) {
		console.warn(`metrics: FTA could not parse ${ftaMissing.join(", ")}`);
	}
	if (fta.frontmatterOnly.length) {
		console.warn(
			`metrics: template left out (TSX does not parse): ${fta.frontmatterOnly.join(", ")}`,
		);
	}

	const allFiles = graph.files.map((f) => f.id);
	const snapshot = buildSnapshot({
		version,
		commit: git("rev-parse", "--short", "HEAD"),
		tools: {
			scc: SCC_VERSION,
			fta: FTA_VERSION,
			typeCoverage: TYPE_COVERAGE_VERSION,
		},
		files,
		modules,
		analysis,
		ftaMissing,
		frontmatterOnly: fta.frontmatterOnly,
		tests: countTests(repoRoot, allFiles),
		mutation: mutationScore(repoRoot),
		scc: sccFiles,
	});

	fs.mkdirSync(OUT_DIR, { recursive: true });
	const detail = path.join(OUT_DIR, "files.json");
	fs.writeFileSync(detail, JSON.stringify(files, null, "\t"));
	fs.writeFileSync(
		path.join(OUT_DIR, "summary.json"),
		JSON.stringify(snapshot, null, "\t"),
	);
	console.info(`metrics: wrote ${path.relative(repoRoot, detail)}`);
	return snapshot;
}

function headline(s: Snapshot): string {
	const p = s.totals.product;
	const layers = Object.entries(s.byLayer)
		.map(
			([name, l]) =>
				`  ${name.padEnd(18)} ${String(l.code).padStart(7)} code, ${String(l.files).padStart(4)} files, cyclo ${l.cyclo.sum}, fta mean ${l.fta.mean}`,
		)
		.join("\n");
	const worst = s.worst
		.slice(0, 5)
		.map((w) => `  ${w.fta.toFixed(1).padStart(6)}  ${w.file}`)
		.join("\n");
	return [
		`\nCodehood ${s.version} (${s.commit})`,
		`product: ${p.files} files, ${p.code} code / ${p.comment} comment / ${p.blank} blank`,
		`  cyclo sum ${p.cyclo.sum}, p90 ${p.cyclo.p90}, max ${p.cyclo.max}; fta mean ${p.fta.mean}, p90 ${p.fta.p90}`,
		`type coverage ${s.typeCoverage.percent}%, ${s.architecture.cycles} module cycle(s), ` +
			`${s.tests.files} test files / ${s.tests.cases} cases, ` +
			`mutation ${s.mutation?.score ?? "—"}`,
		"per layer:",
		layers,
		"worst files (FTA):",
		worst,
	].join("\n");
}

async function main(): Promise<void> {
	if (args["install-scc"]) {
		await installScc();
		return;
	}
	if (args.to) {
		if (!args.compare) throw new Error("--to needs --compare <version>");
		console.log(compare(readSnapshot(args.compare), readSnapshot(args.to)));
		return;
	}
	const baseline = args.compare ? readSnapshot(args.compare) : null;
	const pkg = JSON.parse(
		fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"),
	) as { version: string };
	const version = args.version ?? pkg.version;
	const started = performance.now();
	const snapshot = await measure(version);
	if (args.snapshot) {
		fs.mkdirSync(HISTORY_DIR, { recursive: true });
		const file = snapshotPath(version);
		fs.writeFileSync(file, `${JSON.stringify(snapshot, null, "\t")}\n`);
		// Biome owns the layout of every JSON file in the repository.
		spawnSync("pnpm", ["exec", "biome", "format", "--write", file], {
			cwd: repoRoot,
			stdio: "ignore",
		});
		console.info(`metrics: wrote ${path.relative(repoRoot, file)}`);
	}
	console.log(headline(snapshot));
	if (baseline) console.log(`\n${compare(baseline, snapshot)}`);
	const seconds = ((performance.now() - started) / 1000).toFixed(0);
	console.info(`\nmetrics: done in ${seconds}s`);
}

await main();
