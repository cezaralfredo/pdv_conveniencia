# Debug Session: mrbebidas-no-data

- Status: OPEN
- Session ID: `mrbebidas-no-data`
- Started At: 2026-06-06

## Symptom

- `geladaosul` carrega dados.
- `mrbebidas` fica "sem dados" segundo o usuario.

## Constraints

- Nao apagar dados.
- Nao perder historico nem registros.
- Nao alterar logica de negocio antes de coletar evidencia.

## Initial Hypotheses

1. O bootstrap rapido em `mrbebidas` conclui com sucesso parcial, mas a tela depende de colecoes historicas que nao entram no estado local depois do load.
2. A API de `mrbebidas` responde com conjuntos validos, porem vazios para as colecoes que alimentam os cards e listas esperadas pelo usuario.
3. Existe uma corrida entre `fast sync`, `loadHistoricalData()` e a reidratacao local da `Dashboard`, fazendo a UI permanecer em estado de loading ou zero dados apenas nessa instancia.
4. Algum filtro de contexto, como caixa atual, permissao/role ou usuario atual, esconde dados existentes em `mrbebidas` mas nao em `geladaosul`.
5. O problema esta em uma ou mais rotas especificas usadas por `mrbebidas` durante o carregamento inicial, com timeout lento, erro silencioso ou payload inesperado.

## Evidence Log

- `temp-domain-compare.json`: `geladaosul` e `mrbebidas` respondem `200` em `/api/sync/fast`.
- `temp-domain-compare.json`: `geladaosul` retornou `products=153`, `customers=12`, `registers=0`.
- `temp-domain-compare.json`: `mrbebidas` retornou `products=936`, `customers=0`, `registers=0`.
- `temp-dashboard-load-check.json` em `mrbebidas`: a tela `Inicio` renderizou com cards e `PRODUTOS=936` por volta de 3s.
- `temp-orders-load-check.json` em `mrbebidas`: a tela `Pedidos` saiu do loading e exibiu pedidos pendentes por volta de 3s.
- `temp-cash-history-check.json` em `mrbebidas`: `/api/cashRegister` respondeu com `51` registros fechados e `/api/cashFlow` com `1698` lancamentos.
- Leitura de `src/pages/Dashboard.tsx`: metricas financeiras dependem de `currentRegister`; com `registers=0`, a tela mostra `Caixa Fechado` e metricas zeradas mesmo com produtos carregados.

## Interim Conclusion

- O sintoma "sem dados" nao foi reproduzido como ausencia total de dados em `mrbebidas`.
- Existe evidencia de dados reais em `mrbebidas` para produtos, pedidos, caixa e historico.
- A diferenca objetiva mais clara ate agora e `customers=0` no `fast sync` de `mrbebidas`.
- Ainda falta identificar qual tela especifica o usuario considera "nao carrega".

## Next Step

- Confirmar com o usuario qual tela continua vazia em `mrbebidas` para direcionar a coleta final.
