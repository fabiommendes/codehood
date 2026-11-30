---
type: issue
status: review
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

## Implementação

Desenho aprovado pelo humano, em quatro partes.

**Um push por repositório.** `receivePack` (`src/services/git/bare.ts`)
toma um lock em memória por repositório, além do teto por usuário. O lock
vale do começo ao fim do push: reconciliação, leitura do `before`, o
`receive-pack` e o `recordPush`, que agora rodam como `beforePush` e
`afterPush` dentro dele (`src/api/team-git.ts`; o `endAfter` de
`http.ts` saiu). Em memória porque o servidor é um processo só, com
SQLite; um segundo processo precisaria de lock em disco (está no
comentário). Um push que chega com o lock tomado recebe o mesmo 429 com
`Retry-After` do `GitBusyError` (o pedido falava em 503, mas o tratamento
de hoje é 429, e ficou igual). Leituras (`upload-pack`, `info/refs`) não
tomam o lock e não reconciliam enquanto há push em andamento: quem está
fazendo o push grava o próprio `TeamPush`, com autor. Isso resolve também a
autoria em pushes simultâneos: o segundo push nem começa.

**Quarentena.** Com o lock tomado, toda pasta
`objects/tmp_objdir-incoming-*` é lixo. `removeQuarantines` apaga todas
antes de medir `repositoryBytes` (então a cota não conta lixo) e de novo
depois que o `receive-pack` termina, de qualquer jeito, com o processo já
fechado e antes de soltar o lock.

**SIGTERM antes do SIGKILL.** `operate()` manda SIGTERM ao grupo do
processo e SIGKILL 2 s depois se ainda houver alguém vivo. Verificado com
git 2.56.1: o `receive-pack` morto por SIGTERM (no grupo ou só ele) também
deixa a quarentena no disco, como o SIGKILL. A limpeza explícita é o que
resolve.

**Repositório cheio, opção (b).** Com `room <= 0` o servidor não chama o
`receive-pack` nem lê o pack (`src/services/git/refusal.ts`). Lê só os
comandos do começo do corpo até o flush-pkt (no máximo 64 KiB; passou
disso ou veio malformado, a resposta falha com erro genérico), pega as
capacidades da primeira linha e responde no formato do `receive-pack`
stateless-rpc: a mensagem de `git_push_repository_full` no canal 2 do
side-band, `unpack ok` e `ng <ref> push refused` para cada ref. A resposta
de `receive-pack` leva `Connection: close`, então o resto do corpo não é
lido. Também entram nessa recusa antecipada `notEnrolled` e `closed` (que
não dependem do pack, e o hook checa na mesma ordem); o hook continua
checando os dois, e o `full` saiu do hook, que não roda mais com
repositório cheio. `receive.maxInputSize` agora é sempre positivo.

Saída do cliente git real: num push pequeno, igual à do hook
(`remote: <mensagem>` e `! [remote rejected] main -> main (push refused)`).
Num pack grande, o git imprime a mensagem e depois
`error: RPC failed; curl 56 Recv failure: Connection reset by peer` e
`Everything up-to-date`: o servidor fecha a conexão com o corpo ainda
chegando, o TCP manda RST e o relatório `ng` se perde. Ler e descartar o
resto do corpo daria a saída limpa, mas consumiria o corpo, e o desenho foi
não consumir (revisto depois: ver "Saída limpa com repositório cheio").

Testes: `test/git-push-lock.spec.ts` (cliente que desconecta e timeout
sem quarentena e com a `main` parada; quarentena velha apagada antes de
medir; segundo push ao mesmo repositório é 429 e leituras e outro
repositório passam; pushes a repositórios diferentes ao mesmo tempo;
comandos que nunca terminam com repositório cheio caem no timeout e soltam
o lock), `test/git-refusal.spec.ts` (parser e formato da resposta),
`test/git-push-rules.spec.ts` (pack de 5 MB a repositório cheio com o
cliente real: mensagem, nada em disco; resposta antes do fim do corpo; teto
dos comandos) e `test/git-team.spec.ts` (pela rota: push de B durante o de
A é 429, e cada `TeamPush` fica com o próprio autor).

**Pack maior que o espaço que resta.** Com espaço sobrando mas um pack
maior que ele, quem recusa é o próprio git (`receive.maxInputSize`), e o
aluno via só a linha crua: `remote: fatal: pack exceeds maximum allowed
size`, `error: remote unpack failed: unpack-objects abnormal exit` e
`! [remote rejected] main -> main (unpacker error)`. Agora
`PackTooLargeNotice` (`refusal.ts`) lê a resposta do `receive-pack` e,
quando o canal 2 trouxe essa linha e o relatório diz que o unpack falhou,
põe no canal 2, logo antes do relatório, a mensagem nova
`git_push_too_large` (en e pt-BR) com o espaço livre e o limite
(`formatBytes`). As linhas do git ficam. O tamanho do pack não entra: o
git para de ler ao passar do limite, então só se sabe que é maior que o
espaço livre. Testes em `test/git-push-rules.spec.ts` (`unpack-objects` e
`index-pack`, com o cliente real) e `test/git-refusal.spec.ts`.

**Saída limpa com repositório cheio.** Depois de escrever a recusa, o
servidor agora lê e descarta o resto do corpo (`discardBody` em
`refusal.ts`; nada vai para o disco) até `MAX_DISCARDED_BYTES` (64 MiB,
em `bare.ts`) e só então termina a resposta, então o cliente recebe o
relatório `ng`: `remote: <mensagem>` e `! [remote rejected] main -> main
(push refused)`, sem `curl 56` nem `Everything up-to-date`. 64 MiB fica
acima do `storage.assignment.maxRepoBytes` padrão (50 MB, o corpo que o
proxy deve deixar passar) e chega em 60 s a cerca de 1 MB/s. Acima do teto
a resposta termina com o resto sem ler, como antes, e o cliente vê a saída
antiga. O descarte roda dentro da operação: conta no teto de operações, no
timeout e segura o lock do repositório até acabar. Testes em
`test/git-push-rules.spec.ts` (pack de 5 MB com saída limpa; teto de 1 MB
injetado por `maxDiscardedBytes`, conexão cortada e nada em disco) e
`test/git-refusal.spec.ts`.

**Revisão.** A revisão achou um caminho irmão: um `push --force` que o
`pre-receive` aceitava e o git recusava depois como non-fast-forward
(`receive.denyNonFastForwards`) já tinha migrado a quarentena para `objects/`;
o pack ficava lá sem ref, contando na cota, e `removeQuarantines` não o
alcança. Reproduzido pelo `receivePack` com um cliente git real: um amend com
300 kB recusado deixava o repositório ~300 kB maior. Corrigido no próprio hook
(`src/services/git/hook.ts`): para cada atualização da `main` com sha antigo e
novo, `git merge-base --is-ancestor` decide, e um push que não descende da
`main` é recusado com a mensagem nova `nonFastForward`
(`git_push_not_fast_forward`, en e pt-BR). Recusado pelo hook, o git descarta a
quarentena. Escolhido em vez de podar objetos inalcançáveis depois do push:
podar exigiria `repack`+`prune` sob o lock a cada recusa, caro e com risco
para leituras simultâneas; o hook evita que os objetos entrem. O
`receive.denyNonFastForwards` fica como segunda barreira. Teste novo em
`test/git-push-rules.spec.ts` ("a refused force-push leaves none of its objects
in the repository"), que falhava com 317 kB contra o limite de 50 kB.
