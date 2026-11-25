---
type: issue
status: review
tags: [urls, ui]
kind: bug
priority: low
created: 2026-11-24
creator: claude
---

# TitleNav escreve um `<a>` fora dos componentes Link

`test/url-registry.spec.ts` falha na main no teste "no markup outside the Link
components writes an <a>". O `<a>` está em `src/components/ui/TitleNav.tsx`,
introduzido no commit 1012e19f: a seta de anterior/próximo vira um `<a>` quando
recebe uma URL, e o tipo dela (`TitleNavTarget`) aceita qualquer `string`.

A regra do registro (`src/urls`) é que só `Link.astro` e `Link.tsx` escrevem
`<a>`, e que o `href` é um `LinkTarget` (vindo de `urls`, `external()` ou
`anchor()`), nunca uma string solta.

## O que fazer

- `TitleNav` renderiza a seta com `Link` e `TitleNavTarget` passa a ser
  `LinkTarget | (() => void)`.

## Implementação

`src/components/ui/TitleNav.tsx` usa `Link` no lugar do `<a>` e tipa o alvo
como `LinkTarget | (() => void)`; a escolha entre link e botão passa a olhar se
o alvo é uma função. Com o tipo mais estreito, a página de correção por questão
(`grading/[question].astro`) deixou de passar `"" | Href` (resultado de
`previous && ...`) e passa `undefined` quando não há vizinho.

Teste de regressão: o próprio `test/url-registry.spec.ts`, que falhava e agora
passa (9 testes). O typecheck pega uma string solta passada como alvo.

Testado também: `pnpm run typecheck` e os e2e das páginas que usam o
`TitleNav` (`grading-attempt-page`, `grading-auto-question`,
`grading-question-page`, `grading-objective-page`): 40 passam.
