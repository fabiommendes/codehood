---
type: issue
status: review
tags: [anexos, blobs, urls]
---

# `Attachment.link` é um caminho de disco, não uma URL

`AttachmentService` preenche `link` com `blob.attachmentPath(hash, filename)`
(`src/db/services/attachment.service.ts`), que é o caminho do arquivo no
disco do servidor (`<blobDir>/<filename>`). O nome do campo faz parecer uma
URL.

A página de arquivo de repositório
(`src/pages/[discipline]/[course]/repositories/[slug]/[...path].astro`) usava
`file.link` como `src` da imagem e como `href` do download, e por isso os dois
apontavam para um caminho inexistente. Ela agora usa
`urls.files.named({ hash, name })`.

O campo não sai pela API REST (nenhum schema do snapshot OpenAPI o tem), mas
o nome continua convidando ao mesmo erro.

## Proposta

Renomear `link` para `path` em `Attachment` (`src/core/schemas/attachment.ts`)
ou removê-lo, se nenhum chamador precisar do caminho. Quem quer a URL usa
`urls.files.named({ hash, name })`.

## Implementação

Removido: nenhum chamador lia `Attachment.link` (o typecheck, com
`astro-check`, passou sem erros depois de tirar o campo).

- `src/core/schemas/attachment.ts`: `attachmentSchema` não tem mais `link`.
- `src/db/services/attachment.service.ts`: `fromDb` não preenche mais o
  caminho de disco.
- `src/core/schemas/resource.ts`: `resourceFileData` pegava `link` de
  `attachmentSchema`; agora declara o próprio `link` (a URL do recurso
  `FILE`), na mesma posição, e o snapshot OpenAPI e o cliente da CLI não
  mudam (`pnpm run openapi:cli` não gerou diff).
- Teste novo em `test/attachment-service.spec.ts`: `create` e `findOne`
  respondem `hash` e `filename`, sem `link` nem `path`.
- Testado com `test/attachment-service.spec.ts`,
  `test/resource-service.spec.ts` e `test/openapi-snapshot.spec.ts` (unit).
