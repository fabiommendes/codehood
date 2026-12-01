/**
 * The Markdown report (`tmp/deps/report.md`), in Portuguese like the other
 * documents under `dev/`.
 */

import { BROWSER_RULE } from "./browser";
import { CONFIG } from "./config";
import { enforcedRules, proposedRules } from "./rules";
import type {
	Analysis,
	FileGraph,
	Group,
	ImportRef,
	ModuleGraph,
	RuleViolation,
} from "./types";

const MAX_IMPORTS = 6;

const DESIGN_NOTE = `## Nota de design

**O que o leitor precisa ver primeiro.** A pergunta de quem abre a página é
"em que ordem as partes do sistema se apoiam, e onde essa ordem é violada?".
Por isso a vista inicial não é o grafo de arquivos (1 300 nós) e sim ~50
módulos empilhados em faixas horizontais: a camada 0 embaixo não depende de
ninguém, as páginas ficam no topo, e toda aresta normal desce. O que sobe é
exceção e aparece em vermelho.

**Níveis de zoom.** São três, e cada um responde a uma pergunta:

1. *Camadas* (padrão): módulos por camada. Pergunta: qual é a hierarquia?
2. *Módulo aberto* (duplo clique ou "Abrir arquivos"): os arquivos de um
   módulo, com as arestas internas e, em cada arquivo, quantos imports entram
   e saem do módulo. Pergunta: o que há aqui dentro e o que o liga para fora?
3. *Aresta* (clique numa aresta ou numa linha do painel): a lista de imports
   por trás dela, com arquivo, linha e tipo. Pergunta: que código eu mudo?

O painel lateral acompanha a seleção nos três níveis; sem seleção, ele mostra
o resumo (números, ciclos, dependências para cima).

**Como 50 nós continuam legíveis.** O problema não são os nós, são as ~340
arestas. Quatro decisões:

- Por padrão só as arestas *essenciais* são desenhadas: a redução transitiva
  (se A usa B e B usa C, a aresta direta A→C é omitida) mais todas as arestas
  de retorno. A hierarquia fica idêntica com cerca de um terço das linhas.
  "Todas" mostra o resto.
- Passar o mouse ou selecionar um módulo desenha *todas* as arestas diretas
  dele (em azul o que ele usa, em laranja quem o usa) e apaga o resto.
- A espessura da linha segue o número de imports (escala logarítmica).
- O rótulo do nó tem duas linhas: a pasta-pai em letra pequena e o nome do
  módulo em destaque, o que mantém os nós estreitos.

**Como os ciclos aparecem.** O algoritmo pedido (condensar cada componente
fortemente conexo num nó e medir o caminho mais longo até os sorvedouros)
funciona, mas aqui um único ciclo engole um terço dos módulos e a figura
vira um bloco. A página mostra então duas leituras do mesmo grafo:

- *Desdobrada* (padrão): para cada ciclo, calcula-se o conjunto de arestas
  de menor peso cuja remoção o desfaz (as "arestas de retorno"); as camadas
  são as do grafo sem elas. Os módulos do ciclo ganham uma marca colorida e
  as arestas de retorno sobem em vermelho: elas são, ao mesmo tempo, o
  desenho do ciclo e a sugestão de corte.
- *Condensada*: cada ciclo vira um nó só, como no algoritmo estrito.

**Imports só de tipo.** São extraídos e marcados (\`kind: "type"\`), mas não
contam para camadas nem ciclos: somem na compilação, não carregam o outro
módulo e não criam ciclo de inicialização. Continuam sendo acoplamento, então
há um botão para incluí-los (aparecem tracejados e as camadas são
recalculadas na hora), e os ciclos que só se fecham por eles são listados à
parte.

**Extração.** dependency-cruiser, como pedido, com duas adaptações: (1) ele
não lê TypeScript 7.0 (aceita \`<7\` ou \`>=7.1\`), então o processo redireciona
\`typescript\` para o alias \`typescript-6\`, como \`scripts/astro-check.ts\` já
faz; (2) ele não lê \`.astro\`, então cada arquivo ganha uma cópia-sombra em
\`tmp/deps/shadow/\` só com o frontmatter e os \`<script>\`, mantendo os números
de linha. Os ids virtuais \`codehood:*\` são resolvidos pelo \`paths\` do
tsconfig, isto é, para a implementação de Node.
`;

function link(ref: ImportRef): string {
	const line = ref.line > 0 ? `:${ref.line}` : "";
	const kind = ref.kind === "value" ? "" : ` (${ref.kind})`;
	return `\`${ref.from}${line}\` → \`${ref.to}\`${kind}`;
}

function importList(imports: ImportRef[], indent = "  "): string {
	const shown = imports
		.slice(0, MAX_IMPORTS)
		.map((i) => `${indent}- ${link(i)}`);
	const hidden = imports.length - shown.length;
	if (hidden > 0) shown.push(`${indent}- … e mais ${hidden}`);
	return shown.join("\n");
}

function count(graph: FileGraph, groups: Group[]) {
	const files = new Set(
		graph.files.filter((f) => groups.includes(f.group)).map((f) => f.id),
	);
	const edges = graph.edges.filter((e) => files.has(e.from) && files.has(e.to));
	return {
		files: files.size,
		edges: edges.length,
		type: edges.filter((e) => e.kind === "type").length,
		dynamic: edges.filter((e) => e.kind === "dynamic").length,
	};
}

function numbers(graph: FileGraph, modules: ModuleGraph, analysis: Analysis) {
	const arch: Group[] = CONFIG.architectureGroups;
	const view = count(graph, arch);
	const total = count(graph, ["src", "packages", "test", "scripts"]);
	const ids = new Set(
		modules.modules.filter((m) => arch.includes(m.group)).map((m) => m.id),
	);
	const edges = modules.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
	const runtime = edges.filter((e) => e.value + e.dynamic > 0);
	const inCycles = analysis.cycles.reduce((n, c) => n + c.members.length, 0);
	const cuts = analysis.cycles.flatMap((c) => c.cuts);
	return [
		"## Números",
		"",
		"| | Arquitetura (`src/` + `packages/`) | Tudo (com `test/` e `scripts/`) |",
		"| :-- | --: | --: |",
		`| Arquivos | ${view.files} | ${total.files} |`,
		`| Imports entre arquivos | ${view.edges} | ${total.edges} |`,
		`| … só de tipo | ${view.type} | ${total.type} |`,
		`| … dinâmicos (\`import()\`) | ${view.dynamic} | ${total.dynamic} |`,
		`| Módulos | ${ids.size} | ${modules.modules.length} |`,
		`| Arestas entre módulos | ${edges.length} | ${modules.edges.length} |`,
		`| … com import de execução | ${runtime.length} | |`,
		"",
		`- Camadas: ${analysis.layers.length} na leitura desdobrada, ${analysis.strictLayers.length} na condensada.`,
		`- Ciclos entre módulos: ${analysis.cycles.length}, com ${inCycles} módulos; ${cuts.length} arestas de retorno, ${cuts.reduce((n, c) => n + c.weight, 0)} imports.`,
		`- Ciclos de execução entre arquivos: ${analysis.fileCycles.reduce((n, f) => n + f.components.length, 0) + analysis.crossModuleFileCycles.length}.`,
		`- Especificadores não resolvidos dentro do repositório: ${Object.keys(graph.external).length} (${Object.keys(
			graph.external,
		)
			.map((s) => `\`${s}\``)
			.join(", ")}).`,
		"",
	].join("\n");
}

function layerTable(title: string, layers: string[][], cyclic: Set<string>) {
	const rows = layers
		.map((layer, index) => ({ layer, index }))
		.reverse()
		.map(
			({ layer, index }) =>
				`| ${index} | ${layer.map((m) => (cyclic.has(m) ? `**${m}**` : m)).join(", ")} |`,
		);
	return [title, "", "| Camada | Módulos |", "| --: | :-- |", ...rows, ""].join(
		"\n",
	);
}

function layers(analysis: Analysis): string {
	const cyclic = new Set(analysis.cycles.flatMap((c) => c.members));
	return [
		"## Camadas",
		"",
		"A camada de um módulo é o comprimento do caminho mais longo dele até um",
		"módulo que não importa ninguém. Em **negrito**, os módulos que fazem parte",
		"de um ciclo. Só contam imports de execução.",
		"",
		layerTable(
			"### Desdobrada (sem as arestas de retorno)",
			analysis.layers,
			cyclic,
		),
		layerTable(
			"### Condensada (cada ciclo numa camada só)",
			analysis.strictLayers,
			cyclic,
		),
	].join("\n");
}

function cycles(analysis: Analysis): string {
	const out = ["## Ciclos entre módulos", ""];
	if (analysis.cycles.length === 0) out.push("Nenhum.", "");
	analysis.cycles.forEach((cycle, index) => {
		const cutWeight = cycle.cuts.reduce((n, c) => n + c.weight, 0);
		out.push(
			`### Ciclo ${index + 1}: ${cycle.members.length} módulos`,
			"",
			cycle.members.map((m) => `\`${m}\``).join(", "),
			"",
			`Há ${cycle.internalWeight} imports de execução entre eles. O menor corte encontrado`,
			`remove ${cycle.cuts.length} arestas (${cutWeight} imports). Da mais barata à mais cara:`,
			"",
		);
		for (const cut of cycle.cuts) {
			out.push(
				`- \`${cut.from}\` → \`${cut.to}\` (${cut.weight})`,
				importList(cut.imports),
			);
		}
		out.push("");
	});
	if (analysis.typeOnlyCycles.length > 0) {
		out.push(
			"### Com imports só de tipo",
			"",
			"Contando também os imports de tipo, os componentes passam a ser:",
			"",
			...analysis.typeOnlyCycles.map(
				(members) =>
					`- ${members.length} módulos: ${members.map((m) => `\`${m}\``).join(", ")}`,
			),
			"",
		);
	}
	return out.join("\n");
}

function fileCycles(analysis: Analysis): string {
	const out = ["## Ciclos entre arquivos", ""];
	const total =
		analysis.fileCycles.length + analysis.crossModuleFileCycles.length;
	if (total === 0) {
		out.push(
			"Nenhum ciclo de execução entre arquivos: todos os ciclos entre módulos",
			"acima passam por arquivos diferentes em cada sentido. É o que permite",
			"ligar a regra `no-circular-runtime` já como erro (ver proposta).",
			"",
		);
	}
	for (const { module, components } of analysis.fileCycles) {
		out.push(
			`- \`${module}\`: ${components.length} ciclo(s), tamanhos ${components.map((c) => c.length).join(", ")}`,
			...components.map((c) => `  - ${c.map((f) => `\`${f}\``).join(" · ")}`),
		);
	}
	if (analysis.crossModuleFileCycles.length > 0) {
		out.push("", "Ciclos que atravessam módulos:", "");
		for (const component of analysis.crossModuleFileCycles) {
			out.push(`- ${component.map((f) => `\`${f}\``).join(" · ")}`);
		}
	}
	if (analysis.typeOnlyFileCycles.length > 0) {
		out.push(
			"Contando os imports só de tipo aparecem estes componentes (inofensivos",
			"em execução, mas indicam tipos que poderiam morar mais embaixo):",
			"",
		);
		for (const component of analysis.typeOnlyFileCycles) {
			const head = component.slice(0, 8).map((f) => `\`${f}\``);
			const rest = component.length - head.length;
			out.push(
				`- ${component.length} arquivos: ${head.join(", ")}${rest > 0 ? `, … e mais ${rest}` : ""}`,
			);
		}
	}
	out.push("");
	return out.join("\n");
}

function upward(analysis: Analysis): string {
	const tiers = CONFIG.tiers;
	const out = [
		"## Dependências para cima",
		"",
		"### Contra as camadas declaradas",
		"",
		"`scripts/deps/config.ts` declara a arquitetura pretendida, lida do",
		"`AGENTS.md` (é uma hipótese: ajuste lá). Da mais baixa à mais alta:",
		"",
		...tiers.map(
			(tier, index) =>
				`${index}. **${tier.name}**: ${tier.modules.map((m) => `\`${m.replace(/^=/, "")}\``).join(", ")}`,
		),
		"",
		`Imports de execução de uma camada para outra acima dela: ${analysis.tierViolations.length} arestas,`,
		`${analysis.tierViolations.reduce((n, v) => n + v.weight, 0)} imports.`,
		"",
	];
	for (const v of analysis.tierViolations) {
		out.push(
			`- \`${v.from}\` (${tiers[v.fromTier]?.name}) → \`${v.to}\` (${tiers[v.toTier]?.name}): ${v.weight}`,
			importList(v.imports),
		);
	}
	out.push(
		"",
		"### Módulos presos no alto por um import",
		"",
		"Arestas de até 3 imports cuja remoção faria o módulo descer 3 camadas ou",
		"mais na leitura desdobrada. Costumam ser um helper no lugar errado.",
		"",
	);
	if (analysis.lifts.length === 0) out.push("Nenhum.");
	for (const lift of analysis.lifts) {
		out.push(
			`- \`${lift.module}\`: camada ${lift.layer} → ${lift.layerWithout} sem \`${lift.to}\` (${lift.weight})`,
			importList(lift.imports),
		);
	}
	out.push("");
	return out.join("\n");
}

function enforcedSection(
	enforced: RuleViolation[],
	analysis: Analysis,
): string {
	const rules = [...(enforcedRules("").forbidden ?? []), BROWSER_RULE];
	const out = [
		"## Regras em vigor",
		"",
		"`scripts/deps/rules.ts` (`enforcedRules`). `pnpm run deps --check`, parte",
		"de `pnpm run lint`, falha com qualquer violação delas ou com qualquer",
		"ciclo entre módulos.",
		"",
		"| Regra | O que proíbe | Violações |",
		"| :-- | :-- | --: |",
		...rules.map(
			(rule) =>
				`| \`${rule.name}\` | ${rule.comment ?? ""} | ${enforced.filter((v) => v.rule === rule.name).length} |`,
		),
		`| ciclos entre módulos | Um ciclo de imports de execução entre módulos. | ${analysis.cycles.length} |`,
		"",
	];
	for (const violation of enforced) {
		const via = (violation.via ?? []).map((file) => ` → \`${file}\``).join("");
		out.push(
			`- \`${violation.rule}\`: \`${violation.from}\`${via} → \`${violation.to}\``,
		);
	}
	if (enforced.length > 0) out.push("");
	return out.join("\n");
}

function proposal(ruleViolations: Record<string, number>): string {
	const rules = proposedRules(CONFIG.tiers, `${CONFIG.shadowDir}/`);
	const rows = (rules.forbidden ?? []).map(
		(rule) =>
			`| \`${rule.name}\` | ${rule.comment ?? ""} | ${ruleViolations[rule.name ?? ""] ?? 0} |`,
	);
	return [
		"## Proposta de regras para o lint",
		"",
		"Só proposta: nada disto está em `pnpm run lint`. As regras abaixo são",
		"geradas de `CONFIG.tiers` por `scripts/deps/rules.ts` e foram avaliadas",
		"nesta execução, para dimensionar o trabalho:",
		"",
		"| Regra | O que proíbe | Violações hoje |",
		"| :-- | :-- | --: |",
		...rows,
		"",
		"Em formato de `.dependency-cruiser.cjs`:",
		"",
		"```js",
		`module.exports = ${JSON.stringify({ forbidden: rules.forbidden, options: { tsPreCompilationDeps: true, tsConfig: { fileName: "tsconfig.json" }, exclude: { path: CONFIG.exclude } } }, null, 2)};`,
		"```",
		"",
		"Como adotar:",
		"",
		"1. `no-circular-runtime` pode entrar já como erro quando não há violações",
		'   hoje: garante "nenhum ciclo novo" entre arquivos.',
		"2. As regras `no-upward-from-*` entram com uma *baseline*",
		"   (`depcruise --output-type baseline` grava",
		"   `.dependency-cruiser-known-violations.json`; `--ignore-known` faz o lint",
		"   falhar só com violações novas). A baseline encolhe a cada correção.",
		"3. Ciclos entre *módulos* não têm regra direta no dependency-cruiser (ele",
		"   detecta ciclos entre arquivos). As regras de camada cobrem o mesmo",
		"   terreno; `pnpm run deps --check` falha com qualquer ciclo entre",
		'   módulos (ver "Regras em vigor").',
		"4. Pré-requisitos, enquanto o projeto estiver em TypeScript 7.0: rodar o",
		"   cruiser pelo `tsx` com `scripts/deps/ts-redirect.ts` (o binário",
		"   `depcruise` sozinho ignora todo `.ts`) e sobre a árvore-sombra dos",
		"   `.astro`. Na prática, o lint chamaria um script em `scripts/deps/`, não",
		"   o `depcruise` direto.",
		"",
	].join("\n");
}

export function report(
	graph: FileGraph,
	modules: ModuleGraph,
	analysis: Analysis,
	ruleViolations: Record<string, number>,
	enforced: RuleViolation[],
): string {
	return [
		"# Dependências internas do Codehood",
		"",
		`Gerado por \`pnpm run deps\` em ${graph.generatedAt}. Não edite: rode de novo.`,
		"A página interativa está em `tmp/deps/index.html`; os dados, em",
		"`graph.json` (arquivos) e `modules.json` (módulos e análise).",
		"",
		DESIGN_NOTE,
		numbers(graph, modules, analysis),
		layers(analysis),
		cycles(analysis),
		fileCycles(analysis),
		upward(analysis),
		enforcedSection(enforced, analysis),
		proposal(ruleViolations),
	].join("\n");
}
