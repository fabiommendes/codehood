---
type: issue
status: backlog
tags: [auth, api-keys, security]
kind: bug
priority: high
created: 2026-12-01
creator: claude
relatedTo: [modelo-e-codigo-em-sincronia, chaves-de-api-com-escopo]
---

# Chaves de API nunca são revogadas sem ação explícita

## Problema

O modelo `dev/models/auth-lifecycle/AuthLifecycle.tla` quebra a regra
`PasswordChangeEndsOldKeys` (lacuna 1 de `modelo-e-codigo-em-sincronia.md`).
Nenhuma operação revoga as chaves de uma conta: nem trocar a senha, nem o
admin redefinir, nem "sair de todos os navegadores", nem o logout forçado.
Uma chave só morre quando alguém a revoga na mão ou quando a conta é apagada.

O caminho de ataque:

1. Alguém segura uma sessão do professor por um instante (computador do
   laboratório aberto, cookie vazado).
2. Cria uma chave em `/profile`. `auth.createApiKey` não pede a senha.
3. O professor percebe e troca a senha. As sessões caem, a chave não.
4. A chave continua valendo, sem prazo, até alguém olhar a lista em
   `/profile` e revogá-la.

## Decisão já tomada

**Trocar a senha não revoga as chaves.** O motivo mais comum para trocar a
senha é tê-la esquecido, e derrubar o runner de correção e o CLI nesse caso
é uma pane criada pelo próprio sistema. A regra `PasswordChangeEndsOldKeys`
continua quebrando no modelo e deve ser trocada por uma regra que reflita a
decisão (ver "Regra nova").

## O que falta decidir

O problema real não é a troca de senha, é que uma sessão roubada vira acesso
permanente. Opções, que se somam:

1. **Pedir a senha para criar uma chave.** Quem só tem o cookie não emite
   chave. Custo: um campo a mais no formulário de `/profile`. É a que fecha o
   passo 2 do ataque.
2. **"Revogar todas as chaves"** como operação explícita, em `/profile` e no
   admin. A refatoração da autenticação (lacuna 6) já cria essa operação; aqui
   falta oferecê-la junto da troca de senha ("Trocar a senha. [ ] Revogar
   também as chaves de API").
3. **Prazo nas chaves.** `ApiKey.expiresAt` opcional, com padrão (90 dias?)
   para chaves `CLI` e sem prazo para `BOT`. Combina com
   `dev/rfc/chaves-de-api-com-escopo.md`.
4. **Avisar** o dono quando uma chave é criada (depende do envio de email,
   `dev/rfc/envio-de-email.md`), ou ao menos mostrar em `/profile` a data de
   criação, o último uso e de onde veio.
5. **Logout forçado do admin revoga as chaves também**, já que é a
   ferramenta de resposta a incidente. Hoje ele só apaga as sessões.

Sugestão: 1 e 5 agora, 2 junto com a refatoração, 3 com o RFC de escopo.

## Regra nova no modelo

Trocar `PasswordChangeEndsOldKeys` por regras que digam o que se quer:

- `OnlySomeoneWithThePasswordIssuesKeys`: toda chave viva foi emitida por
  quem provou saber a senha (com a opção 1).
- `ForceLogoutEndsEverything`: depois do logout forçado não há sessão nem
  chave (com a opção 5).

## Critério de pronto

- O modelo tem as regras novas e o TLC as prova.
- O teste de caminhos cobre criar chave sem a senha (recusado) e o logout
  forçado com chave viva.
- `dev/models/auth-lifecycle/README.md` e a tabela de lacunas da issue
  `modelo-e-codigo-em-sincronia.md` atualizados.
