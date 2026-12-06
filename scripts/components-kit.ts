/**
 * Writes the style kit of the interactive components where `codehood-components`
 * vendors it, and records its hash in `src/fixtures/components/kit.json`.
 *
 * The copy goes to `vendor/codehood-kit/component-kit.css` of the checkout,
 * `$CODEHOOD_COMPONENTS_DIR` or `../codehood-components`, with a `VENDORED.json`
 * saying which commit and which daisyUI built it. The checkout is not committed.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildComponentKit, kitRecord } from "./lib/component-kit";

const rootDir = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"..",
);
const checkout = path.resolve(
	process.env.CODEHOOD_COMPONENTS_DIR ??
		path.join(rootDir, "../codehood-components"),
);

const css = await buildComponentKit(rootDir);
const record = kitRecord(rootDir, css);
const commit = execFileSync("git", ["rev-parse", "HEAD"], {
	cwd: rootDir,
	encoding: "utf8",
}).trim();

writeFileSync(
	path.join(rootDir, "src/fixtures/components/kit.json"),
	`${JSON.stringify(record, null, 2)}\n`,
);

const target = path.join(checkout, "vendor/codehood-kit");
mkdirSync(target, { recursive: true });
writeFileSync(path.join(target, "component-kit.css"), css);
writeFileSync(
	path.join(target, "VENDORED.json"),
	`${JSON.stringify({ source: "codehood", commit, ...record }, null, 2)}\n`,
);
console.log(
	`kit: ${record.bytes} bytes, daisyUI ${record.daisyui}, written to ${target}`,
);
