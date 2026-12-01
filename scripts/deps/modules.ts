/**
 * Step 2: files collapsed into modules, following `CONFIG.collapse`.
 */

import { CONFIG, type CollapseRule, type Tier } from "./config";
import type { FileGraph, ModuleEdge, ModuleGraph, ModuleNode } from "./types";

function under(file: string, prefix: string): boolean {
	return file === prefix || file.startsWith(`${prefix}/`);
}

/// Like `under`, with `*` in `prefix` standing for one path segment.
function matchesPrefix(file: string, prefix: string): boolean {
	const parts = file.split("/");
	const wanted = prefix.split("/");
	if (wanted.length > parts.length) return false;
	return wanted.every((segment, i) => segment === "*" || segment === parts[i]);
}

/// The module a file belongs to before small modules are folded.
export function moduleOf(file: string, rules: CollapseRule[]): string {
	const folder = file.split("/").slice(0, -1);
	const rule = rules.find((r) => matchesPrefix(file, r.prefix));
	if (!rule) return folder.join("/") || ".";
	if (rule.module) return rule.module;
	return folder.slice(0, rule.depth ?? folder.length).join("/") || ".";
}

/// Index of the tier with the longest prefix that contains `module`, or -1.
export function tierOf(module: string, tiers: Tier[]): number {
	let best = -1;
	let bestLength = -1;
	tiers.forEach((tier, index) => {
		for (const prefix of tier.modules) {
			const exact = prefix.startsWith("=");
			const matches = exact
				? module === prefix.slice(1)
				: under(module, prefix);
			if (matches && prefix.length > bestLength) {
				best = index;
				bestLength = prefix.length;
			}
		}
	});
	return best;
}

/**
 * Folds modules with fewer than `CONFIG.foldSmallerThan` files into the
 * nearest ancestor folder that is itself a module, when there is one.
 */
function foldSmall(assigned: Map<string, string>): void {
	const sizes = new Map<string, number>();
	for (const module of assigned.values()) {
		sizes.set(module, (sizes.get(module) ?? 0) + 1);
	}
	const named = new Set(
		CONFIG.collapse.flatMap((rule) => (rule.module ? [rule.module] : [])),
	);
	const target = new Map<string, string>();
	for (const [module, size] of sizes) {
		if (size >= CONFIG.foldSmallerThan || named.has(module)) continue;
		const parts = module.split("/");
		for (let depth = parts.length - 1; depth > 0; depth--) {
			const ancestor = parts.slice(0, depth).join("/");
			if ((sizes.get(ancestor) ?? 0) >= CONFIG.foldSmallerThan) {
				target.set(module, ancestor);
				break;
			}
		}
	}
	for (const [file, module] of assigned) {
		const folded = target.get(module);
		if (folded) assigned.set(file, folded);
	}
}

export function collapse(graph: FileGraph): ModuleGraph {
	const assigned = new Map<string, string>();
	for (const file of graph.files) {
		assigned.set(file.id, moduleOf(file.id, CONFIG.collapse));
	}
	foldSmall(assigned);

	const modules = new Map<string, ModuleNode>();
	for (const file of graph.files) {
		const id = assigned.get(file.id) ?? ".";
		let module = modules.get(id);
		if (!module) {
			module = {
				id,
				group: file.group,
				tier: tierOf(id, CONFIG.tiers),
				files: [],
				lines: 0,
			};
			modules.set(id, module);
		}
		module.files.push(file.id);
		module.lines += file.lines;
	}

	const edges = new Map<string, ModuleEdge>();
	graph.edges.forEach((edge, index) => {
		const from = assigned.get(edge.from) ?? ".";
		const to = assigned.get(edge.to) ?? ".";
		if (from === to) return;
		const key = `${from}\n${to}`;
		let moduleEdge = edges.get(key);
		if (!moduleEdge) {
			moduleEdge = { from, to, value: 0, dynamic: 0, type: 0, imports: [] };
			edges.set(key, moduleEdge);
		}
		moduleEdge[edge.kind]++;
		moduleEdge.imports.push(index);
	});

	return {
		modules: [...modules.values()].sort((a, b) => a.id.localeCompare(b.id)),
		edges: [...edges.values()].sort(
			(a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to),
		),
	};
}

/// The module of every file, read back from a module graph.
export function fileModules(modules: ModuleGraph): Map<string, string> {
	const out = new Map<string, string>();
	for (const module of modules.modules) {
		for (const file of module.files) out.set(file, module.id);
	}
	return out;
}
