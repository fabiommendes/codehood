import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { type BuildIndex, buildIndex } from "@/services/component-build";

/// Where the pre-built components live: one folder per component, with `source/`, `artifact/` and `fixture.json`.
export const COMPONENT_FIXTURES_DIR = "src/fixtures/components";

/// What `pnpm run components:fixtures` records about a build of a fixture.
const fixtureMeta = z.object({
	/// The version of `codehood-components` that built `artifact/`.
	cliVersion: z.string().min(1),
	/// The commit of the `codehood-components` checkout that built it, when there was one.
	cliCommit: z.string().nullable(),
	/// The folder of the checkout the source was copied from.
	origin: z.string().min(1),
});

/** A file of a fixture: its path inside the folder and its bytes. */
export interface ComponentFixtureFile {
	path: string;
	bytes: Buffer;
}

/** A component with its source and the artifact its build produced. */
export interface ComponentFixture {
	name: string;
	meta: z.infer<typeof fixtureMeta>;
	/// The source tree, as a push sends it.
	source: ComponentFixtureFile[];
	/// What a build stores: `component.js` and the assets, under their artifact paths.
	artifact: ComponentFixtureFile[];
	index: BuildIndex;
}

/// Every file under `dir`, as paths relative to it, in a fixed order.
function filesUnder(dir: string, prefix = ""): string[] {
	const found: string[] = [];
	for (const entry of readdirSync(path.join(dir, prefix), {
		withFileTypes: true,
	})) {
		const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
		if (entry.isDirectory()) found.push(...filesUnder(dir, relative));
		else found.push(relative);
	}
	return found.sort();
}

/**
 * Reads the fixture `name` from `src/fixtures/components/<name>/`.
 *
 * @throws If the folder is missing or its `index.json` or `fixture.json` is invalid.
 */
export function readComponentFixture(name: string): ComponentFixture {
	const root = path.resolve(process.cwd(), COMPONENT_FIXTURES_DIR, name);
	const read = (file: string) => readFileSync(path.join(root, file));
	const meta = fixtureMeta.parse(JSON.parse(read("fixture.json").toString()));
	const index = buildIndex.parse(
		JSON.parse(read("artifact/index.json").toString()),
	);
	const source = filesUnder(path.join(root, "source")).map((file) => ({
		path: file,
		bytes: read(`source/${file}`),
	}));
	const artifact = [
		"component.js",
		...index.assets.map((asset) => `assets/${asset.path}`),
	].map((file) => ({ path: file, bytes: read(`artifact/${file}`) }));
	return { name, meta, source, artifact, index };
}
