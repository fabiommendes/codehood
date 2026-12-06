---
type: adr
status: accepted
tags: [componentes, elm, build, seguranca, deploy]
relatedTo: [componentes-interativos]
created: 2026-12-06
creator: claude
---

# Componentes compilados no servidor, com a CLI fixada por versão

O professor escreve componentes em Elm e o servidor serve o JavaScript
compilado. Quem compila, com qual código e onde o resultado fica decide se a
página pode confiar no que serve. Esta ADR registra a cadeia inteira; os
detalhes estão em `componentes-interativos` (D2, D5, D10, D12).

## Decisão

- **O build roda no servidor, num processo filho, com fila no banco** (D2). Não
  roda no `chalk-worker`: ele roda na máquina do professor com a chave dele, e
  o servidor estaria confiando em JavaScript do professor. Também não há um
  worker separado, que seria um processo a mais por um ganho que a escala da
  ADR 0009 não pede. O compilador Elm só compila, não executa o código; o risco
  é consumo de recursos, coberto por timeout, limite de memória e `bwrap`.
- **O processo filho é a CLI `codehood-components`**, dependência npm com versão
  exata no `package.json` (D12). O servidor a acha por `codehood-components` no
  `node_modules` e a roda como `node <pacote>/bin/codehood-components.js`.
  Nenhum caminho de instalação vem da configuração.
- **O pacote Elm `fabiommendes/codehood-component` vai dentro da CLI**
  (`vendor/codehood-elm/`). A versão da CLI fixa a do pacote Elm; a CLI o
  instala num `ELM_HOME` privado, e o compilador não o baixa de lugar nenhum. O
  pacote é a fronteira de segurança: só ele cria HTML, SVG e URLs, por lista de
  permissão. A CLI recusa dependências que o contornem.
- **O build roda em `bwrap`**, com rede (o compilador baixa pacotes), enxergando só o
  fonte, a saída, o `ELM_HOME`, a CLI e o sistema. Sem `bwrap`, o build fica
  indisponível; `components.sandbox: false` existe só para desenvolvimento. O
  limite de memória usa cgroup v2 quando o `systemd-run --user` o permite.
- **O artefato é imutável e público** (D4, D13). Cada arquivo é um blob (ADR
  0010) e a rota `/components/<scriptHash>/` serve com `Cache-Control:
  immutable`. A chave do build é `(sourceHash, builder)`, com `builder` igual à
  versão da CLI. Mudar a CLI sem subir a versão corromperia o cache, por isso
  toda mudança sobe a versão. A CSP por hash (ADR 0024) é a segunda linha de
  defesa.

## Consequências

- Atualizar a CLI é uma mudança de `package.json`, publicada antes. O fixture
  do seed guarda a versão que o construiu, e um teste falha enquanto ela
  difere da instalada.
- O host de produção precisa de `elm` 0.19.2, `bwrap` e saída de rede para
  `package.elm-lang.org` e `github.com`. Ver "Interactive components" no
  `README.md`.
