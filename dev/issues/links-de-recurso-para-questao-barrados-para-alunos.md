---
type: issue
status: todo
tags: [questions, resources, permissions]
relatedTo: [links-relativos-em-recursos-markdown]
kind: bug
priority: medium
created: 2026-11-24
creator: claude
---

# Links de uma nota para questões levam o aluno a uma página proibida

Desde a correção de `links-relativos-em-recursos-markdown`, o push reescreve
um link de um recurso Markdown para uma questão do curso como
`/<disciplina>/<instrutor>_<edição>/questions/<slug>`. Essa é a única página
publicada de uma questão, mas `src/pages/[discipline]/[course]/questions/[slug].astro`
chama `loadCourse(..., { manage: true })`: só quem tem `enrollment.manage`
abre. Um aluno que segue o link de uma nota recebe a página de acesso negado.

O link funciona para o instrutor e não é mais um caminho local quebrado, mas o
caso da issue original (alunos seguindo os exercícios de uma nota) continua
sem destino útil.

## Decisão pendente

- Abrir uma visão de aluno da questão (enunciado sem gabarito, `publicForm`),
  talvez só para questões `PUBLISHED`, e reescrever os links para ela; ou
- manter as questões fechadas e fazer o push recusar (ou avisar sobre) links
  de recursos para questões.
