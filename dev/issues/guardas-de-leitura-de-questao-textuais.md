---
type: issue
status: backlog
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
