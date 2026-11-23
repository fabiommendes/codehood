---
type: issue
status: backlog
tags: [cli, exam, answer-history, api]
relatedTo: [historico-de-edicao-de-respostas-abertas]
kind: enhancement
created: 2026-11-23
creator: Fábio Macêdo Mendes
---

# Exportar histórico de edição e telemetria pela CLI

O professor quer analisar as entregas de uma prova localmente (detecção de cola,
sinais de LLM, digitadores automáticos), sem rodar análise no servidor: a VPS
atual não aguenta esse custo como fluxo padrão. Hoje nenhuma rota REST nem
comando da CLI devolve os edits; o `db.answerEdit`
(`src/db/services/answer-edit.service.ts`) só tem `inspect`, `append`,
`summary` e `stats`.

## O que fazer

- Leitura paginada dos lotes de histórico (e da telemetria, quando existir) de
  uma prova, por tentativa e campo, no service, e uma rota REST sobre ela.
  Mesma permissão de quem corrige (`response.read-edits`).
- Comando da CLI que baixa tudo de uma prova para uma pasta local, num formato
  estável e documentado, que a análise local consome. Incremental: rodar de
  novo baixa só o que mudou.
- Incluir o texto final de cada resposta e os metadados da tentativa (aluno,
  início, entrega), para a análise não precisar de outra chamada.
- Regenerar o snapshot OpenAPI e o cliente gerado (`pnpm run openapi:cli`).

## Rastreadores privados

O repositório é público, então nenhuma assinatura de detecção (ritmo de
digitação, bloco longo sem apagar, taxa sustentada) mora nele: declarada, ela
vira o roteiro do script que a evita. A CLI define só a interface de plugin; o
professor ou a instituição traz os rastreadores, num pacote privado.

- Um rastreador recebe os dados exportados de uma tentativa (lotes já com a
  hora de servidor, telemetria, texto final, metadados) e devolve suspeitas
  (`code`, questão, intervalo, descrição).
- Descoberta por entry point Python (grupo próprio da CLI) ou caminho na
  configuração local, sem nada no servidor.
- A CLI envia as suspeitas pela REST com a chave de idempotência do RFC do
  replay.

## Fora

- As métricas e a análise em si.
- Criar suspeitas: faz parte do RFC do replay da resposta (tabela de suspeitas
  que a CLI preenche via REST).

## Custo

No limite (100.000 edits e 4 MiB por tentativa), uma prova de 60 alunos chega a
centenas de MiB. Paginar no servidor sem decodificar os lotes e medir a
exportação com `scripts/measure-answer-history.ts`.
