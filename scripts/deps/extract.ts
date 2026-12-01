/**
 * Step 1: the file-level import graph, from dependency-cruiser.
 *
 * The cruiser resolves tsconfig `paths` (`@/*` and the virtual `codehood:*`
 * ids, which tsconfig maps to their Node implementation) and tells type-only
 * imports apart (`tsPreCompilationDeps`). `.astro` files go through the shadow
 * tree of `astro.ts`.
 */

import "./ts-redirect";
import fs from "node:fs";
import path from "node:path";
import { cruise, type IModule } from "dependency-cruiser";
import extractTSConfig from "dependency-cruiser/config-utl/extract-ts-config";
import { unshadow, writeShadowTree } from "./astro";
import type { BuiltinImport } from "./browser";
import { CONFIG } from "./config";
import { enforcedRules, proposedRules } from "./rules";
import type {
	FileEdge,
	FileGraph,
	FileNode,
	Group,
	ImportKind,
	RuleViolation,
} from "./types";

const KIND_STRENGTH: Record<ImportKind, number> = {
	type: 0,
	dynamic: 1,
	value: 2,
};

function groupOf(file: string): Group | undefined {
	return CONFIG.groups.find((g) => new RegExp(g.pattern).test(file))?.group;
}

function kindOf(dependencyTypes: readonly string[], dynamic: boolean) {
	// `type-import` is the `import("x").Foo` type expression.
	if (
		dependencyTypes.includes("type-only") ||
		dependencyTypes.includes("type-import")
	) {
		return "type" satisfies ImportKind;
	}
	return (dynamic ? "dynamic" : "value") satisfies ImportKind;
}

/// 1-based line of the first quoted occurrence of `spec`, or 0.
function lineOf(lines: string[], spec: string): number {
	const index = lines.findIndex(
		(line) => line.includes(`"${spec}"`) || line.includes(`'${spec}'`),
	);
	return index + 1;
}

export type Extraction = {
	graph: FileGraph;
	/** Violations of the proposed lint rules found by this run, per rule. */
	ruleViolations: Record<string, number>;
	/** Every violation of the enforced rules. */
	enforced: RuleViolation[];
	/** The runtime imports of Node built-ins, per file; the graph leaves them out. */
	builtins: Map<string, BuiltinImport[]>;
};

/**
 * Extracts the import graph of the repository.
 *
 * The `.astro` shadows go to a directory of this run alone, removed at the end,
 * so that two runs at once (two `pnpm run lint` in one checkout) do not delete
 * each other's files. Directories left by a run that was killed are removed
 * once their process is gone.
 */
export async function extract(repoRoot: string): Promise<Extraction> {
	const outDir = path.join(repoRoot, CONFIG.outDir);
	fs.mkdirSync(outDir, { recursive: true });
	removeStaleShadows(outDir);
	const shadowDir = fs.mkdtempSync(
		path.join(outDir, `${SHADOW_PREFIX}${process.pid}-`),
	);
	try {
		return await extractWith(repoRoot, path.relative(repoRoot, shadowDir));
	} finally {
		fs.rmSync(shadowDir, { recursive: true, force: true });
	}
}

const SHADOW_PREFIX = "shadow-";

/// Removes the shadow directories whose run has ended: the old fixed `shadow`
/// and every `shadow-<pid>-*` whose process no longer exists.
function removeStaleShadows(outDir: string): void {
	for (const entry of fs.readdirSync(outDir)) {
		const match = /^shadow(?:-(\d+)-.*)?$/.exec(entry);
		if (!match) continue;
		const pid = match[1] === undefined ? null : Number(match[1]);
		if (pid !== null && isAlive(pid)) continue;
		fs.rmSync(path.join(outDir, entry), { recursive: true, force: true });
	}
}

/// Whether a process with `pid` exists.
function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		// EPERM: it exists but belongs to someone else.
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

async function extractWith(
	repoRoot: string,
	shadowDir: string,
): Promise<Extraction> {
	const shadowCount = writeShadowTree(repoRoot, ["src"], shadowDir);
	console.info(`deps: ${shadowCount} .astro files shadowed`);

	const tsConfigFile = path.join(repoRoot, "tsconfig.json");
	const result = await cruise(
		[...CONFIG.roots, shadowDir],
		{
			baseDir: repoRoot,
			tsPreCompilationDeps: true,
			tsConfig: { fileName: tsConfigFile },
			exclude: { path: CONFIG.exclude },
			doNotFollow: { path: ["node_modules"] },
			moduleSystems: ["es6", "cjs"],
			// The proposed rules are evaluated only to size them in the report.
			ruleSet: {
				forbidden: [
					...(enforcedRules(`${shadowDir}/`).forbidden ?? []),
					...(proposedRules(CONFIG.tiers, `${shadowDir}/`).forbidden ?? []),
				],
			},
			validate: true,
			enhancedResolveOptions: {
				extensions: [".ts", ".tsx", ".js", ".mjs", ".cjs", ".json"],
				conditionNames: ["import", "types", "node", "default"],
				exportsFields: ["exports"],
			},
		},
		undefined,
		{ tsConfig: extractTSConfig(tsConfigFile) },
	);
	if (typeof result.output === "string") {
		throw new Error("dependency-cruiser returned text instead of its graph");
	}

	const files = new Map<string, FileNode>();
	const sources = new Map<string, string[]>();
	const cruised: IModule[] = result.output.modules;
	// The real `.astro` files also show up, as import targets with no
	// dependencies of their own; their shadow carries the imports.
	for (const module of cruised) {
		const id = unshadow(module.source, shadowDir);
		const group = groupOf(id);
		if (!group || module.coreModule || module.couldNotResolve) continue;
		const abs = path.join(repoRoot, id);
		if (files.has(id) || !fs.existsSync(abs)) continue;
		const lines = fs.readFileSync(abs, "utf8").split("\n");
		sources.set(id, lines);
		files.set(id, { id, group, lines: lines.length });
	}

	const edges = new Map<string, FileEdge>();
	const external: Record<string, number> = {};
	const builtins = new Map<string, BuiltinImport[]>();
	for (const module of cruised) {
		const from = unshadow(module.source, shadowDir);
		if (!files.has(from)) continue;
		const shadowed = from !== module.source;
		for (const dep of module.dependencies) {
			if (dep.coreModule) {
				if (kindOf(dep.dependencyTypes, dep.dynamic) === "type") continue;
				const list = builtins.get(from) ?? [];
				list.push({
					spec: dep.module,
					line: lineOf(sources.get(from) ?? [], dep.module),
				});
				builtins.set(from, list);
				continue;
			}
			const to = unshadow(dep.resolved, shadowDir);
			if (dep.couldNotResolve || !files.has(to)) {
				// Paths that left the cruised folders (a package.json) are not ids.
				if (!/^[./]/.test(dep.module)) {
					external[dep.module] = (external[dep.module] ?? 0) + 1;
				}
				continue;
			}
			if (to === from) continue;
			const kind = kindOf(dep.dependencyTypes, dep.dynamic);
			const key = `${from}\n${to}`;
			const known = edges.get(key);
			if (known && KIND_STRENGTH[known.kind] >= KIND_STRENGTH[kind]) continue;
			// A shadow holds absolute specifiers; show the path as the file has it.
			const spec =
				shadowed && path.isAbsolute(dep.module)
					? relativeSpec(repoRoot, from, dep.module)
					: dep.module;
			const line = lineOf(sources.get(from) ?? [], spec);
			edges.set(key, { from, to, kind, spec, line });
		}
	}

	const enforcedNames = new Set(
		(enforcedRules("").forbidden ?? []).map((rule) => rule.name),
	);
	const ruleViolations: Record<string, number> = {};
	const enforced: RuleViolation[] = [];
	for (const violation of result.output.summary.violations) {
		const name = violation.rule.name;
		if (enforcedNames.has(name)) {
			enforced.push({
				rule: name,
				from: unshadow(violation.from, shadowDir),
				to: unshadow(violation.to, shadowDir),
			});
			continue;
		}
		ruleViolations[name] = (ruleViolations[name] ?? 0) + 1;
	}

	const graph: FileGraph = {
		generatedAt: new Date().toISOString(),
		files: [...files.values()].sort((a, b) => a.id.localeCompare(b.id)),
		edges: [...edges.values()].sort(
			(a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to),
		),
		external: Object.fromEntries(
			Object.entries(external).sort(([a], [b]) => a.localeCompare(b)),
		),
	};
	return { graph, ruleViolations, enforced, builtins };
}

function relativeSpec(repoRoot: string, from: string, absolute: string) {
	const fromDir = path.dirname(path.join(repoRoot, from));
	const rel = path.relative(fromDir, absolute).split(path.sep).join("/");
	return rel.startsWith(".") ? rel : `./${rel}`;
}
