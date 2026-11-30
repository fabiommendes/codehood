/**
 * Splits the files `stryker.config.mjs` mutates into shards CI runs side by
 * side (.github/workflows/mutation.yml), and prints them as a JSON matrix:
 *
 *   [{ "shard": 1, "mutate": "src/a.ts,src/b.ts:1-412" }, ...]
 *
 * One runner takes well over a day for every mutant of the core, so each shard
 * gets at most `MUTATION_SHARD_LINES` lines (400 by default, about 220
 * mutants). Small files share a shard; a long one is cut in parts, each a
 * Stryker line range, at the blank line nearest the cut.
 *
 * Stryker only mutates code that lies wholly inside a range, so the handful of
 * mutants that span a cut (the body of the function or the object literal the
 * cut falls in) are tested in no shard. They replace a whole function or
 * object, which any test that reaches it notices, so the score barely moves.
 *
 *   pnpm exec tsx scripts/mutation/shards.ts
 */
import { globSync, readFileSync } from "node:fs";
import config from "../../stryker.config.mjs";

const MAX_LINES = Number(process.env.MUTATION_SHARD_LINES ?? 400);

interface Part {
	/// `file` or `file:start-end`, as Stryker's `--mutate` takes it.
	spec: string;
	lines: number;
}

/// The blank line nearest `target` within `[min, max]`, or `target` itself.
function nearestBlank(
	lines: string[],
	target: number,
	min: number,
	max: number,
): number {
	for (let offset = 0; offset <= max - min; offset++) {
		for (const line of [target - offset, target + offset]) {
			if (line >= min && line <= max && lines[line - 1]?.trim() === "") {
				return line;
			}
		}
	}
	return target;
}

/// The file whole, or cut into ranges of about the same size.
function partsOf(file: string): Part[] {
	const lines = readFileSync(file, "utf8").split("\n");
	// A file a little over the limit stays whole: every cut loses mutants.
	if (lines.length <= MAX_LINES * 1.25) {
		return [{ spec: file, lines: lines.length }];
	}
	const count = Math.ceil(lines.length / MAX_LINES);
	const size = lines.length / count;
	const parts: Part[] = [];
	let start = 1;
	for (let index = 1; index <= count; index++) {
		const end =
			index === count
				? lines.length
				: nearestBlank(
						lines,
						Math.round(index * size),
						start + 1,
						Math.min(lines.length - 1, Math.round((index + 0.5) * size)),
					);
		parts.push({ spec: `${file}:${start}-${end}`, lines: end - start + 1 });
		start = end + 1;
	}
	return parts;
}

const patterns: string[] = config.mutate;
const files = [
	...new Set(
		patterns.flatMap((pattern) =>
			globSync(pattern).filter((file) => /\.(ts|tsx|js|mjs)$/.test(file)),
		),
	),
].sort();

// First fit, longest parts first: few shards, none above the limit.
const shards: Part[][] = [];
for (const part of files.flatMap(partsOf).sort((a, b) => b.lines - a.lines)) {
	const shard = shards.find(
		(candidate) =>
			candidate.reduce((sum, { lines }) => sum + lines, 0) + part.lines <=
			MAX_LINES,
	);
	if (shard) shard.push(part);
	else shards.push([part]);
}

console.log(
	JSON.stringify(
		shards.map((parts, index) => ({
			shard: index + 1,
			mutate: parts
				.map(({ spec }) => spec)
				.sort()
				.join(","),
		})),
	),
);
