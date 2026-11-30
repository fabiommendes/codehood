/**
 * The page: state, toolbar, search and the wiring between the model, the
 * layout, the canvas and the side panel.
 */

import { reach } from "../algo";
import type { DepsData } from "../types";
import { computeLayout } from "./layout";
import {
	buildGraph,
	buildIndex,
	type Options,
	type Scope,
	shortName,
	type VGraph,
} from "./model";
import { esc, type Filter, renderPanel } from "./panel";
import { Canvas, nodeSize } from "./render";

function need<T extends Element>(selector: string): T {
	const found = document.querySelector<T>(selector);
	if (!found) throw new Error(`missing ${selector}`);
	return found;
}

const data: DepsData = JSON.parse(need("#deps-data").textContent ?? "{}");
const index = buildIndex(data);

const state: {
	scope: Scope;
	options: Options;
	node: string | null;
	edge: string | null;
	filter: Filter;
	query: string;
} = {
	scope: { kind: "layers" },
	options: {
		showTypes: false,
		showTooling: false,
		allEdges: false,
		condensed: false,
	},
	node: null,
	edge: null,
	filter: { root: null, dir: "uses", depth: 0, isolate: false },
	query: "",
};

const svg = need<SVGSVGElement>("#graph");
const panel = need<HTMLElement>("#panel");
const status = need<HTMLElement>("#status");
const crumbs = need<HTMLElement>("#crumbs");
const filterChip = need<HTMLElement>("#filter-chip");
const search = need<HTMLInputElement>("#search");
const results = need<HTMLElement>("#results");

let graph: VGraph = buildGraph(index, state.scope, state.options);
let layoutRun = 0;

const canvas = new Canvas(svg, {
	node: (id) => select(id, null),
	open: (id) => openModule(id),
	edge: (key) => select(null, key),
	background: () => select(null, null),
});

/// The nodes the transitive filter keeps, or null when it is off.
function reachSet(): Set<string> | null {
	const { root, dir, depth } = state.filter;
	if (!root || !graph.byId.has(root)) return null;
	const limit = depth === 0 ? Number.POSITIVE_INFINITY : depth;
	const set = new Set<string>([root]);
	if (dir !== "usedBy") {
		for (const id of reach(graph.uses, [root], limit).keys()) set.add(id);
	}
	if (dir !== "uses") {
		for (const id of reach(graph.usedBy, [root], limit).keys()) set.add(id);
	}
	return set;
}

function matches(): Set<string> {
	const query = state.query.trim().toLowerCase();
	if (query.length < 2) return new Set();
	return new Set(
		graph.nodes
			.filter(
				(n) =>
					n.id.toLowerCase().includes(query) ||
					n.members.some((m) => m.toLowerCase().includes(query)),
			)
			.map((n) => n.id),
	);
}

function paint(): void {
	canvas.setHighlight({
		node: state.node,
		edge: state.edge,
		reach: reachSet(),
		matches: matches(),
	});
	panel.innerHTML = renderPanel({
		index,
		graph,
		options: state.options,
		filter: state.filter,
		node: state.node,
		edge: state.edge,
	});
	panel.scrollTop = 0;
	const module = state.scope.kind === "module" ? state.scope.id : null;
	crumbs.innerHTML = module
		? `<button data-back>Camadas</button><span aria-hidden="true">›</span><strong>${esc(shortName(module))}</strong>`
		: "<strong>Camadas</strong>";
	const { root, dir, depth, isolate } = state.filter;
	const words = {
		uses: "o que usa",
		usedBy: "quem usa",
		both: "vizinhança de",
	};
	filterChip.hidden = !root || !graph.byId.has(root);
	filterChip.innerHTML = root
		? `${words[dir]} <strong>${esc(graph.byId.get(root)?.title ?? root)}</strong> · ${depth === 0 ? "∞" : depth}${isolate ? " · isolado" : ""} <button data-filter-dir="off" aria-label="Remover filtro">✕</button>`
		: "";
}

/// Rebuilds the graph and lays it out again; `keepView` skips the refit.
async function relayout(keepView = false): Promise<void> {
	const run = ++layoutRun;
	graph = buildGraph(index, state.scope, state.options);
	if (state.node && !graph.byId.has(state.node)) state.node = null;
	if (state.edge && !graph.edgeByKey.has(state.edge)) state.edge = null;
	const kept = state.filter.isolate ? reachSet() : null;
	const nodes = graph.nodes.filter((n) => !kept || kept.has(n.id));
	const shown = new Set(nodes.map((n) => n.id));
	const edges = graph.edges.filter(
		(e) =>
			shown.has(e.from) &&
			shown.has(e.to) &&
			(state.options.allEdges || kept !== null || e.essential),
	);
	const sizes = new Map(nodes.map((n) => [n.id, nodeSize(n)]));
	status.textContent = "Calculando o layout…";
	status.hidden = false;
	try {
		const layout = await computeLayout(graph, nodes, edges, sizes);
		if (run !== layoutRun) return;
		canvas.draw(graph, layout, nodes, edges);
		if (!keepView) canvas.fit();
		status.hidden = true;
	} catch (error) {
		status.textContent =
			typeof ELK === "undefined"
				? "Não foi possível carregar o elkjs do CDN (cdn.jsdelivr.net). A página precisa de rede para o layout."
				: `Falha no layout: ${String(error)}`;
	}
	paint();
}

declare const ELK: unknown;

function select(node: string | null, edge: string | null): void {
	state.node = node;
	state.edge = edge;
	paint();
}

function openModule(id: string, file: string | null = null): void {
	if (!index.moduleById.has(id)) return;
	state.scope = { kind: "module", id };
	state.node = file;
	state.edge = null;
	state.filter.root = null;
	void relayout().then(() => {
		if (file) canvas.reveal(file);
	});
}

function openFile(file: string): void {
	const module = index.moduleOfFile.get(file);
	if (!module) return;
	if (state.scope.kind === "module" && state.scope.id === module) {
		select(file, null);
		canvas.reveal(file);
		return;
	}
	openModule(module, file);
}

function backToLayers(selectId: string | null): void {
	state.scope = { kind: "layers" };
	state.node = selectId;
	state.edge = null;
	state.filter.root = null;
	void relayout();
}

function setFilter(change: Partial<Filter>): void {
	const wasIsolated = state.filter.isolate;
	Object.assign(state.filter, change);
	// An isolated filter decides which nodes exist, so it needs a new layout.
	if (wasIsolated || state.filter.isolate) void relayout();
	else paint();
}

// One listener for everything the panel and the toolbar render.
document.addEventListener("click", (event) => {
	if (!(event.target instanceof Element)) return;
	const target = event.target.closest<HTMLElement>(
		"[data-node],[data-edge],[data-open],[data-open-file],[data-back],[data-filter-dir],[data-filter-depth],[data-result]",
	);
	if (!target) return;
	const d = target.dataset;
	if (d.result !== undefined) pickResult(d.result, d.kind ?? "module");
	else if (d.node !== undefined) {
		select(d.node, null);
		canvas.reveal(d.node);
	} else if (d.edge !== undefined) select(null, d.edge);
	else if (d.open !== undefined) openModule(d.open);
	else if (d.openFile !== undefined) openFile(d.openFile);
	else if (d.back !== undefined) {
		backToLayers(state.scope.kind === "module" ? state.scope.id : null);
	} else if (d.filterDir !== undefined) {
		if (d.filterDir === "off") setFilter({ root: null });
		else if (
			d.filterDir === "uses" ||
			d.filterDir === "usedBy" ||
			d.filterDir === "both"
		) {
			setFilter({ root: state.node ?? state.filter.root, dir: d.filterDir });
		}
	} else if (d.filterDepth !== undefined) {
		setFilter({ depth: Number(d.filterDepth) });
	}
});

panel.addEventListener("change", (event) => {
	if (!(event.target instanceof HTMLInputElement)) return;
	if (event.target.dataset.filterIsolate !== undefined) {
		setFilter({ isolate: event.target.checked });
	}
});

function bindOption(id: string, key: keyof Options): void {
	const input = need<HTMLInputElement>(id);
	input.checked = state.options[key];
	input.addEventListener("change", () => {
		state.options[key] = input.checked;
		void relayout();
	});
}
bindOption("#opt-all", "allEdges");
bindOption("#opt-condensed", "condensed");
bindOption("#opt-types", "showTypes");
bindOption("#opt-tooling", "showTooling");

need("#fit").addEventListener("click", () => canvas.fit());
need("#zoom-in").addEventListener("click", () => canvas.zoomBy(1.3));
need("#zoom-out").addEventListener("click", () => canvas.zoomBy(1 / 1.3));

// Search: modules first, then files.
type Result = { id: string; kind: "module" | "file" };

function searchResults(): Result[] {
	const query = state.query.trim().toLowerCase();
	if (query.length < 2) return [];
	const modules = data.modules.modules
		.filter((m) => m.id.toLowerCase().includes(query))
		.map((m) => ({ id: m.id, kind: "module" as const }));
	const files = data.graph.files
		.filter((f) => f.id.toLowerCase().includes(query))
		.map((f) => ({ id: f.id, kind: "file" as const }));
	return [...modules, ...files].slice(0, 40);
}

function pickResult(id: string, kind: string): void {
	results.hidden = true;
	if (kind === "file") {
		openFile(id);
		return;
	}
	const visible = graph.scope.kind === "layers" && graph.byId.has(id);
	if (visible) {
		select(id, null);
		canvas.reveal(id);
		return;
	}
	const module = index.moduleById.get(id);
	if (module && (module.group === "test" || module.group === "scripts")) {
		state.options.showTooling = true;
		need<HTMLInputElement>("#opt-tooling").checked = true;
	}
	state.options.condensed = false;
	need<HTMLInputElement>("#opt-condensed").checked = false;
	state.scope = { kind: "layers" };
	state.node = id;
	state.edge = null;
	void relayout().then(() => canvas.reveal(id));
}

function showResults(): void {
	const found = searchResults();
	results.hidden = state.query.trim().length < 2;
	results.innerHTML =
		found.length === 0
			? '<li class="muted">Nada encontrado.</li>'
			: found
					.map(
						(r) =>
							`<li><button data-result="${esc(r.id)}" data-kind="${r.kind}"><span class="tag">${r.kind === "module" ? "módulo" : "arquivo"}</span>${esc(shortName(r.id))}</button></li>`,
					)
					.join("");
}

search.addEventListener("input", () => {
	state.query = search.value;
	showResults();
	paint();
});
search.addEventListener("keydown", (event) => {
	if (event.key === "Enter") {
		const [first] = searchResults();
		if (first) pickResult(first.id, first.kind);
	}
	if (event.key === "Escape") {
		search.value = "";
		state.query = "";
		results.hidden = true;
		search.blur();
		paint();
	}
});
search.addEventListener("focus", showResults);
document.addEventListener("click", (event) => {
	if (event.target instanceof Node && !need(".search").contains(event.target)) {
		results.hidden = true;
	}
});

document.addEventListener("keydown", (event) => {
	const typing =
		event.target instanceof HTMLInputElement ||
		event.target instanceof HTMLTextAreaElement;
	if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
	if (event.key === "/") {
		event.preventDefault();
		search.focus();
		search.select();
	} else if (event.key === "Escape") {
		if (state.node || state.edge) select(null, null);
		else if (state.filter.root) setFilter({ root: null });
		else if (state.scope.kind === "module") backToLayers(state.scope.id);
	} else if (event.key === "0") {
		canvas.fit();
	}
});

// Theme: follows the system until the button picks one.
const THEME_KEY = "deps-theme";
function storedTheme(): string | null {
	try {
		return localStorage.getItem(THEME_KEY);
	} catch {
		return null;
	}
}
function applyTheme(theme: string | null): void {
	if (theme === "light" || theme === "dark") {
		document.documentElement.dataset.theme = theme;
	} else {
		delete document.documentElement.dataset.theme;
	}
}
applyTheme(storedTheme());
need("#theme").addEventListener("click", () => {
	const dark =
		document.documentElement.dataset.theme === "dark" ||
		(document.documentElement.dataset.theme === undefined &&
			matchMedia("(prefers-color-scheme: dark)").matches);
	const next = dark ? "light" : "dark";
	applyTheme(next);
	try {
		localStorage.setItem(THEME_KEY, next);
	} catch {
		// Private windows may refuse storage; the theme still applies.
	}
});

let resizeTimer = 0;
window.addEventListener("resize", () => {
	clearTimeout(resizeTimer);
	resizeTimer = window.setTimeout(() => canvas.fit(), 150);
});

void relayout();
