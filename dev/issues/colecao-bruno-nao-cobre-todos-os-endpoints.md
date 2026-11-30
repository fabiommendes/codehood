---
type: issue
status: review
tags: [api, rest, test]
kind: task
priority: low
created: 2026-11-03
creator: claude
---

# Coleção Bruno não cobre todos os endpoints

O RFC `dev/rfc/como-criar-e-escrever-um-service.md` pede exemplos em `test/bruno/` para todo Service
com REST API.

## Problema

Sem pasta em `test/bruno/`: api-key (`src/api/index.ts:18`), report (`:283`),
repository (`:305`), `blob/missing` (`:408`), `submit` (`:602`).
Também: `GET .../exam/{exam}/autosaves` (registro de autosaves),
`responseFileAdd` e `responseFileRemove` (questão de upload).

## Critérios de aceitação

- [x] Cada endpoint de `src/api/index.ts` tem ao menos um request em
      `test/bruno/`.

## Implementação

Havia 44 operações (contando `examAutosaves`, que entrou na main depois da v0.7.0) documentadas sem request. Agora todas têm ao menos um:

- Pastas novas em `test/bruno/`: `api-key`, `report`, `repository`
  (inclui `files` em multipart, `commit` e `rotate-token`), `blob`
  (`missing`), `assignment`, `team`, `grading-job` e `health`.
- Requests novos em pastas existentes: `response/Autosave` (`submit` com
  `kind: AUTOSAVE`), `response/Send file` e `response/Remove file`
  (`responseFileAdd`/`responseFileRemove`, na questão `upload-diagram`),
  `exam/Release`, `exam/Autosaves` (o log de autosaves da prova, em NDJSON), `exam-adjustment/Read`, `rubric/Preview`,
  `discipline/Delete (cs103)`, `user/Create`, `user/Delete (grace)`,
  `user/Change password (me)` e `auth/Logout`.
- Ids que o seed não fixa ficam em variáveis (`{{apiKeyId}}`,
  `{{reportId}}`, `{{team}}`, `{{submission}}`, `{{fileHash}}`), como o
  `{{adjustmentId}}` que já existia.
- Teste novo `test/bruno-coverage.spec.ts` (unit): lê método e URL de cada
  `.yml` da coleção, casa com as operações do documento OpenAPI (segmento
  literal vence parâmetro) e falha se alguma operação ficar sem request ou se
  um request não casar com nenhuma operação. Antes dos requests novos ele
  listava as que faltavam; agora passa.

Os corpos multipart usam o formato `multipart-form` do OpenCollection, sem
exemplo anterior na coleção. Não abri no Bruno para conferir.

**Revisão.** A revisão achou `name: {{fileHash}}` sem aspas em
`test/bruno/repository/Add files.yml`: em YAML isso é um mapa, não o texto
`{{fileHash}}`, então a parte multipart não sairia com o nome do hash. E
`test/bruno-coverage.spec.ts` lia `method:`/`url:` por regex, sem fazer parse do
YAML, por isso não pegou. Corrigido: o valor ganhou aspas; o spec agora faz o
parse de cada `.yml` com a lib `yaml`, tira método e URL do bloco `http`
parseado e tem um teste novo que falha com erro de parse ou com chave que é
mapa (o que um `{{variável}}` sem aspas vira). O teste novo falhava no arquivo
antigo.
