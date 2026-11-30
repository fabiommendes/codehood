/**
 * Turns the data and the current options into the graph on screen. The same
 * shape serves both zoom levels: modules by layer, and the files of one
 * module.
 */

import {
	type Adjacency,
	adjacency,
	edgeKey,
	hierarchy,
	reverse,
	transitiveReduction,
} from "../algo";
import type { DepsData, FileEdge, Group, ModuleNode } from "../types";

export type Options = {
	/** Count type-only imports as edges. */
	showTypes: boolean;
	/** Include `test/` and `scripts/`. */
	showTooling: boolean;
	/** Draw every edge instead of the transitive reduction. */
	allEdges: boolean;
	/** One node per cycle instead of its members spread over layers. */
	condensed: boolean;
};

export type Scope = { kind: "layers" } | { kind: "module"; id: string };

export type VNode = {
	id: string;
	kind: "module" | "file" | "cycle";
	title: string;
	subtitle: string;
	group: Group;
	tier: number;
	layer: number;
	/** Index of the cycle the node belongs to, or -1. */
	cycle: number;
	/** What a cycle node stands for; empty otherwise. */
	members: string[];
};

export type VEdge = {
	key: string;
	from: string;
	to: string;
	weight: number;
	/** True when no runtime import backs the edge. */
	typeOnly: boolean;
	/** A cut edge of a cycle: it points up. */
	cut: boolean;
	/** Part of the transitive reduction, or a cut edge. */
	essential: boolean;
	/** Indexes into `data.graph.edges`. */
	imports: number[];
};

export type VGraph = {
	scope: Scope;
	nodes: VNode[];
	edges: VEdge[];
	byId: Map<string, VNode>;
	edgeByKey: Map<string, VEdge>;
	uses: Adjacency;
	usedBy: Adjacency;
	cycles: string[][];
	layerCount: number;
	/** Whether the layout keeps each layer on its own row. */
	banded: boolean;
};

export type Index = {
	data: DepsData;
	moduleById: Map<string, ModuleNode>;
	moduleOfFile: Map<string, string>;
	/** Import indexes leaving and entering each file. */
	fileOut: Map<string, number[]>;
	fileIn: Map<string, number[]>;
};

export function buildIndex(data: DepsData): Index {
	const moduleOfFile = new Map<string, string>();
	for (const module of data.modules.modules) {
		for (const file of module.files) moduleOfFile.set(file, module.id);
	}
	const fileOut = new Map<string, number[]>();
	const fileIn = new Map<string, number[]>();
	data.graph.edges.forEach((edge, index) => {
		push(fileOut, edge.from, index);
		push(fileIn, edge.to, index);
	});
	return {
		data,
		moduleById: new Map(data.modules.modules.map((m) => [m.id, m])),
		moduleOfFile,
		fileOut,
		fileIn,
	};
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
	const list = map.get(key);
	if (list) list.push(value);
	else map.set(key, [value]);
}

/// `src/components/grading` -> `components/grading`.
export function shortName(id: string): string {
	return id === "src" ? "src (raiz)" : id.replace(/^src\//, "");
}

function splitName(id: string): { title: string; subtitle: string } {
	const short = shortName(id);
	const cut = short.lastIndexOf("/");
	if (cut < 0) return { title: short, subtitle: "" };
	return { title: short.slice(cut + 1), subtitle: short.slice(0, cut + 1) };
}

export function counts(edge: FileEdge, options: Options): boolean {
	return options.showTypes || edge.kind !== "type";
}

const TOOLING: Group[] = ["test", "scripts"];

type RawEdge = {
	from: string;
	to: string;
	runtime: number;
	types: number;
	imports: number[];
};

function moduleGraph(index: Index, options: Options) {
	const { data } = index;
	const visible = data.modules.modules.filter(
		(m) => options.showTooling || !TOOLING.includes(m.group),
	);
	// Two modules may share a folder name (`pages/design`, `components/design`):
	// those keep their parent in the title, which stays readable zoomed out.
	const seen = new Map<string, number>();
	for (const m of visible) {
		const { title } = splitName(m.id);
		seen.set(title, (seen.get(title) ?? 0) + 1);
	}
	const nodes = visible.map((m) => {
		const name = splitName(m.id);
		const files = `${m.files.length} arq.`;
		const ambiguous = (seen.get(name.title) ?? 0) > 1 && name.subtitle !== "";
		const parents = name.subtitle.split("/").filter((part) => part !== "");
		const parent = parents.pop() ?? "";
		const rest = parents.length > 0 ? `${parents.join("/")}/` : "";
		return {
			id: m.id,
			kind: "module" as const,
			title: ambiguous ? `${parent}/${name.title}` : name.title,
			subtitle: [ambiguous ? rest : name.subtitle, files]
				.filter((part) => part !== "")
				.join(" · "),
			group: m.group,
			tier: m.tier,
		};
	});
	const edges: RawEdge[] = data.modules.edges.map((e) => ({
		from: e.from,
		to: e.to,
		runtime: e.value + e.dynamic,
		types: e.type,
		imports: e.imports,
	}));
	return { nodes, edges };
}

function fileGraph(index: Index, moduleId: string, options: Options) {
	const { data } = index;
	const module = index.moduleById.get(moduleId);
	const files = new Set(module?.files ?? []);
	const external = (list: number[] | undefined, end: "from" | "to") =>
		(list ?? []).filter((i) => {
			const edge = data.graph.edges[i];
			return edge && counts(edge, options) && !files.has(edge[end]);
		}).length;
	const nodes = [...files].map((id) => {
		const rest = id.slice(moduleId.length + 1);
		const cut = rest.lastIndexOf("/");
		const usedBy = external(index.fileIn.get(id), "from");
		const uses = external(index.fileOut.get(id), "to");
		return {
			id,
			kind: "file" as const,
			title: rest.slice(cut + 1),
			subtitle: `${cut < 0 ? "" : `${rest.slice(0, cut + 1)} `}↑${usedBy} ↓${uses}`,
			group: module?.group ?? "src",
			tier: module?.tier ?? -1,
		};
	});
	const edges: RawEdge[] = [];
	data.graph.edges.forEach((edge, i) => {
		if (!files.has(edge.from) || !files.has(edge.to)) return;
		const runtime = edge.kind === "type" ? 0 : 1;
		edges.push({
			from: edge.from,
			to: edge.to,
			runtime,
			types: 1 - runtime,
			imports: [i],
		});
	});
	return { nodes, edges };
}

type RawNode = Omit<VNode, "layer" | "cycle" | "members">;

export function buildGraph(
	index: Index,
	scope: Scope,
	options: Options,
): VGraph {
	const raw =
		scope.kind === "layers"
			? moduleGraph(index, options)
			: fileGraph(index, scope.id, options);
	const known = new Set(raw.nodes.map((n) => n.id));
	const weighted = raw.edges
		.filter((e) => known.has(e.from) && known.has(e.to))
		.map((e) => ({
			...e,
			weight: e.runtime + (options.showTypes ? e.types : 0),
		}))
		.filter((e) => e.weight > 0);
	const ids = raw.nodes.map((n) => n.id);
	const { strict, cuts, layerOf } = hierarchy(ids, weighted);
	const cycleOf = new Map<string, number>();
	strict.cycles.forEach((members, i) => {
		for (const member of members) cycleOf.set(member, i);
	});

	let nodes: VNode[];
	let edges: Omit<VEdge, "essential">[];
	if (options.condensed) {
		const what = scope.kind === "layers" ? "módulos" : "arquivos";
		const nodeOf = (id: string) => {
			const cycle = cycleOf.get(id);
			return cycle === undefined ? id : `cycle:${cycle}`;
		};
		const cycleNodes: VNode[] = strict.cycles.map((members, i) => ({
			id: `cycle:${i}`,
			kind: "cycle",
			title: `ciclo de ${members.length} ${what}`,
			subtitle: "",
			group: "src",
			tier: -1,
			layer: strict.layerOf.get(members[0] ?? "") ?? 0,
			cycle: i,
			members,
		}));
		nodes = [
			...raw.nodes
				.filter((n) => !cycleOf.has(n.id))
				.map((n) => decorate(n, strict.layerOf.get(n.id) ?? 0, -1)),
			...cycleNodes,
		];
		const merged = new Map<string, Omit<VEdge, "essential">>();
		for (const e of weighted) {
			const from = nodeOf(e.from);
			const to = nodeOf(e.to);
			if (from === to) continue;
			const key = edgeKey(from, to);
			const sum = merged.get(key);
			if (sum) {
				sum.weight += e.weight;
				sum.typeOnly &&= e.runtime === 0;
				sum.imports = [...sum.imports, ...e.imports];
			} else {
				merged.set(key, {
					key,
					from,
					to,
					weight: e.weight,
					typeOnly: e.runtime === 0,
					cut: false,
					imports: e.imports,
				});
			}
		}
		edges = [...merged.values()];
	} else {
		const cutKeys = new Set(cuts.map((e) => edgeKey(e.from, e.to)));
		nodes = raw.nodes.map((n) =>
			decorate(n, layerOf.get(n.id) ?? 0, cycleOf.get(n.id) ?? -1),
		);
		edges = weighted.map((e) => ({
			key: edgeKey(e.from, e.to),
			from: e.from,
			to: e.to,
			weight: e.weight,
			typeOnly: e.runtime === 0,
			cut: cutKeys.has(edgeKey(e.from, e.to)),
			imports: e.imports,
		}));
	}

	const nodeIds = nodes.map((n) => n.id);
	const reduced = transitiveReduction(
		adjacency(
			nodeIds,
			edges.filter((e) => !e.cut),
		),
	);
	const finalEdges: VEdge[] = edges.map((e) => ({
		...e,
		essential: e.cut || reduced.has(e.key),
	}));
	const uses = adjacency(nodeIds, finalEdges);
	return {
		scope,
		nodes,
		edges: finalEdges,
		byId: new Map(nodes.map((n) => [n.id, n])),
		edgeByKey: new Map(finalEdges.map((e) => [e.key, e])),
		uses,
		usedBy: reverse(uses),
		cycles: strict.cycles,
		layerCount: Math.max(0, ...nodes.map((n) => n.layer)) + 1,
		banded: scope.kind === "layers",
	};
}

function decorate(node: RawNode, layer: number, cycle: number): VNode {
	return { ...node, layer, cycle, members: [] };
}
