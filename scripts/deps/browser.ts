/**
 * Server code reachable from browser code, through any chain of runtime imports.
 *
 * `tools/lint/browser-imports.grit` refuses a server import written in a
 * browser file, but Grit reads one file at a time: an island that imports
 * `src/ui/foo.ts`, which imports `node:crypto`, passes it. This walks the
 * import graph from every browser file instead. Type-only imports are erased
 * and not followed; `import()` is, since Vite bundles its target too.
 */

import type { FileGraph, RuleViolation } from "./types";

export const BROWSER_RULE = {
	name: "browser-no-server",
	comment:
		"Código que vai para o navegador (`src/components/**/*.tsx`, `src/services/answer-edits/`) não alcança `@/db`, `@/config/instance`, `codehood:config` nem built-ins do Node por nenhuma cadeia de imports de execução.",
};

/// The files that ship to the browser: the scope `biome.json` gives the Grit rule.
const ROOTS = [/^src\/components\/.*\.tsx$/, /^src\/services\/answer-edits\//];
const NOT_ROOTS = new Set(["src/services/answer-edits/server-batch.ts"]);

/// The server modules no browser file may reach.
const SERVER = [/^src\/db\//, /^src\/config\/instance\.ts$/];

/// Virtual modules (`src/config/integration.ts`). The tsconfig maps them to
/// Node stand-ins, which is what the graph holds, but Vite serves the browser
/// constants frozen at build for `codehood:build` and `codehood:runners`, so
/// their edges are not followed. `codehood:config` is the server's own
/// configuration file and counts as server code.
const BUILD_CONSTANTS = new Set(["codehood:build", "codehood:runners"]);
const SERVER_VIRTUAL = new Set(["codehood:config"]);

/** A runtime import of a Node built-in (`node:fs`, `path`), which the graph leaves out. */
export type BuiltinImport = { spec: string; line: number };

/**
 * Every server module some browser file reaches, with the shortest chain.
 *
 * One violation per server module (or per file importing a built-in): `from`
 * is the browser file the chain starts at, `to` the server module or
 * `node:*` specifier, `via` the files in between.
 */
export function browserLeaks(
	graph: FileGraph,
	builtins: ReadonlyMap<string, readonly BuiltinImport[]>,
): RuleViolation[] {
	const next = new Map<string, string[]>();
	const virtual = new Map<string, string[]>();
	for (const edge of graph.edges) {
		if (edge.kind === "type" || BUILD_CONSTANTS.has(edge.spec)) continue;
		if (SERVER_VIRTUAL.has(edge.spec)) {
			virtual.set(edge.from, [...(virtual.get(edge.from) ?? []), edge.spec]);
			continue;
		}
		const list = next.get(edge.from) ?? [];
		list.push(edge.to);
		next.set(edge.from, list);
	}

	// Breadth first from every root at once, so each chain is a shortest one.
	const parent = new Map<string, string | null>();
	const queue: string[] = [];
	for (const file of graph.files) {
		if (NOT_ROOTS.has(file.id)) continue;
		if (!ROOTS.some((root) => root.test(file.id))) continue;
		parent.set(file.id, null);
		queue.push(file.id);
	}

	const leaks: RuleViolation[] = [];
	for (let i = 0; i < queue.length; i++) {
		const file = queue[i] as string;
		if (SERVER.some((server) => server.test(file))) {
			leaks.push(leak(file, file, parent));
			continue; // what it imports is reported through it
		}
		for (const builtin of builtins.get(file) ?? []) {
			leaks.push(leak(file, builtin.spec, parent));
		}
		for (const spec of virtual.get(file) ?? []) {
			leaks.push(leak(file, spec, parent));
		}
		for (const to of next.get(file) ?? []) {
			if (parent.has(to)) continue;
			parent.set(to, file);
			queue.push(to);
		}
	}
	return leaks;
}

/// The violation for `target`, reached at `file`, with the chain back to its root.
function leak(
	file: string,
	target: string,
	parent: ReadonlyMap<string, string | null>,
): RuleViolation {
	const chain = [file];
	for (let at = parent.get(file); at; at = parent.get(at)) chain.unshift(at);
	const root = chain[0] as string;
	// A built-in is imported by `file` itself, which then belongs in the chain.
	const via = target === file ? chain.slice(1, -1) : chain.slice(1);
	return { rule: BROWSER_RULE.name, from: root, to: target, via };
}
