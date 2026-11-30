/**
 * Positions from ELK's layered algorithm. In the layer view each layer is an
 * ELK partition, so the rows on screen are exactly the computed layers; edges
 * that point up (the cut edges of a cycle) are handed to ELK reversed and
 * turned back when their path is built.
 */

import type { VEdge, VGraph, VNode } from "./model";

type ElkPoint = { x: number; y: number };
type ElkSection = {
	startPoint: ElkPoint;
	endPoint: ElkPoint;
	bendPoints?: ElkPoint[];
};
type ElkEdge = {
	id: string;
	sources: string[];
	targets: string[];
	sections?: ElkSection[];
};
type ElkNode = {
	id: string;
	x?: number;
	y?: number;
	width?: number;
	height?: number;
	layoutOptions?: Record<string, string>;
	children?: ElkNode[];
	edges?: ElkEdge[];
};

/** The global that `elk.bundled.js` defines. */
declare const ELK: new () => { layout(graph: ElkNode): Promise<ElkNode> };

export type Box = { x: number; y: number; w: number; h: number };
export type Size = { w: number; h: number };
export type Band = { layer: number; y: number; h: number };

export type Layout = {
	width: number;
	height: number;
	boxes: Map<string, Box>;
	/** SVG path data per edge key, running from the importer to the imported. */
	paths: Map<string, string>;
	bands: Band[];
};

const ROW_GAP = 34;
const BAND_LABEL = 96;

function splinePath(points: ElkPoint[]): string {
	const [first, ...rest] = points;
	if (!first) return "";
	let d = `M${first.x},${first.y}`;
	let i = 0;
	for (; i + 2 < rest.length; i += 3) {
		const [a, b, c] = [rest[i], rest[i + 1], rest[i + 2]];
		if (a && b && c) d += `C${a.x},${a.y} ${b.x},${b.y} ${c.x},${c.y}`;
	}
	for (; i < rest.length; i++) {
		const p = rest[i];
		if (p) d += `L${p.x},${p.y}`;
	}
	return d;
}

/// A curve between two boxes that ELK did not route.
export function directPath(from: Box, to: Box): string {
	const down = from.y < to.y;
	const x1 = from.x + from.w / 2;
	const y1 = down ? from.y + from.h : from.y;
	const x2 = to.x + to.w / 2;
	const y2 = down ? to.y : to.y + to.h;
	const bend = Math.max(30, Math.abs(y2 - y1) / 2) * (down ? 1 : -1);
	return `M${x1},${y1}C${x1},${y1 + bend} ${x2},${y2 - bend} ${x2},${y2}`;
}

export async function computeLayout(
	graph: VGraph,
	nodes: VNode[],
	edges: VEdge[],
	sizes: Map<string, Size>,
): Promise<Layout> {
	const top = graph.layerCount - 1;
	const reversed = new Set<string>();
	const elkEdges: ElkEdge[] = edges.map((edge) => {
		const from = graph.byId.get(edge.from)?.layer ?? 0;
		const to = graph.byId.get(edge.to)?.layer ?? 0;
		const up = from < to;
		if (up) reversed.add(edge.key);
		return {
			id: edge.key,
			sources: [up ? edge.to : edge.from],
			targets: [up ? edge.from : edge.to],
		};
	});
	const root: ElkNode = {
		id: "root",
		layoutOptions: {
			"elk.algorithm": "layered",
			"elk.direction": "DOWN",
			"elk.edgeRouting": "SPLINES",
			"elk.partitioning.activate": String(graph.banded),
			"elk.separateConnectedComponents": String(!graph.banded),
			"elk.aspectRatio": "1.5",
			"elk.spacing.nodeNode": "18",
			"elk.spacing.edgeNode": "10",
			"elk.spacing.edgeEdge": "6",
			"elk.layered.spacing.nodeNodeBetweenLayers": String(ROW_GAP),
			"elk.layered.spacing.edgeNodeBetweenLayers": "12",
			// The narrowest placement that stays fast: NETWORK_SIMPLEX is as
			// tight but takes close to a minute once every edge is drawn, and
			// BRANDES_KOEPF comes out half as wide again.
			"elk.layered.nodePlacement.strategy": "LINEAR_SEGMENTS",
			"elk.layered.thoroughness": "12",
			"elk.padding": `[top=24,left=${graph.banded ? BAND_LABEL : 24},bottom=24,right=24]`,
		},
		children: nodes.map((node) => ({
			id: node.id,
			width: sizes.get(node.id)?.w ?? 120,
			height: sizes.get(node.id)?.h ?? 36,
			layoutOptions: {
				"elk.partitioning.partition": String(top - node.layer),
			},
		})),
		edges: elkEdges,
	};
	const result = await new ELK().layout(root);

	const boxes = new Map<string, Box>();
	for (const child of result.children ?? []) {
		boxes.set(child.id, {
			x: child.x ?? 0,
			y: child.y ?? 0,
			w: child.width ?? 0,
			h: child.height ?? 0,
		});
	}
	const paths = new Map<string, string>();
	for (const edge of result.edges ?? []) {
		const section = edge.sections?.[0];
		if (!section) continue;
		const points = [
			section.startPoint,
			...(section.bendPoints ?? []),
			section.endPoint,
		];
		if (reversed.has(edge.id)) points.reverse();
		paths.set(edge.id, splinePath(points));
	}

	const bands: Band[] = [];
	if (graph.banded) {
		const rows = new Map<number, { top: number; bottom: number }>();
		for (const node of nodes) {
			const box = boxes.get(node.id);
			if (!box) continue;
			const row = rows.get(node.layer);
			rows.set(node.layer, {
				top: Math.min(row?.top ?? box.y, box.y),
				bottom: Math.max(row?.bottom ?? 0, box.y + box.h),
			});
		}
		for (const [layer, row] of rows) {
			bands.push({
				layer,
				y: row.top - ROW_GAP / 2,
				h: row.bottom - row.top + ROW_GAP,
			});
		}
	}
	return {
		width: result.width ?? 0,
		height: result.height ?? 0,
		boxes,
		paths,
		bands,
	};
}
