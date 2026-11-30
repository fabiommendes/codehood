/**
 * Step 4: `tmp/deps/index.html`, one self-contained file. The viewer under
 * `viewer/` is bundled with esbuild and inlined with its stylesheet and the
 * data; the only external request is elkjs, pinned, from jsDelivr.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import type { DepsData } from "./types";

const viewerDir = path.join(
	path.dirname(fileURLToPath(import.meta.url)),
	"viewer",
);

/// JSON that is safe inside a `<script>` element.
function inlineJson(value: unknown): string {
	return JSON.stringify(value).replace(/</g, "\\u003c");
}

export async function buildPage(data: DepsData): Promise<string> {
	const bundle = await build({
		entryPoints: [path.join(viewerDir, "main.ts")],
		bundle: true,
		format: "iife",
		target: "es2022",
		minifyWhitespace: true,
		write: false,
		logLevel: "warning",
	});
	const script = bundle.outputFiles[0]?.text ?? "";
	const read = (name: string) =>
		fs.readFileSync(path.join(viewerDir, name), "utf8");
	// Function replacements: the content may hold `$&` and friends.
	const fill = (page: string, slot: string, content: string) => {
		if (!page.includes(slot))
			throw new Error(`page.html lost the slot ${slot}`);
		return page.replace(slot, () => slot.replace("><", `>${content}<`));
	};
	let page = read("page.html");
	page = fill(page, '<style data-slot="style"></style>', read("style.css"));
	page = fill(
		page,
		'<script id="deps-data" type="application/json"></script>',
		inlineJson(data),
	);
	return fill(
		page,
		'<script data-slot="viewer"></script>',
		script.replace(/<\/script/g, "<\\/script"),
	);
}
