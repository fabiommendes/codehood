---
type: issue
status: review
tags: [exams, autosave]
kind: bug
priority: low
created: 2026-11-23
creator: claude
---

# Registro de autosaves perde o primeiro save depois de uma linha cortada

O leitor do registro (`src/services/autosave-log.ts`) pula a linha cortada
por uma queda do processo, como pede o spec. Mas o escritor abre o arquivo com
`"a"` e grava a próxima linha sem conferir se o arquivo termina em `\n`.
Depois de uma queda no meio de uma escrita, o primeiro save após o restart
fica colado na linha cortada, e o leitor descarta as duas: perde-se um save
válido além do cortado. `handle.write(text)` também não confere
`bytesWritten`, e uma escrita parcial tem o mesmo efeito.

## Correção

Na primeira abertura do arquivo de uma prova, ler o último byte e escrever
`\n` se não for `\n`; conferir `bytesWritten`. Teste: arquivo com linha
cortada, seguido de um append, lê o save novo.

Achado na revisão de `registro-de-autosaves` (2026-11-23).

## Implementação

O escritor abre o arquivo com `"a+"` e, na primeira abertura de cada prova (e
depois de uma escrita que falhou e fechou o arquivo), lê o último byte: se não
for `\n`, a próxima linha começa com `\n`. A escrita vai em laço até gravar
todos os bytes, conferindo `bytesWritten` (`writeAll`).

Testes em `test/autosave-log.spec.ts`: um append depois do arquivo com linha
cortada é lido de volta (falha sem a correção), e um append num arquivo que
termina em `\n` não cria linha vazia.
