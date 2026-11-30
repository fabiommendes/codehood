---
type: issue
status: backlog
tags: [cli, push, resources]
kind: bug
priority: low
created: 2026-11-30
creator: claude
relatedTo: [links-de-recurso-para-questao-barrados-para-alunos]
---

# Sobras da reescrita de links em recursos Markdown

Achados na revisão de `links-relativos-em-recursos-markdown` (fechada em
2026-11-30, commit 9ff225b5). O aluno sem acesso à página da questão segue em
`links-de-recurso-para-questao-barrados-para-alunos`.

1. **Comentário HTML.** O critério "comentários HTML não são reescritos" não
   foi atendido: só cercas e spans de código são mascarados
   (`cli/codehood/push/links.py`, `_link_targets`/`_code_mask`). Uma nota com
   `<!-- [old](../../questions/gone.md) -->` aborta o push inteiro; se a questão
   existe, o link no comentário é reescrito. O renderizador usa `html: false`,
   o que reduz o impacto. Falta teste.
2. **Mensagem errada.** `[q](questions/nada.md)` (relativo à raiz) numa nota em
   `resources/a/` dá "which is not a resource" em vez de "not a question"
   (`links.py`, ~287-291). O push é recusado corretamente.
3. **Outras árvores.** Links para `../../repositories/lab1` ou
   `../../exams/p1.md` continuam como caminho local, sem diagnóstico.
4. **Mudança de comportamento.** Qualquer link de um recurso `.md` (inclusive o
   README do curso) que caia em `questions/` sem ser questão publicada agora
   derruba o push, por exemplo `[questões](questions/)`. Repositórios que
   pushavam antes podem passar a falhar.
