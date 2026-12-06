/**
 * The `index.json` a build writes, and the checks that make an artifact safe
 * to read back: the builder is not trusted, so every path and file it names
 * is verified before the server reads it.
 */

import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

/// A relative path of at most 8 segments, with no `.`, `..` or leading slash.
const artifactPath = z
	.string()
	.max(200)
	.regex(/^[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*){0,7}$/);

/** The shape of the `index.json` that `codehood-components build` writes. */
export const buildIndex = z.object({
	name: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
	tag: z.string().regex(/^codehood-u-[0-9a-f]{12,64}$/),
	hash: z.string().regex(/^[0-9a-f]{12,64}$/),
	cliVersion: z.string().min(1).max(64),
	componentVersion: z.string().min(1).max(64),
	main: z.string().min(1).max(200),
	files: z
		.array(artifactPath)
		.min(1)
		.max(16)
		.refine((files) => files.includes("component.js"), {
			message: "files must list component.js",
		}),
	assets: z
		.array(
			z.object({ path: artifactPath, bytes: z.number().int().nonnegative() }),
		)
		.max(500),
	/// Set when the build used a `fabiommendes/codehood-component` that is not the vendored one.
	devPackage: z.boolean().optional(),
});

/** A validated `index.json`. */
export type BuildIndex = z.infer<typeof buildIndex>;

/// Reads a file as a regular file, never through a symlink.
async function isRegularFile(file: string): Promise<boolean> {
	try {
		return (await lstat(file)).isFile();
	} catch {
		return false;
	}
}

/**
 * Reads and validates the `index.json` in `outDir`, and checks that every file
 * it lists exists there as a regular file (a symlink would let the builder
 * point the server at its own files).
 *
 * @returns the index, or the reason it was refused.
 */
export async function readArtifact(
	outDir: string,
): Promise<{ ok: true; index: BuildIndex } | { ok: false; reason: string }> {
	let text: string;
	try {
		text = await readFile(path.join(outDir, "index.json"), "utf8");
	} catch {
		return { ok: false, reason: "the build wrote no index.json" };
	}
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch {
		return { ok: false, reason: "index.json is not valid JSON" };
	}
	const parsed = buildIndex.safeParse(json);
	if (!parsed.success) {
		return {
			ok: false,
			reason: `index.json is invalid: ${z.prettifyError(parsed.error)}`,
		};
	}
	const index = parsed.data;
	const listed = [
		...index.files.map((file) => path.join(outDir, file)),
		...index.assets.map((asset) => path.join(outDir, "assets", asset.path)),
	];
	for (const file of listed) {
		if (!(await isRegularFile(file))) {
			return {
				ok: false,
				reason: `index.json lists ${path.relative(outDir, file)}, which is not a regular file`,
			};
		}
	}
	return { ok: true, index };
}
