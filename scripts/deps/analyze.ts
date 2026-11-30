/**
 * Step 3: layers, cycles and suspicious dependencies of the architecture
 * view (product code and workspace packages, runtime imports).
 *
 * Type-only imports are erased at build: they cannot cause an initialization
 * cycle and do not load the other module. They still count as coupling, so
 * they stay in the graph, marked, but the layers and cycles reported here are
 * those of the runtime imports. Cycles that only close through a type import
 * are listed apart.
 */

import {
	adjacency,
	edgeKey,
	hierarchy,
	layering,
	stronglyConnected,
	type WeightedEdge,
} from "./algo";
import { CONFIG } from "./config";
import { fileModules } from "./modules";
import type {
	Analysis,
	FileCycleSummary,
	FileGraph,
	Group,
	ImportRef,
	LayerLift,
	ModuleCycle,
	ModuleEdge,
	ModuleGraph,
	TierViolation,
} from "./types";

const runtimeWeight = (edge: ModuleEdge) => edge.value + edge.dynamic;

function importsOf(
	edge: ModuleEdge,
	graph: FileGraph,
	runtimeOnly: boolean,
): ImportRef[] {
	return edge.imports
		.map((index) => graph.edges[index])
		.filter((e) => e !== undefined)
		.filter((e) => !runtimeOnly || e.kind !== "type")
		.map(({ from, to, kind, line, spec }) => ({ from, to, kind, line, spec }));
}

function layersOf(layerOf: Map<string, number>): string[][] {
	const layers: string[][] = [];
	for (const [module, layer] of layerOf) {
		while (layers.length <= layer) layers.push([]);
		layers[layer]?.push(module);
	}
	return layers.map((layer) => layer.sort());
}

const LIFT_MAX_WEIGHT = 3;
const LIFT_MIN_DROP = 3;

/**
 * Modules held high by one cheap edge: removing a single outgoing edge of at
 * most 3 imports would drop them 3 or more layers. `edges` must be acyclic.
 */
function findLifts(
	ids: string[],
	edges: ModuleEdge[],
	graph: FileGraph,
	base: Map<string, number>,
): LayerLift[] {
	const lifts: LayerLift[] = [];
	for (const edge of edges) {
		const layer = base.get(edge.from) ?? 0;
		const critical = (base.get(edge.to) ?? 0) === layer - 1;
		if (!critical || runtimeWeight(edge) > LIFT_MAX_WEIGHT) continue;
		const others = edges.filter((e) => e !== edge);
		const layerWithout = layering(adjacency(ids, others)).layerOf.get(
			edge.from,
		);
		if (layerWithout === undefined || layer - layerWithout < LIFT_MIN_DROP) {
			continue;
		}
		lifts.push({
			module: edge.from,
			layer,
			layerWithout,
			to: edge.to,
			weight: runtimeWeight(edge),
			imports: importsOf(edge, graph, true),
		});
	}
	return lifts.sort(
		(a, b) =>
			b.layer - b.layerWithout - (a.layer - a.layerWithout) ||
			a.weight - b.weight,
	);
}

function findFileCycles(
	graph: FileGraph,
	modules: ModuleGraph,
	groups: Group[],
): { inside: FileCycleSummary[]; across: string[][]; typeOnly: string[][] } {
	const moduleOfFile = fileModules(modules);
	const files = graph.files
		.filter((f) => groups.includes(f.group))
		.map((f) => f.id);
	const cyclesOf = (edges: FileGraph["edges"]) =>
		stronglyConnected(adjacency(files, edges)).filter((c) => c.length > 1);
	const components = cyclesOf(graph.edges.filter((e) => e.kind !== "type"));
	const runtimeKeys = new Set(components.map((c) => c.join("\n")));
	const typeOnly = cyclesOf(graph.edges).filter(
		(c) => !runtimeKeys.has(c.join("\n")),
	);

	const inside = new Map<string, string[][]>();
	const across: string[][] = [];
	for (const component of components) {
		const owners = new Set(component.map((file) => moduleOfFile.get(file)));
		const [owner] = owners;
		if (owners.size > 1 || owner === undefined) across.push(component);
		else inside.set(owner, [...(inside.get(owner) ?? []), component]);
	}
	const bySize = (a: string[], b: string[]) => b.length - a.length;
	return {
		inside: [...inside]
			.map(([module, list]) => ({ module, components: list.sort(bySize) }))
			.sort((a, b) => a.module.localeCompare(b.module)),
		across: across.sort(bySize),
		typeOnly: typeOnly.sort(bySize),
	};
}

export function analyze(graph: FileGraph, modules: ModuleGraph): Analysis {
	const groups: Group[] = CONFIG.architectureGroups;
	const nodes = modules.modules.filter((m) => groups.includes(m.group));
	const ids = nodes.map((m) => m.id);
	const known = new Set(ids);
	const all = modules.edges.filter((e) => known.has(e.from) && known.has(e.to));
	const runtime = all.filter((e) => runtimeWeight(e) > 0);

	const weighted: WeightedEdge[] = runtime.map((e) => ({
		from: e.from,
		to: e.to,
		weight: runtimeWeight(e),
	}));
	const byKey = new Map(runtime.map((e) => [edgeKey(e.from, e.to), e]));
	const { strict, cuts, layerOf } = hierarchy(ids, weighted);

	const cycles: ModuleCycle[] = strict.cycles.map((members) => {
		const inside = (e: { from: string; to: string }) =>
			members.includes(e.from) && members.includes(e.to);
		return {
			members,
			internalWeight: weighted
				.filter(inside)
				.reduce((sum, e) => sum + e.weight, 0),
			cuts: cuts
				.filter(inside)
				.sort((a, b) => a.weight - b.weight || a.from.localeCompare(b.from))
				.map((cut) => {
					const edge = byKey.get(edgeKey(cut.from, cut.to));
					return { ...cut, imports: edge ? importsOf(edge, graph, true) : [] };
				}),
		};
	});
	cycles.sort((a, b) => b.members.length - a.members.length);

	const runtimeCycleKeys = new Set(strict.cycles.map((c) => c.join("\n")));
	const typeOnlyCycles = layering(adjacency(ids, all)).cycles.filter(
		(c) => !runtimeCycleKeys.has(c.join("\n")),
	);

	const tierOfModule = new Map(nodes.map((m) => [m.id, m.tier]));
	const tierViolations: TierViolation[] = runtime
		.map((edge) => ({
			edge,
			fromTier: tierOfModule.get(edge.from) ?? -1,
			toTier: tierOfModule.get(edge.to) ?? -1,
		}))
		.filter((v) => v.fromTier >= 0 && v.toTier > v.fromTier)
		.map(({ edge, fromTier, toTier }) => ({
			from: edge.from,
			to: edge.to,
			fromTier,
			toTier,
			weight: runtimeWeight(edge),
			imports: importsOf(edge, graph, true),
		}))
		.sort(
			(a, b) =>
				b.toTier - b.fromTier - (a.toTier - a.fromTier) || b.weight - a.weight,
		);

	const fileCycles = findFileCycles(graph, modules, groups);
	const cutKeys = new Set(cuts.map((e) => edgeKey(e.from, e.to)));
	const acyclic = runtime.filter((e) => !cutKeys.has(edgeKey(e.from, e.to)));

	return {
		strictLayers: layersOf(strict.layerOf),
		layers: layersOf(layerOf),
		cycles,
		typeOnlyCycles,
		fileCycles: fileCycles.inside,
		crossModuleFileCycles: fileCycles.across,
		typeOnlyFileCycles: fileCycles.typeOnly,
		tierViolations,
		lifts: findLifts(ids, acyclic, graph, layerOf),
	};
}
