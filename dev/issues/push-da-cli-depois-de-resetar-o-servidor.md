---
type: issue
status: backlog
tags: [cli, push]
kind: bug
priority: medium
created: 2026-11-30
creator: claude
---

# Push da CLI depois de resetar o servidor não recria nada

Achado na revisão de `base-do-push-compartilhada-entre-servidores` (fechada em
2026-11-30; a base agora é separada por servidor e curso, commit dfd158a2).

Com a base certa do servidor de desenvolvimento, um `pnpm run db:reset` deixa
`local == base` e `remote is None` para cada entidade. `three_way`
(`cli/codehood/push/plan.py`, ~1113-1115) devolve `Pull(kind, key, "delete")`:
nada é recriado, o `Pull` não carrega `BaseUpdate` (a base nunca se corrige
sozinha) e `--ours` não alcança `Pull` (`push/ours.py` não trata esse tipo).

Reprodução: `codehood -c codehood-dev.toml push`, `pnpm run db:reset`, o mesmo
push de novo. Só o curso é reescrito; cada recurso, questão, exame e evento sai
como "removed from the server; not applied here" em todo push seguinte, até
alguém apagar a pasta da base à mão. Não reproduzido ponta a ponta; lido no
código.

Sugestão: tratar a base como ausente quando o curso não existe no servidor
(`remote.course_exists` falso).

## Observação

A pasta da base usa só host e porta (`cli/codehood/push/base.py`, ~92-104):
`http://host` e `https://host`, ou `https://host/a` e `https://host/b`, com o
mesmo curso dividem a pasta. A identidade gravada não bate, o arquivo vira
ausente com aviso e é sobrescrito, então os dois destinos ficam se apagando a
base a cada troca. Cai no plano sem base, que é seguro.
