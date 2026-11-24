---
type: issue
status: backlog
tags: [exams, upload, api]
kind: bug
priority: medium
created: 2026-11-23
creator: claude
---

# `submission.create` aceita lista de arquivos arbitrária em questão `upload`

A spec da questão de upload (R16) recusa com 400 qualquer lista de arquivos
que não seja `null` ou a lista atual: os arquivos só entram pelo POST
multipart e saem pelo DELETE por nome. Só `appendSubmission`
(`src/db/services/response.service.ts`) aplica a regra, via
`files.assertAnswer`.

`submission.create` (`src/db/services/submission.service.ts`), exposto pelo
CRUD REST em `POST /api/course/<disc>/<course>/submission`, só chama
`resolveExamQuestion`, que valida a forma pelo MDQ. Não chama `assertAnswer`
nem `files.release`. A permissão é a mesma de `response.submit`, então o
próprio aluno pode chamar.

Cenário (por leitura do código, sem teste): o aluno envia
`[{ name: "x.pdf", path: "qualquer", size: 1 }]`. A linha vira a mais nova do
aluno, `currentFiles` passa a devolver a lista falsa, e no envio ou remoção
seguinte `release` solta os anexos reais. O corretor vê arquivos cujo link
responde 410. Não vaza arquivo de outro aluno (`submissionFile` exige um
`Attachment` da própria tentativa), mas forja uma entrega sem bytes e apaga a
verdadeira.

## Correção

Recusar `UPLOAD` em `submission.create`, ou aplicar ali `assertAnswer` e
`release`. Decidir o que o instrutor pode gravar legitimamente por esse
caminho. Teste unit.

## Junto

- `submission.delete` não solta os anexos `RESPONSE` que só a linha apagada
  citava; ficam presos (e contam na cota) até outra escrita `upload` ou até a
  tentativa ser apagada.
- Falta teste de que `response.remove` e `restartPreview` soltam os anexos
  `RESPONSE` (R18); só a rede de segurança `deleteOrphanAttachments` tem.

Achado na revisão de `questao-de-upload` (2026-11-23).
