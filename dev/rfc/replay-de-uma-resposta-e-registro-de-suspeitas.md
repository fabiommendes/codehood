---
type: rfc
status: draft
tags: [exam, answer-history, grading, integrity]
relatedTo: [historico-de-edicao-de-respostas-abertas, replay-do-historico-de-edicao, exportar-historico-de-edicao-e-telemetria-pela-cli, telemetria-e-copiar-colar, respostas-suspeitas-na-correcao, feedback-e-notas-do-professor-na-prova-inteira, historico-de-edicao-em-um-blob-por-campo]
created: 2026-11-23
creator: Fábio Macêdo Mendes
---

# Replay de uma resposta e registro de suspeitas

Rascunho saído de um brainstorm com revisão adversarial (8 personas em 3
agentes, duas rodadas de comitê). As decisões marcadas como tomadas vieram do
professor ou do consenso validado por ele; o resto está em "Perguntas abertas".
A implementação acontece em outra sessão.

## Problema

O histórico de edição das respostas abertas é gravado no servidor desde a prova
de 2026-11-18 (RFC `historico-de-edicao-de-respostas-abertas`), mas o professor
só vê um resumo por questão (`src/components/grading/AnswerEditSummary.astro`):
tempo ativo, contagem por tipo, inserções grandes com tamanho e hora, lacunas.
Ele não vê o texto em cada ponto, nem o que foi colado, nem a ordem dos fatos.
Nenhuma rota ou comando devolve os edits.

Dois usos:

1. O professor confirma ou descarta uma suspeita sobre uma resposta (cola,
   texto vindo de LLM, digitador automático).
2. Numa revisão com o aluno sobre uma sanção, o professor mostra a própria
   tela e o aluno acompanha o que foi registrado.

Critério de sucesso: numa revisão, o professor aponta na tela cada fato em que
apoia a decisão (colagem de N caracteres, apagamento de N caracteres, lacuna
entre T1 e T2), cada item diz se é edit observado, tempo estimado ou lacuna, e
a tela nunca rotula um trecho como cola, autoria ou uso de IA. O histórico não
prova autoria; a tela mostra fatos e a decisão é do professor.

## Termos

| Termo | Sentido aqui |
| :-- | :-- |
| tentativa | `Response`: a tentativa inteira de um aluno numa prova |
| resposta a uma questão | o `AnswerEditField` (tentativa, questão, campo); o campo hoje é sempre `answer` |
| edit | uma tupla gravada (`EditTuple`) |
| trecho | agrupamento de edits consecutivos, ou uma lacuna, exibido na linha do tempo |
| suspeita | registro de que uma tentativa ou resposta merece revisão humana, com código, intervalo de tempo e decisão |
| sanção | `ExamAdjustment` com `FACTOR` abaixo de 1 (glossário); o texto evita "anulação", que no projeto significa tirar uma questão da prova |

"Evento" fica de fora: no glossário é uma aula do calendário. Propor entradas
"Suspeita" e "Trecho de edição" já estão no `GLOSSARY.md`.

## Decisões tomadas

- Uma tela por resposta a uma questão. Sem versão em lista com vários alunos;
  a lista de suspeitas pendentes de uma prova não é essa versão e é permitida.
- O aluno não ganha acesso ao replay nem ao histórico; ele vê a tela do
  professor. "Só quem corrige lê" continua valendo.
- O replay vale também para provas aplicadas antes desta tela: o acesso não
  muda.
- Análise de detecção e métricas ficam fora: rodam localmente sobre dados
  exportados (issue `exportar-historico-de-edicao-e-telemetria-pela-cli`).
  Análise no servidor é trabalho futuro, depois de infraestrutura que não
  derrube a VPS.
- Suspeitas numa tabela nova. A CLI e o professor criam; o professor decide.
- Confirmar uma suspeita não altera a nota. A sanção continua sendo um
  `ExamAdjustment` criado à parte.
- Telemetria nova (perda de foco, troca de janela) é coletada pela issue
  `telemetria-da-prova-foco-e-troca-de-janela`; cópia e colagem, pela seção 5
  de `copiar-e-colar-na-prova`. Este RFC define só o item genérico da linha do
  tempo que as duas vão preencher.
- Limites do histórico não mudam aqui; `historico-de-edicao-limites-medidos`
  segue aberta.
- O replay lê só o histórico de edição. Com ele desligado, a tela diz "sem
  histórico" e aponta o registro de autosaves.

## Proposta

### Ordem de entrega

1. Eixo de tempo: campos novos no envio dos lotes. Vai primeiro e sozinho,
   para as próximas provas já gravarem com ele.
2. Leitura do histórico de um campo e agregação em trechos (service e funções
   puras). A exportação pela CLI usa a mesma leitura.
3. Tela do replay.
4. Suspeitas: tabela, service, REST, comando da CLI, criação e decisão na tela.

### Eixo de tempo único

Hoje não há hora de parede por edit. O relógio dos edits é o
`performance.now()` da página (`startMs` absoluto no envelope, codificado em
deltas a partir de `timeOriginMs`), e a única hora real é
`AnswerEditBatch.receivedAt`, uma por lote, que só dá um limite superior: um
lote retentado depois de 10 min sem rede chega 10 min depois dos seus edits.

O eixo de referência é o relógio do servidor (UTC, ms). O relógio do aluno não
serve de referência: pode estar errado ou ser ajustado à mão. O servidor é a
única autoridade e `receivedAt` já está nele.

Campos novos no envelope de cada requisição de `append`
(`answerEditAttemptRequest`), opcionais para não quebrar clientes antigos:

| Campo | Valor |
| :-- | :-- |
| `pageId` | id gerado uma vez por carga da página da prova, comum a todos os campos |
| `sentPerfMs` | `performance.now()` no envio, no mesmo relógio dos edits |
| `sentWallMs` | `Date.now()` no envio, só para comparação |

Gravados em cada `AnswerEditBatch` e `AnswerEditGap` recebidos na requisição.

Nota: `sentWallMs` chega no envelope como inteiro, mas é gravado como
`clientSentAt DateTime?`, porque `Date.now()` (cerca de 1,8e12) não cabe em
`Int`. `sentPerfMs` é gravado como `Int?`, arredondado pelo navegador.

Conversão, calculada no servidor na leitura (lotes imutáveis, então o
resultado é determinístico):

- Para cada `pageId`, `offset = min(receivedAt − sentPerfMs)` sobre suas
  requisições. O mínimo escolhe a requisição mais rápida, como o filtro de
  mínimo do NTP; retentativas atrasadas não pesam.
- Hora de servidor de um edit: `offset + startMs`. O erro é a latência de ida
  da requisição mais rápida mais o processamento: dezenas de ms numa rede
  normal.
- `sentWallMs − sentPerfMs` é constante numa carga da página enquanto os dois
  relógios andam juntos. Se pular mais de 1 s, o `performance.now()` parou
  (suspensão da máquina, em alguns navegadores) ou o relógio do aluno foi
  mudado: a carga é dividida em segmentos nesse ponto, cada um com o seu
  `offset`.
- `receivedAt − sentWallMs` estima a diferença entre o relógio do aluno e o do
  servidor. A tela a mostra nas estatísticas ("relógio do aluno 3 min
  adiantado") e a guarda para comparação; não entra na conversão.

Dados antigos, sem esses campos: o `offset` de cada `sessionId` é estimado com
o último edit de cada lote no lugar de `sentPerfMs`. Isso superestima o tempo
pela espera entre o último edit e o envio (o lote é coletado a cada 55 a 65 s),
então a tela marca esses tempos como aproximados, com o erro máximo.

A leitura devolve cada edit já com a hora de servidor e a precisão (`exata` ou
`aproximada` com erro). A CLI, a exportação e as suspeitas usam esses números;
ninguém refaz a conversão fora do servidor. Mudar o algoritmo exige uma versão
(`clockVersion`) na resposta da leitura.

### Leitura do histórico

Método novo em `db.answerEdit` (permissão `response.read-edits`, ADR 0004 a
0006): dado a tentativa por `publicId` e a questão, devolve o campo (âncora,
estado, `incompleteAt`), os lotes em ordem de revisão com os edits como JSON
opaco (sem validação zod por tupla: 140 ms por requisição no limite) já com as
horas de servidor, os marcadores de lacuna e o texto da resposta salva.

- Teto por resposta igual ao limite da tentativa (4 MiB). Página por lote se a
  exportação precisar; a tela lê o campo inteiro.
- Os edits só são lidos quando o professor abre o replay de um campo; nunca
  embutidos na página de tentativa (60 × 4 MiB numa passada de correção no
  pior caso).
- Este método é a única fronteira do armazenamento: a issue
  `historico-de-edicao-em-um-blob-por-campo` troca o armazenamento sem mudar a
  tela nem a exportação.
- `logEvent` registra quem leu, tentativa, campo, bytes e duração.

### Reconstrução no navegador

O codec (`src/services/answer-edits/codec.ts`) e o resumo
(`src/services/answer-edits/summary.ts`) são puros e rodam no navegador. Custos
medidos (Node, 12 núcleos):

| Caso | Replay completo |
| :-- | :-- |
| campo típico em produção (90 edits, 3,7 KB) | 0,3 ms |
| 5.000 edits sobre 120 KB | 55 ms |
| limite da tentativa num campo (100.000 edits, 120 KB) | 1.195 ms |

Sem checkpoint persistido. Snapshots em memória só acima de 5.000 edits por
campo (um a cada 1.000 edits: pior salto 11,9 ms, até 12 MiB). As estatísticas
saem dos mesmos lotes, no navegador, sem chamar `db.answerEdit.summary`, que lê
a tentativa inteira. O código da tela é carregado só nela.

O código é exibido no editor existente (`createEditor`, CodeMirror) em leitura.

### Trechos e pontos de atenção

Uma função pura em `src/services/answer-edits/` agrupa os edits em trechos.
O resumo atual e a linha do tempo saem dela e dos mesmos limiares
(`LARGE_INSERTION_UNITS`, `ACTIVE_IDLE_MS`), para não discordarem.

- Cada `kind` gravado (`typing`, `paste`, `delete`, `undo`, `redo`,
  `composition`, `other`) cabe em exatamente um tipo de trecho. Edits
  consecutivos do mesmo tipo formam um trecho; pausa acima de `ACTIVE_IDLE_MS`
  ou mudança de sessão abrem outro.
- Trechos derivados, com a regra escrita na função: apagamento total (o texto
  fica vazio ou perde mais de uma fração definida), inserção grande.
- Lacunas, cada uma um trecho não reproduzível, sem edits fabricados:
  - texto de partida não observado: o primeiro lote `start` traz um `baseText`
    diferente da resposta em branco da questão (`blankAnswerOf`). Acontece
    quando o aluno digita ou cola antes de o monitor carregar, ou quando a
    chave da prova é ligada no meio. Hoje o resumo diz "completo" nesse caso;
    passa a contar como lacuna;
  - rebase com `gapBefore`;
  - marcador `AnswerEditGap`: não tem posição entre os edits, então entra pela
    hora (convertida, se tiver `pageId`) e é fundido com o rebase ou a lacuna
    final que o segue;
  - lacuna final: o texto reconstruído difere da resposta salva;
  - limite atingido (`incompleteAt`).
- Cada trecho expande para os números que o classificaram: edits, caracteres,
  intervalo de tempo, `kind` observado, revisão e lote. `kind` é a causa vista
  pela página, não uma garantia.
- Teto de itens na lateral: lista virtualizada acima de 500 trechos.

Pontos de atenção só saem de regras escritas nessa função, citadas na tela:
colagem, inserção grande, apagamento total (o texto fica vazio, ou um edit tira
metade dele e pelo menos 200 unidades) e lacuna. São fatos que qualquer leitor
do histórico vê, não assinaturas de fraude.

Rastreadores ficam fora do servidor. Este repositório é público: uma
assinatura declarada aqui (ritmo regular, bloco longo sem apagar, taxa
sustentada) ensina o aluno a escrever o script que a evita. O servidor coleta e
mostra o básico; a detecção roda na CLI, sobre os dados exportados, com
rastreadores privados que cada professor ou instituição traz como plugin
(issue `exportar-historico-de-edicao-e-telemetria-pela-cli`). O resultado
volta como suspeita, com `code` e intervalo, sem expor a regra.

### A tela

Rota própria no registro `urls` (ADR 0022), com a tentativa pelo `publicId`
(numa prova `PRACTICE` com várias tentativas, `attempts/[username]` só alcança
a primeira) e a questão. Parâmetros: ponto inicial (`t`, hora de servidor em
ms). Entradas: link "replay" em cada questão do bloco
`AnswerEditSummary`, marcador de suspeita, links que a CLI imprime. Volta para a
tentativa na mesma questão. Chips Q1..Qn das outras questões com histórico do
mesmo aluno.

Composição:

- Topo: estado do histórico e conferência, antes de qualquer controle. O texto
  reconstruído no fim é comparado com a resposta salva: confere, não confere,
  não verificável. Ao lado, `completo` ou `incompleto` e a precisão dos tempos.
- Enunciado num collapse, sem gabarito. O `<details>` da correção por questão
  mostra o gabarito para `code`; extrair um componente que mostra só o
  enunciado e usá-lo nas duas páginas.
- Texto (ou código) no ponto atual, com o trecho atual destacado.
- Player: tocar, pausar, velocidade (1x a 16x), anterior e próximo trecho,
  barra de tempo clicável com os trechos marcados. Pausas acima de
  `ACTIVE_IDLE_MS` viram um marcador com a duração real e não ocupam tempo de
  reprodução; mudança de sessão sempre quebra a barra. Um edit de digitação
  agrupado é animado a taxa constante ao longo da sua duração, com a marca
  "ritmo não gravado, animação a taxa constante".
- Lateral: lista de trechos, clicável, com os pontos de atenção; é a navegação
  principal.
- Estatísticas: as do resumo atual, calculadas sobre os lotes já baixados, mais
  a diferença estimada do relógio do aluno.
- Painel de suspeitas da resposta (ver abaixo).
- Toggle "Ocultar suspeitas" na própria tela, sem modo separado: esconde
  suspeitas, códigos, descrições, notas e outras tentativas, para o professor
  mostrar o replay ao aluno. O ritmo e os intervalos entre teclas continuam visíveis.
  (Até 2026-11-30 havia um "modo de apresentação" preso à URL que só escondia
  o ritmo; foi removido porque ainda não há suspeitas para esconder.)
- Estados: sem histórico (com ponteiro para o registro de autosaves), histórico
  incompleto, falha ao ler (com tentar de novo). Falha nunca aparece como "sem
  histórico".
- `logEvent` na abertura (quem, tentativa, campo).

Protótipo no lugar, contra o `dev.db`, seguindo o `AGENTS.md`.

### Suspeitas

Modelo `Suspicion` (nome final na implementação):

| Campo | Tipo | Sentido |
| :-- | :-- | :-- |
| `responseId` | FK `Response` | tentativa alvo |
| `questionId` | FK opcional | questão alvo; nulo é a tentativa inteira |
| `code` | texto | código que a análise produz por tipo de suspeita, por exemplo `paste.large` ou um código definido pelo rastreador privado; validado em zod (minúsculas, pontos e hífens, até 64), não enum, para não pedir migration a cada fonte |
| `origin` | enum `CLI`, `MANUAL` | quem criou |
| `description` | texto, até 2.000 | só do professor; oculta com "Ocultar suspeitas" |
| `startMs`, `endMs` | hora de servidor (ms) | intervalo que motivou, no eixo da leitura; opcional para suspeitas sem intervalo |
| `key` | texto, único por tentativa | chave de idempotência que a CLI fornece |
| `groupKey` | texto opcional | liga suspeitas irmãs, por exemplo cola entre duas tentativas, sem expor a outra parte |
| `status` | enum `PENDING`, `CONFIRMED`, `DISMISSED` | decisão |
| `decidedById`, `decidedAt`, `decisionNote` | | quem decidiu, quando, por quê |
| `adjustmentId` | FK opcional `ExamAdjustment` | a sanção aplicada depois de confirmar |
| `createdById`, `createdAt`, `updatedAt` | | autoria e escrita condicional (ADR 0013) |

O intervalo usa o eixo de tempo do servidor, igual na tela, na exportação e
na CLI. Um ponto calculado a partir de trechos não serve: mudar a agregação o
invalidaria.

Regras:

- A CLI cria em lote. Cada item volta como `created`, `duplicate` (mesma `key`,
  devolve a existente sem tocá-la) ou `rejected` (com motivo); a CLI imprime o
  resumo com um link por suspeita e sai com código diferente de zero se algum
  item for rejeitado. Teto de 50 suspeitas por tentativa.
- Nova execução da análise não muda suspeitas decididas. A CLI não apaga
  suspeitas que deixaram de ser encontradas; lista as pendentes e o professor
  descarta.
- O professor cria à mão na tela, com o intervalo atual do player (`origin`
  `MANUAL`).
- Confirmar oferece o diálogo de ajuste já com alvo e notas preenchidos; o
  ajuste criado fica em `adjustmentId`. Revogar a sanção não muda a suspeita;
  a tela mostra os dois estados.
- Remover a tentativa é recusado enquanto houver suspeita `PENDING` ou
  `CONFIRMED`, como já acontece com sanção ativa. Suspeitas `DISMISSED` vão em
  cascata. A remoção registra a contagem por estado no log.
- Recusar suspeitas em tentativas de simulação (ADR 0017).
- Descoberta: contagem e banner de pendentes na página da prova, uma lista de
  suspeitas por prova (por cursor, ADR 0018) que leva ao replay, marcador na
  questão da tentativa, e "próxima pendente" no replay. Mesmo caminho das
  revisões abertas.
- Permissões novas no mesmo nível de `response.read-edits` (o instrutor dono do
  curso): ler, criar e decidir suspeitas.
- REST em `src/api/index.ts` (`CRUD()` onde couber, ADR 0007), listagem
  filtrável por prova e estado, `pnpm run openapi:cli` no mesmo trabalho.
  Ordem de implantação: servidor antes da CLI; a CLI trata 404 como "servidor
  sem suporte" e guarda o arquivo de entrada.
- Comando da CLI sob `codehood exam` (nome a definir com `cli/AGENTS.md`):
  lê um arquivo de suspeitas (formato documentado), não interativo.
- Emendar o ADR 0012: a CLI pode escrever estes dados do aluno (ajustes,
  suspeitas) com a chave do instrutor.

### Item genérico da linha do tempo

Tipo em `src/core/schemas/`: tipo (texto), hora de servidor ou só
`receivedAt`, precisão, duração opcional, rótulo, versão. A tela ignora tipos
que não conhece. Cada fonte tem um leitor que produz esses itens; o histórico
de edição é a primeira. A exibição de foco, troca de janela, cópia e colagem
entra com a issue que coleta cada um.

A tela diz quais tipos a prova coletou, para que a ausência de um item só seja
lida como ausência quando o tipo era coletado.

### Seed e testes

- `src/db/bootstrap.ts`, nos exames existentes (`history-essays` e
  vizinhos): uma resposta com cada tipo de trecho e de lacuna, uma com texto de
  partida não observado, uma que não confere com a resposta salva, uma com
  tempos aproximados (sem `pageId`), uma com segmento quebrado por suspensão, e
  suspeitas nos três estados, uma ligada a um ajuste e duas com o mesmo
  `groupKey`.
- Unit: conversão de tempo (filtro de mínimo, segmentos, dados antigos),
  agregação em trechos, regras do service de
  suspeitas (idempotência, remoção, simulação, escrita condicional).
- E2E: a tela nos estados acima, "Ocultar suspeitas" sem dado privado, a
  criação em lote pela REST.

## Alternativas

- Lista de trechos sem player na v1 (skeptic): descartada, o professor quer o
  player para a revisão com o aluno. A lista é a navegação principal mesmo
  assim.
- Animar a digitação distribuindo os caracteres pela duração real como se
  fosse cadência gravada: descartada; a animação é a taxa constante e marcada
  como tal.
- Tirar a tabela de suspeitas deste RFC até uma análise existir (skeptic):
  descartada. A criação manual dá produtor desde o primeiro dia; a tabela vai
  por último na ordem de entrega e com campos abertos (`code` em texto) para a
  migration não prender a análise.
- Só a CLI cria suspeitas: descartada. O motivo (a VPS não aguenta análise)
  não vale para a criação manual, e o caso real que motivou o registro de
  suspeitas foi manual.
- Usar a sanção como decisão, sem tabela: descartada; "pendente" e
  "descartada" não têm lugar em `ExamAdjustment`, e o contorno `FACTOR 1` com
  notas aparece para o aluno como "Bônus ×1".
- Âncora da suspeita em revisão e sequência do lote: descartada em favor do
  eixo de tempo do servidor, que também cobre telemetria e itens sem posição
  entre os edits.
- Relógio do aluno como referência: descartado; pode estar errado ou ser
  ajustado. Serve só de comparação.
- Reconstrução no servidor: descartada; 1,2 s de laço de eventos no pior caso
  no único processo da VPS.
- Guardar a marca de suspeita fora do sistema: descartada.
- Reaproveitar `copiar-e-colar-na-prova` para toda a telemetria: em parte.
  Cópia e colagem ficam lá (seção 5); foco e troca de janela na issue nova.
- Registro de autosaves como segunda fonte do replay: descartado, granularidade
  diferente na mesma tela.

## Fora de escopo

- Análise de detecção, métricas e limiares das análises locais.
- Exportação pela CLI (issue própria, que usa a leitura deste RFC).
- Coleta de telemetria nova.
- Acesso do aluno ao replay.
- Absorver as respostas suspeitas das objetivas
  (`respostas-suspeitas-na-correcao`) e as notas privadas da tentativa
  (`feedback-e-notas-do-professor-na-prova-inteira`): o modelo aceita alvo na
  tentativa e `origin` aberto o bastante para recebê-las depois, mas esta
  entrega não as migra.

## Perguntas abertas

- Quantos casos suspeitos por prova e o que faltou no resumo atual para
  decidi-los. Se for "ver o que foi colado", mostrar o texto das inserções
  grandes no bloco atual sai de graça da função de trechos e pode ir antes da
  tela.
- Tipo de chave que cria suspeitas: `CLI` apenas, ou também `BOT`, ou esperar o
  RFC `chaves-de-api-com-escopo`. Hoje uma chave de instrutor já emitida
  ganharia o acesso novo.
- Lugar de um assistente de correção nas permissões novas.
- `questionId` da suspeita quando a questão é apagada: cascata ou nulo.
- A issue do blob por campo vem antes ou depois da leitura nova.

---
by: Fábio Macêdo Mendes

Marcas do brief (comitê fable/opus/sonnet em duas rodadas; o humano decidiu f52 e f54 e ajustou J5 e o modelo de suspeita):

- f1 accepted: [Analysis] Texto de partida não observado. O monitor é carregado por `import()` depois que…
- f2 accepted: [Analysis] Não existe hora de parede por edit. O relógio dos edits é `performance.now()` d… (humano: eixo único no relógio do servidor, com comparação ao do aluno)
- f3 accepted: [Analysis] O critério de sucesso é contraditório e não verificável. Pede que a tela "suste…
- f4 accepted: [Analysis] A tela precisa mostrar se o replay confere com a resposta salva. Lotes incomple…
- f5 accepted: [Analysis] Ciclo de vida da suspeita na remoção da tentativa. O histórico é apagado em cas…
- f6 accepted: [Analysis] Vocabulário colide com o glossário. `Response` é a tentativa inteira; o brief u…
- f7 accepted: [Analysis] A CLI escrevendo suspeitas contraria o ADR 0012 (dados do aluno nascem no servi…
- f8 accepted: [Analysis] A CLI não tem como criar suspeitas. `codehood exam` só tem `release`; `codehood…
- f9 accepted: [Analysis] O professor não tem como descobrir as suspeitas pendentes. Com 30 suspeitas num…
- f10 accepted: [Analysis] A tabela de suspeitas não tem produtor. Só a CLI cria, a partir de análise loca… (tabela mantida, por último na ordem, criação manual dá produtor)
- f11 accepted: [Analysis] A decisão "confirmada" duplica a Sanção. A anulação já existe como `ExamAdjustm…
- f12 accepted: [Analysis] Já existem dois outros lugares propostos para suspeita: o "ignorado" das respos…
- f13 accepted: [Analysis] Uma suspeita de cola envolve duas tentativas (respostas de `ana` e `bia` quase …
- f14 accepted: [Analysis] Falta um modo de apresentação. Na revisão com o aluno, a lateral e o painel de …
- f15 accepted: [Analysis] O player não tem o que animar sem fabricar cadência. `mergeEdits` funde digitaç… (humano: animar a taxa constante, marcado, com alerta de ritmo regular)
- f16 accepted: [Analysis] Exibir telemetria "sem redesenho" desenha a exibição de dados sem formato, tran…
- f17 accepted: [Analysis] A issue `copiar-e-colar-na-prova` também trata de coleta: a seção 5 manda grava…
- f18 accepted: [Analysis] Onde roda e como se lê. Medições: campo típico em produção (cerca de 90 edits, …
- f19 accepted: [Analysis] A issue aberta `historico-de-edicao-em-um-blob-por-campo` elimina `AnswerEditBa…
- f20 accepted: [Analysis] A referência a um ponto do histórico precisa ser estável e comum. Se a suspeita… (âncora da suspeita no eixo de tempo do servidor, startMs/endMs)
- f21 accepted: [Analysis] A agregação em trechos é regra de domínio. Se nascer no componente ou com limia…
- f22 accepted: [Analysis] O replay precisa de rota própria no registro `urls`, identificando a tentativa …
- f23 accepted: [Analysis] Estados de falha e trilha de acesso. A tela distingue "sem histórico" (`none`),…
- f24 accepted: [Analysis] O service de suspeitas segue ADR 0004, 0005, 0006 e 0013 como `examAdjustment`,…
- f25 accepted: [Analysis] `AnswerEditGap` não tem revisão nem sequência: marcador e lote gravados na mesm…
- f26 accepted: [Analysis] O `<details>` da correção por questão só mostra o enunciado em `essay` e `uploa…
- f27 accepted: [Analysis] As estatísticas pedidas já aparecem, com os mesmos números, no bloco `AnswerEdi…
- f28 accepted: [Analysis] Teto da lateral e ritmo de render. No pior caso, 100.000 edits que alternam de …
- f29 accepted: [Analysis] Imprecisões do brief: os 62 ms são de um lote de 5.000 edits; uma tentativa che…
- f30 accepted: [Analysis] Comprimir pausas ou mantê-las. Uma resposta escrita ao longo de 88 min leva 5,5…
- f31 accepted: [Analysis] Quantos casos por prova, e o que faltou no resumo para decidi-los? O histórico …
- f32 accepted: [Analysis] Qual jornada define a entrada principal: decidir suspeitas vindas da CLI (pede …
- f33 accepted: [Analysis] Uso novo de dado já coletado. Provas já aplicadas (inclusive 2026-11-18) foram …
- f34 accepted: [Analysis] A Decision "limites mantidos" pode fechar sem dizer a issue aberta `historico-d…
- f35 accepted: [Analysis] O registro de autosaves (JSONL por prova) também grava como a resposta evoluiu …
- f36 accepted: [Analysis] Pontos de atenção em excesso ensinam o professor a ignorá-los; poucos escondem …
- f37 accepted: [Goals] Reproduzir a resposta de um campo aberto (essay de texto, essay de código, questão…
- f38 accepted: [Goals] Mostrar uma linha do tempo lateral com os eventos agregados em trechos, não um ite…
- f39 accepted: [Goals] Mostrar estatísticas básicas da resposta (tempo ativo, número de edits por tipo, c…
- f40 accepted: [Goals] Mostrar o enunciado da questão num collapse, como a página de correção por questão…
- f41 accepted: [Goals] Mostrar todos os eventos observados na linha do tempo, inclusive os tipos de telem… (reescrito: item genérico, sem a promessa de exibir sem redesenho)
- f42 accepted: [Goals] Registrar suspeitas numa tabela nova, por tentativa ou por resposta, com a fonte d…
- f43 accepted: [Goals] A CLI cria as suspeitas pela REST API; o professor as vê e decide na tela do repla…
- f44 accepted: [Goals] Servir de evidência numa revisão com o aluno: o professor mostra a tela dele e o a…
- f45 accepted: [Non-goals] Sem versão em lista com vários alunos: a tela é sempre sobre uma resposta indi…
- f46 accepted: [Non-goals] Sem análise nem métricas de detecção neste RFC. A análise roda localmente, sob…
- f47 accepted: [Non-goals] A exportação do histórico de edição e da telemetria pela CLI fica fora deste R…
- f48 accepted: [Non-goals] A coleta de telemetria nova (perda de foco, troca de janela, cópia) fica fora …
- f49 accepted: [Non-goals] O aluno não ganha acesso ao replay nem ao histórico no sistema. A decisão do R…
- f50 accepted: [Alternatives weighed] Pôr a coleta de telemetria, a exportação pela CLI e a análise local…
- f51 accepted: [Alternatives weighed] Guardar a marca de suspeita fora do sistema (a CLI só gera uma list…
- f52 accepted: [Alternatives weighed] Reaproveitar a issue `copiar-e-colar-na-prova` para a telemetria: d… (motivo corrigido: cópia e colagem ficam em copiar-e-colar-na-prova)
- f53 accepted: [Decisions] Uma tabela nova para as suspeitas, com fonte da análise; requer migration (fei…
- f54 rejected: [Decisions] Só a CLI cria suspeitas (via REST). Mover parte da análise para o servidor é t… (humano: CLI e professor criam)
- f55 accepted: [Decisions] A tela segue a regra do RFC de histórico: distingue eventos observados, horári…
- f56 accepted: [Decisions] Limites atuais do histórico mantidos: 5.000 edits e 512 KiB por lote; 100.000 …
