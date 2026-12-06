/**
 * The one place that decides how files become modules and what the intended
 * architecture is. Everything else in `scripts/deps/` reads from here.
 */

import type { Group } from "./types";

export type CollapseRule = {
	/** Folder prefix, no trailing slash. `*` matches one path segment. */
	prefix: string;
	/** Collapse to the first `depth` path segments below the repository root. */
	depth?: number;
	/** Or collapse everything under `prefix` into this fixed module id. */
	module?: string;
};

export type Tier = {
	name: string;
	/**
	 * Module id prefixes; the longest match across all tiers wins. `=id`
	 * matches that module alone.
	 */
	modules: string[];
};

export const CONFIG = {
	/** Folders handed to dependency-cruiser. */
	roots: ["src", "test", "scripts", "packages"],
	/** Regular expressions (dependency-cruiser syntax) of paths left out. */
	exclude: [
		"(^|/)node_modules/",
		"^src/generated/",
		"^dist/",
		"^tmp/(?!deps/shadow-)",
		"^\\.\\./",
		"(^|/)\\.tmp/",
		"^src/runner/plugins/elm/packages/",
		"\\.d\\.ts$",
		"\\.css$",
		"(^|/)playwright\\.config\\.ts$",
	],
	/** Regular expressions; the first match decides the group of a file. */
	groups: [
		{ pattern: "^packages/[^/]+/test/", group: "test" },
		{ pattern: "^src/runner/plugins/[^/]+/test/", group: "test" },
		{ pattern: "^src/", group: "src" },
		{ pattern: "^packages/", group: "packages" },
		{ pattern: "^test/", group: "test" },
		{ pattern: "^scripts/", group: "scripts" },
	] satisfies { pattern: string; group: Group }[],

	/**
	 * File -> module. Ordered: the first rule whose prefix contains the file
	 * wins, so specific prefixes come first. `*` stands for one path segment.
	 * A file shallower than `depth` falls into its own folder
	 * (`src/components/Foo.astro` -> `src/components`).
	 */
	collapse: [
		{ prefix: "src/pages/[discipline]/[course]", depth: 5 },
		{ prefix: "src/pages", depth: 3 },
		{ prefix: "src/components", depth: 3 },
		{ prefix: "src/core/schemas", depth: 3 },
		// `src/db/index.ts` gathers every service into `db`: it sits above
		// `src/db/services`, which sits above the rest of `src/db`. The seed
		// uses the facade, so it sits above it too.
		{ prefix: "src/db/index.ts", module: "src/db/index" },
		{ prefix: "src/db/bootstrap.ts", module: "src/db/bootstrap" },
		{ prefix: "src/db/bootstrap-assignments.ts", module: "src/db/bootstrap" },
		{ prefix: "src/db/bootstrap-components.ts", module: "src/db/bootstrap" },
		{ prefix: "src/db/services", depth: 3 },
		{ prefix: "src/services", depth: 3 },
		{ prefix: "src/runner/plugins/*/test", module: "test/runner-plugins" },
		{ prefix: "src/runner/plugins", depth: 3 },
		{ prefix: "src", depth: 2 },
		{ prefix: "packages/*/test", module: "test/packages" },
		{ prefix: "packages", depth: 2 },
		{ prefix: "test", depth: 2 },
		{ prefix: "scripts", module: "scripts" },
	] satisfies CollapseRule[],
	/**
	 * A module with fewer files than this is folded into the module of its
	 * parent folder, so one-page folders do not become nodes of their own.
	 * A module named by a `module` rule is never folded.
	 */
	foldSmallerThan: 3,

	/**
	 * The intended architecture, lowest tier first: a module may import its own
	 * tier and the ones before it. This is a hypothesis read from AGENTS.md,
	 * not something the code enforces. It only feeds the "upward imports"
	 * section of the report and the proposed lint rules; the layers themselves
	 * are computed from the imports alone.
	 */
	tiers: [
		{
			name: "base",
			// `core/schemas` types its fields with the slug rules of `urls` and
			// the self-contained format of `mdq`, so both sit down here.
			modules: [
				"src/typing",
				"src/utils",
				"src/core",
				"src/i18n",
				"src/mdq",
				"src/urls",
				"packages",
			],
		},
		{
			name: "domínio",
			modules: ["src/forms", "src/config", "src/runner"],
		},
		{ name: "serviços puros", modules: ["src/services"] },
		// Measures what runs above it (the performance log of `perf/`, and later
		// others). `db/client.ts` and `db/define-service.ts` wrap themselves in
		// it, so it reaches neither `db` nor anything above.
		{ name: "instrumentação", modules: ["src/instrumentation"] },
		{ name: "dados", modules: ["src/db", "src/auth", "src/fixtures"] },
		{
			name: "interface",
			modules: [
				"src/loaders",
				"src/ui",
				"src/api",
				"src/actions",
				"src/rpc",
				"src/commands",
				"=src",
			],
		},
		{ name: "componentes", modules: ["src/components", "src/layouts"] },
		{ name: "páginas", modules: ["src/pages"] },
	] satisfies Tier[],

	/** Groups that make up the architecture view; the rest is tooling. */
	architectureGroups: ["src", "packages"] satisfies Group[],
	outDir: "tmp/deps",
	/** The shadows of a run go to `<shadowDir>-<pid>-<random>`; the report shows this base. */
	shadowDir: "tmp/deps/shadow",
};

export type Config = typeof CONFIG;
