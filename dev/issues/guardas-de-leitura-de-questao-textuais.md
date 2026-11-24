---
type: issue
status: review
tags: [security, lint]
kind: bug
priority: low
created: 2026-11-23
creator: claude
---

# Guardas K1, K3 e K4 de leitura de questão não pegam formas indiretas

As guardas de lint da spec do grant são textuais. As formas diretas são
barradas; estas passam:

- K3 (`noRestrictedImports` no `biome.json`) compara só a string
  `@/db/services/exam-questions`. `import { grantedDocument } from
  "../db/services/exam-questions"` em `src/pages/` passa.
- K1 (`lint/question-content.grit`) pega `latest: true`, mas não
  `latest: { select: {...} }`, que lê o conteúdo da última versão do mesmo
  jeito.
- K4 (`lint/question-system-access.grit`) não vê
  `const opts = FULL_ACCESS; db.question.findOne(x, opts)`.

## Correção

K3 vira um plugin grit que casa o caminho por sufixo (`exam-questions"`),
como `lint/browser-imports.grit` faz com regex. K1 casa `latest:` com
qualquer valor. K4 é aceitável como limite conhecido, se ficar escrito no
comentário do plugin.

Achado na revisão de `grant-de-leitura-de-questoes` (2026-11-23).

## Implementação

- K3: a entrada `@/db/services/exam-questions` saiu do `noRestrictedImports`
  e virou o plugin `tools/lint/exam-questions-import.grit`, que casa o
  caminho pelo fim (`exam-questions`, com ou sem `.ts`), em `import`,
  `export ... from` e `import()`. Vale onde a regra antiga valia: fora de
  `src/db` e dos specs `exam-grant` e `exam-freeze`. O override que só
  repetia a regra de `@/core/schemas` saiu; a regra global continua.
- K1: `tools/lint/question-content.grit` casa `latest: $_`. O único código
  acusado foi `src/db/services/attachment.service.ts`, que lê só o título da
  última versão para rotular um anexo; entrou nos `overrides` do
  `biome.json`. O motivo ficou no comentário do plugin, porque o Biome deixa
  de processar qualquer arquivo quando o `biome.json` tem comentário.
- K4: o limite (ator passado por variável) ficou escrito no comentário de
  `tools/lint/question-system-access.grit`.

Teste de regressão: `test/lint-question-guards.spec.ts` (unit) roda o Biome
com o `biome.json` e os plugins do repositório numa cópia fora do checkout e
confere quais arquivos de exemplo são acusados. Com os arquivos de antes, os
testes de K3 e K1 falham; com os de agora, 3/3. `biome ci .` passa.
