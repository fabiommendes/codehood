/**
 * The summary kept in `dev/metrics/<version>.json`: small enough to diff
 * between releases. The per-file numbers go to `tmp/metrics/files.json`.
 */

import { CONFIG } from "../deps/config";
import type { Analysis, ModuleGraph } from "../deps/types";
import type { MutationScore, TestCount } from "./extras";
import type { SccFile } from "./scc";
import {
	type FileMetrics,
	round,
	type Stats,
	summarize,
	summarizeBy,
} from "./stats";

export const SNAPSHOT_SCHEMA = 1;
export const WORST_FILES = 15;

export type ModuleStats = Stats & {
	layer: string;
	/** Product modules that import this one (afferent coupling). */
	ca: number | null;
	/** Product modules this one imports (efferent coupling). */
	ce: number | null;
	/** Ce / (Ca + Ce): 0 is depended upon and depends on nothing, 1 the opposite. */
	instability: number | null;
};

export type WorstFile = {
	file: string;
	type: string;
	fta: number;
	assessment: string | null;
	cyclo: number | null;
	code: number;
};

export type LanguageLoc = {
	files: number;
	code: number;
	comment: number;
	blank: number;
};

export type Snapshot = {
	schema: number;
	version: string;
	commit: string;
	date: string;
	tools: Record<string, string>;
	totals: { product: Stats; all: Stats };
	byGroup: Record<string, Stats>;
	byLayer: Record<string, Stats>;
	byType: Record<string, Stats>;
	byModule: Record<string, ModuleStats>;
	worst: WorstFile[];
	architecture: {
		modules: number;
		layers: number;
		cycles: number;
		cycleCuts: number;
		typeOnlyCycles: number;
		fileCycles: number;
		crossModuleFileCycles: number;
		tierViolations: number;
	};
	/** Over the measured files that are in the TypeScript program. */
	typeCoverage: { percent: number; typed: number; identifiers: number };
	/** Files FTA measured only in part, or not at all. */
	gaps: { ftaMissing: string[]; frontmatterOnly: string[] };
	tests: TestCount;
	mutation: MutationScore | null;
	/** Everything scc counts in the repository, `.gitignore` honoured. */
	repo: { total: LanguageLoc; byLanguage: Record<string, LanguageLoc> };
};

const PRODUCT_GROUPS: readonly string[] = CONFIG.architectureGroups;

/// Ca, Ce and instability of the product modules, from distinct module edges.
function coupling(modules: ModuleGraph) {
	const product = new Set(
		modules.modules
			.filter((m) => PRODUCT_GROUPS.includes(m.group))
			.map((m) => m.id),
	);
	const out = new Map<string, Set<string>>();
	const into = new Map<string, Set<string>>();
	for (const edge of modules.edges) {
		if (!product.has(edge.from) || !product.has(edge.to)) continue;
		out.set(edge.from, (out.get(edge.from) ?? new Set()).add(edge.to));
		into.set(edge.to, (into.get(edge.to) ?? new Set()).add(edge.from));
	}
	return (id: string) => {
		if (!product.has(id)) return { ca: null, ce: null, instability: null };
		const ca = into.get(id)?.size ?? 0;
		const ce = out.get(id)?.size ?? 0;
		return {
			ca,
			ce,
			instability: ca + ce === 0 ? 0 : round(ce / (ca + ce), 2),
		};
	};
}

function languages(files: SccFile[]) {
	const byLanguage: Record<string, LanguageLoc> = {};
	const total: LanguageLoc = { files: 0, code: 0, comment: 0, blank: 0 };
	for (const f of files) {
		const entry = byLanguage[f.language] ?? {
			files: 0,
			code: 0,
			comment: 0,
			blank: 0,
		};
		byLanguage[f.language] = entry;
		for (const target of [entry, total]) {
			target.files++;
			target.code += f.code;
			target.comment += f.comment;
			target.blank += f.blank;
		}
	}
	const sorted = Object.entries(byLanguage).sort(
		([, a], [, b]) => b.code - a.code,
	);
	return { total, byLanguage: Object.fromEntries(sorted) };
}

function typeTotals(files: FileMetrics[]) {
	const typed = files.reduce((n, f) => n + (f.typed ?? 0), 0);
	const identifiers = files.reduce((n, f) => n + (f.identifiers ?? 0), 0);
	return {
		percent: round((100 * typed) / Math.max(1, identifiers), 2),
		typed,
		identifiers,
	};
}

export type SnapshotInput = {
	version: string;
	commit: string;
	tools: Record<string, string>;
	files: FileMetrics[];
	modules: ModuleGraph;
	analysis: Analysis;
	ftaMissing: string[];
	frontmatterOnly: string[];
	tests: TestCount;
	mutation: MutationScore | null;
	scc: SccFile[];
};

export function buildSnapshot(input: SnapshotInput): Snapshot {
	const { files, modules, analysis } = input;
	const product = files.filter((f) => PRODUCT_GROUPS.includes(f.group));
	const couplingOf = coupling(modules);
	const layerOf = new Map(files.map((f) => [f.module, f.layer]));
	const byModule = Object.fromEntries(
		Object.entries(summarizeBy(files, (f) => f.module)).map(([id, stats]) => [
			id,
			{ ...stats, layer: layerOf.get(id) ?? "", ...couplingOf(id) },
		]),
	);
	const worst = files
		.filter((f) => f.fta !== null)
		.sort((a, b) => (b.fta ?? 0) - (a.fta ?? 0))
		.slice(0, WORST_FILES)
		.map((f) => ({
			file: f.file,
			type: f.type,
			fta: round(f.fta ?? 0, 2),
			assessment: f.assessment,
			cyclo: f.cyclo,
			code: f.code,
		}));
	return {
		schema: SNAPSHOT_SCHEMA,
		version: input.version,
		commit: input.commit,
		date: new Date().toISOString().slice(0, 10),
		tools: input.tools,
		totals: { product: summarize(product), all: summarize(files) },
		byGroup: summarizeBy(files, (f) => f.group),
		byLayer: summarizeBy(files, (f) => f.layer),
		byType: summarizeBy(files, (f) => f.type),
		byModule,
		worst,
		architecture: {
			modules: modules.modules.length,
			layers: analysis.layers.length,
			cycles: analysis.cycles.length,
			cycleCuts: analysis.cycles.flatMap((c) => c.cuts).length,
			typeOnlyCycles: analysis.typeOnlyCycles.length,
			fileCycles: analysis.fileCycles.reduce(
				(n, c) => n + c.components.length,
				0,
			),
			crossModuleFileCycles: analysis.crossModuleFileCycles.length,
			tierViolations: analysis.tierViolations.length,
		},
		typeCoverage: typeTotals(files),
		gaps: {
			ftaMissing: input.ftaMissing,
			frontmatterOnly: input.frontmatterOnly,
		},
		tests: input.tests,
		mutation: input.mutation,
		repo: languages(input.scc),
	};
}
