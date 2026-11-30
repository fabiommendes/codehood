---
type: issue
status: review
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

## Implementação

- Servidor: `teamName` (`src/core/schemas/team.ts`) recusa qualquer caractere
  `\p{Cc}` (C0, DEL e C1) com um `.refine`, mensagem nova
  `forms_schema_team_name_control` em `i18n/messages/*/forms.json`. O snapshot
  OpenAPI não mudou (`test/openapi-snapshot.spec.ts` passa).
- CLI: `printable()` em `cli/codehood/cli/assignment.py` escreve cada caractere
  de controle como `\xNN`; vale nos dois `typer.echo` de `extend` e `move` e
  nas mensagens de erro desses comandos que citam o nome da equipe.

Testes: `test/assignment-schema.spec.ts` › "refuses control characters
anywhere in the name" (unit) e
`cli/tests/test_cli_assignment.py::test_extend_and_move_escape_control_characters_in_the_team_name`.

**Revisão.** A revisão achou que `codehood assignment status` imprimia o nome da
equipe cru: `rich.text.Text` só evita markup, não tira ESC nem C1, então um nome
gravado antes deste conserto (ou vindo de backup/seed) ainda mandava a sequência
ao terminal. Corrigido em `render_status` (`cli/codehood/cli/assignment.py`): o
nome e a lista de membros passam por `printable()`, como em `extend` e `move`.
Teste novo `test_status_escapes_control_characters_in_the_team_name` em
`cli/tests/test_cli_assignment.py`, que falhava com o ESC na saída.
