---
type: issue
status: backlog
tags: [csp, security, astro, shiki]
kind: task
priority: low
created: 2026-12-07
creator: claude
---

# Investigar se o Shiki quebra com o CSP atual

## Problema

Ao iniciar o servidor de desenvolvimento (e no build), o Astro escreve:

```
[config] Shiki syntax highlighting uses inline styles that are not compatible
with Content Security Policy (CSP). Consider using Prism syntax highlighting
instead, or disable CSP if Shiki is required.
```

O aviso vem de `warnIfCspWithShiki`
(`node_modules/astro/dist/core/messages/runtime.js`, chamado em
`core/dev/restart.js` e `core/build/index.js`). A regra dele é só "CSP ligado
e `markdown.syntaxHighlight` é shiki". Ele não olha o `style-src` da
configuração. O `astro.config.mjs` não define `markdown.syntaxHighlight`,
então vale o padrão do Astro (shiki), e o aviso aparece sempre.

Não se sabe se há um problema real por trás do aviso:

- `security.csp.styleDirective` já tem `'self'` e `'unsafe-inline'`
  (`astro.config.mjs`; ADR 0024), o que permitiria os atributos `style` que o
  Shiki gera.
- Pela especificação do CSP, `'unsafe-inline'` é ignorado quando a mesma
  diretiva tem um hash ou nonce. Se o Astro puser hashes dos `<style>` das
  páginas no `style-src`, os atributos `style` do Shiki passam a ser
  bloqueados, e o `'unsafe-inline'` da configuração não vale nada.
- Não está claro se alguma página passa pelo Shiki do pipeline de Markdown do
  Astro. O Markdown das questões é renderizado pelo `markdown-it` do mdq, e o
  editor dos runners usa `shiki/core` no navegador (`optimizeDeps` em
  `astro.config.mjs`), que não é o caso que o aviso cobre.

## Proposta

Investigar, sem mudar nada antes de ter a resposta:

1. Ver o cabeçalho `Content-Security-Policy` de uma página com código
   destacado (enunciado de questão `code`, editor do runner, página de
   material com bloco de código), no dev e no build de produção: o
   `style-src` tem hashes?
2. Procurar no console do navegador violações de CSP (`style-src` ou
   `style-src-attr`) nessas páginas.
3. Descobrir se alguma rota usa o Shiki do Astro (arquivos `.md`/`.mdx` em
   `src/pages`, `<Code />`, `<Markdown />`).

Saídas possíveis:

- Nenhuma rota usa o Shiki do Astro: `markdown: { syntaxHighlight: false }`
  no `astro.config.mjs` (ou `'prism'`), o que cala o aviso sem mudar páginas.
- O Shiki é usado e funciona: registrar no ADR 0024 por que o aviso é falso
  positivo, e calar o aviso como no item anterior, se der.
- O Shiki é usado e quebra: decidir entre o tema por classes do Shiki
  (`transformers` com classes CSS em vez de `style`), `'unsafe-hashes'` com
  `kind: "attribute"` no `styleDirective`, ou Prism.

## Critérios de aceitação

- A issue registra o `style-src` efetivo no dev e em produção e se houve
  violação de CSP nas páginas com código destacado.
- O servidor de desenvolvimento inicia sem o aviso, ou o motivo de mantê-lo
  está escrito no ADR 0024.
