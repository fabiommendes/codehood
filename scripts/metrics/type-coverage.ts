/**
 * Share of identifiers whose type is not `any`, from `type-coverage-core`
 * (the engine of the `type-coverage` CLI) over the project's `tsconfig.json`.
 * `.astro` files are outside the TypeScript program, so they are not counted.
 *
 * type-coverage drives the TypeScript compiler API, which TypeScript 7.0 does
 * not ship; `ts-redirect` points it at the `typescript-6` alias, as it does
 * for dependency-cruiser.
 */

import "../deps/ts-redirect";
import { createRequire } from "node:module";
import path from "node:path";
import { lint } from "type-coverage-core";

const require = createRequire(import.meta.url);
export const TYPE_COVERAGE_VERSION: string = (
	require("type-coverage-core/package.json") as { version: string }
).version;

export type TypeCoverage = {
	/** Per file, keyed by the path relative to the repository root. */
	files: Map<string, { typed: number; identifiers: number }>;
};

export async function typeCoverage(repoRoot: string): Promise<TypeCoverage> {
	const result = await lint(repoRoot, {
		strict: false,
		fileCounts: true,
		ignoreCatch: true,
		ignoreFiles: ["src/generated/**"],
	});
	const files = new Map<string, { typed: number; identifiers: number }>();
	for (const [file, counts] of result.fileCounts) {
		const rel = path
			.relative(repoRoot, path.resolve(repoRoot, file))
			.split(path.sep)
			.join("/");
		files.set(rel, {
			typed: counts.correctCount,
			identifiers: counts.totalCount,
		});
	}
	return { files };
}
