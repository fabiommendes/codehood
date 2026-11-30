---
type: issue
status: backlog
tags: [exam, answer-edits, grading]
kind: enhancement
priority: low
created: 2026-11-30
creator: claude
relatedTo: [replay-de-uma-resposta-e-registro-de-suspeitas]
---

# Ajustes do replay do histórico de edição

O replay (commits 122596ab, f809b8b6 e d877e853) foi validado na tela pelo
humano em 2026-11-30 e a issue original foi fechada. A revisão de código
deixou três ajustes para depois.

## 1. Custo de um campo grande no servidor

`db.answerEdit.history` (`src/db/services/answer-edit.service.ts`) lê todos
os lotes do campo de uma vez, como decide o RFC
`dev/rfc/replay-de-uma-resposta-e-registro-de-suspeitas.md` (ainda em
`draft`). A ilha `AnswerReplay.tsx` é `client:load`, então o Astro também a
renderiza no servidor: `rebuild` decodifica os lotes, segmenta e monta
snapshots de forma síncrona a cada abertura. Num campo perto do limite (o RFC
mede ~1,2 s para 100.000 edições), o professor que abre o replay durante uma
prova trava o loop de eventos do servidor por esse tempo. A lateral também
desenha todos os trechos, sem a virtualização que o RFC prevê acima de 500.

Decidir: renderizar a ilha só no cliente (`client:only`), paginar a leitura,
ou os dois. Medir antes.

## 2. Campo só com marcadores de lacuna

Um campo com marcadores de lacuna e nenhum lote aceito (primeiro envio só com
marcadores, ou lote recusado por tamanho em `appendField`) fica com
`state: "none"`. O resumo da tentativa (`AnswerEditSummary.astro`) mostra o
botão de replay, mas a página do replay diz "sem histórico" e não desenha a
lacuna. Deveria mostrar a lacuna como trecho não reproduzível. Falta teste
desse caso em `test/answer-replay-page.spec.ts`.

## 3. Navegação do player

Os botões anterior/próximo (`AnswerReplay.tsx`, ~227-237) pulam entre os
limites dos trechos, mas nunca selecionam uma lacuna; ela só aparece clicando
na lateral. Pausas longas são só traços na faixa de atividade. A issue
original pedia "saltar entre edições, pausas e lacunas".
