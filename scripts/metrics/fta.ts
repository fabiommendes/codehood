/**
 * Per-file cyclomatic complexity, Halstead measures and FTA score, from FTA
 * (https://ftaproject.dev, the `fta-cli` package).
 *
 * FTA walks a folder. The files to measure are mirrored into `mirrorDir`
 * (`.astro` files as their generated TSX, `<file>.astro.tsx`), so the run
 * sees exactly the file list of the module graph, and the results are mapped
 * back to the original paths.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { astroToTsx } from "./astro-tsx";

const require = createRequire(import.meta.url);
export const FTA_VERSION: string = (
	require("fta-cli/package.json") as { version: string }
).version;

export type FtaResult = {
	file_name: string;
	cyclo: number;
	halstead: {
		uniq_operators: number;
		uniq_operands: number;
		total_operators: number;
		total_operands: number;
		program_length: number;
		vocabulary_size: number;
		volume: number;
		difficulty: number;
		effort: number;
		time: number;
		bugs: number;
	};
	line_count: number;
	fta_score: number;
	assessment: string;
};

const ASTRO_SUFFIX = ".astro.tsx";

/// Folder of the `fta` build that `fta-cli` ships for each platform.
const FTA_TARGETS: Record<string, string> = {
	"linux-x64": "fta-x86_64-unknown-linux-musl",
	"linux-arm64": "fta-aarch64-unknown-linux-musl",
	"darwin-x64": "fta-x86_64-apple-darwin",
	"darwin-arm64": "fta-aarch64-apple-darwin",
};

/// The `fta` binary, called directly: `fta-cli`'s `runFta` takes no options.
function ftaBinary(): string {
	const target = FTA_TARGETS[`${process.platform}-${process.arch}`];
	if (!target) {
		throw new Error(
			`fta-cli has no build for ${process.platform}-${process.arch}`,
		);
	}
	const root = path.dirname(require.resolve("fta-cli/package.json"));
	return path.join(root, "binaries", target, "fta");
}

async function writeMirror(
	repoRoot: string,
	files: string[],
	mirrorDir: string,
	frontmatterOnly = false,
): Promise<void> {
	fs.rmSync(mirrorDir, { recursive: true, force: true });
	for (const file of files) {
		const source = fs.readFileSync(path.join(repoRoot, file), "utf8");
		const isAstro = file.endsWith(".astro");
		const target = path.join(mirrorDir, isAstro ? `${file}.tsx` : file);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(
			target,
			isAstro ? await astroToTsx(source, file, frontmatterOnly) : source,
		);
	}
	fs.writeFileSync(
		path.join(mirrorDir, "fta.json"),
		JSON.stringify({
			extensions: [
				".ts",
				".tsx",
				".mts",
				".cts",
				".js",
				".jsx",
				".mjs",
				".cjs",
			],
			exclude_directories: [],
			exclude_filenames: [],
			output_limit: 1_000_000,
			score_cap: 1_000_000,
			exclude_under: 0,
		}),
	);
}

function analyzeMirror(mirrorDir: string): Map<string, FtaResult> {
	const result = spawnSync(
		ftaBinary(),
		[mirrorDir, "--json", "--config-path", path.join(mirrorDir, "fta.json")],
		{ encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
	);
	if (result.status !== 0) {
		throw new Error(`fta failed (exit ${result.status}): ${result.stderr}`);
	}
	const out = new Map<string, FtaResult>();
	for (const r of JSON.parse(result.stdout) as FtaResult[]) {
		const rel = path
			.relative(mirrorDir, path.resolve(mirrorDir, r.file_name))
			.split(path.sep)
			.join("/");
		out.set(rel.endsWith(ASTRO_SUFFIX) ? rel.slice(0, -4) : rel, r);
	}
	return out;
}

export type FtaRun = {
	results: Map<string, FtaResult>;
	/** `.astro` files measured on their frontmatter alone. */
	frontmatterOnly: string[];
};

/// FTA's results for `files` (paths relative to `repoRoot`), keyed by path.
export async function runFta(
	repoRoot: string,
	files: string[],
	mirrorDir: string,
): Promise<FtaRun> {
	await writeMirror(repoRoot, files, mirrorDir);
	const results = analyzeMirror(mirrorDir);
	const failed = files.filter((f) => f.endsWith(".astro") && !results.has(f));
	if (failed.length > 0) {
		const fallbackDir = `${mirrorDir}-frontmatter`;
		await writeMirror(repoRoot, failed, fallbackDir, true);
		for (const [file, result] of analyzeMirror(fallbackDir)) {
			results.set(file, result);
		}
	}
	return { results, frontmatterOnly: failed.filter((f) => results.has(f)) };
}
