# Ciclo de autenticação

Dois modelos TLA+ do que autentica uma pessoa no Codehood e de como uma conta
nasce de um convite. Os dois descrevem o código **como ele é hoje**: uma regra
que o TLC quebra é uma lacuna do código, não do modelo. Os diagramas são
desenhados pela skill `statechart` (`.claude/skills/statechart/`).

| Modelo                | O que cobre                                                              |
| :-------------------- | :----------------------------------------------------------------------- |
| `AuthLifecycle.tla`   | As credenciais de **uma** conta: senha, a sessão de dois navegadores e uma chave de API. |
| `InviteLifecycle.tla` | **Um** convite e duas pessoas com o link: o convidado e um estranho.      |

`AuthLifecycle` segue o serviço de autenticação
(`src/db/services/auth.service.ts`, `db.auth`) e os serviços que ele orquestra
(`src/db/services/{session,user,api-key}.service.ts`). `InviteLifecycle` segue
`src/db/services/invite.service.ts`, a permissão `invite.create` e as
operações `db.auth.acceptInvite` e `db.auth.joinWithInvite`. O comentário
acima de cada ação do modelo diz qual código ela repete.

Cada ação que emite ou encerra uma credencial é uma operação de `db.auth`. Os
handlers (`src/actions/{auth,profile,admin}.ts`, `src/api/auth.ts`,
`src/api/index.ts`, `src/commands/reset-password.ts`) leem o cookie, chamam
uma operação e gravam ou apagam o cookie.

## Regras de `AuthLifecycle`

| Regra                           | Em português                                                              | Vale? |
| :------------------------------ | :------------------------------------------------------------------------ | :---- |
| `PasswordChangeEndsOldSessions` | Senha nova encerra toda sessão aberta com a senha anterior.               | Sim   |
| `PasswordChangeEndsOldKeys`     | Senha nova encerra toda chave de API emitida com a senha anterior.        | Não   |
| `OnlyTheOwnerIssuesKeys`        | Só o dono emite uma chave que age como a conta.                           | Sim   |
| `LogoutIsLocal`                 | Sair encerra só a credencial que fez o pedido: a chave do CLI ou a sessão do navegador. | Sim |
| `DeletedUserHasNoCredentials`   | Conta apagada não tem sessão nem chave.                                   | Sim   |

Três regras são guardas das ações, não invariantes. Quem as confere contra o
código é o teste de caminhos, que tenta em cada estado as ações que o modelo
não habilita:

- sessão expirada não autentica, e a tentativa apaga a linha
  (`UseExpiredSession`); a sessão usada na segunda metade da vida ganha mais
  30 dias (`UseSession`);
- chave revogada não autentica (`UseKey`);
- a senha anterior não entra nem troca a senha (`LoginWithWrongPassword`,
  `ChangePasswordWithWrongPassword`).

### Caminhos que quebram cada regra

Os caminhos são os mais curtos que o TLC acha, e foram repetidos contra o
código quando achados. Das cinco regras quebradas, só a primeira continua
quebrada: as outras estão corrigidas ou retiradas, e o item diz como.

1. **`PasswordChangeEndsOldKeys`.** `ApiLogin` → `ChangePassword`: a chave do
   login continua valendo depois da troca. O mesmo vale para `ResetPassword`,
   `ApiChangePassword`, `LogoutEverywhere` e `ForceLogout`: só o pedido
   explícito (`RevokeApiKey`, `RevokeAllApiKeys`, `ForceRevokeApiKeys`) revoga
   as chaves de uma conta. O caminho de ataque tem um passo a mais:
   quem segura uma sessão por um instante cria uma chave
   (`auth.createApiKey` não pede a senha) e a troca de senha do dono não o
   tira de lá. É decisão documentada em `user.service.ts:391`, mas o mesmo
   comentário chama a troca de senha de resposta a incidente.
2. **`PasswordChangeEndsOldSessions`** (corrigida). `WebLogin` →
   `ManageResetPassword`: `pnpm run manage reset-password` chamava
   `user.updatePassword`, que grava a senha e não revoga nada. Hoje chama
   `db.auth.resetPassword`, como o reset do admin, e a regra vale.
3. **`OnlyTheOwnerIssuesKeys`** (corrigida). Um admin fazia
   `POST /api/api-key` com o `createdBy` de outra pessoa, inclusive de outro
   admin, e recebia um token que autentica como ela: `apiKey.create` usava
   `api-key.manage`, que tem `admin: true`. Hoje a criação pede
   `api-key.create`, que só o dono tem (e o SYSTEM, para seeds e testes). O
   admin continua lendo e revogando a chave de outra pessoa
   (`api-key.manage`). A ação `AdminCreatesApiKey` saiu do modelo.
4. **`LogoutEndsTheLoginKey`** (regra retirada). `ApiLogin` → `Logout`:
   `POST /api/auth/login` emitia uma chave e um cookie de sessão. Quem
   entrava pelo navegador (Swagger) e saía pelo cookie deixava a chave "Login
   token" viva, e cada login deixava mais uma. Hoje o login da API emite só a
   chave (`db.auth.apiLogin`): não há sessão nascida desse login, então a
   regra, que falava do navegador que fez o login pela API, ficou sem
   assunto e saiu do modelo. Quem usa o Swagger cola o token em "Authorize"
   ou já está autenticado pelo cookie do login da web. A chave do login
   termina com `POST /api/auth/logout` enviado com ela (`LogoutByKey`) ou
   revogada; continua sem prazo
   (`dev/issues/chaves-de-api-nunca-revogadas.md`). As duas sessões do
   modelo passaram a ser dois navegadores (`laptop` e `phone`), os dois pelo
   formulário.
5. **`LogoutIsLocal`** (corrigida). `WebLogin` → `ApiLogin` →
   `ApiLogoutByKey`: `POST /api/auth/logout` apagava todas as sessões do
   usuário, então sair do CLI deslogava o navegador, e com cookie o mesmo
   endpoint saía de todos os navegadores. Hoje o logout encerra só a
   credencial do pedido, na web e na API: com Bearer revoga a chave e não toca
   em sessão (`db.auth.logoutByKey`, ação `LogoutByKey`); com cookie encerra
   aquela sessão (`db.auth.logout`, ação `Logout`). Encerrar o resto é pedido
   à parte: `db.auth.revokeSessions` para todas as sessões e
   `db.auth.revokeApiKeys` para todas as chaves, nunca uma dentro da outra.

### Quem encerra o quê

| Operação                                   | Sessões              | Chaves de API       |
| :----------------------------------------- | :------------------- | :------------------ |
| `auth.logout` (web)                        | a do cookie          | nenhuma             |
| `POST /api/auth/logout` com cookie         | a do cookie          | nenhuma             |
| `POST /api/auth/logout` com Bearer         | nenhuma              | a do pedido         |
| `profile.logoutEverywhere`, `POST /api/auth/revoke-sessions` | todas | nenhuma          |
| `admin.forceLogout`, `POST /api/auth/revoke-sessions` com `username` | todas | nenhuma  |
| `auth.revokeApiKey`, `DELETE /api/api-key/{publicId}` | nenhuma   | a indicada          |
| `auth.revokeApiKeys`, `POST /api/auth/revoke-api-keys` (dono, ou admin com `username`) | nenhuma | todas |
| `profile.changePassword`                   | todas, e abre uma nova para o navegador | nenhuma |
| `POST /api/user/me/change-password`        | todas                | nenhuma             |
| `admin.resetPassword`                      | todas                | nenhuma             |
| `manage reset-password`                    | todas                | nenhuma             |
| apagar a conta (`user.delete`, só SYSTEM)  | todas                | todas               |

## Regras de `InviteLifecycle`

| Regra                          | Em português                                                    | Vale? |
| :----------------------------- | :-------------------------------------------------------------- | :---- |
| `PersonalInviteOnlyForInvitee` | Convite pessoal só serve para a pessoa a quem foi enviado.      | Não   |
| `PersonalInviteIsSingleUse`    | Convite pessoal é de uso único.                                 | Não   |
| `NoRedemptionPastMaxUses`      | Nenhum uso é aceito além de `maxUses`.                          | Sim   |
| `NoRedemptionAfterExpiry`      | Nenhum uso é aceito depois de `expiresAt`.                      | Sim   |
| `RedeemerHasInvitedRole`       | Quem usa o convite fica com o `invitedRole`; entrar numa turma pelo link não muda o papel. | Sim |
| `InvitedRoleBelowCreator`      | O papel convidado é menor que o de quem criou o convite.        | Sim   |
| `ClassroomInviteOnlyStudents`  | Convite de turma só cria alunos.                                | Sim   |

### Caminhos que quebram cada regra

1. **`PersonalInviteOnlyForInvitee`.** `CreateInvite(ADMIN, PERSONAL,
   INSTRUCTOR)` → `AcceptInvite(stranger, E)`: `auth.acceptInvite` compara o
   email do convite com o email digitado no formulário
   (`src/actions/auth.ts:85`, `invite.service.ts:354`). Nada prova que quem
   digita é dono do endereço, então qualquer pessoa com o link vira
   professor, e o convidado de verdade perde o convite (uso único, email já
   ocupado). No caminho de `joinWithInvite` o email é o da conta, que o
   próprio usuário edita sem verificação (`user.update`).
2. **`PersonalInviteIsSingleUse`.** `CreateInvite(.., PERSONAL, ..)` →
   `SetMaxUses(many)`: `inviteCreate` exige `maxUses: 1` para `PERSONAL`, mas
   `inviteUpdate` (`src/core/schemas/invite.ts:79`) aceita qualquer valor e
   `invite.update` (`invite.service.ts:260`) não olha o tipo.

`invite.update` também pode baixar `maxUses` para menos que os usos já feitos
e estender o prazo de um convite expirado. As duas coisas estão no modelo
(`SetMaxUses`, `ExtendExpiry`) e são decisão documentada do serviço.

## O que o código faz certo e o modelo não precisa provar

- **Fixação de sessão.** Todo login cria um token novo com `generateToken`;
  nenhum caminho adota um token escolhido pelo cliente.
- **Mudança de papel.** Nenhum caminho muda o `role` de um usuário
  (`userUpdate` não tem o campo). `validateSession` e `validateApiKey` leem o
  papel a cada pedido, então a sessão acompanharia a mudança.
- **Corrida no uso do convite.** `invite.redeem` confere e grava numa
  transação. Seis usos simultâneos de um convite com `maxUses: 1` deram um
  aceito e cinco `exhausted`. O modelo trata cada ação como um passo só.

## Observações fora das regras

Achadas ao ler o código para escrever o modelo. Não têm contraexemplo porque o
modelo não tem a variável.

- Sessão não tem vida máxima: usada a cada 15 dias, é renovada para sempre
  (`session.service.ts:137`). Chave de API não tem prazo nenhum.
- Entrar de novo num navegador que já tem sessão deixa a sessão anterior
  viva no banco até expirar.
- `user.delete` falha com erro de chave estrangeira para quem criou ou usou
  um convite (`prisma/schema.prisma:173` e `:189`, sem `onDelete`).
- Uma chave `BOT` autentica com o papel inteiro do dono.

## Sincronia com o código

Cada ação dos dois modelos tem uma âncora `@model <Módulo>.<Ação>` no código
que a implementa, e os conjuntos `Roles` e `Kinds` de `InviteLifecycle` são
comparados com os enums `Role` e `InviteKind` do Prisma (`\* @enum`).
`pnpm run check:models`, parte do `pnpm run lint`, falha quando uma ação fica
sem âncora, uma âncora aponta para uma ação que não existe ou um enum muda.
As ações do ambiente (`Wait`, `InviteExpires`, `SignUpElsewhere`, `Revoked`)
levam `\* @env` e não têm âncora. Veja "Models" em `AGENTS.md`.

O script não roda o TLC e não prova que o comportamento é o mesmo: acusa
quando um lado muda de nome e o outro fica para trás.

## Teste de caminhos

`test/model-paths-auth.spec.ts` e `test/model-paths-invite.spec.ts` percorrem
os caminhos dos modelos chamando os serviços de verdade. Depois de cada passo
o teste lê o banco, traduz para o estado do modelo e compara com o que o
modelo previu. Em cada estado ele também tenta as ações que o modelo não
habilita e espera que o código recuse sem mudar nada. O teste falha se o
código aceita o que o modelo recusa, recusa o que o modelo aceita ou chega a
outro estado.

| Peça                  | Onde                                  | O que faz                                                    |
| :-------------------- | :------------------------------------ | :----------------------------------------------------------- |
| Caminhos              | `test/fixtures/models/<Modelo>.json`  | Estados, passos habilitados em cada estado e caminhos que juntos dão todos os passos do modelo. |
| Função de abstração   | `state()` em `test/models/*-lifecycle.ts` | Lê o banco e devolve o estado do modelo.                 |
| Tabela de ações       | `actions` no mesmo arquivo            | Para cada ação do modelo, a operação de `db.auth` (ou do serviço dono da ação) que a executa. |
| Relógio               | `test/models/clock.ts`                | Troca o `Date` global; `Wait` avança 16 dias e `InviteExpires` 8. |
| Percurso              | `test/models/replay.ts`               | Anda o caminho, compara os estados e tenta os passos recusados. |

A abstração e a tabela ficam em `test/models/`, não ao lado do `.tla`, porque
são código de teste que importa `@/db`.

O percurso da conta entra centenas de vezes, e cada login confere um hash
Argon2 lento de propósito. A tabela troca o hash guardado por um de custo
baixo da mesma senha, depois de conferir que o hash que o código gravou é
mesmo dessa senha (`cheapenHash`). O custo vem do próprio hash, então a senha
certa continua entrando e as outras continuam recusadas.

### De onde vêm os caminhos

`pnpm run models:traces` (`scripts/model-traces.ts`) roda o TLC uma vez por
modelo e grava os arquivos de `test/fixtures/models/`, que ficam no
repositório: o teste e o lint não precisam de Java. O `check:models` compara
o hash do `.tla` com o que o arquivo guarda e falha quando o modelo mudou e os
caminhos não foram gerados de novo.

Os caminhos são uma cobertura de todos os passos, não um sorteio
(`-simulate`): os modelos são pequenos, a cobertura é completa e o mesmo
modelo gera sempre o mesmo arquivo. O TLC nomeia um passo só pela ação, então
o script acrescenta uma variável que guarda a ação e os argumentos de cada
passo e lê o grafo que o TLC despeja.

As variáveis marcadas com `\* @ghost` (`old`, `issuer`, `keyOld`, `creator`,
`slip`) existem para as regras e não estão no banco. O script as tira dos
estados, e falha se uma delas mudar o que uma ação faz com as outras.

### O que o teste não vê

- As actions do Astro e os endpoints REST não podem ser importados num teste
  `unit`. Cada um chama uma operação de `db.auth`, e a tabela chama a mesma
  operação, com o ator que o middleware montaria. O teste não vê o que o
  handler faz fora dela: qual operação ele escolhe, de onde tira o token e o
  que faz com o cookie. Um handler que volte a chamar `db.session` ou
  `db.apiKey` direto também escapa.
- O cadastro pelo check-in (`src/actions/check-in.ts`) cria a conta e abre a
  sessão sem passar por `db.auth`; não está no modelo.
- Onde o modelo tem um limite que o código não tem (um convite, uma chave,
  uma conta por pessoa), o passo desabilitado não é tentado. A tabela diz
  quais em `whenDisabled`.
- Os passos recusados de um estado são tentados uma vez, onde o estado
  aparece primeiro. Uma recusa que dependa de algo que a função de abstração
  não mostra não é tentada de novo. Foi assim que a sessão expirada passou
  despercebida enquanto o modelo a tratava como "sem sessão"; hoje ela é um
  estado.
- Os cookies e os middlewares.

## Rodar

```sh
dev/models/auth-lifecycle/statechart [pasta-de-saida]
```

A saída padrão é `tmp/statechart/auth-lifecycle/`, com uma pasta por visão
(`sessoes`, `chaves`, `convite`, `pessoas`), cada uma com `chart.mmd` e
`report.md`. O comando termina com 1 porque há regras quebradas.

O TLC vem do `mise` na primeira execução. Sem o `mise`, aponte para um
`tla2tools.jar` (v1.7.4) e um Java 11 ou mais novo:

```sh
TLA2TOOLS=~/.local/share/tla/tla2tools.jar JAVA=/usr/bin/java dev/models/auth-lifecycle/statechart
```

## Arquivos

| Arquivo               | Conteúdo                                                          |
| :-------------------- | :---------------------------------------------------------------- |
| `AuthLifecycle.tla`   | O modelo das credenciais: variáveis, ações e regras.              |
| `InviteLifecycle.tla` | O modelo do convite.                                              |
| `*Lifecycle.cfg`      | A configuração do TLC com todas as regras do modelo.              |
| `common.mjs`          | Rótulos em português dos estados e das ações, comuns às visões.   |
| `view-sessoes.*`      | Visão das sessões da conta, com as regras que o diagrama mostra.  |
| `view-chaves.*`       | Visão da chave de API.                                            |
| `view-convite.*`      | Visão da validade do convite.                                     |
| `view-pessoas.*`      | Visão de quem usou o convite.                                     |
| `statechart`          | Roda as quatro visões.                                            |

## Visões

Estado em vermelho quebra uma regra; a legenda diz qual.

### Conta: sessões

```mermaid
---
title: "Conta: sessões"
---
stateDiagram-v2
  state "Legend" as legend {
    lg0: normal
    lg1: apagada
  }
  class lg0 blue
  class lg1 tan
  s0: Sem sessão
  s1: Uma sessão
  s2: Conta apagada
  s3: Duas sessões
  [*] --> s0
  s0 --> s1: o dono entra pelo formulário
  s0 --> s2: a conta é apagada
  s1 --> s0: o dono troca a senha pela API or um admin encerra as sessões or o dono sai neste navegador or o dono sai de todos os navegadores or a senha é redefinida pelo manage or um admin redefine a senha or passam 16 dias sem uso
  s1 --> s2: a conta é apagada
  s1 --> s3: o dono entra pelo formulário
  s3 --> s0: o dono troca a senha pela API or um admin encerra as sessões or o dono sai de todos os navegadores or a senha é redefinida pelo manage or um admin redefine a senha or passam 16 dias sem uso
  s3 --> s1: o dono troca a senha no perfil or o dono sai neste navegador or passam 16 dias sem uso
  s3 --> s2: a conta é apagada
  class s0 blue
  class s1 blue
  class s2 tan
  class s3 blue
```

O diagrama esconde os passos da chave de API, que não mudam as sessões.

### Conta: chave de API

```mermaid
---
title: "Conta: chave de API"
---
stateDiagram-v2
  state "Legend" as legend {
    lg0: normal
    lg1: antiga
    lg2: apagada
    lg3: Breaks PasswordChangeEndsOldKeys
    lg4: Path to the PasswordChangeEndsOldKeys bug
  }
  class lg0 blue
  class lg1 orange
  class lg2 tan
  class lg3 breaks
  class lg4 bugPath
  s0: Sem chave
  s1: Chave do login pela API
  s2: Conta apagada
  s3: Chave criada pelo dono
  s4: Chave do login pela API, de antes da senha nova
  s5: Chave criada pelo dono, de antes da senha nova
  [*] --> s0
  s0 --> s1: o dono entra pela API
  s0 --> s2: a conta é apagada
  s1 --> s0: um admin revoga todas as chaves or o dono sai pelo CLI or a chave é revogada or o dono revoga todas as chaves
  s1 --> s2: a conta é apagada
  s1 --> s4: o dono troca a senha pela API or a senha é redefinida pelo manage or um admin redefine a senha or o dono troca a senha no perfil
  s0 --> s3: o dono cria uma chave
  s3 --> s0: um admin revoga todas as chaves or o dono sai pelo CLI or o dono revoga todas as chaves or a chave é revogada
  s3 --> s2: a conta é apagada
  s3 --> s5: o dono troca a senha no perfil or o dono troca a senha pela API or a senha é redefinida pelo manage or um admin redefine a senha
  s4 --> s0: um admin revoga todas as chaves or o dono sai pelo CLI or a chave é revogada or o dono revoga todas as chaves
  s4 --> s2: a conta é apagada
  s5 --> s0: um admin revoga todas as chaves or o dono sai pelo CLI or o dono revoga todas as chaves or a chave é revogada
  s5 --> s2: a conta é apagada
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  class s0 blue
  class s0 bugPath
  class s1 blue
  class s1 bugPath
  class s2 tan
  class s3 blue
  class s4 orange
  class s4 breaks
  class s4 bugPath
  class s5 orange
  class s5 breaks
```

### Convite: validade

```mermaid
---
title: "Convite: validade"
---
stateDiagram-v2
  state "Legend" as legend {
    lg0: Breaks PersonalInviteIsSingleUse
    lg1: Path to the PersonalInviteIsSingleUse bug
  }
  class lg0 breaks
  class lg1 bugPath
  s0: Sem convite
  s1: Válido
  s2: Pessoal sem limite
  s3: Esgotado
  s4: Expirado
  s5: Revogado
  s6: Pessoal sem limite, expirado
  [*] --> s0
  s0 --> s1: um admin ou professor cria o convite
  s1 --> s2: o criador muda o limite de usos
  s1 --> s3: alguém cria a conta pelo link or o criador muda o limite de usos or um aluno entra na turma pelo link
  s1 --> s4: o prazo vence
  s1 --> s5: o criador revoga o convite
  s2 --> s1: o criador muda o limite de usos
  s2 --> s5: o criador revoga o convite
  s2 --> s6: o prazo vence
  s3 --> s2: o criador muda o limite de usos
  s3 --> s4: o prazo vence
  s3 --> s5: o criador revoga o convite
  s4 --> s1: o criador estende o prazo
  s4 --> s5: o criador revoga o convite
  s4 --> s6: o criador muda o limite de usos
  s3 --> s1: o criador muda o limite de usos
  s2 --> s3: o criador muda o limite de usos
  s6 --> s2: o criador estende o prazo
  s6 --> s4: o criador muda o limite de usos
  s6 --> s5: o criador revoga o convite
  s4 --> s3: o criador estende o prazo
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  class s0 bugPath
  class s1 bugPath
  class s2 breaks
  class s2 bugPath
  class s6 breaks
```

O diagrama esconde as contas criadas fora do convite.

### Convite: quem usou

```mermaid
---
title: "Convite: quem usou"
---
stateDiagram-v2
  state "Legend" as legend {
    lg0: Breaks PersonalInviteOnlyForInvitee
    lg1: Path to the PersonalInviteOnlyForInvitee bug
  }
  class lg0 breaks
  class lg1 bugPath
  s0: Sem convite
  s1: Convite pessoal, ninguém usou
  s2: Convite de turma, ninguém usou
  s3: Convite pessoal, usado pelo convidado
  s4: Convite de turma, usado pelo convidado
  s5: Convite de turma, usado por um estranho
  s6: Convite revogado
  s7: Convite pessoal, usado por um estranho
  s8: Convite de turma, usado pelo convidado e por um estranho
  [*] --> s0
  s0 --> s1: um admin ou professor cria o convite
  s0 --> s2: um admin ou professor cria o convite
  s1 --> s3: o convidado usa o link
  s1 --> s6: o criador revoga o convite
  s1 --> s7: um estranho usa o link
  s2 --> s4: o convidado usa o link
  s2 --> s5: um estranho usa o link
  s2 --> s6: o criador revoga o convite
  s3 --> s6: o criador revoga o convite
  s4 --> s8: um estranho usa o link
  s4 --> s6: o criador revoga o convite
  s5 --> s8: o convidado usa o link
  s5 --> s6: o criador revoga o convite
  s7 --> s6: o criador revoga o convite
  s8 --> s6: o criador revoga o convite
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  class s0 bugPath
  class s1 bugPath
  class s7 breaks
  class s7 bugPath
```

O diagrama esconde o prazo, o limite de usos e as contas criadas fora do
convite.

## O que os modelos deixam de fora

- Mais de uma conta, mais de uma chave por conta, mais de dois navegadores.
  Por isso não aparecem: a chave que cria outra chave, o login que deixa uma
  segunda chave, a sessão anterior que fica viva quando o mesmo navegador
  entra de novo.
- `admin.resetPassword` sobre a conta do próprio admin, que abre uma sessão
  nova como a troca de senha faz.
- O tipo da chave (`CLI` ou `BOT`) e o `lastUsedAt`.
- Cookies, CSRF e o conflito entre cookie e Bearer
  (`credentialConflictMiddleware`).
- A força da senha.
- Mais de um convite, o curso do convite e a matrícula que ele cria. No
  modelo o convite de aluno tem curso e os outros não.
- A sessão que `auth.acceptInvite` abre no fim.
- A troca de email da conta depois de criada.
- O check-in que cria conta de aluno sem convite (`src/actions/check-in.ts`).

Ao mudar uma dessas regras no código, atualize a ação correspondente no
modelo e rode de novo.
