---
type: issue
status: backlog
tags: [assignments, cli, security]
kind: bug
priority: medium
created: 2026-11-24
creator: claude
---

# Nome de equipe aceita caracteres de controle

`teamName` (`src/core/schemas/team.ts`) aceita caracteres de controle. A CLI
imprime `updated.name` cru com `typer.echo` em `assignment extend` e
`assignment move` (`cli/codehood/cli/assignment.py`). Um aluno cria uma
equipe com sequências ANSI ou ESC no nome e as injeta no terminal do
professor. A web escapa; as pastas do `clone` usam `folder_name` e a tabela
de `status` usa `Text`, então só esses dois `echo` estão expostos hoje.

## Correção

Recusar caracteres de controle em `teamName` e escapar o nome nas saídas
cruas da CLI. Teste nos dois lados.

Achado na revisão de `trabalhos-com-repositorio` (2026-11-23).
