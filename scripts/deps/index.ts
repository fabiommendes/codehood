/**
 * `pnpm run deps`: extracts the import graph, collapses it into modules,
 * computes layers and cycles, and writes `tmp/deps/{graph.json,modules.json,
 * report.md,index.html}`.
 *
 * `pnpm run deps --check` writes no report and exits with 1 when an enforced
 * rule (`rules.ts`) is broken or a module cycle exists. Both only leave a
 * temporary shadow directory of their own while they run (`extract.ts`).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyze } from "./analyze";
import { browserLeaks } from "./browser";
import { CONFIG } from "./config";
import { extract } from "./extract";
import { collapse } from "./modules";
import { buildPage } from "./page";
import { report } from "./report";
import type { DepsData } from "./types";

const check = process.argv.includes("--check");
const repoRoot = path.resolve(fileURLToPath(import.meta.url), "../../..");
const outDir = path.join(repoRoot, CONFIG.outDir);
fs.mkdirSync(outDir, { recursive: true });

// Written aside and renamed, so a reader never sees half a file.
const write = (name: string, content: string) => {
	const target = path.join(outDir, name);
	const partial = `${target}.${process.pid}.tmp`;
	fs.writeFileSync(partial, content);
	fs.renameSync(partial, target);
	console.info(`deps: wrote ${path.join(CONFIG.outDir, name)}`);
};

const extraction = await extract(repoRoot);
const { graph, ruleViolations, builtins } = extraction;
const enforced = [...extraction.enforced, ...browserLeaks(graph, builtins)];
const modules = collapse(graph);
const analysis = analyze(graph, modules);

for (const violation of enforced) {
	const via = violation.via?.length
		? ` (via ${violation.via.join(" -> ")})`
		: "";
	console.error(
		`deps: ${violation.rule}: ${violation.from} -> ${violation.to}${via}`,
	);
}
for (const cycle of analysis.cycles) {
	console.error(`deps: module cycle: ${cycle.members.join(", ")}`);
}
if (check) {
	const failed = enforced.length > 0 || analysis.cycles.length > 0;
	console.info(
		`deps: ${enforced.length} rule violation(s), ${analysis.cycles.length} module cycle(s)`,
	);
	process.exit(failed ? 1 : 0);
}
const data: DepsData = {
	tiers: CONFIG.tiers.map((tier) => tier.name),
	graph,
	modules,
	analysis,
};

write("graph.json", JSON.stringify(graph, null, "\t"));
write("modules.json", JSON.stringify({ modules, analysis }, null, "\t"));
write("report.md", report(graph, modules, analysis, ruleViolations, enforced));
write("index.html", await buildPage(data));

const cuts = analysis.cycles.flatMap((cycle) => cycle.cuts);
console.info(
	`deps: ${graph.files.length} files, ${graph.edges.length} imports, ` +
		`${modules.modules.length} modules, ${analysis.layers.length} layers, ` +
		`${analysis.cycles.length} module cycle(s) cut by ${cuts.length} edges, ` +
		`${enforced.length} rule violation(s)`,
);
