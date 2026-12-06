/**
 * Content-Security-Policy hashes of the scripts Astro does not hash itself,
 * computed from the sources so that `astro.config.mjs` never carries a
 * hash copied by hand. See ADR 0024.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { generateHydrationScript } from "solid-js/web";

/// Files whose `<script is:inline>` elements without `src` the policy allows, relative to the project root.
export const INLINE_SCRIPT_FILES = [
	"src/layouts/Layout.astro",
	"src/pages/api/docs/index.astro",
	"src/pages/rpc/docs/index.astro",
] as const;

/// A `<script>` element of an `.astro` source: its attributes and its text.
const SCRIPT_ELEMENT = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;

/// Attributes that make Astro keep a script on the page as written.
const KEPT_ON_PAGE = /\b(?:is:inline|define:vars)\b/;

/// Contents of the `<script is:inline>` elements without `src` in an `.astro` source.
export function inlineScriptContents(source: string): string[] {
	return [...source.matchAll(SCRIPT_ELEMENT)]
		.filter(
			([, attributes = ""]) =>
				KEPT_ON_PAGE.test(attributes) && !/\bsrc\s*=/.test(attributes),
		)
		.map(([, , content = ""]) => content);
}

/// The hash of a script text as Astro's `scriptDirective.hashes` takes it: `sha256-<base64>`, unquoted.
export function scriptHash(content: string): `sha256-${string}` {
	const sum = createHash("sha256").update(content, "utf8").digest("base64");
	return `sha256-${sum}`;
}

/// Hashes of every inline script of {@link INLINE_SCRIPT_FILES}, plus the one Solid's hydration emits.
export function inlineScriptHashes(root: string): `sha256-${string}`[] {
	const contents = INLINE_SCRIPT_FILES.flatMap((file) =>
		inlineScriptContents(readFileSync(path.join(root, file), "utf8")),
	);
	const hydration = generateHydrationScript()
		.replace(/<!--xs-->$/, "")
		.replace(/^<script>/, "")
		.replace(/<\/script>$/, "");
	return [...new Set([...contents, hydration].map(scriptHash))];
}
