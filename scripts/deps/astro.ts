/**
 * dependency-cruiser cannot read `.astro` files. For each one this writes a
 * "shadow" TypeScript file holding only its code: the frontmatter and the
 * bundled `<script>` blocks. Everything else is blanked out, character by
 * character, so an import keeps the line number it has in the `.astro` file.
 *
 * The shadow lives outside `src/`, so relative specifiers are rewritten to
 * absolute paths. The cruiser then resolves them like any other import, and
 * `extract.ts` maps the shadow back to the `.astro` path.
 */

import fs from "node:fs";
import path from "node:path";

const SHADOW_SUFFIX = ".shadow.ts";

/// `[start, end)` offsets of the code regions of an Astro source.
function codeRegions(source: string): [number, number][] {
	const regions: [number, number][] = [];
	let rest = 0;
	const frontmatter = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(
		source,
	);
	if (frontmatter) {
		const start = source.indexOf("\n") + 1;
		regions.push([start, start + (frontmatter[1]?.length ?? 0)]);
		rest = frontmatter[0].length;
	}
	// `is:inline` scripts reach the browser untouched: their imports, if any,
	// are not resolved by the bundler. Scripts with `src` have no body.
	const script = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/g;
	script.lastIndex = rest;
	for (let m = script.exec(source); m; m = script.exec(source)) {
		const attributes = m[1] ?? "";
		if (/\bis:inline\b|\bsrc=/.test(attributes)) continue;
		const start = m.index + m[0].indexOf(">") + 1;
		regions.push([start, start + (m[2]?.length ?? 0)]);
	}
	return regions;
}

/// The code of an Astro source, with every other character blanked.
export function astroToTypeScript(source: string, fileDir: string): string {
	const out = source.replace(/[^\n]/g, " ").split("");
	for (const [start, end] of codeRegions(source)) {
		for (let i = start; i < end; i++) out[i] = source[i] ?? " ";
	}
	// Relative specifiers no longer resolve from the shadow folder.
	return out
		.join("")
		.replace(
			/(\bfrom\s*|\bimport\s*\(?\s*)(["'])(\.{1,2}\/[^"'\n]*)\2/g,
			(_all, head: string, quote: string, spec: string) =>
				`${head}${quote}${path.resolve(fileDir, spec)}${quote}`,
		);
}

function* walk(dir: string): Generator<string> {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) yield* walk(full);
		else if (entry.name.endsWith(".astro")) yield full;
	}
}

/**
 * Writes the shadow tree for every `.astro` under `roots`. Returns how many
 * files it wrote.
 */
export function writeShadowTree(
	repoRoot: string,
	roots: string[],
	shadowDir: string,
): number {
	const target = path.join(repoRoot, shadowDir);
	fs.rmSync(target, { recursive: true, force: true });
	let count = 0;
	for (const root of roots) {
		const absRoot = path.join(repoRoot, root);
		if (!fs.existsSync(absRoot)) continue;
		for (const file of walk(absRoot)) {
			const rel = path.relative(repoRoot, file);
			const shadow = path.join(target, rel + SHADOW_SUFFIX);
			fs.mkdirSync(path.dirname(shadow), { recursive: true });
			const source = fs.readFileSync(file, "utf8");
			fs.writeFileSync(shadow, astroToTypeScript(source, path.dirname(file)));
			count++;
		}
	}
	return count;
}

/// The `.astro` path a shadow file stands for, or the path itself.
export function unshadow(file: string, shadowDir: string): string {
	const prefix = `${shadowDir}/`;
	if (!file.startsWith(prefix) || !file.endsWith(SHADOW_SUFFIX)) return file;
	return file.slice(prefix.length, -SHADOW_SUFFIX.length);
}
