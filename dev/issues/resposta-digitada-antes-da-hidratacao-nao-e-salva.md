---
type: issue
status: review
tags: [exam, student, hydration]
kind: bug
priority: low
created: 2026-11-10
creator: claude
---

# Resposta digitada antes da hidratação não é salva

Na página da prova, o texto que o aluno digita antes de a ilha hidratar fica na
caixa, mas não é enviado ao servidor até a próxima tecla. O texto não se perde
na hidratação: só o salvamento automático deixa de vê-lo.

## Passos para reproduzir

1. Abrir uma prova em andamento com uma questão dissertativa, segurando os
   arquivos `/_astro/*.js` (em teste, `page.route` com uma promessa pendente).
2. Digitar na caixa de resposta.
3. Liberar os arquivos e esperar a hidratação (nenhum `astro-island[ssr]`).
4. Esperar sem tocar na página.

## Esperado

A resposta é salva depois da hidratação, como qualquer outra edição.

## Obtido

Em 2026-11-10, depois de 8 s parado, o servidor não tinha resposta alguma. Uma
tecla a mais salvou o texto inteiro, incluindo o trecho digitado antes.

## Quando acontece

A janela vai da chegada do HTML à hidratação. Em rede local são dezenas de
milissegundos, menos do que alguém leva para focar a caixa. Ela cresce em rede
lenta ou aparelho fraco, porque a página carrega perto de 1 MB de JavaScript
antes de hidratar. Não foi medida com rede limitada.

O caso com dano é o aluno que digita tudo nessa janela e não volta à questão.

## A verificar

O que a entrega da prova faz com esse texto: se lê o valor da caixa ou só o que
o salvamento automático registrou.

## Correção sugerida

Ao hidratar, comparar o valor de cada caixa com a resposta que veio do
servidor e agendar o envio quando forem diferentes. Vale também para as
respostas de código.

## Testes

Os testes que digitam logo após `page.goto` caíam nessa janela. Eles agora
abrem a página com `gotoHydrated` (`test/stories/helpers.ts`), o que esconde o
defeito. O teste de regressão precisa segurar os scripts, como nos passos acima.

## Implementação

O que a entrega faz com o texto: nada. `submit` em `ExamAttempt.tsx` chama
`flush`, que só envia o que está em `pending`, e o servidor fecha a tentativa
com as submissões que já tem. O texto que ficou só na caixa não é entregue.

Reproduzido em 2026-11-24 com uma dissertativa, uma resposta curta e uma
numérica. A curta e a numérica ficavam com o texto na caixa e nada no servidor.
A dissertativa perdia o texto na hidratação: o `Essay` do mdq fixado em
`tools/config/mdq-ref` sobrescreve a caixa. O `../mdq` já tem a correção
(`9a41898`, `a21235e`), mas ela ainda não foi adotada.

Correção, só no cliente: `src/components/exam/early-input.ts`. No corpo de
`ExamAttempt`, antes de a hidratação mexer nas caixas, `collectEarlyInput` guarda
cada `textarea` e `input` de texto dentro de um quadro de questão cujo valor
difere do que o servidor renderizou (`defaultValue`). Depois do `onMount`, numa
tarefa à parte, `replayEarlyInput` devolve o texto à caixa e dispara `input`, e
o próprio handler da caixa o reporta como edição. Isso vale para qualquer tipo
com caixa de texto (dissertativa, curta, numérica, lacunas). Ficam de fora as
respostas de código em CodeMirror, cujo editor não existe antes da hidratação.

Teste: `test/exam-attempt-saving.spec.ts` (e2e), "text typed before the island
hydrates is saved once it does". Segura os `/_astro/**/*.js` com
`page.route`, digita nas três caixas, libera os scripts, espera a hidratação e
confere que o servidor guardou as três respostas e que as caixas mantêm o texto.
Sem a correção, a primeira conferência falha com `null`.
