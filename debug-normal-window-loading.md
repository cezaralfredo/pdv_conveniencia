# Debug Session: normal-window-loading
- **Status**: [OPEN]
- **Issue**: Na janela normal, após o deploy, telas como `Início` e `PDV` podem ficar carregando, com skeletons ou sem dados, mesmo com sessão válida.
- **Debug Server**: Pending
- **Log File**: `.dbg/trae-debug-log-normal-window-loading.ndjson`

## Reproduction Steps
1. Abrir o sistema em janela normal.
2. Fazer login com sessão válida.
3. Observar `Início` e/ou `PDV`.
4. Verificar se os dados ficam presos no skeleton, vazios, ou se só aparecem depois.

## Hypotheses & Verification
| ID | Hypothesis | Likelihood | Effort | Evidence |
|----|------------|------------|--------|----------|
| A | O bootstrap inicial marca a UI como pronta cedo demais e algumas telas ficam sem nova sincronização real. | High | Medium | Pending |
| B | `refreshAllData()` entra em corrida com outras chamadas e uma atualização essencial fica descartada ou atrasada. | High | Medium | Pending |
| C | O `Dashboard`/`PDV` depende de eventos (`dataReady`, `initialSyncComplete`, `productsUpdated`) que nem sempre disparam na janela normal. | High | Medium | Pending |
| D | Existe falha de rede intermitente no `GET /api/sync/fast` e a UI não faz recuperação suficiente depois da falha. | High | Medium | Pending |
| E | Alguma diferença entre sessão antiga da janela normal e sessão recém-criada em teste automatizado altera o caminho de carregamento. | Medium | Medium | Pending |

## Log Evidence
- Pending

## Verification Conclusion
- Pending
