/**
 * Draws a laid out graph as SVG and owns everything that does not need a new
 * layout: pan, zoom, hover and the highlight classes.
 */

import { type Box, directPath, type Layout, type Size } from "./layout";
import type { VEdge, VGraph, VNode } from "./model";

const SVG = "http://www.w3.org/2000/svg";
const TITLE_FONT = "600 14px system-ui, sans-serif";
const SMALL_FONT = "10.5px system-ui, sans-serif";
const CYCLE_ROWS = 8;
const CYCLE_COLUMN = 168;

export type Handlers = {
	node(id: string): void;
	open(id: string): void;
	edge(key: string): void;
	background(): void;
};

export type Highlight = {
	node: string | null;
	edge: string | null;
	/** Nodes kept bright by the transitive filter, when one is on. */
	reach: Set<string> | null;
	matches: Set<string>;
};

function el<K extends keyof SVGElementTagNameMap>(
	tag: K,
	attrs: Record<string, string | number> = {},
	text?: string,
): SVGElementTagNameMap[K] {
	const node = document.createElementNS(SVG, tag);
	for (const [name, value] of Object.entries(attrs)) {
		node.setAttribute(name, String(value));
	}
	if (text !== undefined) node.textContent = text;
	return node;
}

const measurer = document.createElement("canvas").getContext("2d");

function textWidth(text: string, font: string): number {
	if (!measurer) return text.length * 7;
	measurer.font = font;
	return measurer.measureText(text).width;
}

function cycleLabel(member: string): string {
	return member.replace(/^src\//, "");
}

export function nodeSize(node: VNode): Size {
	if (node.kind === "cycle") {
		const columns = Math.ceil(node.members.length / CYCLE_ROWS);
		const rows = Math.min(node.members.length, CYCLE_ROWS);
		return { w: Math.max(200, columns * CYCLE_COLUMN + 24), h: 40 + rows * 16 };
	}
	const width = Math.max(
		textWidth(node.title, TITLE_FONT),
		textWidth(node.subtitle, SMALL_FONT),
	);
	return { w: Math.ceil(width) + 28, h: 38 };
}

function strokeWidth(weight: number): number {
	return Math.min(5, 1 + Math.log2(weight) * 0.55);
}

export class Canvas {
	private readonly viewport = el("g");
	private readonly bandLayer = el("g");
	private readonly edgeLayer = el("g");
	private readonly extraLayer = el("g", { class: "extras" });
	private readonly nodeLayer = el("g");
	private graph: VGraph | null = null;
	private layout: Layout | null = null;
	private drawn = new Set<string>();
	private nodeEls = new Map<string, SVGGElement>();
	private edgeEls = new Map<string, SVGGElement>();
	private hover: string | null = null;
	private highlight: Highlight = {
		node: null,
		edge: null,
		reach: null,
		matches: new Set(),
	};
	private view = { x: 0, y: 0, k: 1 };

	constructor(
		private readonly svg: SVGSVGElement,
		private readonly handlers: Handlers,
	) {
		const defs = el("defs");
		const marker = el("marker", {
			id: "arrow",
			viewBox: "0 0 10 10",
			refX: 9,
			refY: 5,
			markerWidth: 9,
			markerHeight: 9,
			orient: "auto-start-reverse",
			markerUnits: "userSpaceOnUse",
		});
		marker.append(
			el("path", { d: "M0,1 L10,5 L0,9 z", fill: "context-stroke" }),
		);
		defs.append(marker);
		this.viewport.append(
			this.bandLayer,
			this.edgeLayer,
			this.extraLayer,
			this.nodeLayer,
		);
		svg.append(defs, this.viewport);
		this.bindPanZoom();
	}

	draw(graph: VGraph, layout: Layout, nodes: VNode[], edges: VEdge[]): void {
		this.graph = graph;
		this.layout = layout;
		this.hover = null;
		this.drawn = new Set(edges.map((e) => e.key));
		this.bandLayer.replaceChildren(
			...layout.bands
				.sort((a, b) => a.layer - b.layer)
				.flatMap((band) => [
					el("rect", {
						class: `band ${band.layer % 2 === 0 ? "even" : "odd"}`,
						x: 0,
						y: band.y,
						width: layout.width,
						height: band.h,
					}),
					el(
						"text",
						{ class: "band-label", x: 14, y: band.y + band.h / 2 + 4 },
						`camada ${band.layer}`,
					),
				]),
		);
		this.edgeEls = new Map(edges.map((e) => [e.key, this.edgeEl(e)]));
		this.edgeLayer.replaceChildren(...this.edgeEls.values());
		this.nodeEls = new Map(nodes.map((n) => [n.id, this.nodeEl(n)]));
		this.nodeLayer.replaceChildren(...this.nodeEls.values());
		this.extraLayer.replaceChildren();
		this.apply();
	}

	setHighlight(highlight: Highlight): void {
		this.highlight = highlight;
		this.apply();
	}

	fit(): void {
		if (!this.layout) return;
		const { width, height } = this.svg.getBoundingClientRect();
		if (width === 0 || height === 0) return;
		const k = Math.min(
			width / this.layout.width,
			height / this.layout.height,
			1.25,
		);
		this.view = {
			k,
			x: (width - this.layout.width * k) / 2,
			y: (height - this.layout.height * k) / 2,
		};
		this.applyView();
	}

	zoomBy(factor: number): void {
		const { width, height } = this.svg.getBoundingClientRect();
		this.zoomAt(width / 2, height / 2, factor);
	}

	/// Centers a node, zooming in when the labels are too small to read.
	reveal(id: string): void {
		const box = this.layout?.boxes.get(id);
		if (!box) return;
		const { width, height } = this.svg.getBoundingClientRect();
		const k = Math.max(this.view.k, 0.8);
		this.view = {
			k,
			x: width / 2 - (box.x + box.w / 2) * k,
			y: height / 2 - (box.y + box.h / 2) * k,
		};
		this.applyView();
	}

	private edgeEl(edge: VEdge, path?: string): SVGGElement {
		const d = path ?? this.layout?.paths.get(edge.key) ?? "";
		const classes = ["edge"];
		if (edge.cut) classes.push("cut");
		if (edge.typeOnly) classes.push("type-only");
		const group = el("g", { class: classes.join(" ") });
		group.append(
			el("path", {
				class: "line",
				d,
				"stroke-width": strokeWidth(edge.weight),
				"marker-end": "url(#arrow)",
			}),
			el("path", { class: "hit", d }),
		);
		group.addEventListener("click", (event) => {
			event.stopPropagation();
			this.handlers.edge(edge.key);
		});
		return group;
	}

	private nodeEl(node: VNode): SVGGElement {
		const box = this.layout?.boxes.get(node.id) ?? { x: 0, y: 0, w: 0, h: 0 };
		const classes = ["node", node.kind, `group-${node.group}`];
		if (node.cycle >= 0) classes.push("in-cycle");
		const group = el("g", {
			class: classes.join(" "),
			transform: `translate(${box.x},${box.y})`,
			tabindex: 0,
			role: "button",
			"aria-label": node.id,
		});
		group.append(el("title", {}, node.id));
		group.append(
			el("rect", { class: "box", width: box.w, height: box.h, rx: 6 }),
		);
		if (node.tier >= 0) {
			group.append(
				el("rect", {
					class: `tier tier-${node.tier}`,
					x: 0,
					y: 0,
					width: 5,
					height: box.h,
					rx: 2,
				}),
			);
		}
		if (node.kind === "cycle") {
			group.append(el("text", { class: "title", x: 14, y: 22 }, node.title));
			node.members.forEach((member, i) => {
				group.append(
					el(
						"text",
						{
							class: "subtitle",
							x: 14 + Math.floor(i / CYCLE_ROWS) * CYCLE_COLUMN,
							y: 42 + (i % CYCLE_ROWS) * 16,
						},
						cycleLabel(member),
					),
				);
			});
		} else {
			const titleY = node.subtitle ? 30 : 24;
			if (node.subtitle) {
				group.append(
					el("text", { class: "subtitle", x: 14, y: 14 }, node.subtitle),
				);
			}
			group.append(
				el("text", { class: "title", x: 14, y: titleY }, node.title),
			);
		}
		group.addEventListener("click", (event) => {
			event.stopPropagation();
			this.handlers.node(node.id);
		});
		group.addEventListener("dblclick", (event) => {
			event.stopPropagation();
			this.handlers.open(node.id);
		});
		group.addEventListener("keydown", (event) => {
			if (event.key !== "Enter" && event.key !== " ") return;
			event.preventDefault();
			if (event.shiftKey) this.handlers.open(node.id);
			else this.handlers.node(node.id);
		});
		group.addEventListener("pointerenter", () => this.setHover(node.id));
		group.addEventListener("pointerleave", () => this.setHover(null));
		return group;
	}

	private setHover(id: string | null): void {
		if (this.hover === id) return;
		this.hover = id;
		this.apply();
	}

	/// Recomputes every highlight class from the hover and the selection.
	private apply(): void {
		const graph = this.graph;
		if (!graph) return;
		const { edge, reach, matches } = this.highlight;
		const focus = this.hover ?? this.highlight.node;
		const selectedEdge = edge ? graph.edgeByKey.get(edge) : undefined;
		const bright = new Set<string>();
		if (focus) {
			bright.add(focus);
			for (const id of graph.uses.get(focus) ?? []) bright.add(id);
			for (const id of graph.usedBy.get(focus) ?? []) bright.add(id);
		} else if (selectedEdge) {
			bright.add(selectedEdge.from).add(selectedEdge.to);
		}
		const dimming = focus !== null || selectedEdge !== undefined;

		for (const [id, node] of this.nodeEls) {
			const lit = dimming ? bright.has(id) : !reach || reach.has(id);
			node.classList.toggle("dim", !lit);
			node.classList.toggle("focus", id === focus);
			node.classList.toggle("selected", id === this.highlight.node);
			node.classList.toggle(
				"uses",
				focus !== null &&
					id !== focus &&
					(graph.uses.get(focus)?.has(id) ?? false),
			);
			node.classList.toggle(
				"used-by",
				focus !== null &&
					id !== focus &&
					(graph.usedBy.get(focus)?.has(id) ?? false),
			);
			node.classList.toggle("match", matches.has(id));
		}
		const edgeState = (e: VEdge, group: SVGGElement) => {
			const out = focus !== null && e.from === focus;
			const incoming = focus !== null && e.to === focus;
			const selected = e.key === edge;
			const lit = dimming
				? out || incoming || selected
				: !reach || (reach.has(e.from) && reach.has(e.to));
			group.classList.toggle("dim", !lit);
			group.classList.toggle("out", out);
			group.classList.toggle("in", incoming);
			group.classList.toggle("selected", selected);
		};
		for (const [key, group] of this.edgeEls) {
			const e = graph.edgeByKey.get(key);
			if (e) edgeState(e, group);
		}

		// Edges of the focus (or the selected edge) that the layout left out.
		const extras = graph.edges.filter(
			(e) =>
				!this.drawn.has(e.key) &&
				(e.key === edge ||
					(focus !== null && (e.from === focus || e.to === focus))),
		);
		this.extraLayer.replaceChildren(
			...extras.flatMap((e) => {
				const from = this.layout?.boxes.get(e.from);
				const to = this.layout?.boxes.get(e.to);
				if (!from || !to) return [];
				const group = this.edgeEl(e, directPath(from, to));
				edgeState(e, group);
				return [group];
			}),
		);
		// Bright edges go last so they paint over the dimmed ones.
		for (const group of this.edgeEls.values()) {
			if (!group.classList.contains("dim") && dimming)
				this.edgeLayer.append(group);
		}
	}

	boxOf(id: string): Box | undefined {
		return this.layout?.boxes.get(id);
	}

	private applyView(): void {
		const { x, y, k } = this.view;
		this.viewport.setAttribute("transform", `translate(${x},${y}) scale(${k})`);
		this.svg.classList.toggle("far", k < 0.5);
	}

	private zoomAt(cx: number, cy: number, factor: number): void {
		const k = Math.min(4, Math.max(0.1, this.view.k * factor));
		const ratio = k / this.view.k;
		this.view = {
			k,
			x: cx - (cx - this.view.x) * ratio,
			y: cy - (cy - this.view.y) * ratio,
		};
		this.applyView();
	}

	private bindPanZoom(): void {
		const svg = this.svg;
		let drag: { x: number; y: number; moved: boolean } | null = null;
		svg.addEventListener(
			"wheel",
			(event) => {
				event.preventDefault();
				const rect = svg.getBoundingClientRect();
				const factor = Math.exp(
					-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015),
				);
				this.zoomAt(
					event.clientX - rect.left,
					event.clientY - rect.top,
					factor,
				);
			},
			{ passive: false },
		);
		svg.addEventListener("pointerdown", (event) => {
			if (event.button !== 0) return;
			drag = { x: event.clientX, y: event.clientY, moved: false };
		});
		svg.addEventListener("pointermove", (event) => {
			if (!drag) return;
			const dx = event.clientX - drag.x;
			const dy = event.clientY - drag.y;
			if (!drag.moved && Math.hypot(dx, dy) < 4) return;
			if (!drag.moved) svg.setPointerCapture(event.pointerId);
			drag = { x: event.clientX, y: event.clientY, moved: true };
			this.view = { ...this.view, x: this.view.x + dx, y: this.view.y + dy };
			svg.classList.add("panning");
			this.applyView();
		});
		// The click that ends a drag must not clear the selection.
		let dragEndedAt = 0;
		const end = (event: PointerEvent) => {
			if (drag?.moved) {
				svg.releasePointerCapture(event.pointerId);
				dragEndedAt = performance.now();
			}
			drag = null;
			svg.classList.remove("panning");
		};
		svg.addEventListener("pointerup", end);
		svg.addEventListener("pointercancel", end);
		svg.addEventListener("click", () => {
			if (performance.now() - dragEndedAt > 80) this.handlers.background();
		});
	}
}
