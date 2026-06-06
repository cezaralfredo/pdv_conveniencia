# Debug Session: data-not-loading
- **Status**: [OPEN]
- **Issue**: O sistema apresenta lentidão e algumas telas ficam sem carregar dados, especialmente em janela normal.
- **Debug Server**: Pending
- **Log File**: `.dbg/trae-debug-log-data-not-loading.ndjson`

## Reproduction Steps
1. Abrir o sistema em janela normal.
2. Fazer login com sessão válida.
3. Navegar para telas como `Pedidos` e `PDV`.
4. Verificar se os dados ficam em loading ou não aparecem.

## Hypotheses & Verification
| ID | Hypothesis | Likelihood | Effort | Evidence |
|----|------------|------------|--------|----------|
| A | O bootstrap marca a aplicação pronta cedo demais e páginas entram sem os modelos necessários. | High | Medium | Pending |
| B | `refreshAllData()` ainda perde uma corrida em alguns caminhos e o modelo específico da tela não chega. | High | Medium | Pending |
| C | `Pedidos` depende de carga histórica sob demanda e essa chamada falha ou nunca dispara. | High | Medium | Pending |
| D | A sessão da janela normal entra num estado parcial em que `dataReady` existe, mas os eventos da tela não chegam. | Medium | Medium | Pending |
| E | Existe falha intermitente de rede em `/api/sync/fast` ou `/api/presale` e a UI não faz retry suficiente. | High | Medium | Pending |

## Log Evidence
- Playwright em `geladaosul.rsetbrasil.com.br/pedidos`: `/api/sync/fast` respondeu `200` e `/api/presale` respondeu `200`; pedidos apareceram por volta de 3s.
- Playwright em `mrbebidas.rsetbrasil.com.br/pedidos`: `/api/sync/fast` respondeu `200` e `/api/presale` respondeu `200`; loading sumiu por volta de 3s.
- Leitura de código em `src/pages/Orders.tsx`: a tela ficava dependente de `loadHistoricalData(['orders'])` para sair do estado `Carregando pedidos...`.
- Leitura de código em `src/store/data.ts`: `ensureOrdersLoaded()` usava `apiFetch('/api/presale')` sem timeout, o que permitia loading indefinido se a rede pendurasse.
- Comparação visual informada pelo usuário: `geladaosul` carrega; `mrbebidas` renderiza, mas sem dados relevantes.

## Verification Conclusion
- Hipótese C parcialmente confirmada: a tela `Pedidos` depende totalmente da carga histórica para sair do loading.
- Hipótese E parcialmente confirmada: há fragilidade real de rede porque leituras históricas não tinham timeout.
- Hipótese D voltou a ganhar força: as duas instâncias podem estar com comportamento/dados diferentes, então o bug restante precisa ser comparado por domínio.
