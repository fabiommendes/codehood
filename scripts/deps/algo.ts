/**
 * Graph algorithms over string ids. Pure and free of Node or DOM APIs: the
 * pipeline and the viewer both run them, so the page can recompute layers
 * when a toggle changes which edges count.
 */

export type WeightedEdge = { from: string; to: string; weight: number };

export type Adjacency = Map<string, Set<string>>;

export function adjacency(
	nodes: Iterable<string>,
	edges: Iterable<{ from: string; to: string }>,
): Adjacency {
	const out: Adjacency = new Map();
	for (const node of nodes) out.set(node, new Set());
	for (const { from, to } of edges) {
		if (from !== to && out.has(to)) out.get(from)?.add(to);
	}
	return out;
}

export function reverse(graph: Adjacency): Adjacency {
	const out: Adjacency = new Map();
	for (const node of graph.keys()) out.set(node, new Set());
	for (const [from, targets] of graph) {
		for (const to of targets) out.get(to)?.add(from);
	}
	return out;
}

/**
 * Strongly connected components (Tarjan, iterative). Each component lists its
 * members sorted. Components come out in reverse topological order: one
 * appears only after every component it depends on.
 */
export function stronglyConnected(graph: Adjacency): string[][] {
	const index = new Map<string, number>();
	const low = new Map<string, number>();
	const onStack = new Set<string>();
	const stack: string[] = [];
	const components: string[][] = [];
	let counter = 0;

	for (const root of graph.keys()) {
		if (index.has(root)) continue;
		const work: { node: string; targets: string[]; next: number }[] = [];
		const open = (node: string) => {
			index.set(node, counter);
			low.set(node, counter);
			counter++;
			stack.push(node);
			onStack.add(node);
			work.push({ node, targets: [...(graph.get(node) ?? [])], next: 0 });
		};
		open(root);
		while (work.length > 0) {
			const frame = work[work.length - 1];
			if (!frame) break;
			const target = frame.targets[frame.next];
			if (target !== undefined) {
				frame.next++;
				if (!index.has(target)) open(target);
				else if (onStack.has(target)) {
					low.set(
						frame.node,
						Math.min(low.get(frame.node) ?? 0, index.get(target) ?? 0),
					);
				}
				continue;
			}
			work.pop();
			const parent = work[work.length - 1];
			if (parent) {
				low.set(
					parent.node,
					Math.min(low.get(parent.node) ?? 0, low.get(frame.node) ?? 0),
				);
			}
			if (low.get(frame.node) !== index.get(frame.node)) continue;
			const component: string[] = [];
			for (let top = stack.pop(); top !== undefined; top = stack.pop()) {
				onStack.delete(top);
				component.push(top);
				if (top === frame.node) break;
			}
			components.push(component.sort());
		}
	}
	return components;
}

export type Layering = {
	/** Layer of each node: 0 depends on nothing outside its own component. */
	layerOf: Map<string, number>;
	/** Component id (its first member) of each node. */
	componentOf: Map<string, string>;
	/** Components with more than one member. */
	cycles: string[][];
};

/**
 * Condenses the cycles and assigns each component the length of the longest
 * path from it down to a sink. Members of a cycle share a layer.
 */
export function layering(graph: Adjacency): Layering {
	const components = stronglyConnected(graph);
	const componentOf = new Map<string, string>();
	for (const component of components) {
		for (const member of component) componentOf.set(member, component[0] ?? "");
	}
	// Tarjan emits a component only after every component it reaches.
	const componentLayer = new Map<string, number>();
	for (const component of components) {
		const id = component[0] ?? "";
		let layer = 0;
		for (const member of component) {
			for (const target of graph.get(member) ?? []) {
				const other = componentOf.get(target) ?? "";
				if (other === id) continue;
				layer = Math.max(layer, (componentLayer.get(other) ?? 0) + 1);
			}
		}
		componentLayer.set(id, layer);
	}
	const layerOf = new Map<string, number>();
	for (const [node, component] of componentOf) {
		layerOf.set(node, componentLayer.get(component) ?? 0);
	}
	return {
		layerOf,
		componentOf,
		cycles: components.filter((c) => c.length > 1),
	};
}

/** Nodes reachable from `start` within `depth` steps, with their distance. */
export function reach(
	graph: Adjacency,
	start: Iterable<string>,
	depth: number,
): Map<string, number> {
	const seen = new Map<string, number>();
	let frontier = [...start];
	for (const node of frontier) seen.set(node, 0);
	for (let d = 1; d <= depth && frontier.length > 0; d++) {
		const next: string[] = [];
		for (const node of frontier) {
			for (const target of graph.get(node) ?? []) {
				if (seen.has(target)) continue;
				seen.set(target, d);
				next.push(target);
			}
		}
		frontier = next;
	}
	return seen;
}

/**
 * Edges of a DAG that no longer path implies. `graph` must be acyclic: pass
 * the condensation.
 */
export function transitiveReduction(graph: Adjacency): Set<string> {
	const kept = new Set<string>();
	for (const [from, targets] of graph) {
		for (const to of targets) {
			let implied = false;
			for (const via of targets) {
				if (via === to) continue;
				if (reach(graph, [via], Number.POSITIVE_INFINITY).has(to)) {
					implied = true;
					break;
				}
			}
			if (!implied) kept.add(edgeKey(from, to));
		}
	}
	return kept;
}

export function edgeKey(from: string, to: string): string {
	return `${from}\n${to}`;
}

const EXACT_LIMIT = 12;

/**
 * Orders the members of a cycle so that the weight of the edges pointing
 * "up" (from an earlier member to a later one) is as small as possible, and
 * returns those edges: the cheapest set to cut to make the cycle a hierarchy.
 * Exact up to 12 members (dynamic programming over subsets). Beyond that, a
 * greedy order improved by moving one member at a time until nothing gains.
 */
export function feedbackEdges(
	members: string[],
	edges: WeightedEdge[],
): { order: string[]; cuts: WeightedEdge[] } {
	const known = new Set(members);
	const inside = edges.filter(
		(e) => known.has(e.from) && known.has(e.to) && e.from !== e.to,
	);
	const order =
		members.length <= EXACT_LIMIT
			? exactOrder(members, inside)
			: improveOrder(greedyOrder(members, inside), inside);
	const rank = new Map(order.map((m, i) => [m, i]));
	const cuts = inside.filter(
		(e) => (rank.get(e.from) ?? 0) < (rank.get(e.to) ?? 0),
	);
	return { order, cuts };
}

/// Weight of the edges that point up in `order` (`order[0]` is the bottom).
export function upwardWeight(order: string[], edges: WeightedEdge[]): number {
	const rank = new Map(order.map((m, i) => [m, i]));
	let total = 0;
	for (const e of edges) {
		if ((rank.get(e.from) ?? 0) < (rank.get(e.to) ?? 0)) total += e.weight;
	}
	return total;
}

/// `order[0]` is the bottom: every kept edge goes from a later to an earlier member.
function exactOrder(members: string[], edges: WeightedEdge[]): string[] {
	const n = members.length;
	const index = new Map(members.map((m, i) => [m, i]));
	// weightTo[u][v]: weight of the edge u -> v.
	const weightTo = members.map(() => new Array<number>(n).fill(0));
	for (const e of edges) {
		const row = weightTo[index.get(e.from) ?? 0];
		if (row) row[index.get(e.to) ?? 0] = e.weight;
	}
	const size = 1 << n;
	// best[S]: least upward weight when S is exactly the set placed lowest.
	const best = new Float64Array(size).fill(Number.POSITIVE_INFINITY);
	const last = new Int8Array(size).fill(-1);
	best[0] = 0;
	for (let set = 0; set < size; set++) {
		const base = best[set] ?? Number.POSITIVE_INFINITY;
		for (let v = 0; v < n; v++) {
			if (set & (1 << v)) continue;
			// Placing v next: edges from members already placed to v point up.
			let cost = 0;
			for (let u = 0; u < n; u++) {
				if (set & (1 << u)) cost += weightTo[u]?.[v] ?? 0;
			}
			const next = set | (1 << v);
			if (base + cost < (best[next] ?? Number.POSITIVE_INFINITY)) {
				best[next] = base + cost;
				last[next] = v;
			}
		}
	}
	const order: string[] = [];
	for (let set = size - 1; set > 0; ) {
		const v = last[set] ?? 0;
		order.unshift(members[v] ?? "");
		set &= ~(1 << v);
	}
	return order;
}

/// Eades-Lin-Smyth style: repeatedly place the member with the least to lose.
function greedyOrder(members: string[], edges: WeightedEdge[]): string[] {
	const remaining = new Set(members);
	const order: string[] = [];
	while (remaining.size > 0) {
		let pick = "";
		let pickScore = Number.POSITIVE_INFINITY;
		for (const candidate of remaining) {
			// Weight this member still imports from the ones not placed yet,
			// minus what they import from it: low means "belongs at the bottom".
			let score = 0;
			for (const e of edges) {
				if (!remaining.has(e.from) || !remaining.has(e.to)) continue;
				if (e.from === candidate) score += e.weight;
				if (e.to === candidate) score -= e.weight;
			}
			if (score < pickScore) {
				pickScore = score;
				pick = candidate;
			}
		}
		remaining.delete(pick);
		order.push(pick);
	}
	return order;
}

/// Moves one member to its best position, again and again, while it pays off.
function improveOrder(start: string[], edges: WeightedEdge[]): string[] {
	let order = start;
	let cost = upwardWeight(order, edges);
	for (let improved = true; improved; ) {
		improved = false;
		for (const member of start) {
			const without = order.filter((m) => m !== member);
			for (let at = 0; at <= without.length; at++) {
				const candidate = [
					...without.slice(0, at),
					member,
					...without.slice(at),
				];
				const candidateCost = upwardWeight(candidate, edges);
				if (candidateCost < cost) {
					order = candidate;
					cost = candidateCost;
					improved = true;
				}
			}
		}
	}
	return order;
}

export type Hierarchy = {
	/** Cycles condensed: members of a cycle share a layer. */
	strict: Layering;
	/** Edges to cut so that no cycle is left, cheapest set found. */
	cuts: WeightedEdge[];
	/** Layers once `cuts` are gone: the hierarchy the code almost has. */
	layerOf: Map<string, number>;
};

/**
 * The two layerings of a weighted graph: the strict one, where a cycle is one
 * node, and the unfolded one, where each cycle is opened at its cheapest
 * edges and its members spread over the layers they would have without them.
 */
export function hierarchy(nodes: string[], edges: WeightedEdge[]): Hierarchy {
	const strict = layering(adjacency(nodes, edges));
	const cuts = strict.cycles.flatMap(
		(members) => feedbackEdges(members, edges).cuts,
	);
	const cutKeys = new Set(cuts.map((e) => edgeKey(e.from, e.to)));
	const acyclic = edges.filter((e) => !cutKeys.has(edgeKey(e.from, e.to)));
	return {
		strict,
		cuts,
		layerOf: layering(adjacency(nodes, acyclic)).layerOf,
	};
}
