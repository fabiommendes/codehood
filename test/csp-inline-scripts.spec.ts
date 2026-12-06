import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
	INLINE_SCRIPT_FILES,
	inlineScriptContents,
	inlineScriptHashes,
	scriptHash,
} from "../scripts/lib/csp";

const ROOT = path.resolve(import.meta.dirname, "..");

/// Every `.astro` file under `dir`, relative to the project root.
function astroFiles(dir: string): string[] {
	return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(
		(entry) => {
			const file = path.posix.join(dir, entry.name);
			if (entry.isDirectory()) return astroFiles(file);
			return entry.name.endsWith(".astro") ? [file] : [];
		},
	);
}

test("every <script is:inline> without src is in the list the policy hashes", () => {
	const listed = new Set<string>(INLINE_SCRIPT_FILES);
	const unhashed = astroFiles("src").filter(
		(file) =>
			!listed.has(file) &&
			inlineScriptContents(readFileSync(path.join(ROOT, file), "utf8")).length >
				0,
	);

	expect(
		unhashed,
		"add these files to INLINE_SCRIPT_FILES in scripts/lib/csp.ts: the Content-Security-Policy blocks an inline script with no hash",
	).toEqual([]);
});

test("the listed files hold inline scripts, and each has its hash", () => {
	const hashes = inlineScriptHashes(ROOT);

	for (const file of INLINE_SCRIPT_FILES) {
		const contents = inlineScriptContents(
			readFileSync(path.join(ROOT, file), "utf8"),
		);
		expect(contents.length, file).toBeGreaterThan(0);
		for (const content of contents)
			expect(hashes).toContain(scriptHash(content));
	}
});

test("the first inline script of the layout turns the Zod eval probe off", () => {
	const [first] = inlineScriptContents(
		readFileSync(path.join(ROOT, "src/layouts/Layout.astro"), "utf8"),
	);

	expect(first).toContain("globalThis.__zod_globalConfig = { jitless: true };");
});

test("scriptHash is the base64 SHA-256 of the text", () => {
	expect(scriptHash("")).toBe(
		"sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=",
	);
});
