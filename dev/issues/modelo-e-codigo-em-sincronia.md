---
type: issue
status: backlog
tags: [formal-methods, tla, testing, auth]
kind: task
priority: medium
created: 2026-11-25
creator: claude
---

# Modelo TLA+ e código em sincronia

## Problema

Um modelo em `dev/models/` e o código que ele descreve são escritos à parte e
só ficam em sincronia à mão. Se uma regra muda em um serviço e o modelo não,
nada acusa: o TLC continua provando a regra sobre um sistema que não existe
mais. Hoje a única defesa é a frase "Ao mudar o modelo, mude os dois arquivos"
em `dev/models/exam-lifecycle/README.md`.

## Proposta

Duas ferramentas, testadas primeiro num modelo novo e pequeno: o ciclo de
autenticação.

### 1. Âncoras entre ações e código

Cada ação do modelo aponta para a função que a implementa, num comentário do
código:

```ts
/** @model AuthLifecycle.ChangePassword */
```

Um script (`scripts/check-models.ts`, ligado ao `pnpm run lint`) falha quando:

- uma ação do `.tla` não tem âncora no código;
- uma âncora aponta para um modelo ou ação que não existe;
- um conjunto de constantes do modelo (por exemplo `Status`) difere do enum do
  Prisma correspondente. O modelo declara o mapeamento num comentário
  (`\* @enum ExamStatus`), e o script lê os dois lados.

Não prova que o comportamento é o mesmo; acusa quando um lado muda e o outro
fica para trás.

### 2. Caminhos do modelo rodados contra o código

O modelo gera caminhos (TLC com `-simulate -dumpTrace json`, ou
`quint run --out-itf` se houver versão Quint). Um teste percorre cada caminho
chamando os serviços reais e, depois de cada passo, compara o estado do banco,
traduzido para o vocabulário do modelo, com o estado que o modelo previu.

As peças:

- **Função de abstração**: lê o banco e devolve o estado do modelo
  (`{ session: "Active", password: "P1", ... }`). Uma por modelo, num arquivo
  ao lado dele.
- **Tabela de ações**: para cada ação do modelo, a chamada de serviço que a
  executa e se o código deve aceitar ou recusar.
- **Relógio**: as variáveis de tempo do modelo (`Before | During | After`,
  sessão válida ou expirada) viram datas concretas e um `now` controlado.
- **Caminhos recusados**: o teste também tenta, em cada estado, as ações que o
  modelo não habilita, e espera que o código recuse. Sem isso, o teste não pega
  um código que aceita demais.

O teste falha se o código aceita um passo que o modelo recusa, recusa um que o
modelo aceita, ou chega a um estado diferente.

## Por que a autenticação primeiro

- A máquina é pequena (usuário, sessões, convites, chaves de API, senha) e não
  depende de datas de prova.
- Há lacunas conhecidas no fluxo, e um modelo com regras explícitas é o jeito de
  escrevê-las e ver os caminhos que quebram cada uma.
- Serve para validar uma refatoração: com o modelo e o teste de caminhos
  prontos, a refatoração do fluxo é feita e o teste mostra se o comportamento
  mudou. Também serve para medir as ferramentas: um drift introduzido de
  propósito (tirar a revogação de sessões ao trocar a senha, por exemplo) tem
  que derrubar o teste de caminhos.

### O que o modelo de autenticação deve cobrir

Peças: `User` (papel, senha), `Session` (`expiresAt`), `Invite` (tipo, papel,
`maxUses`, `email`, `expiresAt`) e `InviteRedemption`, `ApiKey`. Código:
`src/actions/auth.ts`, `src/api/auth.ts`, `src/middleware.ts`,
`src/db/services/{session,user,invite,api-key}.service.ts`.

Regras candidatas (a confirmar e completar com as lacunas conhecidas):

- trocar ou redefinir a senha revoga todas as sessões do usuário;
- sessão expirada não autentica;
- convite não passa de `maxUses`, não vale depois de `expiresAt` e, se tem
  `email`, só serve para esse email;
- o papel de quem usa o convite é o `invitedRole`, nunca maior que o de quem o
  criou;
- chave revogada não autentica;
- `logout` encerra quais sessões: só a atual ou todas?

## Ordem

1. ~~Modelo `dev/models/auth-lifecycle/` com as regras acima, rodando no TLC e
   com os diagramas da skill `statechart`.~~ Feito.
2. ~~Âncoras e `scripts/check-models.ts`, cobrindo também o
   `exam-lifecycle`.~~ Feito.
3. ~~Teste de caminhos para a autenticação.~~ Feito.
4. ~~Drift de propósito, para provar que 2 e 3 pegam.~~ Feito, tabela abaixo.
5. ~~A refatoração da autenticação, com o teste de caminhos como rede.~~
   O serviço está feito (`db.auth`); as lacunas seguem uma a uma.
6. Teste de caminhos para o `exam-lifecycle`, que precisa do relógio.

## Progresso (2026-12-01)

### O que existe

- `dev/models/auth-lifecycle/`: dois modelos, `AuthLifecycle` (senha, sessões
  e chave de API de uma conta) e `InviteLifecycle` (um convite e duas pessoas
  com o link). Separados porque são máquinas independentes e cada uma fica
  pequena o bastante para o diagrama inteiro (296 e 181 estados). O README
  tem as regras, os caminhos que as quebram e os quatro diagramas.
- `scripts/check-models.ts` (`pnpm run check:models`, dentro do
  `pnpm run lint`, menos de um segundo, sem TLC): âncoras `@model`, conjuntos
  `\* @enum` e o hash dos caminhos gerados. Convenções em "Models" no
  `AGENTS.md`. As 12 ações do `ExamLifecycle` ganharam âncoras; `TimePasses` e
  `MakeupTimePasses` são `\* @env`.
- `scripts/model-traces.ts` (`pnpm run models:traces`): gera
  `test/fixtures/models/<Modelo>.json` com uma cobertura de todos os passos do
  modelo. Preferi a cobertura ao `-simulate -dumpTrace json`: o TLC 1.7.4 que a
  skill fixa só despeja o contraexemplo, os modelos são pequenos, e a cobertura
  é completa e determinística. Os arquivos ficam no repositório.
- `test/model-paths-auth.spec.ts` e `test/model-paths-invite.spec.ts` (escopo
  `unit`, cerca de 20 s os dois): 61 e 121 caminhos, com a função de abstração
  e a tabela de ações em `test/models/`, relógio controlado
  (`test/models/clock.ts`) e as ações desabilitadas tentadas em cada estado.

### Lacunas que o modelo expôs

As corrigidas estão marcadas. Cada uma tem o caminho mais curto do TLC e foi
confirmada contra o código (o teste de caminhos segue o modelo, que descreve o
código como está; as três que passam pela API REST foram repetidas num teste
e2e descartável). Detalhes em `dev/models/auth-lifecycle/README.md`.

| #  | Gravidade | Regra quebrada                  | Caminho                                         | Código |
| :- | :-------- | :------------------------------ | :---------------------------------------------- | :----- |
| 1  | Alta      | `PasswordChangeEndsOldKeys`     | `ApiLogin` → `ChangePassword`                   | `src/db/services/user.service.ts:391` (decisão documentada), `:400`, `:432` |
| 2  | Alta      | `PasswordChangeEndsOldSessions` | `WebLogin` → `ManageResetPassword`              | `src/commands/reset-password.ts:32`, `src/db/services/user.service.ts:368` |
| 3  | Média     | `OnlyTheOwnerIssuesKeys` (corrigida) | `AdminCreatesApiKey`                       | `src/auth/permissions/index.ts` (`api-key.create`), `src/db/services/api-key.service.ts` |
| 4  | Média     | `LogoutEndsTheLoginKey` (corrigida; regra retirada) | `ApiLogin` → `Logout(api)`  | `src/api/auth.ts` (`login`), `db.auth.apiLogin` |
| 5  | Média     | `PersonalInviteOnlyForInvitee`  | `CreateInvite(ADMIN, PERSONAL, INSTRUCTOR, one)` → `AcceptInvite(stranger, E)` | `src/actions/auth.ts:85`, `src/db/services/invite.service.ts:354` |
| 6  | Baixa     | `LogoutIsLocal` (corrigida)     | `WebLogin` → `ApiLogin` → `ApiLogoutByKey`      | `src/api/auth.ts` (`logout`), `db.auth.logout` e `db.auth.logoutByKey` |
| 7  | Baixa     | `PersonalInviteIsSingleUse` (corrigida) | `CreateInvite(.., PERSONAL, ..)` → `SetMaxUses(many)` | `src/db/services/invite.service.ts` (`update`) |

1. Nenhuma operação revoga as chaves de API de uma conta: nem trocar a
   senha, nem o admin redefinir, nem "sair de todos os navegadores", nem o
   logout forçado. Quem segura uma sessão por um instante cria uma chave
   (`auth.createApiKey` não pede a senha) e continua dentro depois que o dono
   troca a senha.
2. (Corrigida.) `pnpm run manage reset-password` trocava a senha e não revogava sessão
   nenhuma, porque chamava `updatePassword` e não `resetPassword`.
3. (Corrigida.) Um admin emitia, por `POST /api/api-key` com `createdBy`, uma
   chave que autentica como qualquer usuário, inclusive outro admin. Hoje só
   o dono emite a própria chave; o admin ainda revoga a de outra pessoa.
4. (Corrigida.) `POST /api/auth/login` emitia uma chave e um cookie. Sair pelo
   cookie (Swagger) deixava a chave viva, e cada login deixava mais uma. Hoje
   o login da API emite só a chave; a regra ficou sem assunto e saiu do
   modelo. A chave continua sem prazo
   (`dev/issues/chaves-de-api-nunca-revogadas.md`).
5. O email do convite pessoal é comparado com o que a pessoa digita. Quem tem
   o link vira professor, e o convidado perde o convite.
6. (Corrigida.) Resposta à pergunta da issue: `auth.logout` (web) encerrava
   só a sessão atual e `POST /api/auth/logout` encerrava todas, mais a chave
   do pedido: sair do CLI deslogava o navegador. Hoje o logout encerra só a
   credencial do pedido, na web e na API. "Encerrar as sessões"
   (`db.auth.revokeSessions`) e "revogar as chaves" (`db.auth.revokeApiKeys`,
   nova) são pedidos separados. A tabela completa está no README do modelo.
7. (Corrigida.) `invite.update` aceitava `maxUses` maior que 1, ou nulo, num
   convite pessoal. Hoje recusa todo valor diferente de 1.

Regras que valem: conta apagada não tem credencial; nenhum uso de convite
depois de `expiresAt` ou além de `maxUses`; quem usa o convite fica com o
`invitedRole`, que é menor que o papel de quem criou; convite de turma só cria
alunos. Conferidas como guardas pelo teste de caminhos: sessão expirada e
chave revogada não autenticam, e a senha anterior não entra.

Também conferido, sem lacuna: não há fixação de sessão (o token é sempre
novo), nenhum caminho muda o papel de um usuário, e seis usos simultâneos de
um convite com `maxUses: 1` dão um aceito.

Observações sem regra no modelo: sessão sem vida máxima e chave sem prazo;
`user.delete` falha com erro de chave
estrangeira para quem criou ou usou um convite (`prisma/schema.prisma:173`,
`:189`).

### Drift de propósito

Cada mudança foi feita, os dois testes rodaram e ela foi desfeita.

| Mudança                                                           | `check:models` | Teste de caminhos |
| :---------------------------------------------------------------- | :------------- | :---------------- |
| `changePassword` deixa de revogar as sessões                      | passou         | **pegou** (25 caminhos) |
| Ação `RevokeApiKey` renomeada no modelo, âncoras como estavam     | **pegou** (âncora órfã, ação sem âncora, caminhos velhos) | passou; depois de gerar os caminhos de novo, **pegou** (falta a linha na tabela) |
| `InviteKind.CLASSROOM` renomeado no `schema.prisma`               | **pegou**      | passou |
| `ExamStatus.PAUSED` acrescentado no `schema.prisma`               | **pegou**      | passou |
| `checkRedeemable` deixa de olhar o prazo                          | passou         | **pegou** (10 caminhos) |
| `validateSession` deixa de recusar sessão expirada                | passou         | passou na primeira versão; **pegou** depois que o modelo ganhou o estado `expired` |
| Só o modelo: `ResetPassword` deixa de encerrar as sessões         | **pegou** (caminhos velhos) | passou, até gerar os caminhos |
| Handler: `auth.logout` passa a apagar todas as sessões            | passou         | **passou** |
| Handler: o logout REST deixa de revogar a chave do pedido         | passou         | **passou**; com a orquestração em `db.auth`, **pegou** (23 caminhos) |

O que escapa:

- Mudança no handler que não toca os serviços. A tabela de ações repetia as
  chamadas de cada action e de cada endpoint, porque um teste `unit` não
  importa `astro:actions`. O passo 5 resolveu: a orquestração está em
  `db.auth` e a tabela chama as mesmas operações. Ainda escapa o handler que
  escolhe a operação errada ou volta a chamar `db.session` direto.
- Enum do Prisma mudado sem `db:generate`: o SQLite guarda texto e o cliente
  gerado é o antigo, então só o `check:models` acusa.
- Mudança de comportamento num serviço não aparece no `check:models`, e
  mudança de nome não aparece no teste de caminhos. Os dois são precisos
  juntos.
- Uma recusa que dependa de algo que a função de abstração não mostra. A
  sessão expirada era lida como "sem sessão" e o drift do `validateSession`
  passou; o modelo foi corrigido (commit "Give an expired session a state of
  its own").

## Próximos passos

### 5. Refatoração da autenticação

O que ela precisa fazer para o teste de caminhos virar rede de verdade:

1. ~~Criar um serviço de autenticação com uma operação por ação do
   modelo.~~ Feito: `src/db/services/auth.service.ts` (`db.auth`), com
   `login`, `apiLogin`, `logout`, `logoutEverywhere`, `forceLogout`,
   `createApiKey`, `revokeApiKey`, `changePassword`, `apiChangePassword`,
   `resetPassword`, `acceptInvite` e `joinWithInvite`. As actions e os
   endpoints ficam só com o cookie. `user.changePassword` e
   `user.resetPassword` continuam no serviço de usuário, e `db.auth` os
   chama. De passagem, o login da web passou a gastar o hash falso para
   login desconhecido, como o da API já fazia: os dois usam a mesma função.
2. ~~Trocar cada linha das tabelas de `test/models/` por uma chamada a esse
   serviço e mover as âncoras.~~ Feito, com o teste verde sem tocar no
   modelo.
3. Corrigir as lacunas, uma por commit, cada uma começando pelo modelo.
   Feitas: 2 (`manage reset-password` chama `db.auth.resetPassword`), 3 (só
   o dono emite a própria chave), 4 (o login REST emite só a chave), 6 (o
   logout encerra só a credencial do pedido; "revogar todas as chaves" é
   pedido à parte) e 7 (convite pessoal continua de uso único). Decidido e
   mantido: trocar a senha não revoga as chaves, então
   `PasswordChangeEndsOldKeys` segue quebrada
   (`dev/issues/chaves-de-api-nunca-revogadas.md`). Falta a 5 (o email do
   convite pessoal não é provado).

### 6. Teste de caminhos para o `exam-lifecycle`

- Marcar `\* @traces` no `ExamLifecycle.tla` e gerar os caminhos. O modelo
  não tem variável fantasma, e são 132 estados e 424 passos.
- Função de abstração: `status` da prova, `clock` e `mclock` a partir de
  `scheduledAt`, `duration` e do `ExamException` contra o relógio, `released`
  por `resultsReleased`, `attempt` pelo `Response` do aluno.
- Relógio: `test/models/clock.ts` serve como está. `TimePasses` e
  `MakeupTimePasses` avançam o relógio até o próximo limite da janela, então
  as datas da prova e da segunda chamada precisam ser escolhidas para que os
  dois relógios do modelo andem separados. É a parte que dá trabalho.
- Tabela de ações: uma chamada de serviço por ação (`exam.update`,
  `exam.close`, `examException.create`, `response.create`, `response.finish`,
  `response.update`, `exam.releaseGrades`), todas já com âncora.
- Um cenário precisa de curso, prova com questão e aluno matriculado; vale
  criar o curso uma vez por worker e uma prova por caminho.
