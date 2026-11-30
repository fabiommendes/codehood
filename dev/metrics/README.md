# Métricas de código por release

Cada release grava aqui `<versão>.json`: tamanho, complexidade e acoplamento
do código naquele momento. Os arquivos ficam no git para comparar releases
entre si; não são editados à mão.

## Como gerar e comparar

```
pnpm run metrics                          # mede e grava tmp/metrics/{summary,files}.json
pnpm run metrics -- --snapshot            # também grava dev/metrics/<versão>.json
pnpm run metrics -- --compare 0.8.0       # mede agora e compara com o snapshot 0.8.0
pnpm run metrics -- --compare 0.8.0 --to 0.9.0   # compara dois snapshots, sem medir
pnpm run metrics -- --install-scc         # só instala o scc fixado
```

`pnpm run release` roda `metrics --snapshot --version <nova versão>` depois do
gate e põe o arquivo no commit da release (no `--dry-run`, mede sem gravar).

Leva uns 2 a 3 minutos; quase tudo é o type-coverage, que monta o programa
TypeScript inteiro. O detalhe por arquivo fica em `tmp/metrics/files.json`, fora do git. É lá que
se procura *qual* arquivo puxou um número para cima.

## Ferramentas

| Ferramenta | O que mede | Como é obtida |
| :--------- | :--------- | :------------ |
| [scc](https://github.com/boyter/scc) | linhas de código, comentário e branco | binário Go fixado em `scripts/metrics/scc.ts`, baixado para `~/.cache/codehood/scc/<versão>/` e conferido por SHA-256; `SCC_BIN` aponta outro binário |
| [FTA](https://ftaproject.dev) (`fta-cli`) | ciclomática, Halstead e nota FTA por arquivo | dependência de dev |
| `type-coverage-core` | % de identificadores com tipo diferente de `any` | dependência de dev |
| `scripts/deps/` | módulos, camadas, ciclos e acoplamento | o mesmo pipeline de `pnpm run deps` |

O FTA só lê TS/TSX. Cada `.astro` é convertido com `convertToTSX` de
`@astrojs/compiler` (o frontmatter vira código de topo e o template vira uma
expressão JSX, então `{cond && …}` e `.map` do template contam). Antes de
medir, os `import` dos `<script>` sobem para o topo e um `return` no
frontmatter vira `throw`, senão o arquivo não é TSX válido. A conversão
acrescenta um trecho fixo por arquivo, por isso o tipo de arquivo é uma
dimensão separada: não compare a média de `.astro` com a de `.ts`.

Arquivos medidos: os do grafo de `scripts/deps/` (`src`, `packages`, `test`,
`scripts`, sem `src/generated` nem `.d.ts`) com extensão TS, TSX, JS ou Astro.

## Campos

- `version`, `commit`, `date`, `tools`: o que foi medido, quando e com quais
  versões das ferramentas. Mudar a versão de uma ferramenta pode mexer nos
  números sem o código mudar.
- `totals.product`: só código de produto (`src` e `packages`).
  `totals.all` inclui `test` e `scripts`.
- `byGroup`, `byLayer`, `byType`, `byModule`: o mesmo bloco de estatísticas
  (abaixo) agregado por grupo, por camada, por tipo de arquivo e por módulo.
  - As camadas são as de `CONFIG.tiers` em `scripts/deps/config.ts`
    (`0 base` … `6 páginas`), na ordem pretendida da arquitetura; `test` e
    `scripts` aparecem como camadas próprias.
  - Os módulos seguem as regras de colapso do mesmo arquivo.
- `worst`: os 15 arquivos de pior nota FTA, com tipo, ciclomática e linhas.
- `architecture`: número de módulos e de camadas calculadas, ciclos entre
  módulos (`cycles`) e arestas a cortar para quebrá-los (`cycleCuts`), ciclos
  que só existem por imports de tipo, componentes cíclicos entre arquivos
  dentro de um módulo (`fileCycles`) e entre módulos
  (`crossModuleFileCycles`), e imports "para cima" na ordem das camadas
  (`tierViolations`). Ver `tmp/deps/report.md` para os detalhes.
- `typeCoverage`: identificadores tipados / total nos arquivos medidos que
  estão no programa do `tsconfig.json` (`.astro` fica de fora).
- `gaps`: arquivos que o FTA não conseguiu ler (`ftaMissing`) e `.astro`
  medidos só pelo frontmatter (`frontmatterOnly`), porque o TSX gerado do
  template não é JSX válido (uma expressão com várias raízes, permitida no
  Astro). Uma lista que cresce distorce a comparação.
- `tests`: arquivos `*.spec.*`/`*.test.*` e chamadas `test("…")`/`it("…")`
  contadas no texto, sem rodar nada.
- `mutation`: nota do último relatório do Stryker em
  `reports/mutation/mutation.json` (`killed + timeout` sobre os mutantes
  válidos) e a data do relatório; `null` se não houver relatório. Pode ser
  mais velho que o commit medido.
- `repo`: tudo que o scc conta no repositório (inclui a CLI em Python, CSS,
  Markdown, JSON…), por linguagem.

### Bloco de estatísticas

| Campo | Significado |
| :---- | :---------- |
| `files` | arquivos |
| `code`, `comment`, `blank` | linhas, segundo o scc |
| `cyclo.sum/mean/p90/max` | complexidade ciclomática por arquivo (FTA): soma, média, percentil 90 e máximo |
| `halstead.volume/effort/bugs` | somas das medidas de Halstead dos arquivos; `bugs` é a estimativa de defeitos de Halstead |
| `fta.mean/p90` | nota FTA dos arquivos: média e percentil 90 |
| `typeCoverage` | % de identificadores tipados nos arquivos do grupo |

Só em `byModule`, para módulos de produto:

| Campo | Significado |
| :---- | :---------- |
| `layer` | camada do módulo |
| `ca` | módulos de produto que importam este (acoplamento aferente) |
| `ce` | módulos de produto que este importa (acoplamento eferente) |
| `instability` | `ce / (ca + ce)`: perto de 0, muitos dependem dele e ele de poucos; perto de 1, o contrário |

Imports de tipo contam no acoplamento. Módulos de `test` e `scripts` têm
`ca`/`ce`/`instability` nulos, para que os testes não façam todo módulo
parecer estável.

## Como ler

- **Nota FTA** (0 a 100+, menor é melhor): combina tamanho, ciclomática e
  Halstead. O FTA classifica abaixo de 50 como "OK", de 50 a 60 como "Could
  be better" e acima de 60 como "Needs improvement". O `p90` diz mais que a
  média: mostra se a cauda de arquivos ruins está crescendo.
- **Ciclomática**: é por arquivo, não por função. Um arquivo com muitas
  funções simples soma alto; para comparar arquivos use a nota FTA.
- **Crescimento saudável** é `code` subindo com `cyclo.p90` e `fta.p90`
  parados. `fta.p90` subindo enquanto `code` fica igual é código ficando
  mais emaranhado.
- **Instabilidade**: camadas baixas (`0 base`, `1 domínio`) devem ter
  instabilidade baixa; páginas e componentes, alta. Um módulo de base com
  instabilidade alta depende demais de outros.
- Os números de uma release só são comparáveis com os de outra se `tools`
  for igual. Quando uma ferramenta mudar, gere de novo o snapshot anterior
  com a versão nova antes de comparar (`git worktree` na tag).
