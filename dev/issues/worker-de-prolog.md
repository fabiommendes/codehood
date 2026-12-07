---
type: issue
status: review
tags: [grading, worker, prolog]
kind: feature
priority: high
created: 2026-12-06
creator: claude
---

# Correção automática de questões de código em Prolog no chalk-worker

## Problema

O chalk-worker só corrige Elm: `PROFILE_BY_LANGUAGE = {"elm": "elm-test"}`
(`workers/chalk-worker/chalk_worker/grading.py`). Uma questão `code` com
`language: prolog` não tem perfil e não é corrigida.

O curso de paradigmas aplica em **2026-12-09, às 16h**, a prova substitutiva
(`exams/prova-substitutiva.md` no repositório do curso,
`~/git/aulas/paradigmas-ch`), com duas questões de Prolog:

- `questions/substitutiva/compactar-repeticoes.md`;
- `questions/substitutiva/predios-visiveis.md`.

As duas declaram `language: prolog`, `file: resposta.pl` e
`meta: worker: prolog-plunit`. Os testes estão num bloco ```` ```prolog ````
com unidades plunit (`:- begin_tests(U).` ... `:- end_tests(U).`), e cada
unidade começa com uma anotação `% mdq: [+N] ...` logo depois do
`begin_tests`.

O perfil `prolog-plunit` já existe no chalk-grader
(`chalk_grader/profiles.toml`, `runners/prolog_plunit.py` e
`runners/prolog_plunit.pl`): roda cada teste num `swipl` separado, com o modo
seguro (`safe_goal/1`), e escreve um JUnit com `classname` = unidade plunit.

## Proposta

- Mapear `prolog` para `prolog-plunit` em `PROFILE_BY_LANGUAGE`, gravando o
  bloco de testes como `tests.pl` e a resposta em `file`.
- Localizar cada caso do JUnit na sua região `mdq:` (hoje `locate.py` só
  conhece o Elm, `locate_elm`): a unidade plunit leva à linha do
  `begin_tests`, e a anotação seguinte define a região e o peso.
- Aceitar `--worker prolog-plunit` na CLI e conferir as sondas do perfil
  (`swipl` no PATH da máquina do worker e dentro do sandbox).
- Conferir se a execução dos pré-testes no navegador (`meta.codeRun` e o
  plugin `prolog()` do runner) roda os exemplos `{example}` das questões, ou
  se a prova deve desligar a execução para essas questões.

## Critérios de aceitação

- A solução de referência das duas questões tira nota máxima no worker, e o
  template tira zero.
- Uma resposta que deixa solução extra no backtracking em
  `compactar-repeticoes` perde só a região "compacta tem uma única solução".
- Um teste que entra em laço só falha a si mesmo (o perfil já faz isso; o
  worker não pode derrubar o envio inteiro).

## Como conferir fora do worker

O gabarito foi testado com o runner do perfil, extraindo os blocos
`## [tests]` e `## [answer-key]`:

```sh
R=workers/chalk-worker/.venv/lib/python3.13/site-packages/chalk_grader/runners
swipl -q -f none $R/prolog_plunit.pl -- check on resposta.pl
python3 -I $R/prolog_plunit.py --swipl swipl --answer resposta.pl \
  --report r.xml --timeout 5 --memory 512 tests.pl
```

Resultado em 2026-12-06: todos os casos passam com o gabarito e falham com o
template, nas duas questões.

## Implementação

- `PROFILE_BY_LANGUAGE` mapeia `prolog` para `prolog-plunit`
  (`workers/chalk-worker/chalk_worker/grading.py`). As fontes de teste vão,
  uma depois da outra, para `tests.pl`; a resposta vai para `file`. Uma fonte
  sem unidade plunit, ou uma unidade aberta por duas fontes, é
  `ReferenceError`.
- `locate.locate_prolog` acha o caso pela unidade (`classname`) e pelo nome
  do teste: a linha é a da cabeça `test(Nome` dentro da unidade, então o caso
  cai na região da anotação `mdq:` acima dele. Nomes citados e compostos são
  comparados como o `~w` do plunit os escreve. No relatório, o `id` do caso é
  `unidade:teste`, porque os nomes se repetem entre unidades (`vazia`,
  `um_bloco`).
- Tempo do envio: o padrão do chalk-grader (30 s) não basta. Com 5 s por
  teste, seis testes em laço gastavam o envio inteiro e todos os casos viravam
  `timeout`, inclusive os de `expande`. Sem `timeout` explícito, uma execução
  Prolog ganha `testes × (test_timeout + 1) + 30` s (126 s em
  `compactar-repeticoes`), calculado depois do `prepare`.
- `--worker prolog-plunit` já era aceito (é só o id do worker). O padrão
  continua `elm-test`: uma máquina sem `swipl` não pega jobs de Prolog.
- Pré-testes no navegador: o plugin `prolog()` só tem o modo `repl`, e
  `pretestSources` só envia uma fonte com todas as regiões públicas. As duas
  questões misturam `[0] {example}` com regiões ocultas, então nada é
  enviado: o aluno tem o REPL e os testes ocultos não vazam. Não é preciso
  desligar `codeRun`.

Verificado com as duas questões da substitutiva, com bwrap: gabarito passa
tudo (16 e 17 casos), template falha tudo, a resposta com solução extra no
backtracking perde só `unica:blocos` e `unica:um_bloco`, e um `compacta` em
laço falha só os seus testes. Testes em `tests/test_grading_prolog.py` e
`tests/test_locate_prolog.py`.
