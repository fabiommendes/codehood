/**
 * The side panel: a summary when nothing is selected, otherwise the selected
 * module, file, cycle or edge. It returns HTML; `main.ts` handles the clicks
 * through the `data-*` attributes.
 */

import { edgeKey } from "../algo";
import type { FileEdge } from "../types";
import {
	counts,
	type Index,
	type Options,
	shortName,
	type VEdge,
	type VGraph,
	type VNode,
} from "./model";

export type Filter = {
	root: string | null;
	dir: "uses" | "usedBy" | "both";
	/** 0 means no limit. */
	depth: number;
	isolate: boolean;
};

export type PanelContext = {
	index: Index;
	graph: VGraph;
	options: Options;
	filter: Filter;
	node: string | null;
	edge: string | null;
};

const ESCAPES: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
};

export function esc(text: string): string {
	return text.replace(/[&<>"]/g, (c) => ESCAPES[c] ?? c);
}

const plural = (n: number, one: string, many: string) =>
	`${n} ${n === 1 ? one : many}`;

function label(graph: VGraph, id: string): string {
	const node = graph.byId.get(id);
	if (node?.kind === "cycle") return node.title;
	if (node?.kind === "file") return node.title;
	return shortName(id);
}

function edgeRow(graph: VGraph, edge: VEdge, show: "from" | "to" | "both") {
	const name =
		show === "both"
			? `${esc(label(graph, edge.from))} <span class="arrow">→</span> ${esc(label(graph, edge.to))}`
			: esc(label(graph, edge[show]));
	const flags = [
		edge.cut ? '<span class="tag cut">retorno</span>' : "",
		edge.typeOnly ? '<span class="tag">tipo</span>' : "",
	].join("");
	const jump =
		show === "both"
			? ""
			: `<button class="jump" data-node="${esc(edge[show])}" title="Selecionar este nó" aria-label="Selecionar ${esc(edge[show])}">◎</button>`;
	return `<li class="row"><button class="row-main" data-edge="${esc(edge.key)}" title="Ver os imports desta aresta"><span class="name">${name}</span>${flags}<span class="count">${edge.weight}</span></button>${jump}</li>`;
}

function section(title: string, body: string, open = true): string {
	return `<details ${open ? "open" : ""}><summary>${title}</summary>${body}</details>`;
}

function list(rows: string[], empty = "Nenhum."): string {
	return rows.length > 0
		? `<ul class="rows">${rows.join("")}</ul>`
		: `<p class="muted">${empty}</p>`;
}

function filterControls(ctx: PanelContext, id: string): string {
	const { filter } = ctx;
	const active = filter.root === id;
	const dir = (value: string, text: string) =>
		`<button data-filter-dir="${value}" aria-pressed="${active && filter.dir === value}">${text}</button>`;
	const depth = (value: number, text: string) =>
		`<button data-filter-depth="${value}" aria-pressed="${filter.depth === value}">${text}</button>`;
	return `<div class="filter">
		<div class="filter-title">Filtro transitivo</div>
		<div class="seg" role="group" aria-label="Direção">
			<button data-filter-dir="off" aria-pressed="${!active}">desligado</button>
			${dir("uses", "o que usa")}${dir("usedBy", "quem usa")}${dir("both", "ambos")}
		</div>
		<div class="filter-line">
			<span class="muted">profundidade</span>
			<div class="seg" role="group" aria-label="Profundidade">
				${depth(1, "1")}${depth(2, "2")}${depth(3, "3")}${depth(0, "∞")}
			</div>
			<label class="check"><input type="checkbox" data-filter-isolate ${filter.isolate ? "checked" : ""}> isolar</label>
		</div>
	</div>`;
}

function chips(items: (string | false)[]): string {
	const shown = items.filter((item) => item !== false);
	return `<div class="chips">${shown.map((c) => `<span class="chip">${c}</span>`).join("")}</div>`;
}

function neighbours(ctx: PanelContext, id: string): string {
	const { graph } = ctx;
	const uses = graph.edges
		.filter((e) => e.from === id)
		.sort((a, b) => b.weight - a.weight);
	const usedBy = graph.edges
		.filter((e) => e.to === id)
		.sort((a, b) => b.weight - a.weight);
	return (
		section(
			`Usa <span class="n">${uses.length}</span>`,
			list(uses.map((e) => edgeRow(graph, e, "to"))),
		) +
		section(
			`É usado por <span class="n">${usedBy.length}</span>`,
			list(usedBy.map((e) => edgeRow(graph, e, "from"))),
		)
	);
}

function modulePanel(ctx: PanelContext, node: VNode): string {
	const { index, graph } = ctx;
	const module = index.moduleById.get(node.id);
	if (!module) return "";
	const tier = index.data.tiers[node.tier];
	const external = (
		file: string,
		map: Map<string, number[]>,
		end: "from" | "to",
	) =>
		(map.get(file) ?? []).filter((i) => {
			const edge = index.data.graph.edges[i];
			return (
				edge &&
				counts(edge, ctx.options) &&
				index.moduleOfFile.get(edge[end]) !== node.id
			);
		}).length;
	const files = module.files
		.map((file) => ({
			file,
			usedBy: external(file, index.fileIn, "from"),
			uses: external(file, index.fileOut, "to"),
		}))
		.sort((a, b) => b.usedBy - a.usedBy || a.file.localeCompare(b.file));
	const fileRows = files.map(
		({ file, usedBy, uses }) =>
			`<li class="row"><button class="row-main" data-open-file="${esc(file)}"><span class="name">${esc(file.slice(node.id.length + 1))}</span><span class="count" title="imports de fora do módulo: entram / saem">↑${usedBy} ↓${uses}</span></button></li>`,
	);
	return `<h2>${esc(shortName(node.id))}</h2>
		${chips([
			`camada ${node.layer}`,
			tier ? `declarada: ${esc(tier)}` : false,
			node.cycle >= 0 &&
				`<span class="warn">em ciclo com ${(graph.cycles[node.cycle]?.length ?? 1) - 1}</span>`,
			plural(module.files.length, "arquivo", "arquivos"),
			`${module.lines.toLocaleString("pt-BR")} linhas`,
		])}
		<div class="actions"><button class="primary" data-open="${esc(node.id)}">Abrir arquivos</button></div>
		${filterControls(ctx, node.id)}
		${neighbours(ctx, node.id)}
		${section(`Arquivos <span class="n">${files.length}</span>`, list(fileRows), false)}`;
}

function importRow(
	ctx: PanelContext,
	edge: FileEdge,
	end: "from" | "to",
): string {
	const { index, graph } = ctx;
	const other = edge[end];
	const inView = graph.byId.has(other);
	const target = inView
		? `data-node="${esc(other)}"`
		: `data-open-file="${esc(other)}"`;
	const line = edge.line > 0 ? `linha ${edge.line}` : "";
	const kind =
		edge.kind === "value"
			? ""
			: `<span class="tag">${edge.kind === "type" ? "tipo" : "dinâmico"}</span>`;
	const module = index.moduleOfFile.get(other) ?? "";
	return `<li class="row"><button class="row-main" ${target} title="${esc(edge.spec)}"><span class="name">${esc(shortName(other))}</span>${kind}<span class="count">${line}</span></button><span class="muted small">${inView ? "" : esc(shortName(module))}</span></li>`;
}

function filePanel(ctx: PanelContext, node: VNode): string {
	const { index, options } = ctx;
	const edges = index.data.graph.edges;
	const pick = (map: Map<string, number[]>) =>
		(map.get(node.id) ?? [])
			.map((i) => edges[i])
			.filter((e) => e !== undefined)
			.filter((e) => counts(e, options));
	const uses = pick(index.fileOut);
	const usedBy = pick(index.fileIn);
	const lines =
		index.data.graph.files.find((f) => f.id === node.id)?.lines ?? 0;
	return `<h2 class="path">${esc(node.id)}</h2>
		${chips([`${lines} linhas`, node.cycle >= 0 && '<span class="warn">em ciclo de arquivos</span>'])}
		${filterControls(ctx, node.id)}
		${section(`Importa <span class="n">${uses.length}</span>`, list(uses.map((e) => importRow(ctx, e, "to"))))}
		${section(`É importado por <span class="n">${usedBy.length}</span>`, list(usedBy.map((e) => importRow(ctx, e, "from"))))}`;
}

function cyclePanel(ctx: PanelContext, node: VNode): string {
	const rows = node.members.map(
		(m) =>
			`<li class="row"><span class="name">${esc(shortName(m))}</span></li>`,
	);
	return `<h2>${esc(node.title)}</h2>
		<p class="muted">Na vista condensada o ciclo é um nó só e ocupa uma camada. Desligue "condensar ciclos" para ver por onde ele se fecha.</p>
		${section("Membros", list(rows))}
		${neighbours(ctx, node.id)}`;
}

function edgePanel(ctx: PanelContext, edge: VEdge): string {
	const { index, graph, options } = ctx;
	const imports = edge.imports
		.map((i) => index.data.graph.edges[i])
		.filter((e) => e !== undefined)
		.filter((e) => counts(e, options));
	const bySource = new Map<string, FileEdge[]>();
	for (const item of imports) {
		bySource.set(item.from, [...(bySource.get(item.from) ?? []), item]);
	}
	const groups = [...bySource]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([from, items]) => {
			const targets = items
				.map((item) => {
					const kind =
						item.kind === "value"
							? ""
							: `<span class="tag">${item.kind === "type" ? "tipo" : "dinâmico"}</span>`;
					return `<li><span class="line-no">${item.line > 0 ? item.line : ""}</span><span class="name">${esc(shortName(item.to))}</span>${kind}</li>`;
				})
				.join("");
			return `<li class="import-group"><button class="file" data-open-file="${esc(from)}">${esc(shortName(from))}</button><ul class="targets">${targets}</ul></li>`;
		});
	const back = graph.edgeByKey.get(edgeKey(edge.to, edge.from));
	const typeCount = imports.filter((e) => e.kind === "type").length;
	return `<h2><button class="link" data-node="${esc(edge.from)}">${esc(label(graph, edge.from))}</button> <span class="arrow">→</span> <button class="link" data-node="${esc(edge.to)}">${esc(label(graph, edge.to))}</button></h2>
		${chips([
			plural(imports.length, "import", "imports"),
			typeCount > 0 && `${typeCount} só de tipo`,
			edge.cut && '<span class="warn">aresta de retorno: corte sugerido</span>',
			!edge.essential && "implícita por outro caminho",
			back !== undefined &&
				`<button class="link" data-edge="${esc(back.key)}">sentido inverso: ${back.weight}</button>`,
		])}
		<ul class="imports">${groups.join("")}</ul>`;
}

function tierLegend(ctx: PanelContext): string {
	const rows = ctx.index.data.tiers
		.map(
			(name, i) =>
				`<li><span class="swatch tier-${i}"></span>${i}. ${esc(name)}</li>`,
		)
		.reverse();
	return `<ul class="legend">${rows.join("")}</ul>`;
}

function overview(ctx: PanelContext): string {
	const { graph, index } = ctx;
	const drawn = graph.edges.filter((e) => e.essential).length;
	const cuts = graph.edges
		.filter((e) => e.cut)
		.sort((a, b) => a.weight - b.weight);
	const cycles = graph.cycles
		.map((members, i) => ({ members, i }))
		.sort((a, b) => b.members.length - a.members.length)
		.map(({ members, i }) => {
			const names = members.map((m) => esc(label(graph, m))).join(", ");
			return `<li class="cycle"><strong>Ciclo ${i + 1}</strong> · ${members.length} nós<div class="muted small">${names}</div></li>`;
		});
	const upward = graph.edges
		.filter((e) => {
			const from = graph.byId.get(e.from)?.tier ?? -1;
			const to = graph.byId.get(e.to)?.tier ?? -1;
			return !e.typeOnly && from >= 0 && to > from;
		})
		.sort((a, b) => b.weight - a.weight);
	const isLayers = graph.scope.kind === "layers";
	const module = graph.scope.kind === "module" ? graph.scope.id : "";
	const head = isLayers
		? "<h2>Camadas</h2>"
		: `<h2>${esc(shortName(module))}</h2><p class="muted">Arquivos do módulo e os imports entre eles. ↑ e ↓ contam imports que entram e saem do módulo.</p>`;
	return `${head}
		${chips([
			plural(graph.nodes.length, "nó", "nós"),
			`${graph.edges.length} arestas (${drawn} essenciais)`,
			isLayers && plural(graph.layerCount, "camada", "camadas"),
			`gerado em ${esc(index.data.graph.generatedAt.slice(0, 10))}`,
		])}
		${section(
			`Ciclos <span class="n">${graph.cycles.length}</span>`,
			list(cycles, "Nenhum ciclo nesta vista.") +
				(cuts.length > 0
					? `<p class="muted">Arestas de retorno (${cuts.length}, ${cuts.reduce((n, e) => n + e.weight, 0)} imports): o corte mais barato que desfaz os ciclos.</p>${list(cuts.map((e) => edgeRow(graph, e, "both")))}`
					: ""),
		)}
		${
			isLayers
				? section(
						`Sobem a arquitetura declarada <span class="n">${upward.length}</span>`,
						`<p class="muted">Imports de execução de uma camada declarada para outra acima dela (faixa colorida à esquerda de cada nó).</p>${tierLegend(ctx)}${list(upward.map((e) => edgeRow(graph, e, "both")))}`,
						false,
					)
				: ""
		}
		${section(
			"Como ler",
			`<ul class="help">
				<li>Uma seta A → B diz que A importa B. As setas descem: a camada 0 não depende de ninguém.</li>
				<li><span class="key cut">vermelho</span> sobe: aresta de retorno de um ciclo. <span class="key cyc">contorno âmbar</span>: nó em ciclo.</li>
				<li>Com um nó em foco: <span class="key out">azul</span> é o que ele usa, <span class="key in">laranja</span> é quem o usa.</li>
				<li>Clique seleciona, duplo clique abre os arquivos do módulo, clique numa aresta lista os imports.</li>
				<li>Por padrão só aparecem as arestas essenciais (redução transitiva); o foco mostra todas as do nó.</li>
				<li>Atalhos: <kbd>/</kbd> busca, <kbd>Esc</kbd> limpa, <kbd>0</kbd> enquadra.</li>
			</ul>`,
			isLayers,
		)}`;
}

export function renderPanel(ctx: PanelContext): string {
	const { graph } = ctx;
	const edge = ctx.edge ? graph.edgeByKey.get(ctx.edge) : undefined;
	if (edge) return edgePanel(ctx, edge);
	const node = ctx.node ? graph.byId.get(ctx.node) : undefined;
	if (!node) return overview(ctx);
	if (node.kind === "cycle") return cyclePanel(ctx, node);
	if (node.kind === "file") return filePanel(ctx, node);
	return modulePanel(ctx, node);
}
