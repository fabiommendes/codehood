---
type: issue
status: backlog
tags: [assignments, git, security]
kind: bug
priority: medium
created: 2026-11-24
creator: claude
---

# Falhar fechado quando o hook `pre-receive` não executa

O hook é um `sh` em `<storage.repositoryRoot>/_hooks/pre-receive`, modo 0755,
passado com `-c core.hooksPath=` (`src/services/git/hook.ts`,
`src/services/git/bare.ts`). Se o diretório estiver num volume `noexec`, ou o
arquivo perder o bit de execução, o git só avisa que ignorou o hook e aceita o
push sem nenhuma regra: ref, prazo, tamanho, caminhos proibidos e matrícula.

`ensureFile` compara só o conteúdo, então um arquivo que perdeu o bit de
execução com o conteúdo intacto nunca recebe `chmod`. Nada no boot
(`boot.ts`) nem em `receivePack` confere que o hook roda.

Não reproduzido com `noexec`; a conclusão vem do código e do comportamento
documentado do git.

## Correção

- `ensureFile` aplica o modo também quando o conteúdo não mudou.
- Provar a execução no boot (rodar o hook com uma entrada sintética) e não
  subir sem ela. Conferir de novo em `receivePack` (`access(X_OK)`), porque a
  montagem ou o modo mudam depois do boot.
- Documentar o requisito (volume sem `noexec`) no ADR 0021 e em "Deploying"
  no `README.md`.

Achado na revisão de `trabalhos-com-repositorio` (2026-11-23).
