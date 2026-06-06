# Debug Session: cash-history-missing
- **Status**: [OPEN]
- **Issue**: O histórico de caixa não está aparecendo na interface, apesar da exigência de não apagar nem perder dados.
- **Debug Server**: Pending
- **Log File**: `.dbg/trae-debug-log-cash-history-missing.ndjson`

## Reproduction Steps
1. Abrir a tela de `Caixa`.
2. Verificar a seção de históricos/fechamentos.
3. Confirmar se os registros antigos desapareceram ou deixaram de ser exibidos.

## Hypotheses & Verification
| ID | Hypothesis | Likelihood | Effort | Evidence |
|----|------------|------------|--------|----------|
| A | Os históricos continuam salvos, mas a tela está filtrando apenas registros abertos ou recentes. | High | Medium | Pending |
| B | A carga de `cashRegister`/`cashFlow` falha ou expira, e a tela fica sem receber os registros antigos. | High | Medium | Pending |
| C | Alguma mudança recente no cálculo de caixa passou a ignorar fechamentos com estrutura antiga. | Medium | Medium | Pending |
| D | O domínio/instância atual está apontando para outra base, e por isso o histórico parece “sumido”. | Medium | Medium | Pending |
| E | O frontend depende de uma carga histórica sob demanda que não está sendo disparada na tela de `Caixa`. | High | Medium | Pending |

## Log Evidence
- API real em `mrbebidas.rsetbrasil.com.br/api/cashRegister` retornou `51` registros, todos `closed`.
- Teste automatizado em `Caixa -> Histórico` reproduziu o modal vazio mesmo com os registros existentes.
- `geladao_user` do navegador mostrou `roleId: admin`, então o filtro por permissões não é a causa principal.
- Leitura de código em `src/pages/Cashier.tsx`: o componente copiava `getRegisters()` para estado local no mount, mas dependia de eventos assíncronos para sincronizar depois da carga histórica.
- Correção aplicada: reidratar explicitamente o estado local ao final de `loadHistoricalData(...)` e reagir também a `rolesUpdated`.

## Verification Conclusion
- Hipótese A confirmada: o estado local da tela podia ficar desatualizado em relação ao store global.
- Hipótese B parcialmente confirmada: a carga histórica/assíncrona chegava, mas a tela nem sempre refletia os registros no estado local.
- Hipótese D rejeitada: o usuário testado é `admin`.
- Hipótese E confirmada: o problema é de exibição/sincronização da tela de `Caixa`, não de perda dos registros.
