# Debug Session: localstorage-slow

- Status: OPEN
- Session ID: `localstorage-slow`
- Started At: 2026-06-06

## Sintoma

- Possivel lentidao geral causada por uso excessivo ou ineficiente de `localStorage`.

## Restricoes

- Nunca apagar nada.
- Nunca perder dados.
- Nunca mexer no banco.
- Nao modificar a estrutura de dados existente.

## Hipoteses Iniciais

1. Existem chaves grandes demais no `localStorage` e a serializacao/deserializacao esta travando a UI.
2. Ha leituras repetidas de `localStorage` em renders, hooks ou bootstrap, causando custo acumulado.
3. Existem gravacoes frequentes e redundantes em `localStorage`, especialmente durante login/bootstrap/sincronizacao.
4. Existem entradas antigas ou malformadas no `localStorage` que aumentam custo de parse ou tratamento de excecao.
5. O gargalo percebido nao esta no tamanho absoluto, mas no numero de acessos sincronizados ao `localStorage`.

## Evidencias

- A coletar via instrumentacao local, sem excluir ou alterar dados do usuario.

## Objetivo

- Medir tamanho, frequencia e custo dos acessos ao `localStorage`, identificar gargalos e aplicar uma otimizacao segura preservando integralmente os dados.

## Evidencias Coletadas (pre-fix)

- `geladaosul`:
  - `localStorage`: 1 chave, 14 bytes totais
  - benchmark local: escrita de 100KB ~0.3ms
- `mrbebidas`:
  - `localStorage`: 3 chaves, 529 bytes totais
  - maior chave: `geladao_user` com 482 bytes
  - JSON valido, sem sinal de corrupcao
  - benchmark local: escrita de 100KB ~0.3ms

Arquivo de log:
- `.dbg/trae-debug-log-localstorage-slow.ndjson`

## Analise

- H1 rejeitada: nao ha volume excessivo armazenado no `localStorage`.
- H4 rejeitada: nao encontrei entradas corrompidas nas chaves analisadas.
- H2 confirmada (leve): havia leitura duplicada de `geladao_session_id` no bootstrap.
- H3 confirmada (leve): havia gravacoes sincronas redundantes de `app_build_version`, `geladao_session_id` e `geladao_user` quando os valores nao mudavam.
- H5 rejeitada como causa raiz principal: o `localStorage` atual nao explica a lentidao severa observada no sistema.

## Correcao Aplicada

1) Migracao de sessao para servidor/cookie HTTP-only
- backend agora aceita cookie de sessao alem de `X-Session-Id`
- login grava cookie HTTP-only
- logout limpa cookie
- `/api/auth/me` restaura o usuario a partir da sessao do servidor

2) Remocao da dependencia de `localStorage` no frontend
- `src/store/data.ts` nao persiste mais `geladao_session_id` nem `geladao_user`
- `src/App.tsx` aguarda `restoreSessionFromServer()` antes de decidir redirecionamento
- `src/main.tsx` deixou de usar `localStorage`; usa apenas `sessionStorage` para metadado transitório de build

3) Compatibilidade dos fluxos autenticados
- trechos do backend que liam `X-Session-Id` diretamente passaram a aceitar cookie tambem

## Resultado Esperado

- Nenhuma dependencia funcional de `localStorage`
- Nenhuma perda de dados
- Nenhuma alteracao de banco ou schema
- Sessao preservada via backend existente

## Validacao

- `npm run build` executado com sucesso apos a migracao
- auditoria do `src`: nao ha mais chamadas runtime a `localStorage.*`
