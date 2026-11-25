---
type: issue
status: review
tags: [exams, attachments, api]
kind: bug
priority: medium
created: 2026-11-23
creator: claude
---

# Escrita de prova com anexos repassa `expectedUpdatedAt` ao AttachmentService e responde 400

`exam.create` e `exam.update` (`src/db/services/exam.service.ts`) chamam
`attachFiles` e `detachExcept` com `{ ...opts, tx }`. Esse `opts` carrega o
`expectedUpdatedAt` da prova, e `create`, `attach` e `detachExcept` de
`src/db/services/attachment.service.ts` recusam a pré-condição com
`rejectExpectedUpdatedAt`: "The record does not accept a version precondition"
(400).

Viola a regra da RFC `como-criar-e-escrever-um-service.md` ("Não repasse
`opts` a outro service sobre outra linha") e a ADR 0013. A questão faz certo:
`question.service.ts` passa `{ tx, actor }`.

Reproduzido no `dev.db` em transação revertida:
`db.exam.update(pk, { attachments: [], files: {} }, { actor: SYSTEM, expectedUpdatedAt })`
lança o 400. Sem `expectedUpdatedAt`, passa.

- Hoje: PUT/PATCH REST de prova com `If-Match` e `attachments` (mesmo `[]`)
  responde 400.
- Quando a CLI mandar `If-Match` em prova, todo push de prova quebra, porque
  ela sempre manda `attachments: []` e `files: {}`.

## Correção

Passar `{ tx, actor: opts.actor }` nas três chamadas e acrescentar um caso com
anexos em `test/conditional-write-exam.spec.ts`.

## Junto

- `prepareAttachments` (`exam.service.ts`) devolve `undefined` quando faltam
  `attachments` e `files`, sem olhar `blobs`: um multipart com partes soltas
  responde 200 e descarta os bytes. A questão recusa com `InvalidData`
  (requisito R7 da spec de anexos). Recusar igual na prova.
- Nota: `attachFiles` confere a cota antes de `detachExcept` soltar as linhas
  que saem. Perto do limite, trocar um arquivo por outro do mesmo tamanho é
  recusado. Não verificado em execução.

Achado na revisão de `anexos-de-questoes-e-provas` (2026-11-23).

## Implementação

`exam.create` e `exam.update` passam `{ tx, actor: opts.actor }` a
`attachFiles` e `detachExcept`, então o `expectedUpdatedAt` da prova não chega
mais ao AttachmentService. `prepareAttachments` recusa `blobs` sem a lista
`attachments` com `InvalidData`, como a questão.

Testado em `test/conditional-write-exam.spec.ts`: `upsert` com `null` e
anexos cria, `update` com a versão certa troca e esvazia os anexos, versão
velha dá 412 e não mexe nas linhas; `blobs` soltos no `create` e no `update`
dão `InvalidData` e não gravam o blob. Os dois testes falham sem a correção.
A nota sobre a cota antes de `detachExcept` continua não verificada e fora
desta correção.
