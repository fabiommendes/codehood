---
type: issue
status: backlog
tags: [assignments, git, security]
kind: bug
priority: high
created: 2026-11-24
creator: claude
---

# Push interrompido deixa a quarentena do git no disco e conta na cota da equipe

`operate()` (`src/services/git/bare.ts`) mata o grupo do `receive-pack` com
`SIGKILL` no timeout de 60 s e quando o cliente desconecta
(`src/services/git/http.ts`). Morto assim, o `receive-pack` não apaga a
quarentena `objects/tmp_objdir-incoming-*`. Reproduzido com git 2.56.1: um
`receive-pack` morto com `kill -9` durante o hook deixou a pasta com os 3 MB
do pack, e a `main` não se moveu.

Nada remove essas pastas: `receive.autogc=false`, não há `gc` nem `prune`, e
`prune-team-repositories` só olha o `<id>.git` inteiro.

- `repositoryBytes` soma o lixo. Uplink lento ou Ctrl-C consome a cota da
  equipe a cada tentativa, até "repositório cheio" permanente, que só sai com
  intervenção no disco.
- Com o repositório cheio (`full`), `receivePack` não passa
  `receive.maxInputSize` (o valor 0 desligaria a checagem), e o hook só recusa
  depois de o pack chegar inteiro. Qualquer aluno com token envia um pack sem
  limite por 60 s, desconecta e repete: cada rodada fica no disco do
  servidor, e o dano é de todas as equipes.

Não há teste de abort nem de timeout de `receivePack` que olhe o disco.

## Correção

- Limpar `objects/tmp_objdir-incoming-*` depois de cada kill e antes de medir
  o repositório.
- `SIGTERM` antes do `SIGKILL`.
- Com o repositório cheio, um `receive.maxInputSize` mínimo (1 byte) ou um
  teto de `Content-Length` na rota. Adaptar o teste "a repository already
  over its limit refuses any push with the full message"
  (`test/git-push-rules.spec.ts`), porque a mensagem hoje vem do hook.

## Junto: autoria do `TeamPush` em pushes simultâneos

`before` é lido antes do `receive-pack` (`src/api/team-git.ts`) e
`recordPush` deduplica só por `newSha`. Se A e B fazem push ao mesmo tempo e
o de B é recusado como non-fast-forward, o `afterPush` de B pode gravar o
push de A em nome de B. Isso o spec não aceita (o `TeamPush` sem autor, de
uma reconciliação, ele aceita). A entrega não muda, só autoria e `createdAt`.

Achado na revisão de `trabalhos-com-repositorio` (2026-11-23).
