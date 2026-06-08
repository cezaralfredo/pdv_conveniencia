# Debug Session: system-slow-flow

- Status: OPEN
- Session ID: `system-slow-flow`
- Started At: 2026-06-06

## Sintoma

- Lentidao no fluxo geral: carregamento inicial, carregamento de telas, edicao e salvamento.

## Restricoes (obrigatorias)

- Nunca apagar nada.
- Nunca perder dados.
- Nunca mexer no banco.
- Nao alterar estrutura de dados.

## Hipoteses (falsificaveis)

1. O payload do bootstrap (especialmente `/api/sync/fast`) esta grande demais e domina o tempo de carregamento.
2. Algumas telas renderizam listas grandes sem paginacao/virtualizacao, causando travamentos no browser.
3. Existem chamadas HTTP redundantes (ou sequenciais) durante bootstrap/edicao que poderiam ser consolidadas ou adiadas.
4. O salvamento de registros esta lento por enviar payload maior do que o necessario (ex.: historicos completos) e forcar processamento extra.
5. Eventos realtime/polling disparam refresh em excesso e competem com a UI.

## Evidencias

- A coletar via instrumentacao local e testes controlados.

## Objetivo

- Medir onde esta o custo real (rede, backend, render, payload) e aplicar otimizacoes seguras (sem banco) com prova por testes.

## Evidencias Coletadas (pre-fix)

- `geladaosul`:
  - `/api/products`: ~322-500ms, ~182KB
  - `/api/sync/fast`: variou de ~276ms (~190KB) ate ~58s (~2.2MB)
- `mrbebidas`:
  - `/api/sync/fast`: estourou timeout de 60s (AbortError) em 2 execucoes consecutivas
  - `/api/products`: estourou timeout de 60s (AbortError) em 2 execucoes consecutivas

Arquivos de evidencias:
- `.dbg/trae-debug-log-system-slow-flow.ndjson`

## Hipoteses

- H1 confirmada: `/api/sync/fast` pode ficar muito pesado/lento e domina o bootstrap.
- H4 confirmada (parcial): no modulo de produtos, saves simples podem reenviar `purchaseHistory` completo.

## Correcoes Aplicadas (sem banco)

1) Servidor: evitar rebuild do cache `fast_shared` em update de produto quando for possivel atualizar o cache in-place.
- Atualiza `fast_shared.products` e index `_productIdx` em memoria ao salvar produto.
- Emite push sem invalidar cache para clientes atualizarem sem disparar refresh pesado.
- Arquivo: `server.js`

2) Frontend: nao reenviar `purchaseHistory` quando nao houve alteracao no historico durante a edicao via modal de produtos.
- Flag `purchaseHistoryDirty` e remove `purchaseHistory` do payload quando nao alterado.
- Arquivo: `src/pages/Products.tsx`

3) Servidor + Frontend: reduzir payload recorrente de polling.
- Servidor: `/api/sync/fast?light=1` retorna apenas `cashRegister` (sem products/customers/settings).
- Frontend: depois do primeiro sync completo, `applyFastSync` passa a usar `light=1` por ate 5min (fallback continua existindo).
- Arquivos: `server.js` e `src/store/data.ts`
