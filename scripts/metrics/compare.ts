/**
 * Prints two snapshots side by side: the headline numbers, then every layer
 * and file type, then the modules whose size or complexity moved the most.
 */

import type { Snapshot } from "./snapshot";
import type { Stats } from "./stats";

type Row = [label: string, before: number | null, after: number | null];

function fmt(value: number | null): string {
	if (value === null) return "—";
	return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function delta(before: number | null, after: number | null): string {
	if (before === null || after === null) return "";
	const diff = after - before;
	if (diff === 0) return "=";
	const sign = diff > 0 ? "+" : "";
	const pct =
		before === 0 ? "" : ` (${sign}${((100 * diff) / before).toFixed(1)}%)`;
	return `${sign}${fmt(Math.round(diff * 100) / 100)}${pct}`;
}

function table(title: string, rows: Row[], labels: [string, string]): string {
	const cells = rows.map(([label, before, after]) => [
		label,
		fmt(before),
		fmt(after),
		delta(before, after),
	]);
	const header = ["", labels[0], labels[1], "Δ"];
	const widths = header.map((h, i) =>
		Math.max(h.length, ...cells.map((c) => (c[i] ?? "").length)),
	);
	const line = (c: string[]) =>
		c
			.map((cell, i) =>
				i === 0 ? cell.padEnd(widths[i] ?? 0) : cell.padStart(widths[i] ?? 0),
			)
			.join("  ");
	return [`\n## ${title}\n`, line(header), ...cells.map(line)].join("\n");
}

function statRows(prefix: string, before?: Stats, after?: Stats): Row[] {
	const pick = (s: Stats | undefined, f: (s: Stats) => number | null) =>
		s ? f(s) : null;
	const fields: [string, (s: Stats) => number | null][] = [
		["files", (s) => s.files],
		["code", (s) => s.code],
		["comment", (s) => s.comment],
		["cyclo sum", (s) => s.cyclo.sum],
		["cyclo p90", (s) => s.cyclo.p90],
		["fta mean", (s) => s.fta.mean],
		["fta p90", (s) => s.fta.p90],
		["halstead bugs", (s) => s.halstead.bugs],
		["type cov %", (s) => s.typeCoverage],
	];
	return fields.map(([name, f]) => [
		`${prefix}${name}`,
		pick(before, f),
		pick(after, f),
	]);
}

function keyed(
	title: string,
	before: Record<string, Stats>,
	after: Record<string, Stats>,
	labels: [string, string],
): string {
	const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
	const rows: Row[] = keys.flatMap((key): Row[] => [
		[`${key}: code`, before[key]?.code ?? null, after[key]?.code ?? null],
		[
			`${key}: cyclo sum`,
			before[key]?.cyclo.sum ?? null,
			after[key]?.cyclo.sum ?? null,
		],
		[
			`${key}: fta mean`,
			before[key]?.fta.mean ?? null,
			after[key]?.fta.mean ?? null,
		],
	]);
	return table(title, rows, labels);
}

/// Modules ranked by how much their code and cyclomatic sum changed.
function movers(
	before: Snapshot,
	after: Snapshot,
	labels: [string, string],
	limit = 12,
): string {
	const ids = [
		...new Set([
			...Object.keys(before.byModule),
			...Object.keys(after.byModule),
		]),
	];
	const change = (id: string) =>
		Math.abs(
			(after.byModule[id]?.code ?? 0) - (before.byModule[id]?.code ?? 0),
		) +
		10 *
			Math.abs(
				(after.byModule[id]?.cyclo.sum ?? 0) -
					(before.byModule[id]?.cyclo.sum ?? 0),
			);
	const top = ids
		.filter((id) => change(id) > 0)
		.sort((a, b) => change(b) - change(a))
		.slice(0, limit);
	const rows: Row[] = top.flatMap((id): Row[] => [
		[
			`${id}: code`,
			before.byModule[id]?.code ?? null,
			after.byModule[id]?.code ?? null,
		],
		[
			`${id}: cyclo sum`,
			before.byModule[id]?.cyclo.sum ?? null,
			after.byModule[id]?.cyclo.sum ?? null,
		],
		[
			`${id}: instability`,
			before.byModule[id]?.instability ?? null,
			after.byModule[id]?.instability ?? null,
		],
	]);
	return table(`Modules that moved the most (top ${limit})`, rows, labels);
}

export function compare(before: Snapshot, after: Snapshot): string {
	const labels: [string, string] = [before.version, after.version];
	const headline: Row[] = [
		...statRows("product ", before.totals.product, after.totals.product),
		...statRows("all ", before.totals.all, after.totals.all),
		["module cycles", before.architecture.cycles, after.architecture.cycles],
		[
			"upward imports",
			before.architecture.tierViolations,
			after.architecture.tierViolations,
		],
		["test files", before.tests.files, after.tests.files],
		["test cases", before.tests.cases, after.tests.cases],
		[
			"mutation score",
			before.mutation?.score ?? null,
			after.mutation?.score ?? null,
		],
	];
	const leaving = before.worst
		.filter((w) => !after.worst.some((x) => x.file === w.file))
		.map((w) => `  - ${w.file} (${w.fta})`);
	const entering = after.worst
		.filter((w) => !before.worst.some((x) => x.file === w.file))
		.map((w) => `  + ${w.file} (${w.fta})`);
	return [
		`# Metrics ${before.version} → ${after.version}`,
		table("Headline", headline, labels),
		keyed("Per layer", before.byLayer, after.byLayer, labels),
		keyed("Per file type", before.byType, after.byType, labels),
		movers(before, after, labels),
		"\n## Worst files (FTA score)\n",
		...(leaving.length + entering.length
			? [...leaving, ...entering]
			: ["  (same files)"]),
	].join("\n");
}
