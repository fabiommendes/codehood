/**
 * Rebuilds the pre-built component fixtures in `src/fixtures/components/`.
 *
 * Copies the source of each example from a `codehood-components` checkout,
 * builds the copy with that checkout's CLI (needs `elm` 0.19.2 in the PATH and
 * network the first time) and records the CLI version and commit next to the
 * artifact. The seed serves that artifact without running the CLI.
 *
 * The checkout is `$CODEHOOD_COMPONENTS_DIR`, or `../codehood-components`, with
 * its `dist/` built (`pnpm run build` there).
 */
import { execFileSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"..",
);
const fixturesDir = path.join(rootDir, "src/fixtures/components");
const checkout = path.resolve(
	process.env.CODEHOOD_COMPONENTS_DIR ??
		path.join(rootDir, "../codehood-components"),
);

/// The examples that become fixtures, by the folder they have in `examples/`.
const EXAMPLES = ["sorting"];

/// Folders of an example that are not source: build output and caches.
const NOT_SOURCE = new Set([
	"dist",
	".out",
	".codehood",
	"elm-stuff",
	"node_modules",
]);

/// Whether a path of an example is part of it, and not build output or a cache.
const isPartOfExample = (file: string) => !NOT_SOURCE.has(path.basename(file));

function fail(message: string): never {
	console.error(`components:fixtures: ${message}`);
	process.exit(1);
}

/// The commit of the checkout, or null when it is not a git checkout; fails when `examples/<name>` has uncommitted changes.
function checkoutCommit(name: string): string | null {
	const git = (...args: string[]) =>
		execFileSync("git", ["-C", checkout, ...args], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	try {
		const commit = git("rev-parse", "HEAD");
		if (git("status", "--porcelain", "--", `examples/${name}`)) {
			fail(
				`examples/${name} has uncommitted changes in ${checkout}: commit them first, since the fixture records the commit`,
			);
		}
		return commit;
	} catch {
		return null;
	}
}

const cliScript = path.join(checkout, "bin/codehood-components.js");
if (!existsSync(cliScript)) {
	fail(`${cliScript} not found: set CODEHOOD_COMPONENTS_DIR`);
}
if (!existsSync(path.join(checkout, "dist/cli.js"))) {
	fail(`${checkout} is not built: run \`pnpm run build\` there`);
}
const cliVersion = (
	JSON.parse(readFileSync(path.join(checkout, "package.json"), "utf8")) as {
		version: string;
	}
).version;

mkdirSync(path.join(rootDir, "tmp"), { recursive: true });
const scratch = mkdtempSync(path.join(rootDir, "tmp", "components-fixtures-"));
try {
	for (const name of EXAMPLES) {
		const example = path.join(checkout, "examples", name);
		if (!existsSync(example)) fail(`${example} not found`);
		const commit = checkoutCommit(name);
		const source = path.join(scratch, name, "source");
		const out = path.join(scratch, name, "out");
		cpSync(example, source, {
			recursive: true,
			filter: isPartOfExample,
		});
		const frozen = existsSync(path.join(source, "component.lock.json"));
		execFileSync(
			process.execPath,
			[
				cliScript,
				"build",
				source,
				"--out",
				out,
				...(frozen ? ["--frozen-lockfile"] : []),
			],
			{ stdio: "inherit" },
		);

		const target = path.join(fixturesDir, name);
		rmSync(target, { recursive: true, force: true });
		mkdirSync(path.join(target, "artifact"), { recursive: true });
		// The build wrote its caches into its copy, so the fixture copies the example again.
		cpSync(example, path.join(target, "source"), {
			recursive: true,
			filter: isPartOfExample,
		});
		for (const entry of readdirSync(out)) {
			cpSync(path.join(out, entry), path.join(target, "artifact", entry), {
				recursive: true,
			});
		}
		const meta = {
			cliVersion,
			cliCommit: commit,
			origin: `examples/${name}`,
		};
		writeFileSync(
			path.join(target, "fixture.json"),
			`${JSON.stringify(meta, null, 2)}\n`,
		);
		console.log(`components:fixtures: ${name} built by ${cliVersion}`);
	}
} finally {
	rmSync(scratch, { recursive: true, force: true });
}
