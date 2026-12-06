---
type: adr
status: accepted
tags: [seguranca, csp, astro, componentes]
relatedTo: [componentes-interativos]
created: 2026-12-06
creator: claude
---

# CSP por hash nas páginas, sem nonce

Até aqui a única política de página era `frame-ancestors 'self'`, sem
`script-src`. O proxy serve `/files/<hash>/<nome>` com o tipo da extensão, então
um `FILE` de recurso chamado `x.js` já é um script de mesma origem. Com
componentes escritos pelo professor, o HTML que o navegador recebe passa a
conter elementos de origem menos confiável (ver `componentes-interativos`), e
a política é a segunda linha de defesa depois da validação do `build`.

## Decisão

- **`security.csp` do Astro ligado em todas as páginas**, `algorithm:
  "SHA-256"`. O Astro calcula os hashes dos scripts que ele mesmo gera (loader
  de ilhas, diretivas de cliente, inline do bundle) e manda a política como
  header nas rotas SSR.
- **Os hashes do que o Astro não calcula saem do `astro.config.mjs`**
  (`scripts/lib/csp.ts`): os `<script is:inline>` sem `src` de
  `src/layouts/Layout.astro` e das páginas de docs, e o script de hidratação
  do Solid (`generateHydrationScript()`). Nada de hash copiado à mão: o hash
  vem do texto da fonte, que precisa bater byte a byte com o que o Astro emite.
- **`script-src` sem `'self'`.** O config não sabe a origem, então o
  `runnerOriginMiddleware` troca o `'self'` do header por `<origem>/_astro/` e
  `<origem>/components/`. `/components/` entra em toda página: o header sai
  antes de o `AppLayout` renderizar, então a URL exata de cada `component.js`
  por página não funciona, e a rota só serve artefatos que o servidor compilou
  de Elm validado. Uma página que carrega scripts de outra pasta declara a
  pasta com `Astro.csp.insertScriptResource` (as páginas de docs, com
  `vendor/`). Pelo mesmo
  motivo o middleware também grava o `frame-src` com a origem do runner do
  processo: a do build pode diferir (no e2e, cada worker tem a sua).
- **`style-src 'self' 'unsafe-inline'`, `base-uri 'self'`, `object-src
  'none'`, `frame-src` restrito à origem do runner** (ou `'none'`).
- **`strictDynamic` desligado.** Ligado, o que o loader de ilhas importa herda
  a confiança e o vetor `astro-island` volta.
- **Nenhum `<script is:inline>` novo sem hash.** Um teste unit lê os `.astro`
  e falha se um `is:inline` (ou `define:vars`) sem `src` estiver fora da lista
  de `scripts/lib/csp.ts`. Handlers inline (`onclick=`, `onsubmit=`) não
  existem mais: viram `addEventListener` em script de bundle.
- **O tour e as fixtures do e2e falham diante de `securitypolicyviolation`.**
  Um `addInitScript` no contexto registra o evento em todo frame; a fixture
  `page` reprova o teste que deixar violação sem tratar.
- **`globalThis.__zod_globalConfig = { jitless: true }`** é a primeira linha do
  primeiro `is:inline`. O Zod 4 testa `new Function` para escolher o caminho
  rápido, e a política registra isso como violação de `eval` em quase toda
  página. `z.config({ jitless: true })` não basta: schemas do `mdq` e de
  `@/urls` nascem antes.

## Alternativas descartadas

- **Nonce.** O `import()` dinâmico herda o nonce do script que o chama, e o
  loader de ilhas do Astro importa qualquer URL. Um `<astro-island
  component-url="...">` injetado executa o módulo apontado, mesmo de outra
  origem. Medido em `codehood-components/security/xss-harness`: com nonce o
  vetor executa, com hash é bloqueado (`script-src-elem`, inclusive no retry
  `?astro-retry=`).
- **Um header extra só nas páginas com componente, com `'unsafe-inline'`.**
  Fecha o vetor `astro-island`, mas deixa passar um `<script>` inline criado
  por um componente que escape da validação.
- **`'self'` em `script-src`.** Qualquer arquivo de um professor servido em
  `/files/` seria um script aceito.

## Consequências

- **`astro dev` não aplica a política.** O Astro só a emite em build. Violações
  só aparecem no e2e (que roda numa build) e no tour.
- **Um `is:inline` novo exige registro.** Acrescente o arquivo a
  `INLINE_SCRIPT_FILES` em `scripts/lib/csp.ts`; sem isso a página para de
  executá-lo e o teste e o tour apontam o erro.
- **A origem do `/_astro/` vem de `context.url`**, que atrás de um proxy
  depende de `security.allowedDomains`.
- **O frame do runner fica de fora da checagem de violação.** Ele tem a política
  do runner (`packages/runner/src/server/routing.ts`), que hoje gera violações
  de `eval` num chunk carregado no frame.
- **Não verificado:** Firefox, WebKit e produção atrás do Caddy.
