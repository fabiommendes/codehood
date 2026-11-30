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

1. Modelo `dev/models/auth-lifecycle/` com as regras acima, rodando no TLC e
   com os diagramas da skill `statechart`.
2. Âncoras e `scripts/check-models.ts`, cobrindo também o
   `exam-lifecycle`.
3. Teste de caminhos para a autenticação.
4. Drift de propósito, para provar que 2 e 3 pegam.
5. A refatoração da autenticação, com o teste de caminhos como rede.
6. Teste de caminhos para o `exam-lifecycle`, que precisa do relógio.
