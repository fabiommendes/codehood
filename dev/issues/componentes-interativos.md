---
type: issue
status: backlog
tags: [elm, componentes, seguranca, markdown, resources, cli, schema]
kind: feature
priority: medium
created: 2026-12-05
creator: claude
---

# Componentes interativos em Elm no texto e nos recursos

O professor escreve componentes visuais em Elm (gráficos, demonstrações,
simulações) e os embute no markdown de uma página do curso. A spec geral, o
modelo de ameaça e as regras de validação ficam em
`../codehood-components/dev/specs/componentes-interativos.md` (R1 a R30). Esta
issue é a spec de implementação da parte do servidor (tarefas S1 a S5 de lá) e
do push da CLI Python.

O servidor não valida o componente: roda a CLI `codehood-components`, numa
versão fixada, e serve só o que o `build` dela produziu. O que o servidor
confere por conta própria é higiene de entrada (caminhos, tamanhos) e o
transporte (rotas, headers, CSP).

## Fatos do código que pesaram nas decisões

- O chalk-worker roda na máquina do professor, com a chave `BOT` do professor
  (`workers/chalk-worker/README.md`). Um artefato produzido ali é JS que o
  professor controla: quem tem a chave pode mandar qualquer coisa como
  "resultado do build". Isso viola R1.
- O proxy serve `/files/` direto do disco, com `Content-Type` pela extensão do
  link nomeado (`tools/config/caddy/Caddyfile.example`). Um `FILE` de recurso
  chamado `x.js` já é hoje um script de mesma origem, e
  `<astro-island component-url="/files/<hash>/x.js">` o importa. Por isso
  `script-src` precisa de caminho, não de `'self'`.
- Hoje a única política de página é `APP_CSP = "frame-ancestors 'self'"`
  (`packages/runner/src/server/routing.ts`), somada pelo
  `runnerOriginMiddleware` (`src/middleware.ts`). Não há `script-src`.
- O Astro do projeto (7.2.6) tem `security.csp` estável: calcula hashes dos
  scripts que ele mesmo gera (o loader de ilhas `astro-island.prebuilt`, as
  diretivas de cliente, os scripts embutidos pelo bundle), manda a política
  como header nas rotas SSR e expõe `Astro.csp.insertScriptResource`,
  `insertScriptHash` e `insertDirective` por página. Não calcula hash de
  `<script is:inline>` (dois em `src/layouts/Layout.astro`, outros nas páginas
  de docs da API) nem, ao que parece, do script de hidratação do Solid
  (`generateHydrationScript()` de `@astrojs/solid-js`). Não aplica CSP em
  `astro dev`. Com `'unsafe-inline'` numa diretiva, ele deixa de emitir os
  hashes dela.
- `renderMarkdown*` (`src/ui/markdown.ts`) é síncrono e não sabe de curso. Os
  blocos do runner já seguem o padrão "o renderer marca, um passo depois
  resolve" (`highlightRunnerBlocks`).
- `Resource` é por curso (`@@unique([courseId, slug])`), não por disciplina.
- O `build` usa `document.currentScript` para achar a pasta dos assets: o
  `component.js` é script clássico, não módulo.
- A tag e a pasta do artefato usavam 12 hex (48 bits) de SHA-256, e uma
  colisão custaria cerca de 2^24 tentativas. A CLI passou a usar 32 hex
  (128 bits). O `index.json` traz `devPackage: true` quando o pacote Elm não
  é o vendorizado; o servidor recusa esse build.

## Decisões

Marcadas com **[irreversível]** as que mudam schema, API REST/CLI, URL pública
ou formato persistido.

- **D1. O fonte chega pelo push da CLI Python. [irreversível: REST e CLI]**
  A pasta `components/<nome>/` do repositório do curso (manifesto, `.elm`,
  CSS, assets) sobe como uma árvore de arquivos: lista `{path, hash}` no corpo
  JSON e os bytes em partes multipart nomeadas pelo sha-256, depois de
  `POST /api/blob/missing` (ADR 0011). O servidor nunca recebe JS.
  - Descartado: o professor envia o artefato e o servidor reconstrói para
    conferir. O servidor precisaria do fonte do mesmo jeito; seria trabalho
    dobrado e um segundo formato de upload.
  - Descartado: reaproveitar `Repository`. Acopla o build a árvores git e
    deixa o fonte clonável pelos alunos sem necessidade.
- **D2. O build roda no servidor, num processo filho, com fila no banco.**
  Uma tabela faz de fila; o próprio processo do servidor a consome, um build
  por vez (configurável), com timeout, limite de memória e ambiente mínimo.
  Cabe na ADR 0009 (uma instância, sem fila externa). O compilador Elm não
  executa código do professor, só o compila; o risco é consumo de recursos,
  que o timeout e o limite cobrem.
  - Descartado: chalk-worker (R26 da spec geral). Roda na máquina do
    professor com a chave dele, então o servidor estaria confiando em JS do
    professor.
  - Descartado: um worker separado operado pelo admin. Precisaria de um tipo
    novo de chave e de mais um processo para operar, por um ganho que a escala
    da ADR 0009 não pede.
  - Consequência: o servidor de produção passa a precisar do binário `elm`
    0.19.2, de saída de rede para `package.elm-lang.org` e `github.com` (o
    compilador baixa os pacotes de lá) e de um `ELM_HOME` gravável.
- **D3. Duas tabelas novas: `Component` e `ComponentBuild`. [irreversível:
  schema]** `Component` é o fonte de um curso (chave `(courseId, slug)`);
  `ComponentBuild` é um build de um fonte por uma versão da CLI (chave
  `(sourceHash, builder)`), compartilhado entre cursos com o mesmo fonte.
  `AttachmentOwner` ganha `COMPONENT` (bytes do fonte, cobrados na cota do
  professor) e `COMPONENT_BUILD` (bytes do artefato, sem dono na cota). Schema
  completo em R1 e R2.
- **D4. O artefato vira blobs, servidos por rota própria. [irreversível: URL
  pública]** Cada arquivo do artefato é um blob (ADR 0010), anexado ao
  `ComponentBuild`. A página aponta para
  `/components/<scriptHash>/component.js`, onde `scriptHash` é o sha-256
  completo dos bytes do `component.js`, e os assets ficam em
  `/components/<scriptHash>/assets/<path>`. A rota é do app, não do proxy.
  - Descartado: `/files/<hash>`. O proxy serve essa pasta com os headers dele,
    e o wrapper procura os assets ao lado do script.
  - Descartado: o hash truncado do `index.json` na URL. Um professor hostil
    consegue fabricar uma colisão e fazer a URL de outro curso servir o
    componente dele.
  - Os anexos de `COMPONENT` e `COMPONENT_BUILD` não ganham link nomeado no
    disco (como `RESPONSE`), para nenhum fonte virar `/files/<hash>/x.js`.
  - `components` entra em `RESERVED_SLUGS`.
- **D5. Chave de cache `(sourceHash, builder)`; `builder` é a versão da CLI
  instalada.** `sourceHash` é o sha-256 da lista ordenada de `(path, hash)` do
  fonte; inclui o manifesto. Na subida do servidor, todo componente sem build
  na versão atual ganha um build na fila. A página serve o build da versão
  atual quando ele passou; enquanto ele não terminou, o último que passou; e
  nada quando ele falhou (R27). CLI ausente não é falha: os builds ficam na
  fila e as páginas servem o que já passou.
- **D6. O nome lógico é por curso e é o `name` do manifesto.** O slug do
  `Component` é o `name` que a CLI Python lê do manifesto. Depois do build, o
  servidor confere que `index.json.name` é igual ao slug; se não for, o build
  falha com essa mensagem. Cursos de outras edições reaproveitam o build pelo
  `sourceHash`, sem recompilar.
- **D7. R29 sai de um recurso `MD` que embute o componente.** Uma página
  `resources/pendulo.md` com `![Pêndulo](pendulo.component)` é o componente
  publicado como recurso, com página própria. Nenhum `ResourceType` novo.
  - Descartado: `ResourceType.COMPONENT`. Mais um valor de enum no schema e um
    ramo novo em todo consumidor de recurso, para o mesmo resultado.
- **D8. Marcador com nonce no renderer, resolução num passo depois.** O
  renderer transforma `![texto](nome.component)` num marcador escrito com o
  nonce, como os blocos do runner. Um passo assíncrono fora do renderer troca
  os marcadores pela tag, com o mapa de componentes do curso. Onde esse passo
  não roda, o marcador fica como texto (o `texto` da imagem).
  - Superfícies do primeiro corte: recurso `MD`, descrição de evento da
    agenda, enunciado de trabalho (`Assignment.body`). Provas e questões ficam
    de fora: o formato de questão é do mdq (ADR 0016) e as páginas de prova
    têm o monitor de edição.
- **D9. Um `<script defer src>` clássico por componente distinto, só nas
  páginas que têm componente.** O `asset-base` vai explícito no elemento. O
  script não é módulo porque o wrapper usa `document.currentScript`.
- **D10. CSP do Astro em todas as páginas, com hashes, e caminhos por
  página.** `security.csp` ligado no `astro.config.mjs`; `script-src` com os
  hashes que o Astro calcula mais os de `is:inline` e da hidratação do Solid
  (calculados no config); `style-src 'self' 'unsafe-inline'`, que não muda o
  CSS de hoje; `base-uri 'self'` e `object-src 'none'` em todas as páginas.
  O `runnerOriginMiddleware` troca o `'self'` de `script-src` por
  `<origem>/_astro/ <origem>/components/` em toda página, e grava `frame-src`
  restrito à origem do runner. Decidido na T6: o header sai antes de as
  páginas do `AppLayout` renderizarem, então a URL exata de cada `component.js`
  por página não funciona de forma confiável. O prefixo `/components/` é
  seguro: a rota só serve artefatos que o servidor compilou de Elm validado,
  e um `astro-island` apontando para lá carrega, no máximo, outro componente
  válido.
  É a segunda camada: a primeira é o `fabiommendes/codehood-component`, que só aceita
  elementos `codehood-*` e recusa `astro-island`, mais a regra de pacotes e
  a auditoria de terceiros. O CSP torna inerte um furo em qualquer uma delas
  e também no `sanitize-html` do markdown. A T7 não bloqueia a entrega dos
  componentes. Mantido pelo humano em 2026-12-06.
  - Descartado: nonce. O `import()` do loader de ilhas herda o nonce (medido
    no harness de `codehood-components`).
  - Descartado: só um header extra nas páginas com componente, com
    `'unsafe-inline'`. Fecha o vetor `astro-island`, mas deixa passar um
    `<script>` inline criado por um componente que escape de R9.
  - Diferença da spec geral: R30 pede `frame-src 'none'`, mas a mesma página
    de recurso pode ter bloco do runner, que é um iframe da origem do runner.
- **D11. O seed usa um artefato pré-construído e versionado.** O exemplo
  `sorting` de `codehood-components` vai com fonte e `dist/` para
  `src/fixtures/components/sorting/`. O seed grava o `Component` e um
  `ComponentBuild` `OK` com `builder` igual ao `cliVersion` do `index.json`.
  Sem `elm` instalado, o dev server serve esse build; com a CLI numa versão
  nova, a fila o reconstrói.
- **D12. A CLI `codehood-components` é dependência npm com versão exata no
  `package.json`.** Ela vem com o `pnpm install` do deploy e roda como
  `node <pacote>/bin/codehood-components.js`. Precisa de publicação no npm, e
  toda mudança precisa subir a versão: a versão é a chave do cache (D5) e o
  `Cache-Control: immutable` da rota (R14) depende disso. O pacote npm leva
  dentro o fonte de `fabiommendes/codehood-component` na versão correspondente, para que a
  versão da CLI fixe também a do pacote Elm. Aprovado pelo humano em
  2026-12-06.
  - Alternativa descartada: checkout irmão `../codehood-components` com o commit em
    `tools/config/components-ref`, como o mdq (ADR 0014). Exige que o deploy
    clone o repositório e que `builder` passe a ser o SHA, porque a versão do
    `package.json` não muda a cada commit.
- **D13. O artefato é público e permanente, como os blobs (ADR 0010).** A rota
  `/components/` não confere sessão. Nada cuja divulgação importe vira
  componente. Isso permite cache `immutable` e serve igual para quem não está
  logado.

## Requisitos

### Dados (S1)

- **R1.** `prisma/schema.prisma` ganha:

  ```prisma
  /// Elm source of an interactive component of a course, built by the server.
  model Component {
    id       Int    @id @default(autoincrement())
    courseId Int
    course   Course @relation(fields: [courseId], references: [id], onDelete: Cascade)

    /// Logical name, the manifest's `name`: `![text](<slug>.component)`.
    slug String

    /// sha-256 of the sorted `(path, hash)` pairs of `files`.
    sourceHash String

    /// JSON `[{ path, hash }]`: the source tree. The bytes are blobs
    /// attached to this row (`COMPONENT`).
    files String

    /// The build pages embed, chosen by the rule of R10. Null: nothing to embed.
    servedBuildId Int?
    servedBuild   ComponentBuild? @relation(fields: [servedBuildId], references: [id], onDelete: SetNull)

    /// Revision marker supplied by the writer, opaque to the server.
    rev String?

    createdAt DateTime @default(now())
    updatedAt DateTime @updatedAt

    @@unique([courseId, slug])
    @@index([sourceHash])
  }

  enum ComponentBuildState {
    QUEUED
    RUNNING
    OK
    FAILED
  }

  /// One run of `codehood-components build` over one source, shared by every
  /// component with that source.
  model ComponentBuild {
    id         Int    @id @default(autoincrement())
    sourceHash String
    /// Version of `codehood-components` that runs the build.
    builder    String
    state      ComponentBuildState @default(QUEUED)

    /// Custom element of the artifact, `codehood-u-<hash>` from `index.json`.
    tag String?
    /// sha-256 of `component.js`: the URL folder `/components/<scriptHash>/`.
    scriptHash String?
    /// JSON `[{ path, hash, bytes }]`: `component.js` and every asset, by
    /// path inside the artifact. The bytes are blobs attached to this row
    /// (`COMPONENT_BUILD`).
    files String?
    /// Output of the CLI for the instructor, cut at 64 KiB.
    log String?

    startedAt  DateTime?
    finishedAt DateTime?
    createdAt  DateTime  @default(now())

    servedBy Component[]

    @@unique([sourceHash, builder])
    @@index([state, createdAt])
    @@index([scriptHash])
  }
  ```

  `AttachmentOwner` ganha `COMPONENT` e `COMPONENT_BUILD`.
- **R2.** Os anexos desses dois donos nunca ganham link nomeado no disco (o
  mesmo tratamento de `RESPONSE` em `attachment.service.ts`), e entram em
  `deleteOrphanAttachments` do `blob.service.ts`. A coleta de lixo apaga o
  `ComponentBuild` cujo `sourceHash` nenhum `Component` tem e que nenhum
  `Component` serve.
- **R3.** Esquemas zod em `src/core/schemas/component.ts`:
  - `componentPath`: relativo, segmentos `[A-Za-z0-9_][A-Za-z0-9._-]*`
    separados por `/`, no máximo 8 níveis e 200 caracteres. Sem `.`, `..`,
    barra inicial ou barra dupla.
  - `componentFiles`: lista de `{ path: componentPath, hash: blobHash }`, sem
    caminho repetido, com `component.json` na raiz, no máximo 500 arquivos.
  - `componentCreate` (`{ course, slug, files, rev? }`), `componentUpdate`,
    `componentPK`, `componentFilter`, `componentSchema` (o read model:
    `slug`, `sourceHash`, `files`, `rev`, `build`, datas), e
    `componentBuildSummary` (`state`, `builder`, `tag`, `log`, `finishedAt`).
  - O total dos bytes do fonte não passa de 20 MB (conferido no service,
    que conhece os tamanhos).
- **R4.** `src/db/services/component.service.ts`, no padrão de
  `resource.service.ts` (ADR 0004 a 0006, `dev/rfc/como-criar-e-escrever-um-service.md`):
  - `create`, `upsert`, `update`, `delete`, `findOne`, `findMany`.
    Escrita exige `course.update-contents`; leitura do read model também
    (o aluno não precisa ver fonte nem log).
  - Escrever um `files` cujo `sourceHash` não mudou não cria build. Um
    `sourceHash` novo cria (ou reaproveita) o `ComponentBuild`
    `(sourceHash, builder atual)` e recalcula `servedBuildId` (R10).
  - Um hash de `files` sem blob (nem na mesma requisição) dá `NotFound`, como
    o `FILE` de recurso.
  - `delete` desanexa os blobs do fonte; idempotente.
  - `resolve({ course, names }, opts)`: para quem pode ler o conteúdo do
    curso, devolve um `Map<string, ResolvedComponent>` com uma entrada por
    nome pedido: `{ kind: "ready", tag, scriptUrl, assetBase }`, ou
    `{ kind: "pending" | "failed" | "unknown" }`. `pending` e `failed` só
    para quem pode escrever; para os demais, `unknown`.

### API REST e CLI (S1)

- **R5.** `componentApi = CRUD("/api/course/[discipline]/[course]/component", ...)`
  em `src/api/index.ts`, com `keySegment: "/[slug]"` e `withFiles` que troca
  cada hash enviado na requisição pelos bytes (como `inlineResourceFile`).
  `PUT` é upsert pelo slug (ADR 0007, 0011). A resposta traz o
  `componentBuildSummary` do build da versão atual da CLI.
- **R6.** `pnpm run openapi:cli` regenera o snapshot e o cliente da CLI na
  mesma tarefa.
- **R7.** A CLI Python (`cli/`, ver `cli/AGENTS.md`) envia
  `components/<pasta>/` no push:
  - lê o `name` do manifesto (slug); pasta e nome diferentes é aviso;
  - ignora `dist/`, `elm-stuff/` e o que o `[push] exclude` excluir;
  - recusa `.js`, `.mjs` e `.html` antes de enviar. O servidor não confere
    tipo de arquivo; o `build` só copia o que o manifesto cita e recusa esses
    tipos como asset, então a recusa local é aviso cedo, não fronteira;
  - compara o `sourceHash` local com o do servidor e só envia o que mudou;
  - depois do envio, espera o build (até um timeout, ou `--no-wait`) e mostra
    o `log` quando ele falha;
  - apaga no servidor o componente cuja pasta sumiu, como faz com recursos.

### Build (S1)

- **R8.** `src/services/component-build/` (sem banco, regra
  `services-no-db`):
  - `builderVersion(config): Promise<string | null>`: a versão do pacote
    `codehood-components` instalado, ou `null` quando ele ou o `elm` não
    estão disponíveis.
  - `runBuild({ sourceDir, outDir }, config): Promise<BuildOutcome>`, com
    `BuildOutcome = { kind: "ok", index, log } | { kind: "failed", log } |
    { kind: "unavailable", reason }`. Roda
    `node <cli> build <sourceDir> --out <outDir> --elm-home <elmHome>` num
    processo filho com:
    - ambiente mínimo: `PATH`, `HOME` e `TMPDIR` numa pasta temporária,
      `ELM_HOME`, `CODEHOOD_ELM_BIN`. Nada de `DATABASE_URL`, chaves ou
      variáveis do servidor;
    - dentro do `bwrap` (bubblewrap): o filho enxerga só a pasta do build
      (leitura e escrita), o `ELM_HOME` (leitura e escrita), os binários e
      bibliotecas do sistema e o pacote da CLI (só leitura). `storage/`, o
      banco, o `.env` e o checkout do servidor ficam fora. Rede liberada
      (o `elm` baixa pacotes). Sem `bwrap` disponível, o build é
      `unavailable`, exceto com `components.sandbox: false` explícito na
      config (só para desenvolvimento), e o log da subida diz qual modo está
      ativo. Aprovado pelo humano em 2026-12-06 no lugar de uma VPS separada:
      o filho roda só código confiável (compilador, CLI, lightningcss) sobre
      entrada hostil, e o `bwrap` tira dele o acesso aos dados do servidor.
      Um builder remoto continua possível trocando só `runBuild`;
    - grupo de processos próprio, morto inteiro no timeout (padrão 120 s);
      timeout é `failed` com "build took longer than N s";
    - limite de memória (padrão 1 GiB) por cgroup v2 quando houver
      (`systemd-run --user --scope -p MemoryMax=`), como o chalk-worker; sem
      cgroup, só o timeout, e o log do servidor avisa na subida. `RLIMIT_AS`
      não serve: o runtime do GHC reserva espaço de endereço grande demais;
    - `index.json` lido e validado por zod; um `index.json` ausente ou
      inválido com código 0 é `failed`.
  - `componentSourceHash(files)`: puro.
  - `chooseServedBuild(current, served)`: puro, a regra de R10.
  - `artifactContentType(path)`: puro; `component.js` é
    `text/javascript; charset=utf-8`; assets por extensão numa lista fechada
    (png, jpg, jpeg, gif, webp, avif, svg, json, woff, woff2, ttf, otf, mp3,
    ogg, wav, mp4, webm); o resto é `null`.
- **R9.** `src/db/services/component-build.service.ts` e
  `component-build-loop.ts`:
  - `claimNext()` pega o `QUEUED` mais antigo e marca `RUNNING`.
  - O laço materializa o fonte numa pasta temporária (`blob.tempPath`),
    chama `runBuild`, grava cada arquivo do artefato como blob
    (`createFromFile`), anexa ao build, grava `tag`, `scriptHash`, `files`,
    `log`, `finishedAt` e recalcula `servedBuildId` de todo `Component` com
    aquele `sourceHash`. Apaga a pasta temporária em qualquer caso.
  - `unavailable` devolve o build a `QUEUED` e pausa o laço até a próxima
    subida ou o próximo `manage components rebuild`.
  - Um build sem nenhum `Component` com aquele `sourceHash` é descartado.
  - Na subida do servidor: `RUNNING` volta a `QUEUED`; com `builderVersion`
    não nulo, `ensureCurrent(builder)` enfileira um build para cada
    `sourceHash` sem build nessa versão; o laço começa.
  - O laço acorda quando um build entra na fila. Concorrência padrão 1.
  - `manage components rebuild [--course <ref>]` enfileira de novo, para a
    versão atual, os builds `FAILED` (útil depois de um problema de rede).
- **R10.** Regra do build servido (`chooseServedBuild`), com `current` o
  build `(sourceHash do componente, builder atual)`:
  - `current` `OK`: serve `current`;
  - `current` `FAILED`: não serve nada;
  - `current` `QUEUED`, `RUNNING` ou inexistente (CLI indisponível): mantém o
    que já servia, se ele for `OK`.
- **R11.** Configuração em `codehood.config.ts` (`src/config/index.ts`),
  bloco `components`: `enabled` (padrão `true`), `elm` (binário, padrão
  `elm`), `elmHome` (padrão `./storage/elm-home`), `timeoutMs`, `memory`,
  `concurrency`, `sandbox` (padrão `true`, exige `bwrap`). Com `enabled: false`, nada entra na fila e a resolução só
  serve builds `OK` existentes.

### Serviço do artefato (S2)

- **R12.** `GET /components/<scriptHash>/component.js` e
  `GET /components/<scriptHash>/assets/<path>`
  (`src/pages/components/[hash]/[...path].ts`, registrada em `src/urls`,
  ADR 0022) acham um build `OK` com aquele `scriptHash` e o arquivo pelo
  caminho no `files` dele. Sem sessão (D13).
- **R13.** Caminho fora do `files`, extensão fora de `artifactContentType`,
  `scriptHash` malformado ou desconhecido: `404` com
  `blobSecurityHeaders()`. A rota nunca redireciona (o CSP ignora o caminho
  depois de um redirect).
- **R14.** Toda resposta `200` leva `Content-Type` de `artifactContentType`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` e
  `Cache-Control: public, max-age=31536000, immutable`. SVG leva também
  `Content-Security-Policy: sandbox; default-src 'none'; style-src
  'unsafe-inline'` (R20 da spec geral). Nenhuma leva `Content-Disposition`.
- **R15.** `components` entra em `RESERVED_SLUGS`
  (`src/urls/constants.ts`).

### Embutir no markdown (S3)

- **R16.** Em `src/ui/markdown.ts`, a regra `image` do MarkdownIt troca
  `![texto](nome.component)`, com `nome` em `[a-z][a-z0-9_-]{0,63}` e nada
  além disso no `src` (sem pasta, query ou fragmento), por
  `<span class="<nonce>component-embed" data-<nonce>component="nome">texto</span>`,
  com o texto escapado. A política do sanitizer aceita só a classe e o
  atributo com nonce. Outro `src` terminado em `.component` segue como
  imagem comum. Em `renderMarkdownInline` não há marcador: a imagem vira o
  texto.
- **R17.** No caminho sem HTML (texto grande demais), o marcador não existe e
  `![texto](nome.component)` sai como imagem comum.
- **R18.** `src/ui/component-embed.ts`:
  - `componentNames(html): string[]`: nomes dos marcadores, sem repetição.
  - `embedComponents(html, resolved): { html, scripts }`. Para `ready`, o
    marcador vira
    `<codehood-u-… aria-label="texto" asset-base="…">texto</codehood-u-…>`;
    o texto aparece até o JS montar o shadow root. Para `pending` e `failed`,
    um `span` com o texto e uma nota para quem escreve ("componente X: build
    pendente" / "falhou, veja `codehood push`"); para `unknown`, só o texto.
    `scripts` lista as `scriptUrl` dos `ready`, sem repetição.
- **R19.** `src/loaders/embed-components.ts`:
  `embedCourseComponents(html, course, actor)` junta `componentNames`,
  `db.component.resolve` e `embedComponents`. Sem marcador, não consulta o
  banco.
- **R20.** `src/components/ComponentScripts.astro` recebe `scripts`, emite
  `<script is:inline defer src>` para cada um, uma vez por página mesmo que
  várias superfícies citem o componente. Não mexe no CSP: `/components/` já
  está em `script-src` em toda página (D10, R23); `frame-src` já vem do
  middleware.
- **R21.** Usam R19 e R20: `resources/[slug].astro` (recurso `MD`), a
  descrição de evento de `ScheduleWeek.astro` e o enunciado em
  `assignment/StudentView.astro` e `ManagerView.astro`.

### CSP (S4)

- **R22.** `astro.config.mjs` liga `security.csp` com `algorithm: "SHA-256"`,
  `scriptDirective.hashes` com os hashes dos `is:inline` de
  `src/layouts/Layout.astro` e das páginas de docs e do script de hidratação
  do Solid (`generateHydrationScript()` sem a tag nem o `<!--xs-->`),
  calculados no próprio config a partir das fontes (nada de hash copiado à
  mão), `styleDirective.resources: ["'self'", "'unsafe-inline'"]` e
  `directives: ["base-uri 'self'", "object-src 'none'", "frame-src <origem do
  runner ou 'none'>"]`. O primeiro `is:inline` do `Layout.astro` define
  `globalThis.__zod_globalConfig = { jitless: true }`, senão o teste de
  `new Function` do Zod 4 gera violação de `eval` em quase toda página.
- **R23.** `runnerOriginMiddleware` (`src/middleware.ts`), depois de `next()`,
  troca o `'self'` de `script-src` no header do Astro por
  `<origem do pedido>/_astro/ <origem do pedido>/components/`. Não dá para fazer no `Layout.astro` (o
  `AppLayout` renderiza depois de o header sair) nem com
  `context.csp.insertScriptResource` no middleware (sem efeito), e a origem
  no config vira constante de build. As páginas de docs da API e do RPC
  chamam `Astro.csp.insertScriptResource` com a pasta `vendor/` delas.
  Nenhuma página de app fica com `'self'` em `script-src`. Handlers inline
  (`onclick` em `src/pages/500.astro`, `onsubmit` em `src/pages/design/`)
  viram `addEventListener` em script de bundle.
- **R24.** Nenhuma página do tour gera `securitypolicyviolation`. O tour e as
  fixtures de e2e passam a falhar quando um evento desses acontece (listener
  via `addInitScript`); hoje o tour só falha em `pageerror` e 5xx.
- **R25.** `strictDynamic` fica desligado: com ele, o que o loader de ilhas
  importa herda a confiança e o vetor `astro-island` volta.

### Seed (S5)

- **R26.** `src/fixtures/components/sorting/` guarda o fonte do exemplo
  `sorting` de `codehood-components` e o `dist/` dele. O seed
  (`src/db/bootstrap.ts`) cria o `Component` `sorting` no cs101 com esse
  fonte, um `ComponentBuild` `OK` com os blobs do `dist/` e `builder` igual
  ao `cliVersion` do `index.json`, e o serve.
- **R27.** `w04-recursion-notes` embute o componente; um recurso `MD` geral
  novo, `sorting-demo`, mostra só ele (R29 da spec geral). Um segundo
  componente, `broken`, tem um build `FAILED` com log, para a nota de quem
  escreve (R18) aparecer no seed.
- **R28.** `pnpm run components:fixtures` reconstrói o `dist/` do fixture com
  a CLI instalada. Um teste unit falha quando o `cliVersion` do fixture
  difere da versão do pacote instalado.

### Operação

- **R29.** README, "Deploying": `elm` 0.19.2 no `PATH` (ou
  `components.elm`), saída de rede para `package.elm-lang.org` e
  `github.com`, `components.elmHome` gravável e fora de
  `storage.resourceRoot`, cgroup v2 delegado para o limite de memória, `bwrap` instalado (no Ubuntu 24.04, o pacote do apt já traz o perfil do AppArmor para user namespaces). A
  subida do servidor diz no log se o build está disponível e se tem limite de
  memória.
- **R30.** ADR nova em `dev/adr/` registra D2 (build no servidor, não no
  worker) e D10 (CSP por hash com caminhos). `GLOSSARY.md` ganha
  "Componente interativo", se o humano aprovar.

## Tarefas

Cada tarefa roda num subagente. `unit` e typecheck a cada passo; o `e2e` dos
arquivos tocados no fim de cada onda.

| Tarefa | O quê | Requisitos | Depende de | Paralela com |
| :----- | :---- | :--------- | :--------- | :----------- |
| **T0a** | Spike: ligar `security.csp` num build local, rodar o tour, listar as violações e os scripts sem hash. Saída: nota nesta issue. Sem commit de código. | R22 a R25 | - | T0b, T1, T3 |
| **T0b** | Spike: medir `elm make` com cgroup `MemoryMax` e com `RLIMIT_DATA`/`RLIMIT_AS`, e um programa com type check exponencial contra o timeout. Saída: nota nesta issue. | R8 | - | T0a, T1, T3 |
| **T1** | Schema (R1), esquemas zod (R3), `component.service.ts` sem a parte de build (R4), donos de anexo e coleta (R2). `db push`, `db:reset`. | R1 a R4 | - | T0a, T0b, T3 |
| **T2** | `componentApi` e OpenAPI/cliente da CLI. | R5, R6 | T1 | T4, T5 |
| **T3** | `src/services/component-build/` com um `codehood-components` falso em `test/fixtures/` (script node que imita saída, código, `index.json`, demora e consumo). Config `components` (R11). | R8, R11 | T0b (só o limite de memória) | T1 |
| **T4** | `component-build.service.ts`, laço, subida do servidor, regra servida, `manage components rebuild`. | R9, R10 | T1, T3 | T2, T5 |
| **T5** | Rota `/components/`, headers, `RESERVED_SLUGS`, registro de URL. | R12 a R15 | T1 | T2, T4 |
| **T6** | Marcador no markdown, `component-embed.ts`, loader, `ComponentScripts.astro`, superfícies. | R16 a R21 | T1 (tipos de `resolve`), T5 (URLs) | T7 |
| **T7** | CSP do Astro, hashes calculados no config, `Layout.astro`, docs, checagem de violação no tour e no e2e. | R22 a R25 | T0a | T6 |
| **T8** | Fixture `sorting`, seed, `components:fixtures`, teste de versão do fixture. | R26 a R28 | T4, T5, T6 | - |
| **T9** | Push de componentes na CLI Python. | R7 | T2 | T6, T7, T8 |
| **T10** | README de deploy, ADR, glossário, publicação do `codehood-components` e dependência no `package.json` (conforme D12). **Feita, exceto a publicação:** README "Interactive components", ADR 0025, glossário e dependência `link:../codehood-components`; falta publicar o pacote e trocar o `link:` pela versão exata. | R29, R30, D12 | T4 | qualquer |

Ordem sugerida: onda 1 = T0a, T0b, T1, T3; onda 2 = T2, T4, T5; onda 3 =
T6, T7, T9; onda 4 = T8, T10.

## Critérios de aceitação e testes

Preferir `unit`. Os testes de build usam o `codehood-components` falso; nenhum
teste da suíte padrão precisa de `elm`.

- **A1 (unit, R3, R4).** Upsert com os mesmos `files` não cria build novo nem
  muda `updatedAt`; caminho com `..`, barra inicial ou repetido é recusado;
  sem `component.json` é recusado; hash sem blob dá `NotFound`; aluno não
  escreve nem lê o read model; `delete` repetido não falha.
- **A2 (unit, R4, R9).** Dois cursos com o mesmo fonte compartilham um build;
  o segundo já sai servido quando o primeiro terminou.
- **A3 (unit, R10).** Tabela de `chooseServedBuild` com todos os estados de
  `current` e de `served`.
- **A4 (unit, R9).** Com o builder falso: `ok` grava blobs, `tag`,
  `scriptHash` e serve; `failed` grava log e deixa de servir;
  `unavailable` volta à fila sem gastar nada; `RUNNING` na subida volta a
  `QUEUED`; nome do `index.json` diferente do slug falha com mensagem.
- **A5 (unit, R9, R27 da spec geral).** Subir a versão do builder enfileira
  tudo, mantém servido o build antigo até o novo terminar e para de servir
  o que falhar.
- **A6 (unit, R8).** O builder falso que dorme além do timeout morre com o
  grupo de processos e sai `failed`; o ambiente do filho não tem
  `DATABASE_URL` nem nenhuma variável fora da lista.
- **A7 (unit, R12 a R14).** `serveFile`: tipos por extensão, `nosniff`,
  `immutable`, CSP só em SVG, `404` para caminho fora do índice, extensão
  fora da lista e hash desconhecido; nenhum `3xx`.
- **A8 (unit, R16, R17).** `![a](x.component)` vira o marcador; um autor que
  escreve `<span class="component-embed" data-component="x">` à mão perde a
  classe e o atributo; `![a](../x.component)` e `![a](x.component?y)` ficam
  imagem; texto grande demais não tem marcador; inline não tem marcador.
- **A9 (unit, R18).** `embedComponents` com `ready`, `pending`, `failed` e
  `unknown`; `aria-label` escapado; `scripts` sem repetição.
- **A10 (e2e, R20, R21, R26).** Na página do recurso `sorting-demo` do seed:
  o elemento `codehood-u-…` é definido e tem `shadowRoot`; o header CSP tem
  `script-src` com `/_astro/` e `/components/`, sem `'self'`
  e sem `'strict-dynamic'`; nenhum `securitypolicyviolation`.
- **A11 (e2e, R22 a R25).** Um `<astro-island component-url="/files/...">`
  injetado pelo próprio teste, via `page.evaluate`, não carrega o módulo
  (o `import()` é recusado pelo CSP).
- **A12 (tour, R24).** `pnpm run test:tour` passa sem violação de CSP em
  nenhum papel.
- **A13 (cli, R7).** pytest: plano de push com componente novo, sem mudança,
  mudado e apagado; recusa de `.js`; espera e exibição do log.
- **A14 (lint).** `pnpm run lint` passa (schema, rotas, `deps --check`,
  stories).

## Dependências externas

- `codehood-elm` (`fabiommendes/codehood-component`): a CLI o leva em
  `vendor/codehood-elm/`, então o servidor não depende do registry do Elm.
  Publicar no registry (repositório público, tag `1.0.0`, `elm publish`) é
  opcional para o servidor.
- `codehood-components` publicado no npm (D12). Hoje o `package.json` do
  servidor usa `link:../codehood-components`; depois de publicar, troque pela
  versão exata, rode `pnpm install` e `pnpm run components:fixtures`.

## Notas dos spikes

### T0a: CSP por hash no tour (2026-12-06)

- Com os ajustes de R22 e R23 aplicados numa build, o tour passou com 249
  páginas, 5 papéis e 0 `securitypolicyviolation`. Header medido em `/home`:
  `script-src http://localhost:4380/_astro/ <23 hashes>; style-src 'self'
  'unsafe-inline'`, mais `frame-src` do runner, `base-uri`, `object-src` e o
  `frame-ancestors 'self'` do middleware. O bloco do runner da `js-hello`
  carregou sem violação.
- O Astro manda a política como header, gera os hashes do loader de ilhas,
  das diretivas e dos inline do bundle. Não cobre `is:inline` nem o script de
  hidratação do Solid.
- Única violação antes da linha do Zod: `script-src blocked=eval` em 232 de
  249 páginas. `z.config({ jitless: true })` em `base.ts` não basta, porque
  schemas do mdq e de `@/urls` nascem antes.
- Vetor `astro-island`: com `'self'` em `script-src` o módulo injetado
  executa; com a política final, é bloqueado (`script-src-elem`, inclusive no
  retry `?astro-retry=`).
- Não verificado: Firefox e WebKit, produção atrás do Caddy (a origem vem de
  `context.url`, que depende de `allowedDomains`), `/design/*`, e `astro dev`
  (o Astro não aplica CSP no dev; só vale em build).
- Estimativa da T7: meio dia a um dia.

### T0b: medições do build (2026-12-06)

Máquina: Arch, 12 cores, 32 GiB, kernel 7.3, cgroup v2 com `memory` delegado ao `user@1000.service`. `elm` 0.19.2, `bwrap` 0.13.1, `systemd-run` presentes. App: `examples/sorting` de `codehood-components`.

**Build normal**
- 0,8 a 1,1 s de relógio, quente ou com `ELM_HOME` privado recém-semeado do `~/.elm`. Pico de RSS de um único processo: 250 a 290 MiB (o `elm`; o `node` fica abaixo).
- `ELM_HOME` privado: 12 MiB depois de semeado. Um `ELM_HOME` vazio exige rede e leva 6 s no primeiro `elm make` (432 MiB de RSS, 1,9 MiB em disco).
- Achado: a CLI recusa `ELM_HOME` sem `registry.dat` ("no registry.dat to seed"), e dentro do sandbox não há `~/.elm` de onde semear. O servidor precisa criar o `registry.dat` uma vez, fora do sandbox, antes do primeiro build (um `elm make` de um projeto mínimo com `ELM_HOME=<elmHome>`). Fica para a T4.
- Achado: o `index.json` atual tem `hash`/`tag` de 32 hex (não 12) e `devPackage: true` quando o pacote Elm não é o vendorizado. O schema da T3 aceita 12 a 64 hex. Vale a issue deixar de dizer "12 hex" em D4 e no fato do código, e decidir se o servidor recusa `devPackage`.

**Limite de memória**
- `systemd-run --user --scope -p MemoryMax=… -p MemorySwapMax=0` funciona e mata ao estourar: 700 MiB contra 200M, e o build contra 64M, saem com SIGKILL em 0,1 a 0,2 s. Build normal com `MemoryMax=1G` passa em 0,9 s.
- Sem `--collect`, o scope morto fica `failed` na lista do systemd. Usar `--collect`.
- `RLIMIT_AS` não serve: 1 GiB quebra o próprio `node` (V8), 2 GiB quebra o `elm` (GHC, exit 251), 4 GiB passa. O piso fica entre 2 e 4 GiB, longe de 1 GiB.
- `RLIMIT_DATA` (`ulimit -d`): 1 GiB quebra o `elm` ("Unable to commit 1048576 bytes"), 2 GiB passa. Também não dá para um limite de 1 GiB.

**Type check exponencial** (`f_n x = f_(n-1) (f_(n-1) x)`, sem anotação)
- n=4: 0,8 s. n=5 e n=6: sem fim em 150 s; o RSS estabiliza em 1,6 GiB.
- Com `MemoryMax=1G`, n=5 morre em 14 s (OOM kill). Sem limite de memória só o timeout encerra, e o `SIGKILL` do grupo deixa nenhum `elm` vivo (conferido com `pgrep`).
- Conclusão: o limite de memória acelera o fim de um build hostil, mas o timeout é obrigatório e suficiente.

**bwrap**
- Instalado, `kernel.unprivileged_userns_clone=1`. Comando que funcionou (tudo sem sudo): `--unshare-all --share-net --die-with-parent --new-session`, `--ro-bind /usr`, links `/bin /sbin /lib /lib64`, `--ro-bind-try` de `/etc/ssl`, `/etc/ca-certificates`, `/etc/resolv.conf`, `/etc/hosts`, `/etc/nsswitch.conf`, `/etc/ld.so.cache`, `--proc`, `--dev`, `--tmpfs /tmp`, prefixo do `node` (ro), pasta do binário `elm` (ro), pacote da CLI (ro), pasta do build (rw), `ELM_HOME` (rw), `HOME` temporário (rw), `--clearenv`.
- Build do `sorting` dentro dele: passa em 0,9 s. Rede: `fetch` a `package.elm-lang.org` devolve 200.
- Dentro: `.env` do worktree, `dev.db`, `~/.ssh` dão `ENOENT`; escrita no pacote da CLI dá `EROFS`; o ambiente só tem `PATH, HOME, TMPDIR, ELM_HOME, CODEHOOD_ELM_BIN, PWD`.
- Achado: a CLI grava `<source>/.codehood/elm/` dentro da pasta do fonte, então o fonte precisa ser rw (ro dá `EROFS`).
- Achado: o `elm` do npm vive fora de `/usr` (fnm, etc.): a pasta do binário precisa de bind ro, resolvida com `realpath`. O `env` do sistema aqui é o `coreutils` multicall: não aplicar `realpath` nele (a chamada via nome do link é o que escolhe o programa).
- Em Ubuntu 24.04, o AppArmor pode negar user namespaces ao `bwrap` fora do pacote do apt: a T3 testa o `bwrap` uma vez (`--unshare-all` e um `true`) e devolve `unavailable` quando ele não sobe, em vez de marcar o build como `failed`.

## Notas da T9 (push na CLI Python)

Implementada em `cli/` (`codehood/push/component.py`, `component_build.py`,
`codehood/cli/component.py`). Decisões que o texto de R7 não fechava:

- **Layout local:** `components/<pasta>/`, como D1 diz. A pasta é uma entrada do
  `[push] exclude` (`components/<pasta>` exclui o componente inteiro e protege a
  cópia do servidor; um arquivo excluído só sai do envio). `.codehoodignore` não
  alcança `components/`.
- **O que sobe:** `component.json`, `component.lock.json`, `main` e `css` do
  manifesto, `src/**/*.elm` e os `assets` do manifesto (globs, `**` incluso).
  Nada de `dist/`, `.out/`, `elm-stuff/`, `node_modules/`, `.codehood/`.
  `.js`, `.mjs` e `.html` são recusados; um glob de `assets` sem arquivo,
  também.
- **Lock obrigatório:** sem `component.lock.json` o componente é `invalid`
  (o push falha e a cópia do servidor fica) com a mensagem
  `run codehood-components check components/<pasta>`.
- **Sync:** `PUT` na coleção com `{slug, files: [{path, hash}], rev}`, como o
  exame; multipart só com os blobs que `POST /api/blob/missing` diz faltar.
  `If-Match` com o `updatedAt` visto no preflight, `If-None-Match: *` para um
  componente novo. O `rev` é o digest do payload (`v1:<sha256>`); o servidor o
  devolve e o `three_way` decide `pull`, `conflict` e `other cli` como nos
  outros recursos. O `sourceHash` não entra no payload: a lista `{path, hash}`
  o determina.
- **Build:** a resposta do `PUT` traz `build`. O push espera até 120 s (lê o
  componente a cada 2 s) ou não espera com `--no-wait`. `failed` mostra o
  `log` e sai com código 1 (o fonte já está no servidor e entra na base);
  `QUEUED` ou `RUNNING` diz para rodar `codehood component status <nome>`;
  `build: null` (sem builder no servidor) é dito e não é esperado.
- **Comando novo:** `codehood component status [nome] [pasta]`, que lê
  `GET .../component[/<slug>]` e imprime o mesmo relatório; sai com 1 se algum
  build falhou.
- **Não verificado contra servidor real:** o dev server não estava no ar; o
  fluxo é coberto pelo `FakeCourseServer` (`cli/tests/`). Falta um push de
  verdade depois que T2 e T4 estiverem no servidor de desenvolvimento.

## Em aberto

- `flags` vindos do markdown (`![t](grafico.component){...}`): fora do
  primeiro corte.
- Componentes em questões e provas: depende do mdq (ADR 0016).
- Saída de diagnóstico estruturada da CLI (`--json`), para a CLI Python
  apontar arquivo e linha sem reinterpretar texto.

## Notas dos spikes: kit de estilos (2026-12-06)

Decisão: o componente usa o visual do Codehood por um CSS servido pelo
servidor (`kit-href` no elemento, `<link>` no shadow root). Sem utilitários do
Tailwind, sem tema no kit (as variáveis do documento atravessam o shadow root).

- **Spike.** Página com `global.css` compilado, um bloco de controles no DOM da
  página e outro num shadow root com `<link>` para o kit. Comparei todos os
  estilos computados (inclusive `::before`/`::after`) de `btn`, `btn-primary`,
  `select`, `input`, `range`, `toggle`, `checkbox`, `radio`, `badge`, `card`,
  `kbd`, `progress` e `join`, em claro, escuro (`prefers-color-scheme`) e com
  `data-theme="codehood-dark"`. Resultado: 0 diferenças, salvo `background-position`
  (`0%` na página, `0px` no kit minificado: mesmo deslocamento).
- **`@property`.** O documento registra `--tw-outline-style` e `--tw-content`
  pelo `global.css`; basta. Num shadow root sem página nenhuma, o foco do
  `input` e o `::before` do `toggle` ficam iguais com e sem declarar esses
  valores no kit; por isso o kit não os declara.
- **Preflight.** Ausente no shadow root, muda o resultado: `kbd` perde a fonte
  mono e `progress` perde `vertical-align: baseline` (4 diferenças). O kit
  traz `daisyui/base/reset.css` mais essas duas regras, e `:host` herda fonte e
  `line-height` da página. O `preflight.css` do Tailwind não serve como import
  puro (usa `--theme()`, e seu `:host { font-family }` trocaria a fonte).
- **Não é só daisyUI.** Sem o ajuste do projeto, `btn`, `card`, `select`,
  `input` e o anel de foco diferiam (raios feitos à mão, borda de campo, cor
  de foco). Essas regras saíram do `global.css` para `src/styles/kit-overrides.css`,
  que o `global.css` e o kit importam. A ordem delas no CSS final da página
  mudou (mesmo conjunto de regras, bytes iguais depois de ordenar).
- **Sem `@plugin "daisyui"`.** O plugin só emite as classes que acha no código;
  um `include` fechado exigiria listar todas as classes. O kit importa os CSS
  prontos de `daisyui/components/*.css`, que trazem todos os modificadores
  (conferido: `btn-dash`, `badge-dash`, `card-dash`, `card-side`, `card-border`,
  `join-vertical`, `btn-link`, `btn-wide`, `btn-block`, tamanhos `-xs` a `-xl` e
  as cores em cada controle).
- **Tamanho.** 285 050 bytes (22 770 gzip) pelo script; o asset do build do
  servidor sai com 258 495 bytes (outro minificador/alvo), com o mesmo
  conteúdo. A cópia vendorizada vem do script, não do asset servido.
- **Vendor.** `pnpm run components:kit` grava
  `<CODEHOOD_COMPONENTS_DIR ou ../codehood-components>/vendor/codehood-kit/`
  (`component-kit.css`, `VENDORED.json`) e o hash em
  `src/fixtures/components/kit.json`. `test/component-kit-vendor.spec.ts` (unit)
  falha quando o kit mudou e o registro não, sem depender do repo vizinho.
- Não verificado: Firefox e WebKit; o wrapper novo da CLI (o elemento ignora
  `kit-href` até lá).
