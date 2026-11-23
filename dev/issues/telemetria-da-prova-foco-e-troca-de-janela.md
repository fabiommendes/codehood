---
type: issue
status: backlog
tags: [exam, integrity, answer-history]
relatedTo: [copiar-e-colar-na-prova, historico-de-edicao-de-respostas-abertas]
kind: enhancement
created: 2026-11-23
creator: Fábio Macêdo Mendes
---

# Telemetria da prova: foco e troca de janela

Hoje o histórico de edição registra só o que acontece dentro dos campos de
resposta (digitação, colagem, apagamento, com a causa lida em
`src/services/answer-edits/input-kind.ts`). Nada registra o que o aluno faz
fora deles durante a prova. `src/components/exam/ExamAttempt.tsx` escuta
`visibilitychange` e `pagehide`, mas só para salvar a resposta.

## O que coletar

Eventos da tentativa, não de um campo, com o instante no relógio da sessão:

- perda e volta de foco da página (`visibilitychange`, `blur`/`focus` da janela);
- outras que ajudem a revisar a tentativa, a decidir: tela cheia, redimensionar,
  menu de contexto.

Não coletar clipboard geral, outras janelas, teclas fora dos campos nem dados de
outros sites (regra de "Privacidade e interpretação" no RFC do histórico).

## Restrições

- Mesmas garantias do histórico: falha na telemetria nunca afeta a resposta
  (R1 a R7 do RFC do histórico).
- Limites de volume por tentativa, com estado explícito de telemetria
  incompleta.
- Transporte: decidir se vai nos lotes do histórico (com um campo de eventos
  da tentativa) ou num canal próprio.
- O replay da resposta (RFC em preparação) mostra esses eventos na linha do
  tempo. Hoje não existe relógio da tentativa: `sessionId` é um UUID por
  monitor de campo, e nada no lote identifica a carga da página. Cada evento
  precisa levar um identificador da carga da página, comum aos lotes dos
  campos, e o instante no `performance.now()` dela; sem isso, só se ordena
  contra os edits pelo `receivedAt`, com erro de um minuto ou mais.
- A exportação pela CLI (issue `exportar-historico-de-edicao-e-telemetria-pela-cli`) leva esses
  eventos junto.

Cópia e colagem ficam em `copiar-e-colar-na-prova` (seção 5), que também trata
da prevenção (atrito contra LLM). Esta cobre o que acontece fora dos campos e
fora da área de transferência.
