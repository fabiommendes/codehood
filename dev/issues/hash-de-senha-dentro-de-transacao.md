---
type: issue
status: done
tags: [db, services, auth, tests]
relatedTo: [io-de-disco-dentro-de-transacao]
kind: defect
priority: low
created: 2026-12-02
creator: claude
---

# Hash de senha dentro de transação

O adaptador `@prisma/adapter-better-sqlite3` tem uma conexão só por processo
e serializa as transações interativas com um mutex em JS. O `maxWait` do
Prisma (2 s por padrão, sem ajuste no projeto) conta o tempo na fila desse
mutex: quem espera mais que isso falha com `Transaction API error: Unable to
start a transaction in the given time.`

O Argon2id (19 MiB, `timeCost` 2) leva ~15 ms com a máquina ociosa. Feito
dentro da transação, ele segura o mutex esse tempo todo.

## O que já foi corrigido

`user.create` passou a `transaction: false` (2026-12-02): o hash e a checagem
de força rodam fora da transação, e a escrita é um `INSERT` só.

Era a causa da falha intermitente de `test/instructor-statistics.spec.ts`:
`makeWorld` chama `enroll` 14 vezes num `Promise.all`, e cada `user.create`
segurava o mutex durante o hash. Medido com a máquina ociosa, a última
transação da rajada esperava ~205 ms na fila. Com a CPU disputada (worker
preso a um núcleo com 8 processos ocupados, `taskset -c 0`) a fila passou de
2 s e a falha se reproduziu igual à da suíte completa.

## O que falta

Ainda fazem o hash (e, para quem não é SYSTEM, a checagem no `wildleek`)
dentro de uma transação:

- `auth.acceptInvite`: abre a transação e chama `users.create` com `tx`.
- `user.updatePassword`, `user.changePassword` e `user.resetPassword`, via
  `writePassword`; `changePassword` também roda `verifyPassword` dentro dela.

Em produção, cada um desses segura todas as escritas da instância pelo tempo
de um Argon2. Para tirar o hash de lá, a operação precisa receber o hash
pronto ou calculá-lo antes de abrir a transação. Isso muda a assinatura das
operações e de `db.auth`, por isso ficou para depois.

## Como ficou (2026-12-02)

- `user.updatePassword`, `changePassword` e `resetPassword` têm
  `transaction: false`: verificam a senha atual, checam a força e fazem o
  hash antes, e só a gravação e a revogação das sessões rodam numa transação
  (`ownTransaction` em `src/db/define-service.ts`, que usa a do chamador
  quando há uma).
- `user.create` virou `prepare` (checagens e hash, sem escrita) mais
  `insert` (`@internal`, um `INSERT`). `auth.acceptInvite` chama `prepare`
  antes de abrir a transação e `insert` dentro dela. `user.upsert` também
  deixou de abrir transação em volta do hash.
- `auth.changePassword`, `apiChangePassword` e `resetPassword` não abrem uma
  transação em volta de tudo. A sessão nova da troca de senha abre depois
  que a senha e a revogação gravaram; uma falha entre as duas deixa o
  navegador deslogado, nunca uma sessão antiga viva.

## Falha relacionada, sem confirmação

Num outro dia, o teste da linha ~582 ("the statistics equal the old home for
every instructor of the seed") falhou com `NotFound`. Os bancos de teste
**não** são compartilhados entre sessões: `TEST_DB_DIR` usa o hash de
`test/.tmp/<porta>`, e `test/run.ts` trava a porta, então duas execuções
simultâneas usam diretórios diferentes. Esse teste lê todo instrutor que tem
curso no banco do worker, inclusive os criados por specs que rodaram antes no
mesmo worker. A hipótese mais provável é um dado deixado por uma spec
anterior, dependente da ordem. Restringir o teste aos instrutores do seed
(por username) eliminaria essa dependência.

## Critérios de aceitação

- [x] Nenhuma operação calcula ou verifica hash de senha com uma transação
      aberta.
- [x] O teste da linha ~582 só lê os instrutores do seed.
