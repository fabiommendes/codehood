---
type: issue
status: backlog
tags: [deploy, ops]
kind: task
priority: low
created: 2026-11-30
creator: claude
relatedTo: [validar-json-do-banco-antes-do-deploy]
---

# Pendências de operação herdadas do deploy da 0.3

O handoff `pos-deploy-0.3` foi apagado em 2026-11-30 (obsoleto: o repositório
está na v0.7.x). Estes itens não estavam em nenhuma outra issue. Os dois
primeiros provavelmente já foram superados pelos releases seguintes; confirmar
e fechar.

- Confirmar que as páginas do instrutor carregam em produção.
- O primeiro `ch push` do curso `paradigmas` depois do `+from-0.2` termina sem
  409.
- Enviar o commit local `5d9be2f` do repositório `deploy/` (inventário com o IP
  da VPS), se ainda não foi: `git -C deploy push`.

## Notas de operação (copiadas do handoff)

- `pnpm test`, `pnpm run typecheck` e tudo que passa pelo CLI do `tsx`
  falham dentro do sandbox do Bash (o `tsx` abre um socket Unix). Rode fora
  do sandbox ou com `node --import tsx`.
- Não pule o `astro-check`: ele pega erros de tipo nas páginas `.astro` que o
  `tsc` não vê. `biome check --write` com um caminho que contém `[...]` não
  formatou os arquivos; passe o diretório entre aspas e rode `biome ci .`
  antes de commitar.
- Cada `pnpm run release` leva uns 7 minutos. Rode `pnpm run lint` antes.
- Para reproduzir um bug de produção: copie um snapshot de
  `deploy/backups/codehood/pre-deploy/`, rode `prisma migrate deploy` nele,
  faça o build em `test/.tmp/<dir>/dist` e suba com `ENVIRONMENT=prod` numa
  porta livre. Crie a sessão com `db.session.create`. Apague as cópias do
  banco ao terminar: elas têm dados de alunos.
- O servidor não guarda log de acesso (o Caddy não registra). Para achar a URL
  de um 500, hoje só há o stack trace no `journalctl -u codehood`.
