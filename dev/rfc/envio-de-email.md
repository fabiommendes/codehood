---
type: rfc
status: draft
tags: [email, auth, invites, ops]
relatedTo: [modelo-e-codigo-em-sincronia, chaves-de-api-nunca-revogadas]
created: 2026-12-01
creator: claude
---

# Envio de email

Rascunho para começar a discussão. Nada aqui está decidido.

## Problema

O Codehood não envia email. Hoje isso pesa em três lugares:

1. **Convite pessoal sem verificação** (lacuna 5 de
   `modelo-e-codigo-em-sincronia.md`, regra `PersonalInviteOnlyForInvitee`).
   O convite guarda o email do convidado, mas `auth.acceptInvite` compara com
   o email que a pessoa digita no formulário (`src/actions/auth.ts:85`,
   `invite.service.ts:354`). Quem tiver o link de um convite de professor
   digita o email certo e vira professor; o convidado de verdade fica sem
   convite. O link é o único segredo, e ele passa por WhatsApp, Moodle,
   planilhas.
2. **Esqueci a senha.** Não existe. A pessoa pede ao admin, que roda
   `manage reset-password` ou usa o painel e passa a senha nova por fora.
3. **Avisos de segurança.** "Uma chave de API foi criada na sua conta",
   "sua senha foi trocada" (`chaves-de-api-nunca-revogadas.md`).

Outros usos possíveis, fora do escopo inicial: aviso de nota liberada, prazo
chegando, resumo semanal.

## O que o email precisa provar

Para os três casos acima o email só precisa provar uma coisa: **quem abriu a
conta controla aquele endereço**. O convite passaria a ser enviado pelo
próprio Codehood, e o link só existiria na caixa do convidado. Ou o link
continua circulando à vontade, mas aceitar exige um código enviado ao email
do convite.

## Opções

### A. SMTP genérico (nodemailer)

O Codehood fala SMTP com um servidor configurado em `codehood.config`
(host, porta, usuário, senha, remetente). Serve para o SMTP da
universidade, um relay do Google Workspace ou qualquer provedor da opção B
(todos aceitam SMTP).

- Prós: sem SDK nem fornecedor no código; quem instala escolhe; o SMTP
  institucional costuma ser de graça e ter boa entrega para endereços da
  própria universidade.
- Contras: SMTP é lento e frágil para enviar dentro do pedido (precisa de
  fila); sem webhooks de entrega ou de bounce; o SMTP da universidade pode
  ter limite baixo por hora ou exigir liberação do IP.

### B. API de um provedor transacional (SES, Postmark, Resend, Mailgun)

- Prós: entrega e reputação cuidadas; webhooks de bounce e reclamação;
  painel para ver o que foi enviado.
- Contras: conta, domínio com SPF/DKIM/DMARC configurados, custo (pequeno no
  volume de uma turma), um fornecedor a mais com os emails dos alunos (LGPD:
  precisa constar como operador).

Como todos eles aceitam SMTP, A já cobre B sem código a mais. Uma integração
por API só vale se quisermos os webhooks.

### C. Não enviar email: provar a identidade de outro jeito

- **Login institucional** (Google Workspace da universidade, SSO via
  OIDC). O convite pessoal fica preso ao email, e aceitar exige entrar com
  aquela conta. Resolve o convite e o "esqueci a senha" de uma vez, sem
  servidor de email. Exige que a instituição tenha um provedor OIDC e que o
  admin o configure.
- **GitHub**: os alunos já informam o `githubId`. O GitHub expõe os emails
  verificados da conta. Serve para alunos, não necessariamente para
  professores.
- **Código entregue em mãos**: o convite pessoal ganha um código curto que o
  admin passa por outro canal. Só muda o problema de lugar.

### D. Nada por enquanto, só mitigar

Convite pessoal com prazo curto (24 h) e o admin vê quem aceitou. Barato,
não resolve.

## Peças comuns a A e B

- `src/mail/` com uma interface `send({ to, template, data })` e um driver
  de log para dev e testes (grava em `tmp/mail/`, como o Mailpit faria).
- Fila: o envio não pode ficar dentro da transação nem do pedido. Uma tabela
  `OutboundEmail` processada pelo mesmo mecanismo da fila de correção
  (`dev/rfc/fila-de-correcao-externa.md`), com tentativas e backoff.
- Templates em i18n (`m.*`), texto puro mais HTML simples.
- Tokens de verificação com hash no banco (como `Session` e `ApiKey`), prazo
  curto e uso único.
- Limite de taxa por destinatário e por usuário.
- Configuração opcional: sem SMTP configurado, o Codehood funciona como
  hoje, e as telas que dependem de email avisam o admin.

## Perguntas para discutir

1. A universidade tem um SMTP que possamos usar, ou um Google Workspace com
   OIDC? Isso decide entre A e C.
2. O convite deve ser enviado pelo Codehood (o link nunca sai da caixa do
   convidado) ou continuar sendo copiado pelo professor, com verificação por
   código no aceite?
3. "Esqueci a senha" por email entra no escopo inicial?
4. Instâncias sem email configurado continuam aceitando convite pessoal sem
   verificação, ou o convite pessoal passa a exigir email?
