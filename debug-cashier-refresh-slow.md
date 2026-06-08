# Debug Session: cashier-refresh-slow

- Status: OPEN
- Session ID: `cashier-refresh-slow`
- Started At: 2026-06-06

## Sintoma

- Lentidão ao atualizar o módulo do Caixa (carregar dados no refresh/reload e durante atualização da tela).

## Restrições (obrigatórias)

- Não remover nenhum registro, funcionalidade ou dado existente do módulo do caixa.
- Não perder nenhum dado durante as otimizações implementadas.
- Não realizar alterações na estrutura do banco de dados (schema e relações intactas).
- Não alterar a estrutura de dados do módulo (campos/formatos originais preservados).

## Hipóteses (falsificáveis)

1. A lentidão está no backend em `/api/cashFlow` (volume alto + ausência de select/paginação/cache) e domina o tempo total.
2. A lentidão está em `/api/cashRegister` (consulta ampla, filtragem/ordenação custosa) e domina o tempo total.
3. A lentidão vem do frontend: re-render pesado ao receber listas grandes (cashflow/registers) e bloquear a UI.
4. Requisições redundantes ou encadeadas (ex.: `sync/fast` + `cashFlow` + `cashRegister`) estão acontecendo em sequência e somando latência.
5. O gargalo é variável e está associado a cache/invalidations em `sync/fast` (cache rebuild) ou eventos realtime.

## Evidências

- A coletar via instrumentação local (frontend + backend) e testes repetidos (10 execuções).

## Objetivo

- Identificar a rota/consulta responsável, medir tempos com precisão e aplicar otimizações seguras (sem schema change) para atingir média ≤ 2s em 10 execuções.

## Evidência Coletada (pre-fix, produção-like)

Coleta via script `temp-cashier-refresh-perf.mjs` (10 execuções por endpoint), com sessão gerada por `/api/auth/login`.

- `mrbebidas`:
  - `/api/cashRegister`: ~673KB, média ~550ms (p95 ~579ms)
  - `/api/cashFlow`: ~615KB, média ~691ms (p95 ~799ms), pico 2.0s
  - `/api/sale`: ~53MB, média ~4.1s (p95 ~4.7s), pico 6.4s
  - `/api/presale`: ~5.5MB, ~1.0–1.2s
  - `GET /caixa` domcontentloaded + settle: ~2.6s

- `geladaosul`:
  - `/api/sale`: ~292KB, média ~417ms
  - `GET /caixa` domcontentloaded + settle: ~2.6s

Conclusão por evidência:
- H1 e H2 rejeitadas como causa raiz principal (cashFlow/cashRegister não dominam o tempo).
- H4 confirmada: o gargalo dominante no Caixa é o carregamento de **vendas** (`/api/sale`) no bootstrap da tela, principalmente em bases com alto volume (ex.: `mrbebidas`).

## Correção Aplicada (baseada em evidência)

Frontend (Caixa):
- A tela `Caixa` deixa de pré-carregar `sales` e `orders` no bootstrap.
- `sales`/`orders` passam a ser carregados sob demanda:
  - ao abrir a lista de vendas (`showSalesList`)
  - antes de fechar o caixa (para manter fechamento correto sem perder dados)

Arquivo:
- `src/pages/Cashier.tsx`

## Próximo Passo (validação pós-fix)

- Repetir as 10 execuções do script para confirmar:
  - `GET /caixa` médio ≤ 2s
  - o endpoint `/api/sale` não é mais chamado no bootstrap do Caixa (somente sob demanda)
