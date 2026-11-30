---
type: issue
status: review
tags: [exam, student, numeric]
kind: bug
priority: medium
created: 2026-11-10
creator: claude
---

# Texto numérico intermediário inválido salva a resposta como `null`

Plausível. O lado do mdq (`NumericInput.tsx:50-53`) vem do relato da revisão:
o pacote `mdq` não está resolvido neste worktree e não foi relido.

## Problema

Enquanto o aluno digita, o `NumericInput` do mdq emite `null` para um texto
que ainda não é número (`-`, `1e`, `1,`). `change` em
`src/components/exam/ExamAttempt.tsx` trata `null` como resposta limpa e salva
na hora, sem o debounce (`payload === null` chama `saveNow`).

## Passos

1. Aluno tem `12` salvo em uma questão numérica.
2. Apaga e digita `-` (ou `1e`) a caminho de `-5` ou `1e3`.
3. A rede cai, ou a aba fecha, antes do número completo.

## O que o aluno vê e o servidor guarda

A tela mostra o texto digitado, mas o servidor guarda `null`: a resposta `12`
foi apagada por um estado intermediário.

## Direção

No mdq, emitir o texto bruto ou não emitir enquanto for inválido. No cliente,
tratar `null` de questão de texto como edição com debounce, e salvar na hora
só quando vier do botão "Limpar".

## Implementação

Só o lado do cliente. Em `queueAnswer` (`src/components/exam/ExamAttempt.tsx`),
uma questão de texto entra no debounce mesmo quando o payload é `null`: caixa
esvaziada no teclado espera a pausa como qualquer outra edição. Questões que não
são de texto continuam salvando na hora. O botão "Limpar" chama `saveNow` logo
depois de `change`, então limpar pelo botão continua imediato.

O lado do mdq fica pendente. O `../mdq` já tem `2bc8322` ("Do not report a
malformed numeric text through onChange") e `4290669`, mas eles não estão no
commit fixado em `tools/config/mdq-ref` (`5da1583`). Adotá-los é um
`pnpm run mdq:bump`, fora deste conserto.

Teste: `test/exam-attempt-saving.spec.ts` (e2e). Um caso esvazia e redigita a
caixa numérica numa única tarefa (`12` → `1` → `` → `7`) e confere que nenhum
envio de `exam.answer` levou `null`. Sem o conserto, o envio foi `[null, "7"]`.
Outro caso confere que "Clear answer" envia `null` na hora.

**Revisão.** A revisão achou que o `null` do estado intermediário ainda chegava
ao servidor por três caminhos que não passam pelo envio imediato: sair da caixa
(`onFocusOut` → `saveNow`), esconder ou fechar a página (`flush`) e o prazo de
30 s contado da primeira edição. Com `12` salvo, apagar e digitar `-` gravava
`null`. Corrigido em `saveNow`: uma questão numérica cuja resposta pendente é
`null` enquanto a caixa ainda tem texto (`-`, `1e`) fica pendente e não é
enviada por nenhum caminho; ela sai quando a caixa vira número ou fica vazia.
`flush` conta essa resposta como salva (o servidor guarda a última válida),
para que entregar a prova ou o fim do prazo não fiquem presos nela. "Limpar"
passa `cleared` e continua enviando `null` na hora. Testes novos em
`test/exam-attempt-saving.spec.ts`, um por gatilho (prazo, sair da caixa,
página escondida/fechada): falhavam com `null` no servidor.
