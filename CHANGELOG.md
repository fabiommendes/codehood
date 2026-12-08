# Changelog

## Unreleased

## 0.9.1 (2026-12-08)

### Fixed

- O teste do `bwrap` na partida do servidor supunha o `/lib64` do Arch, e no
  Ubuntu os builds de componentes ficavam indisponíveis.
- mdq-js 0.3.1: a caixa numérica não salva mais uma resposta apagada
  enquanto o texto é inválido (`-`, `1e`), e as questões dissertativas e de
  código guardam o que o aluno digitou antes da hidratação.

## 0.9.0 (2026-12-07)

### Added

- O chalk-worker corrige questões `code` em Prolog com o perfil
  `prolog-plunit` (`--worker prolog-plunit`; precisa de `swipl`). As fontes de
  teste viram o `tests.pl` do perfil, e cada caso do plunit é localizado pela
  unidade e pelo nome, na cláusula `test(...)` que o define, e cai na região
  `mdq:` acima dela. O relatório mostra o caso como `unidade:teste`. Uma
  execução Prolog ganha tempo para cada teste chegar ao seu próprio limite
  (5 s), então testes em laço falham sozinhos em vez de derrubar o envio.
- Página de ajustes do curso (`/<disciplina>/<curso>/adjustments`, no card
  Students): os ajustes de todas as provas, a mais recente primeiro, com
  filtros por tipo (sanções ou todos), estado e aluno, e editar ou revogar na
  própria página. O roster mostra "N sanções" em quem tem sanção ativa, com
  link para a lista desse aluno.
- Componentes interativos em Elm (ADR 0025): o professor envia o fonte com
  `codehood push` a partir de `components/<pasta>/`, e o servidor compila numa
  fila, num processo filho isolado em `bwrap`, com a CLI `codehood-components`
  fixada no `package.json`. O artefato é servido, imutável, em
  `/components/<hash>/`, e recursos, descrições de aula e enunciados de
  trabalho o embutem com `![texto](nome.component)`. API REST de componentes e `manage components rebuild`. O host de
  produção precisa de `elm` 0.19.2, `bwrap` e acesso de rede a
  `package.elm-lang.org` e `github.com` (ver "Interactive components" no
  `README.md`).

### Changed

- Toda página sai com CSP por hash (ADR 0024): `script-src` só com os hashes
  dos scripts inline e as pastas `/_astro/` e `/components/`, `style-src
  'self' 'unsafe-inline'`, `object-src 'none'`, `base-uri 'self'` e
  `frame-src` restrito à origem do runner. Handlers inline (`onclick=`) não
  existem mais, e os testes e o tour falham diante de uma violação.
- Os ajustes de nota mostram o feedback ao aluno e as anotações do professor
  em caixas separadas, na tentativa (prova inteira e cada questão) e na
  página do curso. Um ajuste sem motivo diz que o aluno vê só a nota.

### Fixed

- Editar um ajuste abria o motivo e a anotação vazios, e o comentário do
  corretor por rubrica também: um `<textarea>` de ilha renderizado no servidor
  perdia o texto na hidratação.

## 0.8.0 (2026-12-02)

### Added

- Uma prova pode bloquear copiar o enunciado e colar nos campos de resposta
  (`Exam.blockCopy`, `Exam.blockPaste`), e uma exceção por aluno libera cada
  um (`ExamException.allowCopy`, `allowPaste`). A CLI envia os dois a partir de
  `meta.copy: false` e `meta.paste: false` no frontmatter da prova. Em EXAM e
  QUIZ sem bloqueio, a cópia do enunciado leva dois avisos para assistentes de
  IA e um marcador de cópia de 4 dígitos hex por aluno e questão; com a cópia
  bloqueada, só o primeiro aviso. A correção avisa quando a resposta contém o
  marcador ou só o aviso colado.
- Telemetria da tentativa: a página da prova registra foco, visibilidade, tela
  cheia, redimensionamento, conexão, cópias e colagens (só o tamanho, nunca o
  texto) e manda junto com o histórico de edição (`AttemptEventBatch`). A tela
  de correção mostra o resumo por tentativa.
- Eixo de tempo do histórico: cada envio leva `pageId`, `sentPerfMs` e
  `sentWallMs`, e o servidor converte os instantes da página para o seu relógio
  (`src/services/answer-edits/clock.ts`). Dados antigos saem aproximados, com
  erro máximo de 65 s.
- Replay de uma resposta (`exams/<prova>/replay/<tentativa>/<questão>`): quem
  corrige reconstrói o texto em qualquer ponto do histórico de edição, com
  player (1x a 16x, pausas longas comprimidas), linha do tempo de trechos e
  eventos da telemetria, conferência com a resposta salva, precisão dos
  horários, estatísticas e relógio do aluno. `?t=` abre num instante. Link "Ver replay" no bloco de
  histórico de cada questão da tentativa. A tela fica numa janela de editor
  (maximizada, com o enunciado ao lado): texto com o que o trecho inseriu e
  removeu, linha do tempo em horários relativos ao início da tentativa, cada
  trecho com detalhes (duração, ritmo, intervalo entre teclas, texto inserido
  e removido) e faixa de atividade por tipo de edição.
- `manage check-json` valida cada linha das colunas `Json` do banco contra o
  schema da sua forma armazenada e sai com 1 quando alguma falha.
  `pnpm run package --rehearse` roda o comando na cópia migrada, então um
  banco com dados num formato antigo para o empacotamento.
- Numa prova que bloqueia colar, o aluno pode copiar, recortar ou arrastar
  texto das próprias respostas e colar de volta: a página lembra o que saiu das
  caixas de resposta e aceita só esse texto. A lista de cópias e colagens
  marca essas como "entre respostas".
- Enquanto a chamada de um encontro está aberta, o aluno vê o check-in na home
  (seção "Chamada aberta") e na agenda, mesmo se o encontro não é hoje ou se
  ele estava ausente. O professor pode abrir a chamada de um encontro marcado
  como feriado, depois de um aviso.

### Changed

- O autosave de uma prova reescreve a linha da questão em `Submission` em vez
  de acrescentar uma nova, enquanto ela não tem nota, feedback nem pedido de
  revisão. Cada save recebido vai para o registro de autosaves da prova, um
  arquivo JSONL em `AUTOSAVE_ROOT` (diretório privado). Quem corrige baixa o
  registro pela página de correção ou por
  `GET /api/course/{discipline}/{course}/exam/{exam}/autosaves`.
- `manage export-autosaves` copia os autosaves antigos para o registro e
  apaga do banco os que não são o mais novo de cada questão. Na cópia de
  produção, o banco caiu de 285 MB para 40 MB em 13 s, com notas e fila de
  correção iguais antes e depois.
- O backup diário copia também `resources`, `repositories` e `autosaves`
  (repositório `deploy/`). Rode `setup.yml` antes do deploy para criar
  `AUTOSAVE_ROOT`.
- O resumo do histórico de edição aponta como lacuna a resposta que já tinha
  texto quando o registro começou (digitado ou colado antes de o monitor
  carregar). Antes, esse caso aparecia como histórico completo.
- `db.answerEdit.history` lê o histórico inteiro de uma resposta, para o
  replay; `segmentAnswerEdits` o agrupa em trechos, e o resumo sai dos mesmos
  trechos.
- A home do professor monta os contadores com `db.course.instructorStatistics`,
  que agrega no banco e não lê payloads, textos de feedback nem documentos de
  questão em massa. Num curso de 100 alunos com 5 provas, o carregamento caiu
  de 378 ms e 11 MiB lidos para 100 ms e 0,7 MiB.
- Um repositório de equipe aceita um push por vez; um segundo push simultâneo
  recebe 429. Um push a um repositório cheio é recusado a partir dos comandos,
  sem receber o pack, e um push maior que o espaço livre mostra o espaço que
  resta. O hook recusa reescrever a `main` (`push --force`).
- A correção por questão navega com as setas do título em todas as questões,
  não só nas corrigidas automaticamente.

### Fixed

- Um push interrompido (timeout ou cliente que desconecta) deixava a
  quarentena do git no disco, contando na cota da equipe até o repositório
  ficar cheio. Um `push --force` recusado deixava o pack sem ref, também na
  cota.
- Um texto numérico intermediário inválido (como `-`) salvava a resposta como
  vazia ao sair da caixa, no autosave de 30 s ou ao fechar a aba.
- O editor de rubrica descartava o que o professor digitava enquanto a última
  aplicação recarregava.
- Com colar bloqueado, soltar um arquivo na questão de upload era recusado
  como colagem.
- Abrir a prova numa aba em segundo plano zerava o tempo com a página oculta.
- `manage upgrade-questions` falhava numa questão já atual que guarda
  `rubric` ao lado do documento.
- Uma `EXAM` com notas liberadas podia voltar a abrir: `PATCH` com
  `status: ONGOING`, tempo extra ou uma data nova reabria a janela, e quem
  faltou podia começar enquanto os colegas viam a nota. Agora `exam.update`
  recusa qualquer escrita que deixe a prova liberada agendada ou aberta
  (`errors_exam_reopen_released`). Achado com o modelo TLA+ em
  `dev/models/exam-lifecycle/`.

- O monitor de edição nunca gravava os intervalos entre teclas (`timing`
  sempre nulo): o adaptador da página não registrava a entrada antes da
  mudança. As provas aplicadas até aqui não têm esse dado.

- A página de notas da turma levava 13 a 17 s em produção (turma com 800
  tentativas e 7 mil passes de correção), com o servidor travado nesse tempo.
  Cada tentativa varria todos os passes da turma, e cada passe listado
  trazia uma cópia da prova com as matrículas. Agora as tentativas leem só os
  próprios passes e a listagem carrega a prova uma vez. No banco de produção,
  `loadGrades` caiu de 3,3 s para 0,6 s localmente; os resultados de uma
  prova e a tela de correção também ganham.

## 0.7.1 (2026-11-20)

### Fixed

- A rubrica de uma questão com milhares de autosaves respondia 500 (Prisma
  P2029, limite de parâmetros do SQLite) na leitura e na edição de itens, e
  com ela a tela de correção. A contagem de usos dos itens agora lê só a
  submissão que conta de cada tentativa antes de carregar os passes.
- Um envio de código substituído por outro antes de ser corrigido ficava
  `PENDING_GRADE` para sempre: o job era cancelado, mas a questão ficava
  pendente, a tentativa sem total e a prova sem poder liberar as notas. Agora
  o envio substituído vira `WILL_NOT_GRADE` junto com o cancelamento do job.
  Os envios que já estão nesse estado se resolvem com
  `manage settle-cancelled-sends --course <curso>`.
- A correção das objetivas de uma prova com cerca de mil respostas ou mais
  falhava com P2029 (limite de parâmetros do SQLite).

## 0.7.0 (2026-11-20)

### Added

- Questão de envio de arquivo (`upload`, do MDQ): o aluno responde com até
  `maxFiles` arquivos, cada um até `maxSize` e com as `extensions` aceitas,
  enviados um por requisição em
  `POST /api/course/{discipline}/{course}/exam/{exam}/question/{question}/file`
  (remoção por nome com `DELETE .../file/{name}`), com 429 e nova tentativa
  quando há envios demais ao mesmo tempo. A correção é manual, com a rubrica,
  como no essay. Os arquivos ficam presos à tentativa (`Attachment` com dono
  `RESPONSE`): contam na cota de quem enviou só enquanto a tentativa está
  aberta, e o servidor guarda apenas os da resposta atual e os de submissões
  corrigidas ou com pedido de revisão. Quem corrige e o autor baixam o
  arquivo por
  `GET /api/course/{discipline}/{course}/exam/{exam}/submission/{submission}/file/{name}`,
  com `sandbox` em tudo que não é PDF; o hash do arquivo de um aluno não chega
  a outro aluno (adendo à ADR 0010). A CLI envia a questão pelo push. O seed
  traz `upload-diagram` em `quiz-02` e `test-02`.
- Trabalhos entregues por repositório git. Um trabalho (`Assignment`) é uma
  entidade do curso, fora das provas: cada equipe (`Team`) ganha um
  repositório git hospedado no servidor, criado do zero ou a partir de um
  repositório do curso, e a entrega é a ponta da `main` no prazo. Pushes
  depois do prazo contam como entrega atrasada, até o encerramento. O servidor
  recebe os pushes com o binário git (ADR 0021) e recusa, com mensagem no
  terminal do aluno, outra branch, force-push, arquivo grande, caminho
  proibido e push depois do encerramento. O aluno forma a equipe, pega a URL
  de clone pessoal e acompanha a entrega em
  `/{discipline}/{course}/assignments`; o professor compõe as equipes na
  mesma página. REST em `/api/course/{discipline}/{course}/assignment`. Na
  CLI, `codehood push` lê `assignments/<slug>.md`, e
  `codehood assignment status|clone|extend|move` lista as entregas, baixa os
  repositórios e prorroga prazos. Configuração nova:
  `storage.repositoryRoot`, `storage.assignment.maxRepoBytes` e
  `storage.assignment.maxFileBytes`. O servidor passa a exigir git 2.30 ou
  mais novo; ver "Deploying" no `README.md` para backup e proxy.
- Pontos de controle em trabalhos: datas intermediárias com nome
  (`Assignment.checkpoints`), antes do prazo. O commit que conta para cada
  ponto é a ponta da `main` da equipe naquele instante, calculado dos pushes
  já registrados; nada é recusado nem penalizado por causa dele, e mudar a
  data recalcula o commit. O aluno vê os pontos da própria equipe na página
  do trabalho e no histórico de pushes; o professor vê uma coluna por ponto
  que já passou e quantas equipes tinham push em cada um. No REST, o `PUT` do
  trabalho aceita `checkpoints` e a listagem de equipes devolve o push de
  cada ponto. Na CLI, `checkpoints:` no frontmatter de
  `assignments/<slug>.md`, `codehood assignment clone --checkpoint <slug>` e
  uma coluna por ponto em `codehood assignment status`.
- URL de clone temporária em trabalhos, para computador compartilhado. Além
  da URL permanente, o aluno gera na página do trabalho uma URL que vale por
  2 horas, sem renovação pelo uso, e pode revogá-la antes. Há no máximo uma
  por aluno: gerar outra, ou gerar uma nova URL permanente, desliga a
  anterior na hora. Um push feito com ela é registrado no nome do aluno, como
  qualquer outro, e uma URL vencida ou revogada responde 404 como um token
  desconhecido.
- Tour das telas (`pnpm run test:tour`): percorre o app como visitante,
  aluno, professor e admin seguindo os links, salva screenshots e snapshot ARIA
  de cada página em `tmp/tour/<hora>/`, falha quando alguma rota de página
  não foi visitada por nenhum papel e lista os componentes `.astro` que nenhuma
  página renderizou (cobertura V8 do servidor mapeada pelos source maps).

### Changed

- Os links do servidor saem do registro `urls` (`src/urls/routes.ts`, ADR 0022),
  não de template strings: cada função devolve um `Href` e codifica os
  parâmetros, e um padrão que nenhuma página serve não compila. O curso e os
  exames ficam em `urls.course(ref)`. `test/url-registry.spec.ts` garante que
  toda página está no registro e que nenhum código fora de `src/urls/` escreve
  o caminho à mão. Todo `<a>` passa por `<Link>` (`.astro` e Solid), cujo
  `href` vem do registro, de `external(url)` ou de `anchor(id)`; o mesmo spec
  rejeita `<a` fora dele. Depois de entrar num curso, o redirect usa
  `?joined=1`.
- Prova: uma resposta digitada é salva no máximo uma vez a cada 30 s por
  questão, contando da primeira edição ainda não salva, em vez de a cada
  pausa de 500 ms (na prova de 2026-11-18 isso dava 9 saves por minuto por
  aluno). Sair do campo, esconder a aba, fechar a página, o prazo e a entrega
  salvam na hora; as objetivas continuam salvando a cada clique. O intervalo
  é a chave nova `exam.autosaveIntervalMs` de `codehood.config.ts`.
- O servidor abre o banco em WAL com `synchronous=NORMAL`: o commit deixa de
  fazer `fsync` (5 a 6 ms de mediana na VPS, contra 0,1 ms em WAL). Dados
  recentes passam a ficar em `<banco>-wal`, então o backup tem de usar
  `.backup` ou `VACUUM INTO`, nunca copiar só o `.db`. A variável
  `DATABASE_JOURNAL_MODE=delete` volta ao journal de rollback. Ver
  "Environment variables" no `README.md`.
- Telas de instrutor da prova (visão geral, correção, exceções, resultados):
  a contagem da fila de correção de uma questão `code` lê só os envios
  (`SUBMIT` e `FINAL`) das tentativas da prova, em vez de todos os autosaves
  da questão, e a correção das objetivas das tentativas encerradas roda em
  lote, com o mesmo número de queries para qualquer número de alunos. Com 60
  alunos e 160 mil autosaves no banco, cada tela caiu de 600 a 1100 queries
  para 90 a 140, e de até 2,5 s para até 0,45 s.

### Fixed

- A imagem e o botão de download da página de arquivo de repositório
  apontavam para o caminho do arquivo no disco do servidor
  (`Attachment.link`); agora usam `/files/<hash>/<nome>`.
- O servidor não cai mais por falta de memória quando o instrutor abre a home
  ou a página do curso depois de uma prova. `response.findMany` (e
  `GET /api/course/{discipline}/{course}/response`) devolve, por questão, só
  as submissões que contam: os envios, a mais nova, a mais nova do aluno
  quando a mais nova é do instrutor, e as que têm pedido de revisão. O filtro
  `history: true` (`?history=true` na API) devolve o histórico inteiro, e a
  leitura de uma tentativa só continua com tudo. A correção automática das
  objetivas também deixou de carregar o histórico de cada tentativa, o que
  segurava as telas de instrutor da prova. `Submission` ganhou o índice
  `(responseId, questionId, kind, createdAt)`.
- Testes: cada worker recebe uma cópia dos blobs do seed, e as páginas de
  repositório do seed deixam de dar 500 nos testes.

## 0.6.0 (2026-11-18)

### Added

- Correção das objetivas e ajustes de nota. Cada questão objetiva da prova tem
  uma página de correção com a distribuição das respostas, as respostas
  agrupadas, o pedido de revisão aberto e a nota alterada à mão, que se desfaz
  com um clique (a nota automática volta, o histórico fica). O professor também
  dá nota a uma questão que o aluno deixou em branco, e isso cria uma tentativa
  vazia quando o aluno não entregou a prova. O ajuste de nota (`ExamAdjustment`,
  que substitui a sanção) vale por cima de toda correção, na prova ou numa
  questão, é revogável e traz motivo para o aluno e anotações privadas:
  bônus (`FACTOR` acima de 1 ou `OFFSET` positivo), penalidade (`FACTOR` abaixo
  de 1, `OFFSET` negativo, questão zerada ou reduzida) e substituição (`SET`).
  O aluno vê o ajuste junto com a nota liberada e não pede revisão do que foi
  reduzido. REST em `/api/course/{discipline}/{course}/exam/{slug}/adjustment`.
- Janela do editor de código: barra de título com o nome do arquivo e três
  bolinhas que deixam o editor na página, recolhido à barra de título ou
  maximizado sobre a área de conteúdo. Maximizado, o enunciado fica num painel
  lateral que pode ser escondido. Esc sai do modo maximizado, exceto dentro do
  editor. Vale nos trechos de código das notas e recursos e nas respostas de
  código das provas.

### Changed

- Breadcrumb: a raiz do curso mostra o ícone e o código da disciplina, e a
  home do curso também tem breadcrumb (só a raiz). O badge com o código acima
  do título das páginas do curso saiu.

- Transições de página: o navegador mantém a página antiga até a nova pintar
  e faz um fade curto entre as duas, sem o quadro em branco. Navbar e sidebar
  ficam paradas, o curso da sidebar se transforma entre linha e card ao trocar
  de curso, a troca de tema cresce em círculo a partir do botão, o sublinhado da aba de links desliza para a aba nova, e as
  abas em Solid da prévia de questão deslizam ao trocar.
- Página de estudantes: "Adicionar estudante" virou um botão de ícone ao lado
  do CSV e abre um modal com abas para e-mail, link de convite e frase-senha.
  Link de convite e frase-senha saíram das configurações do curso. "Remover"
  virou ícone. A tabela ganhou busca por qualquer campo do aluno
  (`SearchableTable`, filtra no navegador), na mesma linha dos botões; a
  linha com o título e a contagem de alunos saiu.

- Editor de código com recursos de IDE: fecha parênteses e aspas e envolve a
  seleção neles, autocomplete (Python com `lang-python`; Lua, Elm e Prolog
  completam palavras do próprio código), múltiplos cursores (Ctrl+D,
  Alt+arrastar), dobra de blocos, busca, destaque das ocorrências da seleção e
  indentação automática. Tab insere espaços até a próxima parada, ou indenta a
  seleção; a indentação é de 4 espaços em todas as linguagens.
- Execução de código ligada por padrão em todo tipo de prova; antes só a
  lista (PRACTICE) rodava código sem `meta.codeRun: true`. A página da prova
  só avisa quando a execução está desligada.
- Duração de prova legível: "2h 30 min", e "até <data>, <hora>" a partir de
  um dia. Vale no cabeçalho da prova, na tabela de provas, no cronograma e no
  calendário. O cabeçalho da prova mostra a data antes da duração e perdeu a
  contagem de questões e a data de atualização; encerrar a prova e o registro
  de edição foram para a seção "Configurações", no fim da página.
- `AppLayout` desenha o `<main>` da página, com a largura escolhida pela prop
  `width`. Cabeçalhos de seção usam `page-subheader` (h2) e
  `page-subsubheader` (h3). Saem os links "← voltar" que repetiam o
  breadcrumb.

### Fixed

- `PATCH` de uma denúncia com `status` ou `kind` nulo responde 400 em vez de
  falhar no banco; `maxUses` do convite segue a regra do ADR 0006 (`nullish`).
- A tabela de notas mostra a célula vazia, e não "Pending", para uma prova
  sem questões.
- `DELETE` de um curso que ainda tem provas, senhas de matrícula ou vínculos
  de questão responde 409 em vez de 500. O curso vazio continua sendo apagado.
- `ch push` não publica mais `__pycache__/`, `*.pyc`, `elm-stuff/` e
  `node_modules/` como recursos: são sempre excluídos (e protegidos do prune),
  além do `[push].exclude`.
- Segurança: o enunciado de uma questão de prova só sai para o aluno com um
  grant emitido a partir da tentativa dele. Quem faltou lê os enunciados depois
  da liberação das notas, sem revisão. Nova rota
  `GET /api/course/{discipline}/{course}/exam/{slug}/questions`, e uma guarda
  por lint (Biome, GritQL) impede código novo de ler questões de prova fora
  desse caminho.
- As versões das questões congelam na primeira tentativa, no encerramento da
  prova e na liberação das notas; prova de prática nunca congela. Depois disso,
  uma nova versão da questão não muda a prova de quem já a viu.
- Segurança: o aluno lia pela API (e pelos Actions) o enunciado e as
  alternativas das questões de uma prova agendada antes de ela abrir. Agora o
  aluno só recebe a metade pública de uma questão quando uma prova que a
  contém está aberta para ele (com a exceção de segunda chamada aplicada) ou
  já encerrou. Uma questão publicada fora de qualquer prova deixou de ser
  visível ao aluno. O gabarito nunca vazou.
  Também fechado: a prova que ainda não abriu para o aluno (inclusive com
  exceção de segunda chamada futura) devolvia `preamble` e a lista de
  questões (slug, versão e peso); agora o aluno recebe `preamble: null` e
  `questions: []` até a prova abrir para ele. O professor e o SYSTEM veem
  tudo. Enviar uma resposta, ou consultar os envios, de uma questão que não
  está na prova dá o mesmo "não encontrado" de uma questão que não existe, e
  o slug deixa de ser ecoado, então não dá para sondar slugs de rascunho.
- A API REST responde 400 (`invalid-data`, com o erro no campo) quando um
  Service rejeita o valor de um campo, como o slug repetido de uma disciplina.
  Antes respondia 500.
- Monitor de edição: repetir o logout depois de uma falha na revogação do
  IndexedDB tenta de novo, em vez de devolver a mesma rejeição.
- Prova: enviar de uma aba que não viu uma edição não apaga mais o rascunho
  que outra aba da mesma prova guarda; só saem os rascunhos iguais à resposta
  confirmada.
- Prova de código: depois que o salvamento automático a 10 s do prazo grava o
  rascunho, "Usar a versão do servidor" também grava a versão do servidor.
  Antes a tela mostrava uma coisa e a entrega guardava outra.
- No tablet e no celular, o breadcrumb ficava por cima da gaveta de
  navegação aberta.

## 0.5.1 (2026-11-17)

### Fixed

- Entregar uma lista (prova do tipo prática) devolvia "recurso não encontrado".
  `response.finish` só procurava a tentativa de `slotKey` 0, a de uma prova
  avaliada; agora fecha a tentativa mais recente do aluno na lista.

## 0.5.0 (2026-11-16)

### Changed

- Versões e repositórios irmãos. `.mdq-ref` fixa o commit do mdq; `pnpm run
  check:siblings` compara `../mdq` com ele (aviso no lint, erro no CI e no
  release) e `pnpm run mdq:bump` adota um novo. Servidor, CLI e chalk-worker
  têm uma versão só (`pnpm run check:versions`), subida pelo release, que
  também grava o mdq na mensagem da tag e exige o `mdq` da CLI no PyPI. O CI
  baixa o mdq no commit de `.mdq-ref` e testa a CLI contra o PyPI a cada push.
- A CLI sai junto com o servidor, na mesma versão. `pnpm run release` sobe
  `cli/pyproject.toml`, data `cli/CHANGELOG.md` e roda os testes da CLI com as
  dependências do PyPI; o push da tag publica `codehood-cli` e, em seguida, `chalk-worker` no PyPI
  (`.github/workflows/publish-python.yml`). O repositório `codehood-cli` deixa de
  ser espelhado, e as issues da CLI vêm para `dev/issues/` com a tag `cli`.
- Um só estilo de código no site, para ver e para editar. Os temas de
  `src/utils/code-themes.ts` (Cerrado claro, Floresta escuro) são a fonte
  única: o Shiki do servidor, o editor CodeMirror (runner e resposta de
  código) e o terminal do runner tiram as cores deles e seguem o tema do
  Codehood. Saem o `dark-plus` fixo do runner e dos exemplos, o `mockup-code`
  dos blocos do mdq e os `<pre>` sem realce. Blocos estáticos usam
  `CodeBlock.astro` ou `CodeBlocks` (ilha) dentro do quadro `code-block`. A
  caixa "Your answer" da revisão, o gabarito do mdq, os exemplos de teste e os
  anexos de código passam a ser realçados (o `CodeBlock` do mdq-js usa o
  `CodeBlockProvider`). Notas e READMEs em Markdown, preâmbulos de prova e o
  "Getting started" também.

- Seed de dev enxuto. As 23 provas de `cs101` viraram 8 (`quiz-01`, `test-01`
  liberada, `test-02` em correção, `test-03` aberta, `quiz-02`, `midterm`,
  `final`, `practice`), mais `cs201/test-trees`, pronta para liberar. Os
  estados do seed seguem os mesmos, e `test/seed-states.spec.ts` confere cada
  um pelo que ele é. Acrescenta a tentativa expirada de `quiz-02` e a prova
  pronta para liberar na home do professor (spec
  `dev/specs/to-review/seed-enxuto.md`).

### Added

- Liberar as notas de uma prova pela REST: `POST
  /api/course/[discipline]/[course]/exam/[slug]/release` (`examRelease`) chama
  `db.exam.releaseGrades` e devolve a prova com `gradesReleasedAt`. Repetir a
  chamada responde 200 e mantém a data da primeira liberação. Quando não dá,
  responde 409 (`code: "invalid-data"`) com `reason` (`not-an-exam`,
  `not-closed`, `exception-open`, `pending`), `pendingAnswers` e
  `openExceptions`. Só o professor do curso, por sessão ou chave CLI; chave
  BOT recebe 403 (permissão `exam.release-grades`).
- Encerrar uma prova sem prazo. A visão geral da prova avisa quando ela está
  aberta sem data ou sem duração e mostra quantas tentativas estão em
  andamento. O botão "Encerrar prova" (`exam.close`, com confirmação) põe a
  prova em `COMPLETED` e fecha as tentativas abertas como se o tempo tivesse
  acabado: vale o que estava salvo, as objetivas são corrigidas e o último
  rascunho de código vai para a fila. A simulação do professor fica como está,
  e o aluno com exceção ainda aberta mantém a própria janela. O `PATCH` da
  prova com `status: COMPLETED` faz o mesmo, então a CLI e a web ficam iguais.

- Pesos nas provas. O peso de uma questão é o `weight` do payload mdq da
  versão que a prova usa (1 sem ele), `ExamQuestion.weight` sai na leitura da
  prova e na REST, e o total é `Σ wᵢ·sᵢ / Σ wᵢ` na tabela de notas, no CSV e
  nas homes. A visão geral do professor lista as questões com `Qn`, tipo,
  peso e, com tentativa fechada, média e discriminação. A prova `test-01` do
  seed pesa 3, 2 e 1. O `Qn` e os pontos da questão em 100 ("pontos: 25/100",
  sempre, mesmo sem pesos) aparecem na tela de responder e, no professor, na
  revisão da tentativa, na fila de correção, na página da questão (e no título
  da aba), nas estatísticas e nos pedidos de revisão, pelos componentes
  `QuestionNumber`. A tela de responder lê o peso de `exam.questions`, não do
  payload público (spec `dev/specs/to-review/pesos-e-numeros-de-questao.md`).

- Correção automática de objetivas. Ao fechar a tentativa, o servidor grava um
  `Feedback` sem `graderId` e marca a submissão `GRADED_AUTOMATICALLY` nas
  questões que `scoreResponse` aceita. Uma tentativa expirada e nunca
  entregue é corrigida por `response.settleExpired` ao abrir a prova do
  professor, a correção e a liberação das notas. As respostas que já estão
  `PENDING_GRADE` não mudam na release, para a nota não surgir nem mudar em
  prova liberada: `pnpm run manage grade-objectives --course <c> [--exam <e>]
  [--dry-run] [--released]` as corrige, prova por prova.

- O instrutor de um curso não pode ser matriculado nele (convite,
  passphrase, check-in e tela de alunos recusam com `InvalidData`).
  `pnpm run manage check-instructor-enrollments [--fix]` lista as matrículas
  que já existem, com a contagem de tentativas, e `--fix` remove as sem
  tentativa.

- Simulação e prévia da prova. A aba "Prévia" (`exams/<prova>/preview`,
  no lugar de `questions`, sem redirect) monta a tentativa do aluno, com
  barra, cronômetro, autosave, histórico de edição e envio de código ao
  worker, sobre a simulação do instrutor: uma `Response` com
  `preview = true`, que vale em prova `DRAFT` ou `PRACTICE`, sem matrícula.
  O resultado aparece ao entregar, e "Recomeçar" apaga e recria. A simulação
  fica fora de resultados, estatísticas, pendências, liberação, fila de
  correção, notas, CSV, homes, pedidos de revisão e REST. O seed traz
  `simulation-open` e `simulation-done`. Spec em
  `dev/specs/to-review/simulacao-e-previa-da-prova.md`.

- Página de configurações do curso (`<curso>/settings`), ligada pelo card do
  curso na home do professor. Mostra os dados do curso só para leitura, com o
  arquivo do repositório de onde cada um vem, reúne passphrase, link de
  convite e convites da turma (que saíram dos dialogs do roster) e traz os
  comandos `codehood init` e `codehood login` preenchidos para o curso. Spec
  em `dev/specs/to-review/configuracoes-do-curso.md`.

- Pré-testes de questões Elm por exemplos. Um bloco `elm` sem cabeçalho
  `module` em `## [tests]` é um bloco de exemplos (`expr ==> valor`,
  `expr ~= valor` para `Float`, comentário inline no nome do caso, `import`
  antes do primeiro caso), com anotações `mdq:` para a rubrica. O formato tem
  duas implementações, `src/services/elm-examples.ts` e o `chalk-worker`, que
  rodam a mesma tabela de casos. O navegador roda como pré-teste só os casos
  das regiões `{public}` e `{example}`, sem receber os privados. A escrita da
  questão (e `questionProblems`) recusa bloco inválido, fonte linkada sem
  `module` e `Examples<i>` em colisão. Sem runner na instância, o botão de
  pré-testes fica desabilitado e a tela avisa. A prova `practice-elm-pretests`
  do seed tem uma questão de cada tipo. Guia do autor em
  `docs/authoring/elm-tests.md`.

- Anexos de questões e provas (`## [attachments]` do mdq). Um anexo por link
  vira blob com uma linha `Attachment` do `QuestionRef` ou da `Exam`; o mapa
  `nome -> sha256` de cada versão fica em `QuestionData.files` (e em
  `Exam.files`, com a lista em `Exam.attachments`). A escrita de questão e de
  prova aceita multipart com as partes nomeadas pelo sha256, e a web herda os
  hashes da versão anterior. O aluno baixa só pelas rotas da prova, que
  conferem a janela (`attachmentsOpen`, com `ExamException`); o hash nunca
  sai num read model de aluno. Lista de anexos abaixo do enunciado na
  tentativa, no preview, na página da questão e na correção, e abaixo do
  preâmbulo da prova. A CLI lê os links, inclui os bytes na versão, faz um
  `blob/missing` por push e só manda os blobs que faltam. A mdq-js ganhou o
  porte dos anexos e o slot `afterStem`.

- Card de navegação do curso na sidebar em toda página de curso, com a mesma
  lista de entradas em cada aba (só muda a entrada marcada e as abertas):
  Materiais e Repositórios, Turma, Notas e Frequência, a agenda também em
  `roll-call` e no recurso de evento, e o título ou nome da entidade sob a
  aba. Uma entrada com filhos é um link para a página, e as âncoras são filhas
  dela. A página da prova do instrutor se divide em Visão geral, Questões,
  Exceções, Resultados (por questão e por aluno), com Correção, Revisões e a
  tentativa de um aluno no mesmo card. A lista de provas decide "instrutor"
  por `enrollment.manage`, como o detalhe (spec
  `dev/specs/to-review/card-de-navegacao-do-curso.md`).

- O histórico de edição segue as questões `code` do mdq, além das `essay`.
  `isHistoryField` sai para `src/services/answer-edits/fields.ts`, de onde a
  página da prova e o serviço leem a mesma regra. O histórico de uma questão
  `code` parte do `template` que o editor mostra, para que o template não
  apareça como texto digitado. O seed dá à `hopper`, na `test-03`, um
  histórico com digitação e colagem.

- Log de performance do servidor (`src/perf/`), ligado por padrão em
  produção (`PERF_LOG`). Uma linha JSON por requisição (`request`) com padrão
  da rota, status, duração, tempo e número de queries no SQLite, espera pelo
  mutex de transação, chamada de service mais lenta, tipo de credencial e
  usuário; nunca URL, corpo ou credencial. O tempo de banco é medido no
  adapter do SQLite, então cobre `$queryRaw` e o `COMMIT`. Uma query ou uma
  chamada de service acima do limiar ganha linha própria (`slow-query`,
  `slow-service`), assim como um event loop parado (`stall`, com o último
  service visto). A cada minuto, `process` traz memória, CPU, atraso do event
  loop, totais do intervalo, tempo de `COMMIT`, tamanho do banco e a fila de
  correção (`gradingJob.totals`). A resposta leva `X-Request-Id`, e o id que o
  proxy mandar é mantido. Os services recebem o nome da chave em `db`
  (`nameServices`), sem mudar cada `defineService`. Custo medido: abaixo do
  ruído entre rodadas num build de produção (~1,4 ms por requisição com e sem
  o log) e ~0,7 µs por chamada de service. Ver "Performance log" no
  `README.md`.

- `pnpm run test:perf` roda o `e2e` duas vezes com o log de performance
  ligado, no banco do seed e no mesmo banco com dados em massa
  (`test/fill/`, ~827 mil linhas em 7 s na escala 1, em cursos `bulk-*`
  próprios), e relata as rotas cujo tempo de SQLite cresceu e as SQL lentas
  só no banco cheio (`test/perf/`). `TEST_PERF_LOG` e `TEST_FILL` fazem cada
  metade à parte. Uma rota só é acusada quando cresce 2× ou mais e chega a
  10 ms no banco cheio (`--threshold`, `--floor`): abaixo disso uma oscilação
  trivial dobra uma rota rápida.

### Changed

- A aba "Estudantes" do professor reúne turma, notas e presença: a aba
  "Notas" saiu da faixa, e o card do curso na sidebar liga as três páginas
  (`studentsNav`). As URLs não mudaram. Para o aluno, a página de presença
  segue sem card e sem aba ativa.

- A aba "Repositórios" saiu da faixa: os repositórios ficam sob "Materiais",
  com um link no fim do card do curso quando há algum visível.

- Nova ordem das abas do curso: Início, Agenda, Estudantes, Materiais,
  Avaliações, Questões (Estudantes e Questões só para o professor). A aba
  "Relatos" saiu: o card do curso na home do professor liga os relatos.

- A barra lateral, a `/home` e o `/calendar` mostram ao admin só os cursos de
  que ele participa (leciona ou está matriculado), como já era para os outros
  papéis. Antes carregavam todos os cursos da instância em toda página. Um
  curso que o admin visita sem participar continua com o cartão na barra.

- **Quebra a API REST:** toda rota de lista responde `{ items, next, prev }`
  em vez de um array. `GET /api/course` e `GET /api/user` são paginadas por cursor
  (`limit`, padrão 100 e máximo 500, e `after` ou `before`); as outras 17
  devolvem tudo com os dois cursores nulos até serem paginadas. O cursor de curso é o id mascarado
  (`src/utils/cursor.ts`), o de usuário é o `username`. `GET /api/user` não
  aceita mais `take`. Os services paginados ganham `findPage` e `count`;
  `findMany` continua devolvendo array. A CLI segue `next` em toda lista.
  Contrato em `dev/specs/to-review/paginacao-das-listas.md`.

- `/admin/courses`, `/admin/users`, `/admin/disciplines`, `/admin/editions` e
  `/courses` mostram uma página de 50 linhas lida pelo servidor
  (`PaginatedTable` com cursor; na grade de `/courses`, `CursorPagination`),
  com o total ao lado dos links. `?limit=` (1 a 500) troca o tamanho da
  página e segue nos links: `?limit=2` mostra a paginação com os dados do
  seed. Os formulários dessas páginas postam para a URL em que estão
  (`actionHref`), então o resultado volta na mesma página da lista. Um cursor
  ilegível, ou que leva a uma página vazia, mostra a primeira página
  (`readPage`, em `src/utils/list-page.ts`). `/admin/users` passa a ordenar
  por `username` (antes, os mais recentes primeiro) e `/admin/disciplines`
  por slug (antes, por nome). `/admin` conta disciplinas, edições e edições
  abertas em vez de carregá-las.

- **Muda a API REST:** `GET /api/discipline` e `GET /api/edition` são
  paginadas por cursor, com `limit`, `after` e `before`. O cursor é o slug.
  Disciplinas saem por slug crescente (antes, por nome); edições continuam
  da mais recente para a mais antiga. `discipline` e `edition` ganham
  `findPage` e `count`.

- O banco de questões do professor (`/<curso>/questions`) lê uma página por
  vez do servidor. Filtros (`status`, `type`, `tags`) e ordenação (`sort`,
  `dir`) ficam na URL e vão ao service; mudar um deles volta à primeira
  página. As colunas título, tipo, status e atualização ordenam; a de tags
  só filtra. Tipo e status ordenam pelo nome guardado no banco e o título
  byte a byte, não mais pelo rótulo traduzido. O menu de tags vem de
  `question.tags`, com as tags do banco inteiro. `question` ganha `findPage`
  (com `sort`: `slug`, `title`, `status`, `type` ou `updated`, nos dois
  sentidos), `count` e `tags`. O cursor é o par (valor da coluna ordenada,
  id), feito com `encodeKeyCursor`, `pairWhere` e `scanDirection` de
  `src/utils/cursor.ts`; ele carrega a ordem, e usado em outra é `400`.

- **Muda a API REST:** a lista `GET` de questões de um curso é paginada por cursor,
  com `limit`, `after` e `before`, em ordem de slug.

- As filas de relatos, `/admin/reports` e `[course]/reports`, leem uma página
  do servidor por cursor (`report.findPage` e `report.count`, por `id`
  crescente), com anterior/próxima e o total abaixo dos cartões. A regra de
  `report.read` já estava inteira no `where` da consulta, então as páginas
  vêm cheias; `findPage` lança `NotAllowed` se a consulta devolver um relato
  que o ator não lê. Os filtros de status e tipo mantêm `limit` e voltam à
  primeira página. O seed ganhou um relato `CONTENT` aberto.

- **Muda a API REST:** `GET /api/report` é paginada por cursor, com `limit`,
  `after` e `before`, em ordem de id (antes, de `createdAt`).

- A "Visão do estudante" da página da prova do professor usa a moldura
  (`QuestionFrame`) e os campos de resposta (`AnswerField`) da tentativa do
  aluno, extraídos de `ExamAttempt`, com a forma pública e o embaralhamento
  do servidor. As respostas ficam só na página: nada é salvo, enviado ou
  guardado como rascunho. `ExamQuestionsList` e `ExamQuestion` saíram.
- As tabelas de resultados, estatísticas e exceções da página da prova usam
  `ui.Table`. Resultados e estatísticas ordenam por qualquer coluna, e a
  questão aparece como `Qn. título`, ordenada pela ordem da prova. A tabela
  de exceções tem três colunas: o aluno com a observação abaixo, o horário
  efetivo com o que mudou abaixo (`+30 min · remarcada`) e ações em ícones.
- `ui.Table` tem cabeçalho em `base-200/50`, sombra opcional (`shadow`),
  mensagem de tabela vazia (`empty`) e só ordena com duas linhas ou mais.
- `/design/components` mostra uma instância por componente, com botões que
  trocam a variante e gravam a escolha na URL (`VariantPicker`).

- Início e fim de curso e de edição são datas do calendário, não instantes:
  `Course.startAt`/`endAt` e `Edition.startAt`/`endAt` viraram
  `startDate`/`endDate`, `String` `YYYY-MM-DD` (tipo `IsoDate`, schema
  `isoDate`, `format: date` no OpenAPI). Um curso está em andamento enquanto
  `startDate <= hoje <= endDate` no fuso do servidor, com o fim inclusivo, e
  a semana 0 é a semana ISO que contém `startDate` (`courseWeekZero` não tem
  mais fuso nem `+12h`). Isso corrige o curso que pulava uma semana aos
  domingos e os testes de agenda e de chamada que falhavam nesse dia
  (`story-da-chamada-falha-aos-domingos` e `testes-de-calendario-falham-no-domingo`).
  Uma edição de um dia só é válida (`endDate >= startDate`). O snapshot do
  OpenAPI e o client da CLI foram regenerados; o código da CLI que usa os
  campos novos vem em seguida. Spec em
  `dev/specs/to-review/datas-de-curso-como-data.md`.

### Fixed

- Rodar um código no runner leva o terminal para a tela quando ele está
  abaixo da dobra, depois que o painel termina de abrir. Antes a saída ficava
  fora da vista até rolar a página, e o xterm.js, que não desenha fora da
  viewport, nem a punha no DOM: era a causa das falhas intermitentes de
  `test/grading-code-answer.spec.ts` sob carga.

- Consultas cujo custo crescia com o banco inteiro, achadas por
  `pnpm run test:perf` (issue `consultas-que-crescem-com-o-banco`, fechada).
  A correção automática de objetivas (`exam.releaseGrades`,
  `response.settleExpired`) contava os feedbacks de cada submissão agregando
  `Feedback` inteira (172 ms com 168 mil feedbacks); `gradingJob.summary` e
  `requeueFailed` filtravam a fila a partir de `GradingJob` (141 ms); toda
  leitura de convite agregava `InviteRedemption`. As três partem agora das
  linhas lidas. `/admin` pede só os convites de professor
  (`invitedRole`, filtro novo em `GET /api/invite`) e `User` tem índice em
  `role`. Abrir uma prova que só fixa versões varria `QuestionData` (até
  24 ms): o filtro vazio de ids virava `1=0 OR …` e desligava o índice.

- Os blocos de código cercados (```` ```python ````) do enunciado e dos demais
  textos de uma questão saem com o realce do Shiki, nos temas claro e escuro do
  site, em vez de um `<pre>` sem cor: na prova do aluno, na prévia da prova, na
  página da questão, na revisão da tentativa e na correção. O servidor realça
  os blocos (`highlightQuestionCodeBlocks`) e o island os põe no lugar pelo
  `CodeBlockProvider` do mdq-js, então o navegador não carrega o Shiki. A
  questão `recursion-basics` do seed ganhou um bloco em Python.

- Enviar duas vezes o mesmo código de uma questão de código não conta mais um
  envio a mais. Se o texto é idêntico ao de qualquer envio anterior da questão
  na tentativa (não só o último, então A, B, A não paga o terceiro) e o job
  dele está na fila, rodando ou concluído, `response.submit` não cria submissão
  nem job, não consome tentativa nem gera desconto, e a tela mostra "Este
  código já foi enviado" com o resultado existente. Vale também para prática e
  para a simulação do professor, onde evita trabalho repetido no worker. Um
  job `FAILED` ou `CANCELLED` não tem resultado para mostrar: o reenvio
  idêntico cria um job novo (não gasta tentativa, pois só job `DONE` gasta).

### Migração

`Response.preview` é uma coluna nova, `BOOLEAN NOT NULL DEFAULT false`: a
migração é aditiva e as linhas existentes ficam como tentativas comuns.

A release que levar a mudança das datas escreve uma migração que remove as colunas
`startAt`/`endAt` de `Course` e `Edition`; o `prisma migrate diff` para por
perda de dados. Edite a migração para copiar os valores antes de remover. O
Prisma grava `DateTime` no SQLite como texto ISO (`2026-09-28T03:00:00.000+00:00`),
e a data é a regra de hoje, válida para os dois formatos gravados (meia-noite
local e meia-noite UTC) em fusos entre UTC-12 e UTC+12: o instante mais doze
horas, lido em UTC.

```sql
UPDATE "Course" SET
  "startDate" = strftime('%Y-%m-%d', "startAt", '+12 hours'),
  "endDate"   = strftime('%Y-%m-%d', "endAt",   '+12 hours');
UPDATE "Edition" SET
  "startDate" = strftime('%Y-%m-%d', "startAt", '+12 hours'),
  "endDate"   = strftime('%Y-%m-%d', "endAt",   '+12 hours');
```

Num `INSERT INTO "new_Course" ... SELECT` de `RedefineTables`, use a mesma
expressão `strftime(...)` no lugar de `"startAt"`/`"endAt"`. Se a coluna
guardar milissegundos desde a época (inteiro), use
`strftime('%Y-%m-%d', "startAt" / 1000 + 43200, 'unixepoch')`; confira com
`SELECT typeof("startAt")` antes. Testado contra uma cópia do `dev.db` com o
schema antigo: as seis linhas saíram com `YYYY-MM-DD` válido e nenhuma ficou
nula.

### Fixed

- As páginas de admin contam em vez de carregar: `/admin` usa
  `user.countByRole` e `course.count`, `/admin/disciplines` e
  `/admin/editions` usam `course.countBy`. Com 300 cursos e 5 mil usuários,
  `/admin` foi de 162 ms para 5–8 ms de SQLite e as outras duas de 60–70 ms
  para 1–3 ms. A página de uma tentativa carrega só as respostas e os
  feedbacks daquele aluno, e só as questões da prova, em vez da prova e do
  banco inteiros.

- Listar os feedbacks de um curso ou de uma prova não percorre mais a tabela
  `Feedback` inteira: `feedback.findMany` parte das provas do curso
  (85 ms → menos de 1 ms com 160 mil feedbacks no banco). Índices novos em
  `Feedback.rubricId`, `Submission.questionId`,
  `QuestionsForExam.questionRefId`, `Rubric.questionRefId`,
  `AnswerEditField.questionId` e `QuestionRef.latestId`, que eram varridas ao
  editar uma rubrica ou apagar uma questão.

- O `op` das linhas `slow-query` nomeia a chamada de service que rodou a
  consulta também quando a página chama services em paralelo; antes nomeava a
  última chamada iniciada.

- O servidor travava durante uma prova com workers corrigindo a fila (502 e
  timeouts na `teste2-elm`). `Submission` não tinha índice por tentativa e
  questão, e o `claim` procurava autosaves não enviados varrendo a tabela
  inteira uma vez por linha, de forma síncrona: com 48 mil submissões cada
  `claim` segurava o event loop por 2 s. `Submission` ganha o índice
  `(responseId, questionId)`, e a busca (`unsentAutosaveSql`) parte das
  tentativas abertas e lê só a submissão mais nova de cada questão. Também
  ganham índice `Enrollment (courseId, status)`, `ResponseRef (examId)`,
  `GradingJob (state, leaseUntil)` e `QuestionRef (courseId)`. O teste de
  carga aceita `--history N`, que enche o banco com autosaves de uma prova
  antiga; sem isso ele não reproduzia o problema.
- Custo por requisição durante a prova. A página consulta os envios
  pendentes de todas as questões numa requisição só
  (`gradingJob.forStudentQuestions`), em vez de uma por questão a cada 5 s, e
  o servidor só lê o documento da questão quando há relatório para mostrar.
  As regras de permissão da prova carregam só a matrícula do ator
  (`enrollmentsOf`), não a turma inteira. `validateApiKey` grava
  `ApiKey.lastUsedAt` no máximo uma vez por minuto, não em toda requisição
  do worker.
- Custo de salvar uma resposta. A action `exam.answer` usa
  `response.answer`, que grava como `response.submit` mas devolve só a
  tentativa e a chave `answerHistory`: o save deixa de reler a prova inteira
  e de carregar todas as submissões da tentativa duas vezes (custo que
  crescia a cada autosave), e lê curso, prova e exceção uma vez só. Um envio
  de código cai de 46 para 22 queries. `validateSession` lê sessão e usuário
  numa query. `readAnswerHistory` saiu.

## 0.4.0 (2026-11-13)

### Added

- Questões `code` corrigidas por workers externos. O servidor
  hospeda o tipo `code` do mdq; `meta.worker`, `meta.attempts` e
  `meta.penalty` vão para `QuestionRef`, e o push recusa fonte de teste sem
  `text` e item manual de rubrica com valor. `response.submit` e a Action
  `exam.answer` aceitam `kind: "SUBMIT"`, que cria um `GradingJob` na
  transação do save: trabalho `QUEUED` anterior é cancelado, `CLAIMED` recusa
  com 409, envios esgotados recusam com 409 fora de `PRACTICE`, e nada disso
  faz um autosave falhar. Fechar a tentativa promove o último autosave a
  `FINAL`; tentativa cujo prazo venceu é promovida no próximo `claim`. Fila em
  `GradingJobService` e em `POST /api/grading-jobs/claim`,
  `/{submission}/renew`, `/fail` e `/result`, só para chave `BOT`, com lease
  (120 s, máximo 600 s) e `FAILED` depois de 3 falhas. O runner report vira
  `PRETEST_FAILED` (sem custo) ou nota por `scoreCode`, num feedback do bot.
  A nota da questão é `max(score_i - penalty x e_i)` com piso 0, em
  `src/services/exam-result.ts`. Um pass humano fecha o trabalho aberto.
  Actions `gradingJob.summary`, `requeueFailed`, `forStudent` e
  `forInstructor`. Um lease vencido não bloqueia novo envio. Nas telas de
  correção, a resposta que conta de uma questão `code` é o envio que dá a
  nota, com o desconto. Na prova, a questão `code` abre no editor com o
  `template`, mostra os testes públicos, roda os pré-testes no navegador
  (modo de teste do plugin Elm) antes de enviar, e mostra o contador de
  envios, o estado da fila e o resultado de cada envio; a revisão lista os
  envios com nota e desconto. A correção da questão ganha o painel da fila
  (contagem por estado, falhas com `lastError`, reenfileirar, worker visto há
  quanto tempo) e o report por caso de cada envio. A CLI resolve as fontes de
  teste linkadas no push e ganha o cliente das rotas da fila. O
  `workers/chalk-worker` faz claim, corrige em sandbox com o `chalk-grader`,
  renova o lease e devolve o runner report. O seed traz a questão `elm-soma`
  em `cs101` com envios em cada estado.

- Card do curso na sidebar. A página passa `nav` ao `AppLayout` (tipos em
  `src/utils/course-nav.ts`, no máximo dois níveis) e o card toma o lugar da
  linha do curso: código, aba, contexto (título da prova) e links em
  acordeão; o item atual vira texto e os links para a própria página viram
  âncoras marcadas pelo scroll. Ligado na página da prova (`examNav`), que
  perde o link "Voltar para avaliações", e nas abas de provas (uma seção por
  tipo), recursos (um item por grupo) e agenda (um item por semana, as
  passadas num acordeão), em `src/utils/course-tabs-nav.ts`. Provas práticas
  não ganham links de correção nem de revisões.
- A aba Relatos do curso perde o contador de abertos: era uma consulta a cada
  página do curso. O número segue na home do professor.

- Escrita condicional (ADR 0013). Toda escrita de um service cujo modelo tem
  `updatedAt` aceita `expectedUpdatedAt` e falha com `PreconditionFailed`
  (412, com o `updatedAt` atual ou `null`) quando a linha mudou ou não existe;
  sem a opção, segue last-write-wins. O REST traduz `If-Match: "<updatedAt>"`
  e `If-None-Match: *` (só `PUT`) em `PUT`, `PATCH` e `DELETE`, devolve
  `ETag` no `GET` e nas escritas de rotas versionadas, aceita os sufixos
  `-gzip`/`-zstd`/`-br` que o proxy acrescenta e recusa com 400 ETag
  malformado ou cabeçalho em rota sem versão. O `updatedAt` é estritamente
  crescente por linha, comparado em ms; escritas em filhos possuídos e
  escritas derivadas (lista na ADR) movem a versão, cache (`zipHash`) não.
  Linha oculta ao ator responde como ausente. O caminho do aluno (salvar,
  entregar, iniciar) nunca checa versão. `Discipline` ganha `updatedAt`;
  rubrica e itens passam a expô-lo. Snapshot OpenAPI e cliente da CLI
  regenerados; o cliente gerado agora envia `if_match`. `rest.batch` não
  repassa os cabeçalhos.
- As Astro Actions que editam uma entidade enviam o `updatedAt` que a página
  carregou (campo opcional `updatedAt`, texto ISO) e repassam como
  `expectedUpdatedAt`; versão velha responde `PRECONDITION_FAILED` com "Alguém
  alterou isto desde que você abriu a página", e a ilha mostra o texto. Cobre
  `admin.updateDiscipline`, `question.updateStatus`, `report.triage`,
  `regrade.accept` e `reject`, `grading.gradeRubric` (só ao revisar uma nota
  com `ref`) e as de rubrica (`rubric.addItem`, `edit`, `splitItem`,
  `renameGroup`: versão da rubrica para base, adição e renomeação, do item
  para valor, remoção e divisão). `grading.state` devolve as versões da rubrica,
  dos itens e da nota revisável; `question.updateStatus` e `report.triage`
  devolvem o `updatedAt` novo, e as demais ilhas o releem. Ficam sem versão:
  as ações de criar uma nota, `grading.willNotGrade`, os deletes de um clique e
  `rollCall.update` (mescla por aluno e o `updatedAt` muda a cada check-in).

- O Markdown aceita comentários HTML (`<!-- -->`, que somem do resultado) e as
  tags `details` (com `open`), `summary`, `kbd`, `sup`, `sub`, `mark` e `br`.
  O HTML final passa por `sanitize-html` com lista explícita de tags,
  atributos e protocolos (`http`, `https`, `mailto`, relativos); a política e a
  ordem das transformações estão em `src/utils/markdown.ts`.
- Remover uma tentativa registra em log uma linha JSON `answer-history.removed`
  (curso, prova, tentativas, campos, lotes, edits, `byteCount` e `storedBytes`
  estimado) quando ela tinha histórico de edição, e `pnpm run manage
  answer-history-stats <curso> [prova] [--json]` imprime o que o histórico
  ocupa por prova (tentativas, incompletas, edits, bytes, mediana e máximo por
  tentativa). Só leitura. O gancho de `Course` (remoção de curso) ainda falta.
- Núcleo independente de histórico de edição de respostas: codec de tuplas
  versionadas, replay UTF-16, agrupamento com estatísticas Welford, lotes
  imutáveis, ACK idempotente e checkpoints recuperáveis entre sessões de relógio.
  Persistência transacional IndexedDB de texto/checkpoint/outbox e coordenador
  por tentativa com envio agregado, retry, reconciliação, transferência de
  ownership e lacuna explícita. Validados com transporte
  injetado e storage browser real, sem endpoint ou integração com o salvamento
  de provas. Adaptador de isolamento (`AnswerEditAdapter`): nenhuma falha do
  monitor, do storage ou do transporte atrasa ou impede digitar, salvar e
  entregar (teste de injeção de falha no navegador). Ligado à página de prova,
  com carga adiada do código; a mesma injeção de falha roda contra a página real
  (`exam-answer-edit-isolation`).
  A página registra a causa de cada edit (digitação, colagem, exclusão, desfazer,
  refazer, composição) a partir do `beforeinput` da textarea e dos user events do
  CodeMirror, sem mudar o mdq; tipos desconhecidos e arrasto são `other`
  (`input-kind.ts`, `exam-answer-edit-kind`). O monitor segue só questões `essay` (inclui a
  redação de código) e não tem fallback em `localStorage`: o rascunho local da
  página recupera o texto, e uma queda do navegador perde só histórico ainda não
  persistido (lacuna). As menções ao fallback nas entradas abaixo ficaram obsoletas.
  O coordenador nunca bloqueia o campo: abre sempre com um handle, reconcilia
  com o servidor em segundo plano e, em divergência, adota nova base com lacuna
  registrada em vez de exigir escolha do aluno.
- Histórico de edição de respostas abertas, de ponta a ponta. O navegador envia
  os lotes do monitor ao servidor (Actions `answerHistory.inspect` e `send`),
  que os valida por replay e os grava em tabelas próprias, sem tocar em
  `Submission`, com limites, janela de atraso de 30 s e idempotência; lacunas
  chegam como marcadores. A chave é por prova (`Exam.answerHistory`): ligada por
  padrão em `EXAM` e `QUIZ`, desligada em `PRACTICE`, e o instrutor a muda por um
  toggle na página da prova (`exam.setAnswerHistory`); desligar alcança as páginas
  abertas e o servidor recusa lotes depois disso. A chave local de
  desenvolvimento foi removida: sem a chave da prova, nenhum código do monitor é
  carregado. A página da tentativa do instrutor mostra o resumo por resposta
  (tempo ativo, colagens, lacunas, horários de recebimento); o aluno não vê o
  histórico. Nenhuma falha do histórico afeta salvar ou entregar. Spec:
  `dev/specs/to-review/historico-de-edicao-no-servidor.md`.
- Ponte JSON-RPC `rest.batch` para operações REST JSON com verbo homogêneo,
  execução sequencial e resultados individuais, sem HTTP interno ou transação
  global. Reutiliza schemas, handlers e autorização do REST e limita tamanho
  do envelope, quantidade de operações e payload por item.
- Grading bots: a request authenticated by a `BOT` API key writes feedback
  under the key's name (a slug), never as a human, so the submission reads
  "Graded automatically". `chalk codehood autograde` (in the chalk project)
  uses one to grade code answers in a sandbox from the course's `graders/`.
- Feedback `notes`: text for the instructor only, such as signs of tampering
  found by a bot. The grading page shows them with a "suspicious" badge.
- Code runs in the browser: an editor (CodeMirror, VS Code keys) with a
  terminal and a Run button, for JavaScript, TypeScript, Lua, Python
  (Pyodide) and Prolog (SWI-Prolog). Code resources and `run` blocks in
  markdown notes are runnable; code essay answers can be tested before
  submitting (`allowCodeRun` on the exam, on by default only in PRACTICE);
  the grading page runs a student's submission. Student code runs in a
  Worker on a separate origin (`RUNNER_ORIGIN`, unset turns it off), never
  on the server. Design: `dev/rfc/ambiente-de-execucao-no-cliente.md`.
- Elm in the client runner, with no DOM: Run compiles the files with the
  Guida compiler (Elm 0.19.1, in JavaScript), runs the entry module's
  `tests : Test` with an `elm-test` style report, then opens the Elm REPL
  with the module imported (`value : Type`). Script mode stops after the
  tests (exit 2 when one fails). Type errors are underlined in the editor.
  Packages are fixed (`elm/core`, `json`, `random`, `parser`, `regex`,
  `time`, `bytes`, `elm-explorations/test`), compiled at build time from
  sources under `src/runner/elm/packages/`; a run never touches the network.
  Spec: `dev/specs/to-review/runner-elm.md`.
- Grading rubrics: each question of an exam gets a rubric of items with a
  signed value, a private comment and feedback for the student. Items sharing
  a top-level group path (`Recursion/Wrong: ...`) exclude each other. The
  score is the base plus the applied items plus an adjustment, clamped to
  [0, 1], and changing the rubric recomputes the grades already given, with a
  warning that counts the released ones. Splitting an item flags its answers
  "to review". The rubric starts from the question's `privatePayload.rubric`
  when grading begins and is editable over REST, so the CLI and bots can
  apply items too.
- One-answer-at-a-time grading: `grading/<question>` shows one answer with
  the rubric panel and keyboard shortcuts (digits and letters pick items,
  Enter saves and moves on, `n` adds an item, `e` edits the rubric).
  Identical answers come in a row. The old list is at `?view=list`.
  Students see the applied items and their feedback once grades are
  released.

### Changed

- O breadcrumb abre o conteúdo da página e, no desktop, sobe para dentro da
  barra do topo ao rolar (sticky, sem fade). Aparece também no celular. A
  raiz é o ícone do curso, e a home do curso não tem breadcrumb.

- Controles locais do histórico de respostas expiram após 30 minutos configuráveis,
  sem expirar batches pendentes. ACK validado libera o batch, e o commit coerente
  remove sua outbox durável. Checkpoint v2 preserva base confirmada sem cadeia eterna
  de recibos e migra v1 validado. Relógio de retenção persiste entre reloads;
  observações consumidas perdem o payload e associações expiradas são recusadas.
  Carga de 54.000 operações confirmou estabilização do checkpoint dentro da janela.
  Vazão alta ou pendências offline ainda podem exceder 2 MiB, com recuperação textual
  e lacuna explícitas, sem truncar a resposta. Sem mudança na retenção do servidor.
- Fallback do histórico de respostas compensa escritas que retornam após logout
  e repete a limpeza de gerações conhecidas com prova de revogação, preservando
  outros owners e gerações não revogadas. Falhas de limpeza continuam explícitas.
  Não há garantia de apagamento físico completo: perda concorrente de entradas
  do índice e rotação tardia de token permanecem na issue de logout.
- Coordenador do histórico de respostas retenta falhas de transporte com backoff
  exponencial e jitter, expõe conflitos desde a primeira recuperação e consulta
  o fallback de texto mesmo quando há um checkpoint principal mais antigo.
  Commits principais removem o fallback anterior, e checkpoints ilegíveis não
  são sobrescritos durante a recuperação.
- A question of the new mdq `code` type is refused with a validation error
  ("Question type "code" is not supported yet.") until Codehood can answer and
  grade it. See `dev/issues/suporte-ao-tipo-code-do-mdq.md`.
- Fonts are served by Codehood itself instead of Google Fonts: no page
  contacts a third-party host, and the first visit no longer waits for one.
- Tests run in two scopes: `pnpm run test:unit` (no server, spec files in
  parallel, about 30 s) and `pnpm run test:e2e` (spec files in parallel, one
  server and database per worker, about 3 min). `pnpm test` runs both.
- Two test runs started together in different checkouts no longer pick the
  same port: a run reserves its ports with lock files.
- The instance is configured in `codehood.config.ts` (or the file
  `CODEHOOD_CONFIG` points at). Address, locale, time zone and runner origin
  are build-time constants there; `PUBLIC_URL`, `CODEHOOD_LOCALE`,
  `SERVER_TZ` and `RUNNER_ORIGIN` no longer reach the build. `pnpm run
  package` takes the instance's file with `--config`.
- Runner languages are plugins listed in `runner.languages`. Without the
  key an instance runs Python, JavaScript and TypeScript; Lua, Prolog and
  Elm must be listed (`src/runner/plugins/`). The plugin contract is the
  workspace package `@codehood/runner-api` (`packages/runner-api`); the
  runner core (sandbox, protocol, `RunnerHost`, bundle build) is
  `@codehood/runner` (`packages/runner`).
- The runner has suites of its own, outside `pnpm test`: `pnpm run
  test:runner` for the core and `pnpm run test:plugins` (one project per
  language) for the plugins, each against a small static server. Every
  plugin passes the contract of `@codehood/runner/testing/contract`. The
  main suite keeps the pages, the endpoint and JavaScript.
- Scheme in the client runner, as the installable plugin
  `@codehood/runner-scheme` (BiwaScheme), not a default language. An error
  points at the line where its top-level form starts. A plugin installed as
  a package now finds its runtime among its own dependencies.
- REST e RPC documentam sessão OU Bearer. Credenciais simultâneas são
  rejeitadas antes da validação; cookies alheios não conflitam. Mutações JSON
  em `/api/` e `/rpc` com Origin externo também exigem Bearer válido.
- The session cookie is `__Host-session` in production (logs everyone out
  once on upgrade).
- The exam submit dialog warns about unanswered questions: it lists them
  ("Q1, Q4 and Q5") up to five, and gives only the count above that. Its
  text now says the student can no longer change the answers, since the
  instructor may still reopen an attempt.
- Ordering questions reorder by drag and drop (mdq-js): a handle on each
  line, with arrow keys for the keyboard. The design page of questions shows
  the type.

### Fixed

- `GET /api/course/.../submission/{publicId}/feedback` devolvia o feedback de
  todas as submissões do curso: o filtro da query descartava a submissão do
  caminho. A listagem de uma coleção aninhada agora mantém o que o caminho
  fixa (`src/api/registry/crud.ts`).
- Exam attempt: when the session ends mid-exam (logout elsewhere, password
  reset, cookie cleared), the page shows a persistent notice with a link that
  opens the login in a new tab and returns to the exam; the typed answers stay
  and are sent once the student logs in again, and the notice goes away by
  itself. The finish says the same instead of "Fix the errors". A save error
  without a message no longer renders empty. At the deadline, a button copies
  the answers that did not reach the server. `loadCourse` redirects a
  logged-out visitor to `/login?next=<path>`.
- An action wrapped by `withServiceErrors` (`exam.answer`, `exam.setAnswerHistory`
  and others) answers 401 to a caller without a session, instead of 400.
- Exam answers delivered a few seconds after the deadline are no longer lost:
  the server accepts `exam.answer` for 10 s past the attempt's deadline
  (`EXAM_ANSWER_GRACE_MS`), and the page keeps resending until the grace ends.
  The student's countdown is unchanged. The attempt page of the instructor
  flags an answer recorded after the deadline.
- Exam attempt: every typed answer (short answer, essay, numeric text) keeps
  a local draft in the browser, not only code. After a reload, crash or closed
  tab during an outage, the text is restored and sent when it is newer than the
  saved answer; the draft goes away once the server holds the same text.
- Exam answers that fail to save are retried by themselves (backoff up to
  30 s, with jitter) and at once when the browser comes back online. A save
  that gets no reply in 15 s counts as a lost connection, so one hung request
  no longer blocks every question. A failed older save is never resent after a
  newer one.
- Near the deadline the page sends every pending answer, trying again each
  second from 10 s before it. If time runs out with answers the server never
  received, the page names those questions instead of only saying "Submitted"
  and keeps their text on screen.
- The exam page asks for confirmation before closing while an answer is not
  saved.
- A submit that cannot reach the server shows an error and can be tried again,
  instead of leaving the page busy.
- Opening a submitted or closed exam no longer deletes a local code draft that
  differs from the saved answer.
- A saved essay answer shows in its text field when the exam page loads (mdq-js
  `Essay` sent it as a `value` attribute, which a `<textarea>` ignores).

## 0.3.2 (2026-11-05)

### Fixed

- `codehood-manage` failed on a deployed instance since 0.3.0 (`Cannot find
  package 'mdq'`): `dist/manage.mjs` left every package external, and the
  linked `mdq` is a dev dependency that a production install leaves out. Only
  `dependencies` stay external now.

## 0.3.1 (2026-11-05)

### Fixed

- Questions stored by 0.2 broke every instructor page that lists them (home,
  course home, question bank) with a 500: 0.3 reads the whole document from
  the private column, which 0.2 filled with only the half the public column
  leaves out, in an older mdq spec. `manage upgrade-questions` rewrites them
  (merges the halves; `preamble` opens the `stem`, essay `input` becomes
  `content`, short answer `oneOf` becomes `accept`) and relabels each version
  so the next push of the unchanged file appends a version instead of a 409.
  Run it once after deploying.
- A roll call URL whose time slot is not a slug answers 404 instead of 500.

## 0.3.0 (2026-11-04)

### Added

- `defineService` (`src/db/define-service.ts`) builds a service from `op({
  args, returns, run })` operations written against a transaction. Only the
  operations a service provides exist on its type, so calling a missing one is
  a compile error. All 26 services moved to it; `CrudBase` and the `@Validate`
  decorator are gone.
  Reads declare `op({ transaction: false })` and run on the client (or the
  caller's `tx`) without opening a transaction.
- `src/auth/access.ts`: ordered access levels. Someone outside the course gets
  403 on a draft and on a published exam alike, without revealing that it
  exists.
- `src/services/question-status.ts`: the question status transition table and
  who may see a question in each status.
- `src/services/exam-state.ts`: `ExamSchedule`, `hiddenFromStudents` and a
  marked `PersonalTiming`.

- Hidden questions. `HIDDEN` withdraws a published question from students
  while it stays editable and stays in the exams that pin it. The question
  bank's status button now moves a published question to Hidden and back,
  instead of to Archived, which is what deleting a question does.
- `FILE` resources over the REST API. The `data` of a `FILE` names its blob
  by sha-256 (`{type, filename, hash}`). When the server lacks the blob, the
  same `PUT`, `POST` or `PATCH` goes as `multipart/form-data`, with the JSON
  body in a `json` part and the bytes in a part named by the hash. Bytes
  always arrive with their owner, so the uploader's quota is charged in the
  same transaction. Any route opts in with `inMultipart: "json"`, or with
  `withFiles` on `CRUD()`.

- `pnpm run db:seed:cli` pushes a full course, `pyxel101` (Python and games
  with Pyxel, 16 weeks), with `ch push` as `ada`, from a copy in
  `tmp/pyxel101/` with the edition and dates moved to the seed's current
  term. The course is written as an instructor would want it, so the push
  reports what Codehood cannot do yet; `cli/seed/GAPS.md` records each gap.
  The seed now creates the `pyxel101` discipline and a fixed CLI key for
  `ada`, `dev-ada-cli`.
- English and Brazilian Portuguese UI: every interface string comes from the
  Paraglide catalogue (`messages/en/`, `messages/pt-BR/`, exposed by
  `src/i18n/`), and the locale is fixed per installation at build time
  (`CODEHOOD_LOCALE`). Course content stays in the language it was written in.
- The instructor's home opens with today's meetings: each shows its hours
  and opens or links to its roll call, warning first when the roll call
  would open outside the meeting. It also lists courses with open content
  reports, leads each item with its count (`CountRow`), and, when nothing
  needs attention, names the next meeting or exam of either role. Exams in
  progress say how many students are answering now, regrade requests how
  old the oldest is, and dates are marked up as `<time>`.
- Answers are reviewed with the marks of the mdq library: the grading and
  attempt pages show each choice, fill-in or ordering answer in review mode
  (marks and feedback, the score still from the grading passes), and a
  student sees the same once grades are released, without the answer key. A
  fill-in answer with a blank no pattern settles is graded blank by blank: a
  percentage and a comment per pending blank, combined by the library into
  the question score (`grading.gradeBlanks`, stored in the new
  `Feedback.blanks`). The dev seed has one waiting in test 1 and one graded
  in quiz 1.
- Ordering questions: the student sorts (and, for code, indents) a pool of
  lines, which the exam page shuffles once per attempt. An untouched question
  counts as unanswered, and the submit dialog names it and points to "Keep
  this order". `codehood push` no longer refuses them. The dev seed adds one
  to quiz 2 and an `unmatched: manual` one to test 1, with a correct and a
  pending answer.
- Repositories: a course shares versioned file trees, pushed by the CLI from
  `repositories/`. Students clone them with `git clone` and get corrections
  with `git pull`, served as a read-only dumb-HTTP git repository built from
  the database (`/git/<token>/<slug>.git`, the token being the credential and
  rotatable by the instructor), or download a zip. A new Repositories tab
  lists them, each with a browsable tree that renders markdown, highlights
  code and shows images; lessons that link to a repository list it on their
  schedule card. REST: `/api/course/<course>/repository` and
  `/api/blob/missing`; blobs gain their git sha1.
- REST endpoints accept `multipart/form-data` uploads (`inMultipart`), capped
  at 16 MB. Astro's `checkOrigin` is replaced by an equivalent middleware that
  exempts requests authenticated by an API key, since the CLI sends no
  `Origin` header.
- Admin password reset: each row of `/admin/users` has a button that sets a
  new password for the account without the current one and ends every session
  it holds. Backed by `UserService.resetPassword` and the new
  `user.reset-password` permission, which only admins hold.
- Reports: any logged-in user sends a report (bug, suggestion, course content,
  other) from the user menu, the footer or the 500 page, with a screenshot of
  the page and up to three images. The author follows its status under the
  profile's Reports tab; the admin triages every report at `/admin/reports`,
  and the instructor the content reports of their course from its Reports
  tab. The REST API (`/api/report`) serves the same queue for triaging
  locally, with the status as the checkpoint.
- Blob garbage collection first removes the attachments of reports and
  resources whose owner was deleted by a database cascade.
- `/design/components`: the components that only show in special flows (check-in
  results, roll call page and projection, exam exceptions, grade release,
  regrades, question statistics) in each of their states, from fixtures.
- Regrade requests: after grades are released, a student contests the grade
  of one answer with a justification, within 14 days. The instructor answers
  from the exam's new Regrades page, accepting with a new score (a new grading
  pass) or rejecting with a reply; open requests show on the exam, grading and
  home pages, and resolved ones on the student's home.
- Question statistics: the exam's statistics table gains blank counts and
  each question's discrimination (corrected item-total correlation), flagged
  "review" below 0.2. The grading page of an objective question shows the
  answer distribution per choice or statement, and now loads the question
  version pinned by the exam (falling back to the latest, with a warning).
- Exam exceptions: the instructor grants one student extra time or a makeup
  date on a quiz or exam, from the exam page or the REST API
  (`.../exam/<slug>/exception/<username>`), and may reopen a closed attempt
  while the student's personal window is open. The server, grading queue,
  homes and calendar follow the personal window, and grades are not released
  while a personal window is still open or upcoming.
- Calendar feed: each user may create a secret `/calendar/<token>.ics` URL,
  from the new Calendar tab of the profile, that calendar apps subscribe to.
  It lists the meetings and published exams of the user's courses (cancelled
  meetings as `STATUS:CANCELLED`), skipping courses ended more than 60 days
  ago. The token is not an API key and opens nothing else.

### Changed

- `CRUD()` in `src/api/registry/crud.ts` only requires of a service the
  operations its routes call (`update: null`, `upsert: false`).

- `pnpm run dev` starts in about 3s instead of 10-30s. `pnpm run generate`
  skips the Paraglide compile and the route-pattern scan when their inputs
  are unchanged (`--force` runs them anyway), the Paraglide Vite plugin only
  recompiles on changes to `messages/` or `project.inlang/`, and the Vite
  watcher skips `cli/`, test runs, builds, `storage/` and the databases.
- Questions follow the current mdq spec through the `mdq` library, linked
  from the sibling `mdq-spec` checkout, instead of the server's own copy of an
  older format (`src/mdq/` is now a thin facade). Documents are validated by
  the library's schemas and model rules and stored with their choice ids;
  `publicPayload` is the spec's public form and `privatePayload` the whole
  document. A submission's payload is the spec's response (`"id"`, `["id"]`,
  `{id: true}`, a number or a string, `null` for skipped) and is checked
  against the pinned question version: an unknown choice is a 400. The
  question views are the `mdq/solid` components with `mdq/css/daisyui.css`.
  Grading follows the spec: the correct choices of a multiple-choice question
  are the ones scoring 1, short answers fold diacritics by default, and a
  fill-in scores the mean of its blanks. `codehood push` sends the parsed
  document as is, so `weight`, `grading`, `diacritics`, `unmatched` and
  blank patterns now reach the server, and essay and fraction numeric pushes
  no longer fail.
- An edition's term has at most two digits (`2026-1` to `2026-99`), slugs at
  most 200 characters and public ids at most 64.
- A meeting that ended earlier today stays in view until the day turns: its
  week no longer folds into "already held" on the schedule page, and it still
  shows in the course home's calendar and in `/calendar`'s upcoming list.
- Roll call page: students in name order, and a presence switch that saves
  as it flips instead of a checkbox and a Save button per row. The note
  hides behind an "Add note" button.
- Roll call projection: a bar under the code drains until it rotates, and a
  closed roll call shows a large button to reopen it.
- Roll call page: fixed-height rows, the note edited in a dialog, a saving
  spinner per row, errors in a toast and a present count in the toolbar.
- Student check-in confirmation: a celebration (check mark, confetti, party
  lights; static under reduced motion), a calmer "already recorded" state for
  a repeat scan, a welcome when the scan joins the course, a link to the
  course, and refusals that read clearly as "not recorded".
- Color follows meaning: an open exam is green ("Open now"), the admin role
  takes the accent instead of the warning orange, question feedback is a
  tint with a colored edge instead of a solid block, and the force-logout row
  action in the users table is a ghost button with a red icon.
- Nothing fades below WCAG contrast to say "past" or "draft": past calendar
  days use the muted color, a draft exam or row gets a dashed edge, the
  calendar's labels and the smallest badges are 11px, and a numeric or
  essay answer under review keeps a visible field border.
- The theme toggle follows the system again once the choice matches it,
  here or in the OS, and tracks OS changes live; it reports its state with
  `aria-pressed`. The mobile browser bar takes the theme's color
  (`theme-color`), and app pages open with a "Skip to content" link.
- The check-in pages are quiet: no tile wall behind the card and no tape on
  it (`CenteredLayout`'s `quiet`). Login and invites keep the full wall. The
  code field takes focus on load and says what to type.
- A released score gets the ipê bouquets and tape only from 70% up; a lower
  score shows the same card without them. The bouquets shrink on phones so
  the card no longer overflows.
- Highlighted code uses the Codehood palettes instead of GitHub's: the
  landing page's terminal in the dark theme, ink on the page color in the
  light one (`src/utils/code-themes.ts`).
- The daisyUI styles of the question components moved from mdq-js
  (`mdq/css/daisyui.css`) to `src/styles/mdq.css`, on the Codehood tokens.

### Fixed

- A REST request that fails with a bug on the server (any exception that is
  not a Codehood error, or a `RuleViolation`) answers in production with a
  bare 500 whose message says nothing about the exception; the exception goes
  to the server log instead. It used to carry the raw message of Prisma or Zod.
- Multipart uploads are capped at 2 in flight per user and 6 per server
  (`src/utils/concurrency.ts`). Past that the REST API answers 429 before
  reading the body, so parallel 16 MB uploads can no longer fill the memory.

- `course-access.ts` only counts ACTIVE enrollments as access to a course.

- Week 0 of a course is the ISO week (Monday to Sunday) its start date falls
  in, on the server and in the CLI, as the schema says. A Monday class of a
  course starting on a Wednesday used to land a week late. Editing a time
  slot's day, hour or duration, or a course's start, moves the events with
  it. `manage recompute-event-times` repairs events stored under the old
  rule (run it once after the release). `manage import-calendar` imports a
  `RECESS` as a holiday and warns that an event's own date and time are
  ignored.
- A page whose island throws while the server renders it answers 500 with
  the error page, instead of a response the browser waits on until it times
  out. HTML pages are rendered in full before they are sent, so they are no
  longer streamed.
- `UserService.updatePassword`, which sets a password without the current
  one, needs `user.reset-password`; a user could call it on their own
  account. Responses, submissions and feedback check their `response.*`,
  `submission.*` and `feedback.*` permission entries instead of local
  copies of the rules, so a refusal carries the entry's audit target.
- `CRUD()` asks the service for `create` and `upsert` only when the route has
  a create schema, so `rollCallApi` no longer casts its service to `never`
  and is type checked again. A route without a create schema no longer
  registers a `PUT`.
- Two concurrent upserts of the same new course or resource (two `PUT`s at
  once) no longer fail on the unique index: the upsert runs in one
  transaction, so the second one updates the row the first one created.
- `/getting-started` follows the CLI as it is: install, `codehood init`,
  `codehood login` (or a key generated on the page and pasted into
  `~/.codehood/credentials.toml`), the course files and `codehood push`, with
  transcripts taken from the real CLI. Students no longer get the "Set up the
  CLI" menu item, and the page tells them the CLI is for instructors for now.
  `cli/README.md` shows the real scaffold and the login step.
- The REST API answers broken business rules and unknown keys with a 4xx
  instead of a 500: an overlapping, empty or past-midnight time slot and an
  event on an unknown slot are 400 `invalid-data`; deleting a time slot with
  events, or an edition or discipline with courses, is 409 `not-allowed`;
  updating an unknown course, edition or discipline is 404. A `DELETE` under
  a course that does not exist is 404 instead of `{ deleted: false }`, and
  `POST /api/invite` takes the course by natural key only.
- The readonly and review samples of multiple choice and multiple selection
  on `/design/questions` each keep their own pick: they render as islands,
  so their radios no longer share a `name` across questions.
- The instructor's home no longer lists an exam that has not opened as in
  progress because a student has extra time. After an exam's window closes,
  its row counts the students still on personal time instead of "1 of 10
  submitted", and courses that share a code show their edition.
- Secondary text meets WCAG AA (4.5:1) in both themes. The new `muted` color
  (`text-muted`) replaces `text-base-content/40`, `/50` and `/60`, which fell
  to 3.2:1 in the dark theme and 4.05:1 in the light one, and also colors the
  DaisyUI parts that faded on their own: menu titles, table headers, stat and
  field labels, inactive tabs and placeholders.
- Form fields have a visible edge (WCAG 1.4.11, 3:1). Inputs, selects,
  textareas, empty checkboxes and radios, and the rows of choice questions use
  the new `field-border` color instead of DaisyUI's 20% border, which measured
  1.2:1 to 1.8:1.
- Review shows the student's choice: a disabled choice input no longer dims to
  20%, and the chosen row gets the primary border outside answer mode, as
  readonly already did.
- Keyboard focus is a 2px ring in the info color on every control. Sidebar
  links had only a background tint (1.1:1) and the rest the browser's 1px
  outline.
- Signing up through a roll call that acts as an invite no longer fails
  with an expired code when the page reloads after the code rotated, as it
  does when the form comes back with an error.
- Input schemas take a point in time as a `Date` or as an ISO 8601 string with
  an offset (the new `instant` in `src/core/schemas/base.ts`), so a JSON body
  can set an exam's `scheduledAt` and the other input dates. Strings without
  an offset, `null` on a required field and numbers are refused, where the
  `z.coerce.date()` of the course and edition inputs read them as some other
  date. The REST API's own coercion for exam exceptions is gone.

## 0.2.0 (2026-10-21)

### Added

- Forms are derived from the zod schema that validates the action
  (`src/forms/`, `src/components/form/`, ADR 0001). Each field shows its own
  error, `required`/`minlength`/`max` attributes come from the schema, and the
  same `<Field>` renders on `.astro` pages (works without JS, keeps what was
  typed, never echoes a password) and in Solid islands (`createSchemaForm`).
  A service can attach a message to a field with `FieldError`. Every form
  uses it, except the script-driven roster dialogs, the exam answers and the
  button-only forms: login, sign-up and invite acceptance, profile, admin
  (disciplines, editions, users, invites), check-in, roll call, grading. No
  action declares an inline schema any more: `admin.inviteInstructor` and
  `auth.createPersonalInvite` became one form action, and `profile.update` asks
  for GitHub and school id only of students (an instructor or admin without
  them could not save the profile before).

### Fixed

- GitHub usernames and school ids were checked only for being non-empty, so
  one could take the `!<username>` value stored for an account without them
  and block that account from being created. GitHub usernames now follow
  GitHub's rule and are stored lowercase without a leading `@`; school ids
  take letters, digits, `.`, `_` and `-`, narrowed per instance by
  `SCHOOL_ID_PATTERN`. Usernames may be typed in uppercase and are stored
  lowercase, and a new account cannot take a reserved name such as `me`.
- The schedule offered to open the roll call of past meetings, and of today's
  only one hour before it started, so in the morning the only button sat on
  an earlier meeting of the week. The button now shows on the meeting's own
  day, from midnight until the meeting ends.

## 0.1.0 (2026-10-15)

### Added

- Releases and deployment. `pnpm run release` writes the release's migration
  and checks it for dropped tables and columns, runs lint and tests, bumps the
  version and tags it. `pnpm run package` builds a tag into a tarball that a
  server runs after a production `pnpm install`, optionally rehearsing the
  migrations on a copy of the production database first. Migrations are now
  written once per release; development keeps using `db push`. The management
  CLI also ships bundled as `dist/manage.mjs`. A build-time `PUBLIC_URL` makes
  the server trust its reverse proxy's `X-Forwarded-*` headers, without which
  form posts failed the origin check behind HTTPS.
- Roll call. During class the instructor opens the roll call of a meeting
  from the schedule, or from the course home while the meeting is on, and
  projects a QR code with a code that changes every 15 s and is accepted
  for 30 s after it leaves the screen. The roll call stays open 15 min and
  can be closed early and reopened. A student scans the QR, or types the
  code at `/check-in`, and is marked present, logging in first when needed;
  a roll call marked as an invite also enrolls the student, or creates the
  account. Wrong codes are rate limited per user and per IP. The
  instructor's page lists every student, flags two students checked in from
  the same browser and those who joined in this class, and takes manual
  corrections with a note. The course's attendance page, linked from the
  grades table's new Attendance column and from the student's course home,
  counts meetings held before a student enrolled as absences shown as `-`,
  and downloads as CSV. Students see Present or Absent on past meetings in
  the schedule. The REST API reads roll calls and attendance, updates them
  by merge and deletes them; deleting a meeting that has a roll call answers
  409. On push, the CLI keeps a meeting with a roll call that left the local
  calendar and warns, unless `--drop-roll-calls` is given, and
  `codehood attendance` prints the attendance or writes the CSV.

- A resource may belong to one meeting of its course. It is listed under
  that meeting on the schedule, where a file downloads, a link opens in
  another tab and a note or snippet opens its page, which leads back to the
  meeting. The Resources tab and the course home list general resources
  only, and the tab says when there is material on the schedule. The REST
  API takes the meeting by week and slot slug and answers 404 for one that
  does not exist; deleting a meeting turns its resources into general ones.
  In the CLI, a link from a lesson of `calendar.md` to a file under
  `resources/` attaches that resource to the lesson's meeting, and the
  pushed description links to the resource's page. A resource linked from
  two lessons, or a link to a missing resource, stops the push before any
  request. The page of a file or link resource redirects to its download or
  its URL.
- A student who already has an account joins a course from its invite link
  with one click, and a logged-out visitor gets a link to log in and come
  back instead of only the sign-up form. The same student may redeem invites
  to any number of courses, each once.
- A course's home page shows whoever teaches it how many answers each exam
  still has to grade, closed exams with answers to grade included, and their
  dated drafts, faded and marked "Draft".
- Exams and quizzes with a date show on the calendar for every course the
  viewer takes or teaches: in the grid with their type next to the title and
  a square marker, and in Upcoming and the day list in time order with the
  meetings, with a type badge, the course and the duration, linking to the
  exam. Archived exams stay off. Instructors also see their dated drafts,
  faded and marked "Draft"; students never do. The month the calendar opens on
  and how far it pages count exam dates too.
- The calendar lists the shown month's events by day under the grid, with
  the time, the course and the full title; a day with events in the grid
  leads to its entries. Today is marked, past days are dimmed, and phones
  show dots in the grid instead of cut-off titles. Upcoming events come
  first. Holidays and cancelled meetings are labelled, a cancelled one
  struck through.
- Taking an exam keeps a bar in view under the top bar: the time left,
  orange in the last five minutes and red in the last one, how many
  questions are answered, whether every answer is saved, the submit button,
  and one numbered button per question that jumps to it and fills in once
  answered. Each question is numbered and says when its answer is saved.
  The exam's preamble shows as Instructions before the questions, and the
  buttons name the exam type ("Start quiz").
- The instructor's exam page shows statistics per question, in exam order:
  how many attempts answered it, the average score and the share of answers
  with full score, both over graded answers only, and how many answers still
  wait for a grade, linked to that question's grading page. Only the newest
  answer of each closed attempt counts; will-not-grade and unanswered
  questions stay out of the average and are not pending.
- The Grades tab downloads its table as CSV, `grades-<discipline>-<edition>.csv`:
  one row per student with `username`, `name` and `status`, and one column
  per exam headed by the exam's slug. Totals are numbers from 0 to 100 and a
  cell with no total is empty. Students who dropped are in the file, marked
  `dropped`, though the table on the page leaves them out.
- The Grades tab shows grade columns the instructor pushed, after the exams:
  numbers or labels computed outside Codehood, such as an assignments score or
  the final letter grade. A column is hidden from students until the
  instructor confirms "Release" on its header, which cannot be undone; from
  then on each student sees their own value in a "Grades" block on the course
  home, and a later push reaches them at once. The CSV download carries the
  pushed columns too. The REST API takes a column whole at
  `/api/course/{discipline}/{course}/grade-column`, and
  `GET .../grades` returns every student's result at every exam for the CLI
  to compute from.
- The top bar says where you are once the page header scrolls away: a
  breadcrumb such as `cs201 · 2026-1 › Exams › Midterm › Grading`, aligned
  with the page column, on every course, admin and signed-in page. The logo
  now sits centered over the sidebar column. Phones keep the back-links and
  show no breadcrumb.
- The instructor grades on the web. An exam page lists who attempted it, how
  much each student answered, what waits for a grade and each total, and
  leads to the grading queue at `<course>/exams/<slug>/grading`. Grading goes
  question by question, with answers anonymous until "Show names" is turned
  on. Each answer takes a score as a whole percentage and a comment; a grade
  can be changed, which keeps the earlier ones, and an answer can be marked
  will-not-grade, which counts as zero and reads "Not graded".
  `<course>/exams/<slug>/attempts/<username>` shows one student's attempt
  whole. The home page's "To grade" items open the queue.
- The instructor's Grades tab, at `<course>/grades`, shows every active
  student against every exam and quiz: the total, "Pending", "In progress" or
  "Missed", with each column's average and how many students attempted it.
- Recording a grading pass, on the web or through the services, marks the
  submission `GRADED_MANUALLY` or `GRADED_AUTOMATICALLY`.
- `/calendar` opens on the month of the next event, or of the last one when
  nothing is left, instead of an empty current month. Every empty section of a
  course the viewer teaches links to `/getting-started`.
- New visual identity, described in `docs/ui/identity.md`. The light theme
  takes its colors from the Cerrado and the dark theme from a forest at night;
  both meet WCAG AA for text. Headings use Fraunces, body text Atkinson
  Hyperlegible and code JetBrains Mono. The logo keeps the original pieces with
  a house in place of the H: colored in the light theme, white and gray with
  one lit window in the dark theme, and simplified below 32 px. `pnpm run
  brand` regenerates `public/logo.svg` and the favicons. `/design/brand`,
  `/design/motifs` and `/design/themes` show the logo, the motifs and both
  themes.
- The landing page follows the new identity: houses on a hill that light up
  at night, cut-paper cards over a wall of Athos Bulcão tiles, two illustrated
  reasons to use Codehood, and a string of party lights. Its closing card takes
  a course code and, through the login, opens `/courses/join` with the code
  filled in.
- The login and invite pages sit on a wall of Athos Bulcão tiles.
- Error pages show an illustration that tells the error: a binary tree with a
  missing leaf (404), a padlocked house (403), a program stopped on a red line
  (500). `/courses` with no courses and a home page with nothing to do show an
  illustrated empty state with the next step.
- A student's released score opens the exam page on a paper card between
  bouquets of yellow ipê. The four-color stripe over each question card is
  gone.
- The top bar shows who is signed in, with their role, in a menu that holds
  Profile and Log out. Sidebar courses read `cs101 · 2026-1`, mark the ones the
  user teaches, and carry a tile block derived from the course instead of a
  colored dot that changed with list order. The footer no longer repeats the
  sidebar, and links to the design system only in development.
- `/login?next=<path>` returns to that path after logging in. Only paths on
  the same site are accepted.
- Students join a course at `/courses/join` by typing the passphrase the
  instructor shows in class, and land on the course home enrolled. `/courses`
  offers "Join a course" in its header and in its empty state. An unknown code
  and an expired one get different messages.
- Students take exams in the web app. The exam page offers one action per
  state: when it opens, "Start exam", the questions in answer mode with the
  time left and "Submit exam", the submitted answers read-only, or a note
  that the exam was missed. Answers save as they change and survive a reload.
  Submitting asks for confirmation first.
- `ResponseService.finish` closes a student's graded attempt to further
  answers.
- Students see their results once grades are released: the total, each
  question's score and every comment on it, newest first. A question still
  waiting for a grade says so instead of showing zero, and the Exams tab shows
  the total next to each released exam. Exams now expose `gradesReleasedAt`,
  read-only.
- A signed-in student's root URL is now a home page that leads with what needs
  them: exams open now, exams in the next week, today's meetings and results
  released in the last week. A quiet week says so and shows the next thing
  ahead. `/courses` keeps the full list.
- Instructors see their own sections on the home page, above any course they
  take: exams in progress with how many students submitted, answers waiting
  for a grade, exams ready to release, and courses with invalid questions.
- Instructors release an exam's grades from its page ("Release results", with
  a confirmation), through the new `ExamService.releaseGrades`.
- `pnpm run typecheck` now also typechecks `.astro` files through
  `scripts/astro-check.ts`, which runs the Astro checker on TypeScript 6
  because `astro check` does not support TypeScript 7 yet.

### Fixed

- Two test runs at once no longer break each other's page tests: each run
  builds the server into its own `test/.tmp/<port>/dist`.

- An action on something that does not exist, or that the actor may not see,
  answers 404 instead of 400.
- Accepting an invite with a username, email, GitHub username or school id
  already in use says which one in plain words instead of showing a database
  error, and the form keeps what was typed.
- A course's schedule counted the meetings still ahead among those "held so
  far".
- An open exam shows on its course's home page, before the upcoming ones.
  An exam opened or closed by hand no longer reads "Not scheduled".
- The close button and the backdrop of a dialog close it again.
- On phones the grades table fits two exam columns beside the student's
  name: long names are cut with an ellipsis and exam titles wrap.
- The answer key on the grading page no longer carries a "Score 1.00" badge.
- Marking an answer will-not-grade writes its comment and the status in one
  transaction, and the grading history reads that pass as "Not graded"
  instead of "0%".
- A student who filtered a course's exams by status got drafts and archived
  exams back; the status filter now only narrows what they may see.
- The calendar's month paging stops at the first and the last event (and
  today), instead of walking through empty months in both directions.
- An answer that failed to save because the connection dropped stopped
  every later answer from saving. The failure now shows on the question and
  the next change retries it.
- The roster's CSV leaves the cell of a missing GitHub username or school id
  empty instead of writing `null`.
- The course home no longer links files and links to a page that does not
  exist; their rows lead to the Resources tab, where they act.
- Resources read as "PDF file", "Link" and "Note" instead of a MIME type,
  "external" and "markdown".
- On phones the course home shows its three counters in one row, and a tab
  strip with more tabs than fit scrolls to the active one and fades the edge
  that hides the rest.
- The grading page shows the statement of a question once: in the answer
  key, or alone for an essay, without an empty "Your answer" box.
- The top section of the Students tab is titled "Add students", not
  "Enrollment".
- An exam keeps its questions in the order it was given. They used to come
  back in the order the questions were created in the course, on every page.
  Exams stored before this keep the order they showed.
- Calendar events now start at their slot's clock time in `SERVER_TZ`. They
  used the server process's own time zone, so a server running in UTC stored
  a 14:00 São Paulo slot as 14:00 UTC.
- The exam page's badge still read "Open now" after the student submitted.
  A student's badge now reads "Awaiting grading" once they submit and
  "Graded" once results are released, on the exam page and the Exams tab.
  Submitting reloads the page, so released results show at once.
- The course home showed a hardcoded "Resources 7" and two fixed resource
  rows. Both now come from the course's resources, with an empty state that
  says who publishes them.
- One rule decides when students see their grades. A student could read the
  feedback on an untimed `QUIZ` while it was still open, because the feedback
  service ended its window 1 ms after the start; an untimed `QUIZ` now releases
  when it is `COMPLETED`, as the exam page already assumed.
  `ExamService.releaseGrades` now refuses while an answer waits for a grade, as
  the release button already said, and the exam page and the instructor home
  ask the same function whether an exam can be released. Exam timing rules
  moved to `src/services/exam-state.ts`.
- `ResponseService.upsert` opened an attempt on an exam that was not open, so
  a student's exam page read "Submitted" for an exam they never took. It now
  refuses, like `create`, unless the actor is the course's instructor, who
  may still backfill attempts, through the web or the CLI.
- A dropped student could still read a course's resources: the resource
  service matched any enrollment row, not only `ACTIVE` ones.
- `@Validate` threw a plain `{ errors, properties }` object on a failed
  validation. It now throws `InvalidData`, an `Error`.
- The discipline test factory drew names from a short list, so two courses in
  one test could share a name and "student: see my courses" failed now and
  then.
- An exam's phase now follows the clock (`src/db/exam-state.ts`): a
  `SCHEDULED` exam opens at its date and closes when its window ends, without
  anyone updating its status. Starting an attempt and answering require an
  open exam and an attempt within its deadline. Exam badges and lists show
  labels such as "Open now" and "Closed" instead of the raw status.
- Swagger UI filled regex-constrained strings with random matching text. Every
  patterned schema, including the generated MDQ ones, now carries an OpenAPI
  `example`, and a test fails if a new pattern ships without one.
- A query key such as `__proto__[x]` made list endpoints answer 500.
- `StudentsTable` typed its rows as full users instead of enrollments.
- The edition test factory only produced ten slugs, so suites that created many
  courses failed on a duplicate edition.

### Changed

- The invite form asks for name, email, username and password first, with
  the two passwords side by side, then the GitHub username and school id,
  which only students must fill in.
- The invite page says who sent the invite and, for a course invite, which
  course it joins. A personal invite's pinned email looks read-only.
- A course's home page previews the three resources added last, newest
  first, instead of the first three by title.
- A course's schedule shows each meeting's date next to its weekday and time,
  without the heading that repeated the course tab. A meeting on the course
  home or the calendar leads to its own row on the schedule, highlighted.
- A course's schedule groups each week in one card, folds the weeks already
  held under one line, marks the next meeting and lists dated exams in their
  week, linking to the exam. Instructors also see their dated drafts, faded.
  Lesson plans in a meeting's description read as compact lists, and phones
  show the date above the title instead of in a column.
- A resource's whole row acts on it: a file downloads, a link opens its
  site in another tab without a confirmation dialog. The line under the
  title shows the resource's description, or else a link's site, a file's
  kind or a snippet's language.
- A snippet's code stays readable in the light theme.
- A course's home page drops its row of counts, and leaving the course is a
  link at the bottom instead of a card.
- Date-times use a 24-hour clock everywhere, as in "Mon, Sep 28, 22:03".
- Event kinds and question statuses read as words ("Holiday", "Published")
  instead of stored enum values, and a regular meeting carries no kind badge.
- A closed exam the student never attempted reads "Missed" instead of
  "Closed".
- The calendar shows event titles whole, truncated only by the cell's width,
  and offers "Today" when another month is shown.
- An admin's course list is headed "All courses". The 403 page no longer
  prints the URL segment, and the 404 page sends an anonymous visitor to the
  home page instead of the course list.

### Removed

- The `/gradebook` page, which showed fabricated data, and the empty Manage
  tab. `/manage` redirects to the Students tab.

- The writer-supplied `ref` on `Resource` and `CalendarEvent` is now `rev`, a
  nullable revision marker for the CLI. `Course`, `Exam` and `Question` gained
  the same field. `rev` is optional on create and can be set or cleared
  through `update` and `upsert`. Clients that sent `ref` must send `rev`.
- The REST API (`src/api/`) never exposes a raw database id: `Invite` and
  `ApiKey` gained a `publicId` column and are now addressed at
  `/api/invite/[publicId]` and `/api/api-key/[publicId]` (the old numeric
  `/[id]` routes are gone); a username field that used to read `authorId`,
  `graderId`, `botId` or `createdById` now reads `author`, `grader`, `bot` or
  `createdBy` on the exam, response, feedback, invite and api-key schemas;
  and a foreign key an API entity used to carry (`courseId`, `examId`,
  `responseId`, `questionId`, `submissionId`) is replaced over the API by the
  referenced entity's own public reference (`response.exam` as a slug,
  `submission.response`/`feedback.submission` as a `publicId`,
  `submission.question` as a slug). Service outputs are unaffected and still
  carry every raw id — only the API-facing entity schemas in `src/api/index.ts`
  omit them. The submission list filter's and create body's `response` field
  takes `{ publicId }` only over the API; the service still accepts `{ id }`.
  `coerceForSchema` (`src/utils/query-coerce.ts`) now understands a bracketed
  query key (`response[publicId]=...`) as a nested object, the same shape a
  JSON body would carry. See `dev/specs/to-review/api-no-raw-ids.md`.

- Every course-scoped service input — create, upsert, filter, and composite
  key — references its course under one field, `course: CourseRef` (a course
  id or its natural key), replacing the mix of `course`, `courseId` and a
  flat `discipline`/`instructor`/`edition` spread the schemas and the API
  used before. `src/core/schemas/course.ts` exports `courseRef`/`CourseRef`.
  Output (entity) schemas are unaffected and still carry `courseId`.
  Course-scoped `CRUD()` registrations declare the scope once via
  `parseScopeParams`, replacing per-route `parseCreateParams`/
  `parseListParams` pairs that only reshaped the course. See
  `dev/specs/to-review/course-ref-unification.md`.

- The web app's Astro Actions and hydrated islands follow the same no-raw-id
  rule as the REST API. Course-scoped actions (`course.addStudent`,
  `course.dropEnrollment`, `course.generatePassphrase`,
  `question.updateStatus`, `auth.createClassroomInvite`,
  `auth.createPersonalInvite`) take `discipline`/`course` URL segments instead
  of a numeric `courseId`; `parseCourseParams` moved from `src/api/utils.ts`
  to `src/urls/` so both layers share it. `auth.revokeApiKey` and
  `admin.revokeInvite` take `publicId` instead of `id`. `generatePassphrase`
  and `question.updateStatus` return only the fields their callers render
  instead of the full service entity. `StudentsTable`, `QuestionsTable`,
  `ExamsTable` and `ExamQuestionsList` receive minimal row types (and the
  course as `{ discipline, course }`) instead of whole service entities
  carrying `id`/`courseId`. See `dev/specs/to-review/actions-no-raw-ids.md`.

### Security

- A LINK resource only accepts `http` and `https` URLs. A `javascript:` URL
  ran script on the app's origin from the resources page.
- Responses, submissions and feedback addressed under a course path must
  belong to that course. The course segments were ignored, so a row could be
  read or written through another course's URL, and a malformed course
  segment still answered 200.
- The admin guard covers `/admin` and the paths under it only. A discipline
  slugged `administration` sent every non-admin to `/403`.
- Only SYSTEM records a bot's grading pass, and a feedback `upsert` over an
  existing pass refuses naming another grader or a bot, as `create` does.
- Students can no longer create courses. Admins and instructors still can;
  an instructor only names themselves.
- `admin.createUser` returned the created `User` entity straight from the
  service as the Astro Action's result, `passwordHash` included. It now
  returns `publicUser()`'s whitelist, the same shape `auth.login` and
  `auth.acceptInvite` already returned.

- A request carrying both a session cookie and an `Authorization: Bearer`
  header was authenticated by the cookie, silently ignoring the token. The
  bearer token now takes precedence, and an invalid one leaves the request
  unauthenticated instead of falling back to the cookie.

- `ResponseService.prepareAttempt` checked that an exam existed but never that
  the actor could see it, so an enrolled student could open a response against
  a `DRAFT` or `ARCHIVED` exam and submit answers into it. The refusal also
  told them a hidden exam existed under that slug. It now mirrors
  `exam.service.ts`: a draft or archived exam is `NotFound` for anyone who may
  not write the course's contents, indistinguishable from a missing slug.

- `SubmissionService.createTx` answered `NotAllowed` when the actor could not
  read the response being referenced, which confirmed that another student's
  response existed under a given `publicId`. Referencing a response one may
  not read is now `NotFound`, matching a response that never existed;
  `NotAllowed` is reserved for a row the actor can already see but may not
  write.

- `invite.create` only checked the invited role, never the invite's course. An
  instructor could issue a classroom invite carrying another instructor's
  `courseId`, and whoever redeemed it became an `ACTIVE` enrollment in that
  course, gaining read access to its contents and roster. The permission
  target now carries the course, `InviteService.createTx` loads it before the
  check, and an instructor is refused any course they do not teach. An admin
  is still allowed on any course, matching `enrollment.create`.

- `courseSchema` declared `enrollments: userInfo.array()`, so every course
  read (`GET /api/course/...`, the course home page, `/courses`) handed the
  full roster — civil name and username of every classmate — to any actor
  who could see the course, including a student with a plain `ACTIVE`
  enrollment. That directly contradicted `enrollmentService.findMany`'s own
  documented rule that students cannot list their classmates. `enrollments`
  is gone from the public schema; a course now exposes `enrollmentCount`
  instead, and the roster stays behind `enrollmentService.findMany`, which
  enforces `enrollment.read`. **Breaking change** for any client (including
  the CLI) that read `Course.enrollments`.

- `inviteCreate` and `attachmentCreate` accepted `createdBy`/`uploaderId` from
  the request body, so `POST /api/invite` let any caller forge another
  user's name onto an invite (and, had `attachmentService` ever been routed,
  onto an attachment). `createdById`/`uploaderId` are now always derived from
  `opts.actor`; the field in the body is only honoured for `SYSTEM` calls,
  which have no actor to derive it from, and is silently ignored otherwise.

- Three separate switches decided whether the server was running in
  production (`ENVIRONMENT`, `NODE_ENV` and `import.meta.env.PROD`), none of
  them validated at startup. With `ENVIRONMENT` unset it defaulted to `dev`,
  which put a bootstrap middleware in the request chain: the first request
  against an empty database created `admin`/`admin`, `instructor` and
  `student`, all with the username as the password, reachable from the public
  login page. The same default left the session cookie without `Secure`.
  `ENVIRONMENT` is now the only switch, has no default, rejects an empty
  value, and fails the boot with a message naming itself. The dev seed is out
  of the request chain entirely — no request creates a user — and runs only
  from `pnpm run db:seed` and the test runner, only under `ENVIRONMENT=dev`.
  Session cookie attributes come from `SESSION_COOKIE_OPTIONS` alone.
  **Deployments must now set `ENVIRONMENT`**; an existing `.env` needs the
  line adding.

- Markdown rendering is now one shared instance (`src/utils/markdown.ts`) with
  `html: false` spelled out, rather than four call sites each constructing
  their own — one of which relied on the library's default. And the
  `[name]` segment of `/files/[hash]/[name]` reaches the
  `Content-Disposition` header through `sanitizeFilename`; a CR/LF smuggled
  in as `%0d%0a` used to make the `Headers` constructor throw, answering 500
  where a 404 belonged.

- `QuestionService.findOne` hid a `DRAFT` or `ARCHIVED` question only from an
  actor without `course.read-contents`, so an enrolled student, who has that
  permission, could read an unpublished question by slug. `findMany` already
  filtered by status. `findOne` now mirrors it: anyone without
  `course.update-contents` gets `null` for a question that is not `PUBLISHED`.

- `BlobService.create`, `delete` and `collectGarbage` lost their SYSTEM-only
  guard in the actor-aware service refactor, leaving the content store writable
  by any actor that could reach it. The guard is back;
  `AttachmentService.delete` now reaches the blob as SYSTEM, as its `create`
  already did.

### Changed

- Exams carry `duration` and `extraTime` as `{ hours, minutes }` or `null`
  instead of `durationMs` and `extraTimeMs`; the database still stores
  milliseconds. `extraTime` is only accepted on update, and no extra time reads
  as `null`. A create without `format` gets `MARKDOWN`. The list filter's
  `slugs` is now `exams`.

- There is no separate upsert schema any more. `xUpsert` was `xCreate` verbatim
  for nine of the eleven models, and the two that diverged were not worth the
  split: `userUpsert` made `password` optional so a PUT could reset it, and
  `feedbackUpsert` added a `version` that `create` assigned itself. A PUT now
  carries exactly the body a POST does, and `CRUD()`'s `upsert` option is only
  spelled out to disable it (`upsert: null`). `CrudT` lost its `Upsert` type
  parameter with them: `Crud` and `CrudBase` derive `upsert`'s input from
  `create`. Switching the operation off is now `upsert: false` on a service's
  type map, or on a `CRUD()` registration to withhold the `PUT` route, in place
  of the old `upsert: never`/`upsert: null`. `CrudRouteOptions` lost `UpsertT`
  and `UpsertExtra`, and `parseUpsertParams` with them: an upsert reads the
  same path parameters `create` does.

- A grading pass is addressed by a `ref` its writer chose, unique within the
  submission, instead of by a `version` the server counted out:
  `Feedback.version Int` is now `ref String`, the unique constraint moves with
  it, and `.../submission/{publicId}/feedback/{ref}` replaces the `v1`/`v2`
  segment. `create` refuses a ref the submission already carries and `upsert`
  revises it, so the two take the same body. The rules about never filling a
  gap in the numbering are gone with the numbering: deleting a pass frees its
  ref. Listings order by `createdAt` rather than by version.

- `UserService.upsert` no longer resets an existing user's password. `password`
  is required, as it is on `create`, and read only when the PUT creates the
  user; changing one goes through `/api/user/me/change-password`, which proves
  the current password first.

- Calendar events moved under their course:
  `/api/course/{discipline}/{course}/calendar-event`, addressed by the
  `{week}/{timeSlot}` pair that is unique within a course rather than by an
  autoincrement id. `calendarEventNaturalKey` spells that key out, and the
  listing takes the course from the path instead of a `courseIds` query
  parameter. Over the API a time slot is its slug and the entity carries
  neither `id`, `courseId` nor `timeSlot.id`; the service still accepts and
  returns all three, so the CLI can write a calendar with nothing but the
  names it already has on disk.

### Fixed

- Two test runs at once no longer fight over one database. `test/run.ts` takes
  the first free port at or above 4322 and derives that run's database and blob
  directory from it (`test/.tmp/<port>/`), where before every run wiped
  `test/.tmp/test.db` and bound 4322. Set `TEST_PORT` to pin the port. The
  probe connects rather than binding, since `localhost` resolves to both
  `127.0.0.1` and `::1` and a bind landing on the other family reports a busy
  port as free.

- `InvalidData` deleted the `$` key from its `errors` map, discarding the
  root-level messages `fromZodError` groups under it and that
  `src/core/error-response.ts` documents as the object-wide slot. Root errors
  now survive, and a hand-built `InvalidData` without an explicit `message`
  summarises its field errors instead of reporting a bare "Validation Error".

- `GET /api/api-key` and `/api/api-key/[id]` came back: the route was dropped
  when CRUD routes started being generated from the service registry. The
  entity omits `keyHash`.

- `nextDayForWeekday` always moved at least one day forward, so a course
  starting on its own slot's weekday put week 0 seven days after the start
  date. It is now `weekdayOnOrAfter`, which returns `startAt` itself when it
  already falls on the target weekday.

- Attachment symlinks point at the bare hash beside them rather than an
  absolute path, which is what `BlobService.link`'s own idempotency check
  already expected, so relinking no longer rewrites a correct link.

### Changed

- `@Validate` no longer has an `async` option. It awaits a thenable return
  value before checking it against `returns:`, so an `async` method whose
  decorator did not declare itself async no longer validates the pending
  `Promise` and throws synchronously where the caller cannot catch it.
  Dropped from the six call sites in `discipline`, `edition` and `attachment`.

- `@Validate({ service: true })` took whatever argument happened to be last as
  the method's `ServiceOpts`. A call missing that argument silently read a
  filter or an input object as options instead. The trailing argument is now
  checked against the method's declared arity and rejected, as an
  `ImproperBehavior`, when it sits in the `opts` position without being one.
  Methods that declare `opts` optional (`BlobService.findOne`/`findMany`) may
  still be called without it.

- `courseCreate`, `timeSlotCreate`/`timeSlotUpdate` and `calendarEventUpdate`
  are derived from their entity schema with `pick`/`omit`/`extend`/`partial`
  rather than retyped, so a new column no longer reaches the database with
  nothing rejecting it on the way in. `timeSlotCreate.title` is `.nullish()`,
  matching the nullable column. The derivation rule and the
  `.optional()`/`.nullish()` rule are written down in
  `src/db/services/README.md`.

- The Drop button on a course's Roster tab and the "end their sessions" button
  on `/admin/users` both posted the student's username as `userId`, while
  `course.dropEnrollment` and `admin.forceLogout` read `username`. The drop
  action's `username` is optional and falls back to the acting user, and
  `EnrollmentService.delete` updates by `updateMany`, so dropping a student
  matched no rows and reported success: the button had never dropped anyone.
  Both forms now post `username`.

- `TimeSlotService` moves to `CrudBase` with `*Tx` methods, mirroring
  `ExamService`. `timeSlotSchema.startMin: number` is now `start: { hour,
  minute }` — `src/utils/schedule-time.ts` gained `toClockTime`/`toMinutes`/
  `formatClock` for the conversion; `durationMin` was later replaced by
  `duration: { hours, minutes }` beside `start`. `timeSlotPK`
  drops the `{ ref: ... }` wrapper in favor of `{ id } | { courseId, slug } |
  courseNaturalKey & { slug }`, and REST moves from `/api/time-slot` to
  `/api/course/<discipline>/<instructor>_<edition>/time-slot`, the same
  conversion `resource` and `exam` already went through. Listing slots now
  requires a course; the flat `GET /api/time-slot` that allowed cross-course
  listing is gone. **Breaking change** for any client (including the CLI)
  that read `TimeSlot.startMin` or called the flat endpoint.

- `enrollment.create | enrollment.update | enrollment.manage` was one
  permission covering two unrelated rights, and granted all three to any
  admin. It is now two: `enrollment.create | enrollment.update` (SYSTEM, any
  admin, or the course's instructor enrolls a student; `enrollment.read |
  enrollment.delete` gained the same admin branch, so an admin lists and drops
  a roster too) and
  `enrollment.manage` (the course's operations — manage pages, roster, the
  management half of the exam UI — its own instructor only). A non-owning
  admin keeps the course *record* and loses the course's operations, which is
  what `course.update-contents` and `course.update` already claimed in their
  comments. `PassphraseService` moved its guard to `enrollment.manage`: a
  classroom passphrase is a course operation, not an enrollment row.

### Added

- `FeedbackService`, with its REST endpoints nested under
  `/api/course/{discipline}/{course}/submission/{publicId}/feedback`. A
  feedback is one grading pass over one submission, carrying a score, an
  optional comment and either the user or the bot that produced it. Passes
  accumulate rather than replace: each is numbered within its submission, so
  `(submissionId, version)` is the natural key and URLs address a pass as `v1`,
  `v2`. The score is stored as the exact string sent — a decimal or an `n/d`
  fraction, either signed, in `[-1, 1]` — so a third stays a third.
- `Exam.gradesReleasedAt`, the column behind an instructor releasing grades.
  When a student may read a grade now follows the exam's type: a `PRACTICE`
  releases it as soon as it is written, a `QUIZ` once its window closes, and an
  `EXAM` only once `gradesReleasedAt` is set. An unreleased grade is invisible
  to its student rather than refused, so the refusal cannot announce that a
  grade exists.
- `ResponseService` and `SubmissionService`, with their REST endpoints under
  `/api/course/{discipline}/{course}/response`, `.../submission` and
  `.../submit`. A response is one student's attempt at one exam and collects
  the submissions they make for each question in it; answering the same
  question again appends an attempt rather than replacing one, so a response
  keeps its history. `submit` resolves the attempt and appends the answer in a
  single call, which is all a student client needs. Both resources are
  addressed by `publicId`, never by the autoincrement id.

- `Response.slotKey` tells repeat attempts apart: `0` for a graded exam, which
  a student answers once, and the session's start as a unix timestamp for a
  practice exam, which they may attempt as often as they like. A practice
  attempt is reused while it is inside `PRACTICE_SESSION_WINDOW_MS` of its
  start. It is a plain integer rather than a nullable date because
  `@@unique([authorId, examId, slotKey])` would not otherwise constrain
  anything: SQLite treats a null in a unique tuple as distinct from every
  other null, so the index would pass duplicates in silence.

- A student's Exams tab is a sectioned list of exam cards instead of the
  instructor's sortable table: Open, Practice, Upcoming, and Past exams and
  grades, each ordered by schedule and omitted when empty. The table stays for
  whoever may write the course's contents, since it is the only view carrying
  drafts, tags and sortable columns. `groupExamsForStudent` holds the placement
  and ordering rules as a pure function next to `groupResourcesByType`, and
  `ExamRow.astro` renders one exam as a `ListRow` card for both this page and
  the course home page, whose "Upcoming exams" section now reads real exams and
  falls back to practice exams when nothing is scheduled.

- An "Add student" control on a course's Roster tab, behind a new
  `course.addStudent` action. An email or username that matches an account is
  enrolled straight away (reactivating a dropped enrollment); an email with no
  account behind it gets a single-use personal invite carrying the course, so
  redeeming it creates the account already enrolled. `auth.createPersonalInvite`
  had existed since the start with `/admin` as its only caller, which could
  only invite instructors and to no course, so the "Invite a student
  personally" story had no UI to test against.

- A story test for `instructor: Invite a student personally`, and
  `instructor: Drop and re-enroll a student` now re-enrolls through the Roster
  tab rather than calling `EnrollmentService.create` directly.

- Story tests for `instructor: Enroll the room with a passphrase`,
  `instructor: Drop and re-enroll a student` and
  `instructor: Let a bot grade for me`. Coverage goes from 25 to 28 of 54.

- Bruno examples for `/api/calendar-event`, `/api/time-slot` and `/api/invite`,
  the three routed services that had none.
- `test/bruno.spec.ts` checks every request in `test/bruno/` against the
  generated OpenAPI document: the path resolves to a registered route, the
  method exists on it, and every query parameter and body field is one the
  route declares, with required fields present and enum values in range. It
  found seven stale examples on its first run — a `PATCH` aimed at a
  collection, a `DELETE` carrying a body, two payloads with fields the update
  schema rejects, and an upsert missing three required fields.

- A JSON-RPC 2.0 endpoint at `POST /rpc`, beside the REST API rather than
  replacing it: REST keeps the CRUD surface, RPC takes the verb-shaped
  operations where the resource being POSTed to would be a fiction. Methods are
  registered with `METHOD("namespace.verb", ...)` in `src/rpc/`, taking the same
  options as a REST route and validating against the same Zod schemas.
  Authentication is unchanged — the existing session and API-key middleware
  populate the actor, so a cookie and a `Bearer` key both work — and
  `isPublic` is per method with authenticated as the default. Batches and
  notifications are supported; errors carry the body the REST API would have
  returned in `error.data`. Ships with `health.check` (public) and
  `debug.whoami`.
- `Unavailable`, a `core/error` class for "the server is up but something it
  depends on is not", reported as status 503.
- `/openrpc.json` describes the RPC surface, and `/rpc/docs` renders it as a
  Swagger UI page. gRPC and tRPC were both rejected — see
  `dev/specs/to-review/rpc-interface.md` for why, including why the docs page
  is not the OpenRPC inspector.
- Every service with a stable natural key now implements `upsert`, the PUT to
  `update`'s PATCH and the primitive the CLI syncs with: `user` (on
  `username`), `discipline` and `edition` (on `slug`), and `course`,
  `time-slot`, `resource` and `calendar-event` (on their `ref`). It is keyed on
  the natural key and never on `id`, so an upsert whose key does not match an
  existing row creates one rather than renaming another. Permission follows PUT
  semantics rather than the branch taken: create permission is required always,
  update permission in addition when the row exists, so the same request is
  allowed or refused regardless of what the server already holds. `api-key`,
  `invite`, `session`, `file` and `passphrase` keep an explicit stub — the
  first three mint a secret on create, `file` is content-addressed, and a
  passphrase's value is generated rather than supplied.
- `NotAllowed#as(action)` re-tags a refusal with the operation the actor asked
  for, so an `upsert` refused by its own existence probe reports `upsert-user`
  rather than the internal `read-user` step.

### Changed

- Authorization has a single mechanism. The `canViewCourse`,
  `canViewCourseContents`, `canUpdateCourse`, `canUpdateCourseContents`,
  `canCreateCourseFor`, `canReadQuestion`, `canManageApiKeys` and
  `canManageSessions` predicates are gone, folded into the `PERMISSIONS` table
  as `course.create`, `course.read`, `course.read-contents`, `course.update`,
  `course.delete`, `course.update-contents`, `question.read`,
  `question.read-public`, `api-key.manage` and `session.manage`. Every
  authorization question now goes through `hasPerm`/`ensurePerm`, so each rule
  is declared in one table with an `audit` reducer that keeps whole rows out of
  errors. `canReadQuestion`'s `isPublic` flag became the choice between
  `question.read` and `question.read-public`. `Perm` is derived from the table,
  making a permission with no definition a compile error rather than a runtime
  crash, and the currying helpers the old predicates needed were removed.

- `/openapi.json` is generated on first request and cached for the life of the
  process instead of being committed to `public/` by `pnpm openapi`. The
  document is a pure function of route registrations that are fixed at import
  time, so the generator bought nothing but a way to go stale; the script, the
  npm script, the committed file and the drift test guarding it are all gone.
- A create/update field over a nullable column is `.nullish()` rather than
  `.optional()`: absent means keep the stored value, `null` means clear it.
  `.optional()` alone could not express a deletion, so a description removed
  locally could never be removed on the server. Affects `courseCreate`,
  `timeSlotCreate`, `resourceCreate`/`resourceUpdate` and
  `calendarEventUpdate`.
- `User.githubId`/`schoolId` and `CalendarEvent.examId` are `null` when unset
  rather than `undefined`; the sentinel `User` columns still hold `!<username>`
  underneath, now masked in both directions.
- `courseUpdate` and `disciplineUpdate` were missing `.partial()`, so PATCH-ing
  a course demanded `description`, `startAt` and `endAt` on every call.
- Resources moved from `/api/resource[/<id>]` to
  `/api/course/<discipline>/<instructor>_<edition>/resource[/<slug>]`, with
  `PUT <slug>` as upsert. The flat routes are removed. The path names the
  course, so bodies and queries no longer carry `courseId`/`courseRef`. A course
  the actor may not see is a 403 on lists too, not an empty array.
  `ResourceService` accepts a `courseRef` wherever it took a `courseId`, and
  resource slugs must match `^[a-z0-9][a-z0-9._-]*$`. `CRUD` gained
  `parseScope` and an `upsert` body option for course-scoped endpoints. See
  `dev/specs/to-review/course-scoped-resource-api.md`.

### Fixed

- Stored XSS on a course's Roster tab. The CSV rows went into a
  `<script type="application/json">` through `set:html={JSON.stringify(...)}`,
  and `JSON.stringify` leaves `</script` intact — the HTML parser closes a
  script element on that sequence whatever its `type` says. The cells come from
  a student's own `name`, `email`, `githubId` and `schoolId`, so a student
  called `</script><img src=x onerror=...>` ran script in the instructor's or
  admin's session. `jsonScriptPayload` (`src/utils/json-script.ts`) escapes `<`
  as `\u003c`, plus U+2028/U+2029. The other `set:html` sites were swept in the
  same pass: `Tabs.astro` builds CSS from literal tab keys, and the exam,
  resource and schedule pages render `markdown-it` output with `html: false`,
  now spelled out on `schedule.astro` rather than left to the default.

- `PATCH /api/user/me` could reset the password. `userUpdate` carried
  `password` and `UserService.update` only checked its strength, so any
  momentarily captured session or leaked Bearer key reset the password without
  knowing the current one and kept the account for good. `password` is out of
  `userUpdate`, and `POST /api/user/me/change-password` takes
  `{ currentPassword, newPassword }`, proves the current one and revokes every
  session the user holds. `profile.changePassword` goes through the same
  service method and mints a fresh cookie, so the device the change was made
  from stays signed in while the others do not. API keys are deliberately left
  alone — revoking every robot on a routine password change is its own outage,
  and `/profile` lists them for revoking one by one. `PUT /api/user` still
  accepts a `password` through `userUpsert`; that path is admin-only and is how
  the CLI seeds accounts.

- `InviteService.findOne({ id })` is filtered through `invite.read`. Only the
  token lookup stays unfiltered, since the raw token is the credential and the
  acceptance flow needs it before the redeemer has an account. Ids are
  sequential, so an unfiltered id lookup let any account walk every invite's
  email, invited role, course and creator.

- `pnpm run lint` now typechecks. It was `biome ci .`, which does not look at
  types, so `tsc` errors reached `main` and sat there: the `canViewCourse`
  enrollment bug through a whole refactor, and a `DeepPartialObject` mismatch in
  `attachment.factory.ts`. `lint` is now `biome ci . && pnpm run typecheck &&
  pnpm run stories --check`, and the CI lint job generates the Prisma client and
  `src/generated/` first, since both are gitignored and `tsc` cannot run without
  them.
- `public/sw.js` declared `const sw` twice, a `SyntaxError` that stopped the
  service worker registering at all. Found by the new typecheck step, which is
  the only thing that looks at `public/` — Biome is configured to skip it.
- The CI test job ran `pnpm run db-reset`; the script is `db:reset`.
- `scripts/generate-route-patterns.ts` wrote 2-space JSON while Biome formats
  with tabs, so every `pnpm run generate` left the tree failing lint until
  someone reformatted by hand. It writes tabs now, and the generated file is in
  Biome's ignore list beside `src/generated`, since Biome collapses short arrays
  and `JSON.stringify` cannot.
- Biome no longer checks `.claude/`. `settings.local.json` is ignored through
  the user's global gitignore, which Biome's `useIgnoreFile` does not read, so
  it failed formatting on every local run.
- The `tsbuildinfo` caches are untracked and gitignored. They were committed,
  and the new typecheck step rewrites them on every run.

- `test/edition-service.spec.ts`'s `actorOf` built `{id, role}` where `Actor`
  is `{username, role}`, so every actor in that file carried an undefined
  username and any username-comparing permission check silently saw nothing.

- `pnpm run stories` links the user-story catalogue to the tests that cover it.
  It slugifies every story title in `docs/user-stories` and every test name in
  `test/stories`, writes `docs/user-stories/coverage.md` from the match, and
  with `--check` fails when a test names a story that no longer exists, when a
  document has two titles that slugify the same, or when the report is stale.
  `pnpm run lint` runs it, so renaming a story breaks the build until its test
  is renamed too. `--missing` and `--covered` list the two halves of the split,
  each story with its `status`, so `--missing | grep -v '[status: todo]'` names the
  stories whose feature is built and whose test is not, and `--stale` lists the
  tests a renamed story left behind. This replaces the
  hand-edited `tested:` flag, which was set by a one-off script and would have
  been wrong by the next rename.
- The first question type is implemented end to end: `src/mdq/` turns a
  validated `MultipleChoice` into a graded score and a student-safe payload.
  `Question#score()` applies mdq.spec's grading strategies (`symmetric` by
  default: an unmarked choice is worth whatever makes picking at random average
  to zero, clamped to `[-1, 0]`), `Question#toPublic()` strips every score,
  feedback and comment, and `Question#answerKey()` names the winning choices so
  a review screen does not re-derive correctness. `src/mdq/choices.ts` gives
  every choice a stable id — a slug of its text, per mdq.spec, falling back to
  position when the text slugifies to nothing — and scoring and the public
  representation share it, so an answer always addresses the choice it named.
  All seven rows of mdq.spec's grading table are pinned in
  `test/mdq-question.spec.ts`.
- Multiple-choice questions render, in SolidJS. `MultipleChoiceView` takes only
  the public half of a question and draws it in three modes — `answer` (a
  keyboard-accessible radio group), `readonly`, and `review`, which marks the
  right and the picked choice and shows the choice's own feedback. Correctness
  arrives separately, in a `QuestionResult<T>` the caller fills from
  `Question#answerKey()`, so a component that was never handed an answer key
  cannot leak one. `QuestionView` dispatches on `question.type` and names the
  types it cannot draw yet instead of rendering nothing. Stem, preamble,
  epilogue and choice text go through `markdown-it` with raw HTML off.
- Multiple-selection questions render too, sharing the model layer and the view
  pattern. Their grading is nothing like multiple choice's: there are no
  per-choice scores, every choice is judged — an unticked one asserts it is
  false — and `partial`, `all-or-nothing` and `symmetric` turn "`r` of `n`
  judged correctly" into a score three different ways. All six rows of
  mdq.spec's worked example are pinned. `Scored` grew `choices`, a list of
  per-choice feedback in document order, because a multiple-selection question
  gives feedback only on the choices judged wrongly — including a correct one
  the student left unticked, which is the mistake most worth explaining.
  `MultipleSelectionView` marks rows by judgement rather than by what was
  ticked, so a missed correct answer reads as wrong, and `QuestionView`
  dispatches to it.
- True/false questions render, with a three-position control per statement —
  False, unmarked, True — because abstaining is a real answer here rather than
  a synonym for "false". `TrueFalseAnswer` is a partial `Map<string, boolean>`:
  a statement with no entry was skipped, and mdq.spec's grading leaves those
  alone. `all-or-nothing` accordingly means "no mistakes" rather than
  "everything answered", so a partly-answered flawless paper keeps proportional
  credit — the same strategy name behaving differently than it does for
  multiple selection. Feedback covers the statements judged wrongly *and* the
  ones abstained, since a student who skipped one is who the explanation is
  for. `marker` — the letter the author wrote between the brackets — is
  stripped from the public half along with the answers: it is `T` exactly when
  the statement is true.
- Essay questions render, and are the first type the machine does not grade:
  mdq.spec grades them manually, so `score()` returns a placeholder flagged
  `pending` rather than inventing a number. The flag earns its place because
  `score: 0` is already a verdict — an essay a human read and marked worthless
  scores 0 too — so `EssayView` badges an ungraded answer "Awaiting grading"
  instead of "Score 0.00". The answer key is the model answer, prose next to
  the student's prose, and both sit in their own labelled block so neither can
  be read as the other. `input` decides the editor: Markdown, plain text, or a
  monospace box badged with `highlight`. Outside `answer` mode the textarea is
  dropped and the text is rendered instead of frozen — a disabled textarea
  strands a long answer behind a scrollbar nobody can drag any more, which is
  the opposite of what review is for.
- Numeric questions render, and grade binarily: a response the tolerance admits
  scores 1 and everything else scores 0, with no strategy to select between —
  mdq.spec gives numeric questions no `grading` field, because being close is
  worth nothing and widening the tolerance is how an author expresses leniency.
  The two tolerances are alternatives rather than conditions, and the relative
  one is stored as a fraction (`0.05`, not `5`). `toPublic()` resolves an
  omitted `domain` through mdq.spec's coercion table so `NumericView` never
  reimplements it, keeps `unit` and `decimalPlaces` because they describe the
  input box, and strips `answer` and `tolerance`. A `fraction` question gets a
  text input rather than a number one, since a number input rejects `1/3`
  outright; `parseNumericInput` reads both spellings and turns anything
  uninterpretable into no answer rather than a wrong one. Review marks
  correctness from the score rather than from the key, because the tolerance
  that decides it is deliberately not public.
- Short-answer questions render, and they brought the schema with them:
  `public/mdq.schema.json` was a stale bundle whose entire difference from
  mdq.spec was this type. Refreshing it added `accept`, `reject`, `preAccept`
  and `preReject` as pattern lists and removed the question-wide `exact`
  boolean, since exactness is now spelled per pattern. `src/mdq/short-answer.ts`
  reads the mini-language those lists are written in — `/re/flags` for a regex,
  backticks for an exact literal, `*` for a wildcard, anything else compared
  inexactly — with mdq.spec's own flags rather than JavaScript's: regexes are
  anchored at both ends unless `f` or `b` says otherwise, `n` folds to NFC, and
  a stale `g` is ignored. Inexact matching folds case, whitespace and unicode
  form but deliberately not diacritics, so `Brasília` still rejects `Brasilia`.
  Grading is binary; what varies is how much of it is automatic. A response
  matching neither list is wrong when the question lists no rejections — the
  absent list carries an implicit trailing wildcard — and the instructor's when
  it lists some and none of them cover it, which lands on the `pending` flag
  essay introduced. `preAccept` and `preReject` are public and warn the student
  as they type, with the precedence inverted from grading's, and never touch a
  score.
- Fill-in-the-blank questions render, completing mdq.spec's seven types. It is
  the first type that composes others: `src/mdq/fill-in.ts` splits the stem on
  its `[^id]` references — before anything reaches `markdown-it`, since `[^x]`
  is CommonMark's footnote syntax — and each blank is graded by the rules of the
  type it stands for, choice blanks through multiple choice's `choiceScores` and
  per-choice scores included. The question's strategy then combines the blanks:
  `partial` counts the right ones, `all-or-nothing` counts an empty blank as a
  mistake (where true/false lets a student abstain), and `symmetric` charges a
  wrong blank the flat point unless its author priced that particular answer.
  Answers travel as one string per blank id, which is what the controls produce
  and, unlike the `Set` and `Map` the other keys use, survives
  `JSON.stringify`. `Scored` grew a per-blank `blanks` map, because one badge
  for a sentence full of separate answers tells a student nothing about which
  blank cost them. The two cross-references the schema cannot check are handled
  rather than left to crash a render: a reference naming no blank stays
  in the sentence as written, and a blank no reference names is dropped from
  the payload, the key and the score.
- `Question#validate()` and `src/mdq/validation.ts`, the first cross-field
  checks the project has needed. The Zod schemas check one field at a time,
  which is all JSON Schema can express, but mdq.spec also states rules
  *between* fields — a fill-in's stem must reference at least one blank, every
  blank id must be unique, every reference must name a defined blank, and every
  blank's slug must appear in the stem. A question failing any of these is one
  nobody can answer and must be refused before it is stored. Every problem is
  reported at once rather than the first one thrown, since an author fixing a
  document wants the whole list. Nothing calls it yet: there is no question
  service, and `QuestionType` in the Prisma schema still lists four types.
  Wiring it in is the storage slice's first job.
- `FillInView` renders that sentence with its controls in place, so fill-in
  shares multiple choice's model and none of its markup — a stack of radio
  cards cannot sit inside a clause.
- `ChoiceSelect`, a listbox that renders each choice as inline Markdown. A
  native `select` cannot: an `option`'s content model is text, so a `code`
  element written into one lands in the DOM, computes a monospace font, and
  generates zero layout boxes, while the same markup in a `span` generates one.
  There is no property to set — either `` `O(n)` `` shows its backticks or the
  control stops being a `select`. This is the ARIA APG's select-only combobox:
  a `role="combobox"` button that keeps focus throughout, a `role="listbox"` of
  `role="option"` divs, and the highlight carried by `aria-activedescendant`.
  The keyboard contract the browser used to supply is rebuilt — arrows,
  Home/End, Enter, Escape, focus returning to the button, and closing on an
  outside click. `NumericInput`
  and `TextInput` were extracted out of `NumericView` and `ShortAnswerView`
  first, so the three blank kinds are three siblings rather than two components
  and a loose `input`; `NumericInput` gained a raw-text controlled mode, since a
  fill-in blank distinguishes an empty box from one holding "about ten" and a
  parsed `null` cannot. A frozen blank keeps a visible border, which the
  standalone views can do without and a sentence cannot: an empty blank has no
  text to carry it, and the gap would read as a missing question.
- `/design/questions`, a new tab in the design showcase, renders every view
  state from real `Question` objects, grouped by question type: answer,
  readonly and review for each of the seven. A sticky side nav lists the types
  and marks the one you are looking at, since the page is now long enough that
  scrolling to a type was the slow part. It is in the page's own column rather
  than floating over it, so it cannot land on the cards at some width nobody
  tested, and it is not rendered at all below `lg`. Grading itself is not shown there
  — the numbers are pinned in `test/mdq-question.spec.ts` instead, which is
  where a formula belongs. With every type rendering, the dispatcher's
  "not yet implemented" fallback is unreachable from the union; it stays, and
  the showcase now demonstrates it with an unknown type rather than a pending
  one, since the union is a compile-time claim and a stored question is a
  runtime fact.
- `pnpm run clear` (`scripts/clean.mjs`) resets the checkout to the state of a
  fresh `git clone`, deleting `node_modules/`, `src/generated/`, `.astro/`,
  `dist/`, `coverage/`, test output, the local `*.db` files and the `storage/`
  resource blobs. Nothing git tracks is touched. `.env` survives unless you pass
  `--all`, and `--dry-run` lists the targets without deleting them.
- `pnpm run init` (`scripts/init.mjs`) takes a fresh clone to a runnable state
  in one command: `pnpm install`, `.env` from the new tracked `.env.example`,
  `prisma generate`/`migrate deploy`/`db seed`, then the `route-patterns`,
  `sidebar-art` and `openapi` generators, followed by a Biome pass over their
  output so the tree lints clean. Every step is idempotent.
- `pnpm run generate` runs the generators whose output the app actually depends
  on (`route-patterns`, `openapi`, then `question-models`). `dev` and `build`
  now call it instead of `openapi` alone.
- `pnpm run question-models` (`scripts/generate-question-models.ts`) generates
  `src/mdq/schemas-generated.ts` — Zod schemas and inferred types for the exam
  and all seven question types — from the MDQ spec's bundled JSON Schema at
  `public/mdq.schema.json`. The generated module is structs only: schemas and
  types, no logic. Since the spec is still evolving, the generator is a
  purpose-built converter for the subset of JSON Schema that file uses and
  throws on any construct it does not recognize, so a spec revision fails the
  build instead of silently dropping fields. Constraints Zod cannot express
  (`uniqueItems`, short-answer's `if`/`then`) are listed on stdout at
  generation time rather than dropped. `test/mdq-schemas.spec.ts` guards
  against the committed output drifting from the schema.
- The three `*-flow.spec.ts` files are replaced by user-story tests under
  `test/stories/`, one module per role and category, each test named after the
  story it covers in `docs/user-stories/`. Where the old specs drove Astro
  actions over HTTP, these drive the page: 16 stories across joining, finding
  course material, account management, enrollment and admin. `test/stories/`
  documents the conventions and the traps — the forms name inputs with a
  `<legend>` rather than a `<label>`, so `getByLabel` finds nothing today.
  Background state is seeded through the `src/fixtures/*.factory.ts` suite, and
  `logInAs` mints a real session rather than retyping the login form; only the
  stories actually about signing in drive it. The CLI-level login coverage that
  no page exercises stayed API-level, in `test/api-auth.spec.ts`.
- `test/global-setup.ts` refuses to run when `DATABASE_URL` is not the test
  database. Bypassing `test/run.ts` used to leave the test process on
  `dev.db` while the server read the test database, which failed every seeded
  test as though login were broken — and wrote to the real dev database on the
  way past.

### Fixed

- Enrolled students could not open their own course. `canViewCourse` decided
  enrollment with `e.username`, but the rows `courseInclude` loads have carried
  `userId` since the branded-id refactor in `f1125e7`, so the comparison was
  always `undefined === actor.username` and every actor who was neither admin
  nor the course's instructor got a 403 on the course home, resources and
  schedule. Its partner `courseVisibility` had been updated and filtered on
  `userId` correctly, so the Permission pair had drifted apart, which is the
  failure mode the pair exists to prevent. `CourseWithEnrollment.enrollments` is
  now `{ userId }[]`, matching the schema. Nine pre-existing test failures went
  green with it, the agreement test between the pair among them. `tsc` had been
  reporting this at nine call sites the whole time; `pnpm run lint` is biome
  only and does not typecheck, so the build stayed green.

- `public/openapi.json` published Astro's `[id]` where OpenAPI wants `{id}`, and
  declared no `parameters` at all, so every path parameter in the document was
  undocumented and no generated client could fill one in.
- Two test bugs that had been failing in place: `POST /api/course` in
  `api-crud.spec.ts` sent `instructorUsername`/`editionSlug`, which
  `courseCreate` does not have, and `course-url.spec.ts` still expected
  `parseCourseSegment` to return `username` rather than `instructor`.

### Changed

- The course REST endpoints are addressed by their natural key:
  `/api/course/<discipline>/<instructor>_<edition>`, the same string
  `courseHref()` builds for the web app, so the CLI constructs a course address
  from local configuration instead of resolving an id first.
  `/api/course/<id>` is gone. A malformed segment is a 400 rather than the
  404 the web app returns — a person typing a URL cannot act on a 400 but the
  CLI can. `CRUD()` grew `pkPath` and `parsePk` so a primary key can span
  several path segments, which the course-scoped resources will reuse.
- An error thrown inside a route handler is now serialized with
  `responseFromException`, the same function `dynamicHandler.ts` uses for
  anything thrown outside one, and returned flat instead of wrapped in an
  internal `{ error, isError }` envelope. `NotFound` used to reach the client as
  a stack trace under a blanket 400, because the old serializer dropped both
  `code` and `status`.
- `GET` on a primary key that names no row is a 404. It used to be a 200
  carrying `null`, a body that satisfies no entity schema.
- `userCreate` requires a username to match `USERNAME_RE`. The actions already
  checked it, so `POST /api/user` was the one way left to create an account the
  router cannot address. `userSchema` stays loose on purpose — see the new
  input/output validation section in `docs/design/db-service-classes.md`.

- The user-story catalogue is rewritten and cut from 81 stories to 53. Stories
  that existed only to describe a failure are gone, folded into the story of the
  thing the user was actually trying to do: redeeming a stale invite now lives
  inside "Redeem a personal invite", the two 403 stories inside "See my courses",
  the dead-file link inside "Browse course resources". Near-duplicates are merged
  the same way, so drafting, scheduling and hiding an exam are one story rather
  than three. `docs/user-stories/README.md` now says why, since the split was a
  rule nobody had written down.
- Story metadata collapses to `status` and `url`. `status` is `todo`,
  `implemented`, or `web`/`cli` when only that half works, replacing the old
  `implemented` and `tested` flags.
  `priority` is dropped: it was `critical` or `high` on 61 of 81 stories and
  therefore sorted nothing, and ROADMAP.md and BACKLOG.md already say what comes
  next.
- The story tests are merged to match, from 15 tests to 11, with no assertion
  lost. Failure paths that were their own test are now a `test.step` inside the
  story they interrupt.
- `ApiKey`'s owner columns were renamed `username`/`user` → `createdById`/
  `createdBy`, and its entity schema now carries a `createdBy` `userInfo` object
  in place of `user`. `Invite.createdByUsername` → `createdById` followed, which
  lets `invite.service.ts`'s `fromDb` drop the rename step it needed while the
  column and the entity field disagreed. **Breaking:** the REST filter
  `GET /api/api-key?userId=<username>` is now `?createdById=<username>`.
- Every foreign key pointing at `User` now follows the same `<relation>Id`
  convention: `Course.instructorSlug` → `instructorId` (and its
  `@map("instructorRef")` is
  dropped, so the column name matches the field), `Exam.authorUsername`,
  `QuestionRef.authorUsername`, `Response.authorUsername` → `authorId`, and
  `Submission.graderUsername` → `graderId`. `Enrollment`, `Session`,
  `GroupMembership` and `InviteRedemption` keep `username` (a first pass
  renamed them to `userId`; it was reverted). Public entity shapes are unchanged — `userInfo` (`{ name,
  username }`) still calls the field `username`; only the database layer and
  the `fromDb`/`toX` mapping step in between were touched. `Course`'s compound
  `@@unique` accessors renamed accordingly
  (`disciplineSlug_instructorId_editionSlug`, `username_courseId`), and
  `auth/permissions.ts`'s `CourseWithEnrollment.enrollments` is now `{ userId:
  UserId }[]` — `db/services/course.service.ts` exports `toEnrollmentView()` to
  adapt the public `Course` entity (`enrollments: {username, name}[]`) to that
  shape for the three call sites (`load-course.ts`, `CourseHeader.astro`,
  `exams/index.astro`) that only have the public entity on hand.
- `prisma/migrations/` was squashed to a single `init` migration generated from
  the current `schema.prisma`. The previous two migrations were far behind it —
  `migrate deploy` produced a database without `User.username`, among many
  other missing columns and indexes — which is why every other script reached
  for `db push`. Applying migrations is now a working path again.

### Fixed

- `pnpm run lint:fix` now runs `biome check --write .`, the same scope
  `pnpm run lint` checks. It used to run `format` and `lint` over
  `src test scripts` only, never the assist — so `organizeImports` violations
  had no fixer and root-level files were skipped entirely, leaving errors that
  CI reported and no local command would repair.
- `biome check --write .` no longer rewrites `src/mdq/schemas-generated.ts` out
  from under its own generator. `generate-question-models.ts` runs `biome
  format` on its output and deliberately not `check --write`, so that the file
  does not depend on which lint rules a given Biome version autofixes — but
  nothing stopped the project-wide command CLAUDE.md tells everyone to run from
  applying one anyway (`noUselessEscapeInRegex`, rewriting `[\w.\-]`). The
  linter is now off for that one generated file, and the drift guard in
  `test/mdq-schemas.spec.ts` — parked as a `test.fail` because the file was out
  of sync with the bundle — is a real test again.
- The question-model generator could not compile a `oneOf` with an inline
  branch; it assumed every branch was a `$ref` to a named schema, which
  mdq.spec's `pattern` definition is not. Inline branches now compile in place,
  and only an all-named union still becomes a `z.discriminatedUnion`.
- The tab strip no longer offers a vertical scrollbar it has nothing to scroll.
  `overflow-x-auto` promotes the other axis from `visible` to `auto`, and the
  active tab's `-mb-px` leaves its border one pixel below the box — one stray
  pixel, enough for the browser to draw a scrollbar on a single row of links.
  Pinned shut with `overflow-y-hidden`; the horizontal scrolling and the active
  underline both survive.

- `scripts/generate-route-patterns.ts` scraped `export const x = GET(...)` out
  of `src/api/*.ts` with a regex, so it saw only the three hand-written routes
  and none of the 18 that `CRUD()` registers. It now reads the live
  `getRouteMapping()` registry instead — the same import-and-inspect trick
  `openapi-document.ts` uses — and emits `{ pattern, methods }` for all 21.
- `src/api/registry/hook.ts` no longer hardcodes the resource list it injects
  into Astro; it reads the generated `route-patterns.json`. The hardcoded list
  had drifted, injecting routes for `invite`, `session`, `courses`, `users` and
  `sessions`, none of which are registered.
- Every course page (`/`, `/exams`, `/resources`, `/schedule`, `/roster`,
  `/manage`) now shares one tab strip (`CourseHeader.astro`, built on the pure
  `courseTabs()` in `src/utils/course-tabs.ts`) instead of a back-link. Everyone
  sees Home/Exams/Resources/Schedule; the course's owner additionally sees
  Students and Manage, gated by a new `canManageEnrollment` predicate that,
  unlike `canManageCourse`, does not grant a non-owning admin course
  operations. There is no more "Instructor view" badge or a `/manage` page
  shaped differently from what a student sees — an instructor's extra controls
  are just the tabs and rows only they can act on. See
  `dev/specs/to-review/course-navigation.md`.
  - `/manage` is now real: the classroom-invite generator and
    outstanding-invite list with revoke (moved off the now-gone
    `/<course>/invite`), a passphrase generator (below), and a mocked
    sync-status panel linking out to the question-bank preview. There is no
    course-record edit form — description and term dates come from the CLI
    push, not the browser.
  - A "Passphrase" option alongside the classroom invite link on `/manage`'s
    Enrollment panel (FR-CRS-041): `PassphraseService.create` generates a
    6-character code (or takes the instructor's own override), live for 5
    minutes, course-owner-only via the new `canManageEnrollment` predicate.
    `course.generatePassphrase` is the action; there is no management UI for
    an existing one — it expires on its own, or the instructor generates a
    new one.
  - `/roster` becomes the Students tab: a real `StudentsTable` (SolidJS, on
    `ui/Table.tsx`) with GitHub id, school id, enrollment date, and a
    confirm-cancel-drop dialog per row.
  - A student can leave a course themselves from Home ("Leave course", with a
    confirmation naming what's lost) — the missing half of FR-CRS-042. Both
    the instructor's drop control and the student's own button call the same
    `course.dropEnrollment` action, gated by a new `canDropEnrollment`
    predicate.
  - `/schedule` is a new tab holding the mock weekly-schedule card that used
    to sit on the course home page.
  - The Exams tab now shows a course's `DRAFT` exams inline (with a `Draft`
    badge and a submission count) to its instructor only, instead of on a
    separate preview panel.
- Course schedules and calendars, per `dev/specs/to-review/calendar.md`
  (FR-CAL-001…022). `TimeSlot` (the weekly pattern) and `Event` → `CalendarEvent`
  (the term calendar) go from unused stub models to the real thing: `TimeSlot`
  gains a slug, title, and overlap/window validation; `CalendarEvent` gains a
  `kind` (replacing `isHoliday`), an instant-plus-duration window
  (`startAt`/`durationMin`), a derived `examId`, and a CLI-supplied
  `contentHash`. `TimeSlotService` and `EventService` are new, full-CRUD,
  course-content-scoped services (`canWriteCourseContent` for writes,
  `canViewCourseContents` for reads — both promoted out of `canViewCourse` for
  reuse here and by resources/questions/exams). `src/db/exam-link.ts` is the one
  implementation of the exam↔event overlap match (`examForEvent`/`relinkExam`),
  shared by both sides of the relation; `Exam` gains `extraTimeMs` for it.
  `src/utils/schedule-time.ts` is the one place a wall clock resolves to an
  instant and back, so nothing else calls `toLocaleDateString`/`toLocaleTimeString`
  without an explicit time zone. `manage import-calendar` is the only way
  schedule data gets written (plus the demo seed) — there is still no web
  authoring UI. `/calendar` (a real month grid, `?month=YYYY-MM`), the course's
  own `/schedule` tab (grouped by authored week, holidays muted and cancelled
  meetings struck through), and the course home page's schedule preview now all
  read this data instead of a hardcoded mock.
- Academic editions: `Edition` is now an admin-managed table (slug, display
  name, and a window saying when new courses may be created for it) instead of
  a free string on `Course`. `EditionService` implements the full CRUD set;
  reads are public, writes are admin-only, and the slug is immutable because it
  appears in every course URL. Adds `manage create-edition` and an
  `/admin/editions` page (list with a live/closed badge and course count per
  edition, create, inline window editing, and delete guarded against editions
  still in use). See `dev/specs/to-review/editions.md`.
- The admin section (`/admin`, `/admin/users`, `/admin/courses`,
  `/admin/disciplines`, `/admin/editions`) is fully built out, per
  `dev/specs/to-review/admin-view.md`:
  - `/admin` is the overview: counts across the instance, and the
    system-wide actions an admin can't reach anywhere else — invite an
    instructor (`auth.createPersonalInvite` with `role: INSTRUCTOR`, the
    generated link shown once with a copy button, since only its hash is
    stored), create a discipline or edition inline, and a pending-invites
    list with a `admin.revokeInvite` confirm dialog per row.
  - `/admin/users` (moved off `/admin`) gets a "Force logout" column: a
    confirm dialog per row, then `admin.forceLogout` calls
    `sessionService.delete({ userId })` — every session for that account
    ends immediately, the account itself isn't disabled. An "Add new user"
    dialog also lets an admin register an account directly (name, email,
    username, role, GitHub/school id, password), instead of only inviting
    one — see Changed for the `canCreateUser` policy change this rests on.
  - `/admin/courses`: every course across every discipline, read-only —
    discipline, edition, instructor, active headcount, term dates, and a
    link to the course itself. No admin action lives here on purpose:
    admins have no authority over course content or records, only
    visibility, until archiving lands (`FR-CRS-024`).
  - `/admin/disciplines`: create, rename, and delete disciplines —
    `admin.createDiscipline`/`updateDiscipline`/`deleteDiscipline` are thin
    wrappers over the existing `DisciplineService`, so slug validation,
    reserved-name rejection, and the "N course(s)/question(s) still use it"
    delete guard are all enforced (and worded) by the service, not
    duplicated in the action.
  - All five pages share an `AdminTabs` component
    (`src/components/AdminTabs.astro`) — every tab now points at a real
    page — and a single `adminMiddleware`
    (`src/middleware/admin.ts`) guards `/admin` and everything under it,
    replacing the two-line check that used to live at the top of each page.
- `GET /api/health`: an unauthenticated liveness/readiness probe for uptime
  monitors and orchestration systems. Confirms the server can reach the
  database, not just that the process is up. See
  `docs/design/url-structure.md`.
- OpenAPI 3.0 documentation for the REST API at `/openapi.json` (`pnpm
  openapi` to regenerate; runs automatically before `pnpm build`), generated
  with `@asteasolutions/zod-to-openapi` from the same Zod schemas
  `/api/auth/cli-login` and `/api/health` validate requests against, so the
  spec and the validation can't drift apart. Browsable as Swagger UI at
  `/api/docs`, self-hosting its `swagger-ui-dist` assets rather than pulling
  them from a CDN. See `docs/design/openapi.md`.
- Authentication and registration of new users: invite-only accounts (personal
  single-use invites and reusable classroom join codes), Argon2id password
  hashing, session-cookie login for the web app, and API-key login for the
  CLI/grading bots. Admin accounts are bootstrapped via `manage create-user`
  (or automatically in dev). See `docs/implemented/auth.md`.
- User profile page (`/profile`): edit your own name, email, GitHub id, and
  school id (username is shown but not editable); change your password; log
  out of every session; manage your own CLI/bot API keys (create, list,
  revoke). See `docs/implemented/profile.md`.
- Courses: `/courses` lists what you take and what you teach; a course's
  page (`/<discipline>/<username>_<edition>`) shows its real title,
  instructor, description, and enrolled headcount; instructors get a real
  `/manage` and `/roster` (with student names, usernames, and emails); the
  classroom-invite flow enrolls the invited student in the real course
  instead of a hardcoded id. `CourseService` and `DisciplineService` join
  the access-controlled services, with a new `Enrollment` table backing
  visibility (who teaches a course, or holds an `ACTIVE` enrollment in it).
  `manage create-course` creates a course (and its discipline, if new) —
  the only way in until the CLI sync lands in 0.2.0. The schedule, exams,
  gradebook, and resources sections stay mocked, deliberately, and labelled
  as preview data on screen. See `dev/specs/to-review/courses.md`.
- Design system: a custom daisyUI theme (colors and radii matching the
  existing brand mark), a Space Grotesk/IBM Plex Sans/IBM Plex Mono type
  system, four page layouts (`Layout`, `AppLayout`, `CenteredLayout`,
  `DesignLayout`), reusable UI components (`Button`, `Badge`, `Alert`,
  `Card`), and a `/design/*` showcase (Typography, Colors, Layouts,
  Elements; Forms is a stub, deliberately not built out yet). The existing
  pages (home, login, invite-acceptance, profile) were refactored onto the
  new layouts and components rather than left as unused scaffolding.
- Course resources are real: `/resources` renders a course's files, links,
  notes, and snippets from the database, grouped into four fixed sections
  (Files, Links, Notes, Snippets) sorted by title, replacing the "Preview
  data" mock. `ResourceService` and `FileService` implement the full CRUD set
  (`src/db/resource.service.ts`, `src/db/file.service.ts`); reads use two new
  predicates, `canViewCourseContents`/`courseContentsVisibility` and
  `canWriteCourseContent` (`src/auth/permissions.ts`) — the latter has no
  admin branch (FR-ACC-010). `File` is content-addressed by a sha-256 of its
  bytes (`slugHash`), which doubles as the URL token
  (`/files/<slugHash>/<name>`) and the on-disk path; identical bytes dedupe
  into one row shared across courses, and `ResourceService.delete` is
  reference-counted so removing a resource never removes bytes another
  resource still points at. A removed blob keeps its `File` row as a
  tombstone (`File.deletedAt`) and the route answers `410` naming what it can
  instead of `404`. The blob route serves with an allowlist (not a blocklist)
  for `inline` vs. `attachment`, always with `X-Content-Type-Options:
  nosniff`, and with no authentication check by design — FR-NFR-030 is
  amended accordingly in `dev/requirements/08-nonfunctional.md`, since a
  content hash is not "unguessable". Notes (`MD`) render server-side with
  `markdown-it`, `html: false`; snippets (`CODE`) render with Shiki using
  `extra` as the language, falling back to plaintext, at their own page
  (`/resources/<slug>`). `manage import-resources` imports a YAML manifest
  shaped like the future sync payload, additive by default or `--prune`ing
  what isn't named; `ensureDemoCourses` seeds one resource of each type. See
  `dev/specs/to-review/resources.md`.

### Changed

- `src/db/api-key.service.ts` now follows `user.service.ts`'s pattern: its Zod
  schemas (`apiKeySchema`, `apiKeyCreate`, `apiKeyCreateResult`, `apiKeyPK`,
  `apiKeyFilter`, plus a branded `ApiKeyId`) live in `src/db/schemas.ts`, and
  `create`/`findOne`/`findMany` are decorated with `@Validate({ service: true,
  returns: ... })` / `@Arg(...)` against those schemas instead of validating
  (or not validating) fields by hand. `validate(token, opts?)` and `revoke(id,
  opts)` are left as plain, undecorated methods — their only inputs are bare
  primitives (a token string, a numeric id), not one of the models above, and
  `@Arg`/Zod is for validating meaningful domain shapes, not primitives; a
  `service: true` decorator on `validate` would also be wrong regardless,
  since `opts` is optional there and it isn't actor-gated (validating a token
  is how the caller's identity gets established in the first place). No
  call-site changes were needed. Verified with a standalone `tsx` script
  against a real SQLite test DB (Playwright still can't load this file — see
  `dev/issues/arg-decorator-breaks-playwright-test-transform.md`), covering
  create/findOne/findMany/validate/revoke, `@Arg` input validation, and
  `ForbiddenError` enforcement.
- `src/db/course.service.ts` now follows the same `user.service.ts` pattern,
  and implements the new `Crud<T>` interface from `src/db/base-service.ts`
  instead of composing `Create`/`FindOne`/`FindMany`/`Update` by hand. Its Zod
  schemas (`courseSchema`, `courseCreate`, `courseUpdate`, `coursePK`,
  `courseFilter`, `courseEnrollInput`, `courseRef`, plus a branded
  `CourseId`) live in `src/db/schemas.ts`; `courseSchema` mirrors the
  `courseInclude` shape (discipline, edition, instructor, active enrollments,
  `_count`). `create`/`findOne`/`findMany`/`update`/`delete`/`enroll`/
  `unenroll` are decorated with `@Validate`/`@Arg`; `listStudents(courseId,
  opts)` keeps its bare-`number` parameter undecorated (same reasoning as
  `apiKeyService.revoke`) but still validates its return shape. `update` and
  `delete` now go through `this.findOne()` first, so they accept the same
  `id`-or-`ref` `CoursePK` the read side does, rather than `id` only.
  `coursePK.id` and `courseEnrollInput`'s ids are plain numbers, not the
  branded `CourseId`/`UserId`: they're sourced from places that never carry
  the brand (a coerced action input, `Invite.courseId`), so branding them
  would have broken those call sites. The exported type is now `Course` (was
  `CourseWithDetails`) to match `user.service.ts`'s naming, which renamed two
  external references (`src/utils/load-course.ts`,
  `src/components/CourseHeader.astro`). Verified with a standalone `tsx`
  script against a real SQLite test DB, covering create/findOne (by id and by
  ref)/findMany/update/delete/enroll/unenroll/listStudents, `@Arg` input
  validation, and `ForbiddenError` enforcement for every write and read path.
- `src/db/discipline.service.ts` and `src/db/edition.service.ts` now follow
  the same pattern too, implementing `Crud<T>`. Both entities key on `slug`
  (there's no numeric surrogate id on either model), so neither introduces a
  branded id — `disciplinePK`/`editionPK` are plain `{ slug }`, and the DB
  row already matches its Zod schema exactly, so neither service needs a
  `toX()` converter. `findOne`/`findMany` on both stay permission-free (an
  optional `opts`, as before) and use `@Validate({ async: true, returns })`
  instead of `service: true` — `service: true` assumes `opts` is always
  present, which would break the moment it's called without one (see
  `dev/issues/validate-ts-error-type-and-footguns.md`); `create`/`update`/
  `delete` are actor-gated and keep `service: true`. The slug-format and
  reserved-name checks (`DISCIPLINE_SLUG_RE`/`RESERVED_SLUGS`/`EDITION_RE`)
  and the `startAt < endAt` window check stay hand-written in the method
  body rather than moving into the Zod schema, so their existing, specific
  error messages are unchanged — only the request shape is Zod-validated.
  Verified with a standalone `tsx` script against a real SQLite test DB,
  covering create/findOne/findMany/update/delete on both services, `@Arg`
  input validation, and each business-rule rejection (bad slug, reserved
  slug, bad window).
- `src/db/schemas.ts` reordered (Discipline and Edition now precede Course,
  since Course embeds both) and de-duplicated: `courseSchema`'s nested
  `discipline`/`edition`/`instructor` shapes are no longer redefined inline —
  they now reuse `disciplineSchema`, `editionSchema`, and
  `userSchema.pick(...)` directly.
- `src/db/passphrase.service.ts` now follows the same pattern, implementing
  `Crud<T>`. Its Zod schemas (`passphraseSchema`, `passphraseCreate`,
  `passphraseUpdate`, `passphrasePK`, `passphraseFilter`, plus a branded
  `PassphraseId`) live in `src/db/schemas.ts`; every method is decorated with
  `@Validate`/`@Arg`. `update`/`delete` now go through `this.findOne()`
  first (needed to accept the same `id`-or-`value` `PassphrasePK` union
  `findOne` does — the `Crud<T>` interface requires one shared `pkFilter`
  type across all four), same as `course.service.ts`. `passphraseSchema`'s
  `courseId` is the branded `CourseId` (it's always DB-sourced on output),
  but `passphraseCreate`/`passphraseFilter`'s `courseId` stays a plain
  number (sourced from a coerced action input), the same asymmetry as
  `coursePK`/`courseEnrollInput`. Verified with a standalone `tsx` script
  against a real SQLite test DB, covering create (generated and
  explicit-value paths, plus the collision case)/findOne (by id and by
  value)/findMany (course-scoped and system-wide)/update/delete, `@Arg`
  input validation, and `ForbiddenError` enforcement for every gated path.
- `src/db/invite.service.ts` and `src/db/file.service.ts` now follow the same
  pattern.
  - `invite.service.ts` keeps composing `Create`/`FindOne`/`FindMany`/
    `Update`/`Delete` by hand rather than `Crud<T>` — like `api-key.service.ts`,
    its methods don't share one entity shape: `create` returns
    `{ token, invite }`, `findOne`/`update` return the row plus its
    redemption `_count` (`InviteWithCount`), and `findMany` adds `createdBy`
    on top of that (`InviteListItem`) — expressed as a `inviteSchema` →
    `inviteWithCount` → `inviteListItem` chain of `.extend()`s mirroring the
    original type hierarchy. `findOne` keys on `token` (the credential
    itself); `update`/`delete` key on a separate, plain-number `invitePK`
    (`{ id }`, sourced from a coerced action input). `redeem(token, userId,
    email, opts?)` is untouched and undecorated — bare primitives, and its
    `opts` isn't a `ServiceOpts` (no `actor`) so it can't use `@Validate`'s
    `service` mode anyway.
  - `file.service.ts` implements `Crud<T>` (`create`/`findOne`/`findMany`/
    `update`/`delete` all return the same `File`), reusing the
    `course.service.ts`-style `this.findOne()`-first shape for `update`/
    `delete` now that `filePK` is the `{ id } | { slugHash }` union
    `findOne` already supported. `fileCreate` validates `bytes` with
    `z.instanceof(Buffer)` alongside `mimeType`/`contentHash` — a multi-field
    object, not a bare primitive, so it gets the same `@Arg` treatment as
    every other create schema. `findWithReferencingTitles`/`readBlob`/
    `blobPath`/`writeBlob` (bare-primitive or filesystem-only helpers) are
    unchanged.
  - Both add a branded id (`InviteId`, `FileId`); `Invite.courseId`/
    `createdById` are branded (`CourseId`/`UserId`) on output but plain on
    `inviteCreate`/`inviteFilter`, the same input/output asymmetry as
    `coursePK`/`courseEnrollInput`.
  - Verified both with standalone `tsx` scripts against a real SQLite test
    DB (plus a throwaway `RESOURCE_ROOT` for the file blobs): invite's
    create/findOne/findMany/update/delete/redeem/checkRedeemable across
    admin/instructor/student visibility, and file's create (including the
    dedup and corrupt-upload paths)/findOne/findMany/update/delete/
    findWithReferencingTitles/readBlob, with `@Arg` input validation and
    `ForbiddenError` enforcement throughout.
- `src/db/session.service.ts`, `src/db/time-slot.service.ts`, and
  `src/db/resource.service.ts` now follow the same pattern.
  - `session.service.ts` composes `Create`/`Delete` by hand (like
    `invite.service.ts`) rather than `Crud<T>` — it has no `findOne`/
    `findMany`/`update`, and `create` returns `{ token, session }`, not the
    entity alone. `validate(token, opts?)` is unchanged and undecorated: a
    bare-primitive param, no `ServiceOpts`/actor gating, and its return
    value (the session with `user` joined) feeds `Astro.locals.user`
    directly rather than the branded `Session` shape.
  - `time-slot.service.ts` and `resource.service.ts` both implement
    `Crud<T>`, reusing the `course.service.ts`-style `this.findOne()`-first
    shape for `update`/`delete` now that their `pkFilter`s are `{ id } |
    { ref }` unions. `resourceSchema.file` reuses `fileSchema` directly
    (the same relation-reuse as `courseSchema`'s `discipline`/`edition`) —
    `Resource`'s `fileId`/`file` are branded/typed as `FileId`/`File | null`
    on output, but `resourceCreate`/`resourceUpdate`'s `fileId` stays a
    plain number. Dropped `create()`'s manual `if (!input.contentHash)`
    check — `resourceCreate`'s `contentHash: z.string().min(1)` already
    covers it, so the runtime check was fully redundant, unlike the
    business-rule checks (resource-shape-by-type, slot-window/overlap) that
    stay hand-written since Zod can't express them declaratively.
  - Both `TimeSlotWithDetails`/`ResourceWithFile` are renamed to
    `TimeSlot`/`Resource` (matching `user.service.ts`'s naming), updating
    their external references (`src/commands/import-calendar.ts`,
    `src/commands/import-resources.ts`).
  - Verified all three with standalone `tsx` scripts against a real SQLite
    test DB: session's create/validate/delete (by token and by userId);
    time-slot's create (including the window and overlap-collision
    rejections)/findOne/findMany/update/delete (including the
    still-has-events refusal); and resource's create (including each
    resource-shape rejection)/findOne/findMany/`groupResourcesByType`/
    update/delete (including releasing a shared file reference) — with
    `@Arg` input validation and `ForbiddenError` enforcement throughout.
- `src/db/calendar-event.service.ts` now follows the same pattern too —
  the last of `src/db/*.service.ts` to convert. It implements `Crud<T>`,
  reusing the `course.service.ts`-style `this.findOne()`-first shape for
  `update`/`delete` now that `calendarEventPK` is the `{ id } | { ref }`
  union `findOne` already supported. `calendarEventSchema.timeSlot` reuses
  `timeSlotSchema` directly (the include always loads the full slot); `exam`
  is its own small `linkedExamSchema` (`{ id, slug, title }`), since
  {@link maskExam} — unchanged — only ever exposes that summary, never the
  full `Exam` row, and nulls it out for a non-owner when the linked exam is
  `DRAFT`/`ARCHIVED`. Dropped `create()`'s manual `if (!input.contentHash)`
  check (redundant once `calendarEventCreate` requires it); the weekday-match
  and same-slot-same-day collision checks stay hand-written, same reasoning
  as the resource-shape and time-slot-window checks elsewhere. `isMeeting()`
  is unchanged. `CalendarEventWithDetails`/`CreateEvent` are renamed to
  `CalendarEvent`/`CalendarEventCreate` (matching `user.service.ts`'s
  naming), updating their external references
  (`src/commands/import-calendar.ts`,
  `src/pages/[discipline]/[course]/schedule.astro`). Verified with a
  standalone `tsx` script against a real SQLite test DB, covering create
  (including the weekday-mismatch and slot/day-collision rejections)/findOne
  (by id and by ref)/findMany/update (including the exam-relink and the
  startMin-without-date rejection)/delete, the exam-masking behavior for a
  `DRAFT` exam (visible to the instructor, hidden from an enrolled student),
  and `@Arg`/`ForbiddenError` enforcement throughout.
- The admin tab strip's flat underline style (`AdminTabs`) is now a generic
  `Tabs` component (`src/components/ui/Tabs.astro`) with two modes: page-linked
  tabs (what `AdminTabs` needs — each item is an `<a href>`) or same-page tabs
  driven by a radio group and named slots (what `/profile` needs). The active
  tab's highlight is a `checked:` CSS variant on the input itself, not a class
  baked in at render time, so it actually follows a click instead of freezing
  at whichever tab was active on load; panels live outside the input row and
  are shown via a generated `:has()` rule, so the strip stays one clean row
  with the underline directly beneath it instead of trailing off after all
  the (mostly hidden) panel content. `/profile` is now split into Details,
  Account (change password + log out everywhere), and API keys tabs, landing
  on whichever one the just-submitted form belongs to. Its content column was
  also still `max-w-2xl px-6` from before the tab rewrite; it's now
  `max-w-4xl px-4 py-10`, matching every other single-column app-shell page.
- `canCreateUser` now allows admins, not only `SYSTEM` — a deliberate reversal
  of `dev/specs/to-review/admin-view.md`'s original call that invite
  redemption (or the CLI) would stay the only path to an account. `/admin/users`
  is the new direct path; invites are still there for anyone who'd rather set
  their own password.
- `/admin` is now the overview page described above; the users listing that
  used to live there moved to `/admin/users`, matching the tab strip's own
  labeling and the URL every other admin page follows (`/admin/<section>`).
- Every `/admin/*` list page's table is now built from a generic `Table<T>`
  component (`src/components/ui/Table.tsx`, SolidJS) driven by a
  `columns: ColumnConfig<T>[]` prop instead of hand-written `<tr>`/`<td>`
  markup — each column names its header and a `render(row)` for the cell,
  typed against the same row type as `data`, so a page's table is data plus
  column definitions rather than repeated markup. `EditionsTable`,
  `UsersTable`, `CoursesTable`, `DisciplinesTable`, and `InvitesTable`
  (`src/components/admin/`) are the five consumers so far.
- The `<dialog>`-opening wiring for `data-open-dialog` triggers (edit/delete
  confirmations on the admin tables) moved from a per-page `<script>` into
  `AppLayout`, once, since every page that renders one of these dialogs needs
  the same three lines.
- The app shell's default content width (`AppLayout`'s single-column pages —
  calendar, courses, roster, manage, gradebook, resources, and both admin
  pages) went from `max-w-3xl` to `max-w-4xl`, closer to the width used in the
  admin section's design mockups.
- `courseService.create` no longer validates the edition string itself: it
  resolves the edition row, refuses an unknown one, and refuses an instructor
  creating a course outside that edition's active window. Admins and `SYSTEM`
  may create in a closed edition, which is what lets the seed build past terms
  and an admin fix a course after a term rolls over.
- `Course.edition` (string) is now `Course.editionSlug` plus an `edition`
  relation, mirroring `disciplineSlug`/`discipline`. Course views can show the
  edition's display name; the URL still uses the slug.
- Access control moved into the service layer instead of living in the
  Astro Actions/page callers. `UserService`, `SessionService`,
  `ApiKeyService`, and `InviteService` now require an `actor` (a real user,
  or the `SYSTEM` sentinel for trusted internal callers) on every method and
  enforce visibility themselves — listing users, issuing/revoking API keys
  and sessions, and creating invites all check the actor internally rather
  than trusting the caller to have checked first. See
  `docs/design/service-access-control.md`.

### Fixed

- `@Arg`-declared parameter decorators crashed Playwright Test's own TypeScript
  transform (a hardcoded, Stage-3-only Babel decorators plugin that has no
  parameter-decorator support at all — not a `tsconfig.json`/esbuild config
  gap), blocking `pnpm test` for nearly the whole suite. Fixed by removing
  parameter decorators entirely: `@Validate` now takes an `args: SchemaItem[]`
  option (positional Zod schemas for the method's parameters) instead of one
  `@Arg` decorator per parameter, and its implementation is a hybrid legacy /
  Stage-3 method decorator so it still runs correctly under both esbuild
  (Astro/Vite, `tsx`) and Playwright's Babel transform. All 11 service classes
  and `test/validate.spec.ts` were updated to the new `args:` form; no
  call-site validation behavior changed. See
  `dev/issues/arg-decorator-breaks-playwright-test-transform.md` (now
  resolved) and `src/utils/validate.ts`.
- `UserService.findOne`'s `@Arg`/`args` schema was `userFilter` (a
  `{usernames?, take?}` shape meant for `findMany`) instead of `userPK`;
  since Zod strips unknown keys by default, `findOne({ id })` silently lost
  the `id` and always returned `null`. Only surfaced once the fix above let
  `test/user-service.spec.ts` actually run.
- `userUpdate` was a plain (non-`strict`) Zod object, so `userService.update`
  silently dropped unexpected keys (like a smuggled `username`) instead of
  rejecting them, despite the "Username is now read-only on `/profile`"
  entry above claiming otherwise. It was also missing `email`, which
  `/profile`'s own update form always submits — undetected because the same
  non-strict stripping silently no-op'd email changes rather than erroring.
  `userUpdate` now picks `email` too and is `.strict()`.
- `src/auth/password.ts`'s `common-passwords.json` import needed an explicit
  `with { type: "json" }` import attribute for Playwright's ESM loader (a
  loader-specific requirement; Astro/Vite/`tsx` didn't need it).
- `@Arg`-declared parameter validation never actually ran on any
  `@Validate`-decorated method (`UserService.create/findOne/update/updatePassword`
  and any future consumer): TypeScript's `__decorate` helper snapshots the
  property descriptor before parameter decorators run and unconditionally
  restores that stale snapshot afterward, discarding the mutation `@Arg` relied
  on to hand its schema to `@Validate`. Input validation silently no-op'd —
  malformed input reached business logic and Prisma directly, with no error or
  warning. `src/utils/validate.ts` now records `@Arg` schemas in a side
  registry keyed by the stable class-prototype object instead of by mutating
  the method, which `__decorate` doesn't clobber; `@Arg` used without a
  matching `@Validate` now also warns instead of silently doing nothing. No
  call-site changes needed. See `test/validate.spec.ts`.
- `test/course-flow.spec.ts` logged in as `ada`/`hopper` with the wrong
  passwords (`"instructor"`/`"student"` instead of the seeded `"ada"`/
  `"hopper"`) and named the cs201 instructor's course URL by their display
  name (`turing`) instead of their username (`alan`) — every test in the file
  failed at the login step. Both were stale fixtures, unrelated to any
  behavior change; fixed so the suite actually exercises the routes it names.
- `/profile` let a user change their own username, which is the foreign key
  `Course.instructor` targets (`Course.instructorId` references
  `User.username`). Renaming silently moved every course URL that
  instructor owns, breaking existing links with no redirect. Username is
  now read-only on `/profile`, and `userService.update` rejects any
  `username` key in its update fields at runtime.
