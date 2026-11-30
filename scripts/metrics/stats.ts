/**
 * Per-file measurements and how they roll up into a group of files (a
 * module, a layer, a file type, the whole tree).
 */

/** The four kinds of source file, kept apart because `.astro` files are
 * measured on the TSX that `@astrojs/compiler` generates, which adds a fixed
 * overhead per file. */
export type FileType = "ts" | "tsx" | "astro" | "js";

export type FileMetrics = {
	file: string;
	type: FileType;
	module: string;
	/** Tier name for product code, the group (`test`, `scripts`) otherwise. */
	layer: string;
	group: string;
	code: number;
	comment: number;
	blank: number;
	/** FTA's measurements; null when FTA could not parse the file. */
	cyclo: number | null;
	halsteadVolume: number | null;
	halsteadEffort: number | null;
	halsteadBugs: number | null;
	fta: number | null;
	assessment: string | null;
	/** Identifiers type-coverage saw in the file, and those not typed `any`. */
	typed: number | null;
	identifiers: number | null;
};

export type Distribution = {
	sum: number;
	mean: number;
	p90: number;
	max: number;
};

export type Stats = {
	files: number;
	code: number;
	comment: number;
	blank: number;
	cyclo: Distribution;
	halstead: { volume: number; effort: number; bugs: number };
	fta: { mean: number; p90: number };
	/** Typed identifiers over all identifiers, in percent; null without data. */
	typeCoverage: number | null;
};

export function round(value: number, digits = 1): number {
	const factor = 10 ** digits;
	return Math.round(value * factor) / factor;
}

/// Nearest-rank percentile of `values`, 0 for an empty list.
export function percentile(values: number[], p: number): number {
	if (values.length === 0) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	const rank = Math.ceil((p / 100) * sorted.length);
	return sorted[Math.max(0, rank - 1)] ?? 0;
}

function sum(values: number[]): number {
	return values.reduce((total, value) => total + value, 0);
}

function distribution(values: number[]): Distribution {
	return {
		sum: round(sum(values)),
		mean: round(values.length ? sum(values) / values.length : 0, 2),
		p90: round(percentile(values, 90)),
		max: round(values.length ? Math.max(...values) : 0),
	};
}

const known = (values: (number | null)[]) =>
	values.filter((value): value is number => value !== null);

export function summarize(files: FileMetrics[]): Stats {
	const ftaScores = known(files.map((f) => f.fta));
	const typed = sum(known(files.map((f) => f.typed)));
	const identifiers = sum(known(files.map((f) => f.identifiers)));
	return {
		files: files.length,
		code: sum(files.map((f) => f.code)),
		comment: sum(files.map((f) => f.comment)),
		blank: sum(files.map((f) => f.blank)),
		cyclo: distribution(known(files.map((f) => f.cyclo))),
		halstead: {
			volume: round(sum(known(files.map((f) => f.halsteadVolume))), 0),
			effort: round(sum(known(files.map((f) => f.halsteadEffort))), 0),
			bugs: round(sum(known(files.map((f) => f.halsteadBugs))), 2),
		},
		fta: {
			mean: round(ftaScores.length ? sum(ftaScores) / ftaScores.length : 0, 2),
			p90: round(percentile(ftaScores, 90), 2),
		},
		typeCoverage: identifiers ? round((100 * typed) / identifiers, 2) : null,
	};
}

/// `summarize` per value of `key`, keys in alphabetical order.
export function summarizeBy(
	files: FileMetrics[],
	key: (file: FileMetrics) => string,
): Record<string, Stats> {
	const groups = new Map<string, FileMetrics[]>();
	for (const file of files) {
		const k = key(file);
		groups.set(k, [...(groups.get(k) ?? []), file]);
	}
	return Object.fromEntries(
		[...groups.keys()].sort().map((k) => [k, summarize(groups.get(k) ?? [])]),
	);
}
