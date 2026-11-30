/**
 * `pnpm run deps`: extracts the import graph, collapses it into modules,
 * computes layers and cycles, and writes `tmp/deps/{graph.json,modules.json,
 * report.md,index.html}`.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyze } from "./analyze";
import { CONFIG } from "./config";
import { extract } from "./extract";
import { collapse } from "./modules";
import { buildPage } from "./page";
import { report } from "./report";
import type { DepsData } from "./types";

const repoRoot = path.resolve(fileURLToPath(import.meta.url), "../../..");
const outDir = path.join(repoRoot, CONFIG.outDir);
fs.mkdirSync(outDir, { recursive: true });

const write = (name: string, content: string) => {
	fs.writeFileSync(path.join(outDir, name), content);
	console.info(`deps: wrote ${path.join(CONFIG.outDir, name)}`);
};

const { graph, ruleViolations } = await extract(repoRoot);
const modules = collapse(graph);
const analysis = analyze(graph, modules);
const data: DepsData = {
	tiers: CONFIG.tiers.map((tier) => tier.name),
	graph,
	modules,
	analysis,
};

write("graph.json", JSON.stringify(graph, null, "\t"));
write("modules.json", JSON.stringify({ modules, analysis }, null, "\t"));
write("report.md", report(graph, modules, analysis, ruleViolations));
write("index.html", await buildPage(data));

const cuts = analysis.cycles.flatMap((cycle) => cycle.cuts);
console.info(
	`deps: ${graph.files.length} files, ${graph.edges.length} imports, ` +
		`${modules.modules.length} modules, ${analysis.layers.length} layers, ` +
		`${analysis.cycles.length} module cycle(s) cut by ${cuts.length} edges`,
);
