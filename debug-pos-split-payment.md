# Debug Session: pos-split-payment
- **Status**: [OPEN]
- **Issue**: No modal de pagamento do PDV, ao dividir a venda, valores digitados como `6,00` podem virar `0,06` e a distribuição entre formas fica incorreta.
- **Debug Server**: http://127.0.0.1:7777/event
- **Log File**: `.dbg/trae-debug-log-pos-split-payment.ndjson`

## Reproduction Steps
1. Abrir o PDV.
2. Iniciar uma venda com total `9,99`.
3. Definir uma forma inicial.
4. Clicar em outra forma para dividir.
5. Digitar `6,00` e observar se o campo vira `0,06` ou se o balanceamento fica incorreto.

## Hypotheses & Verification
| ID | Hypothesis | Likelihood | Effort | Evidence |
|----|------------|------------|--------|----------|
| A | O `focus`/`click` da segunda forma dispara uma troca de estado antes do `onChange`, reformatando `6,00` para `0,06`. | High | Low | Pending |
| B | O `formatCurrencyInput()` recebe um valor parcial no primeiro evento após a divisão e interpreta como centavos. | High | Low | Pending |
| C | O auto-balance do split sobrescreve a forma ativa com base no índice errado depois que a lista muda. | Medium | Medium | Pending |
| D | Existe uma entrada “fantasma” em `paymentEntries` com valor zero alterando o item primário/secundário. | Medium | Low | Pending |
| E | O fluxo `Dinheiro único -> dividido` limpa `amountReceived` no momento errado e reaproveita estado anterior. | Medium | Medium | Pending |

## Log Evidence
- Instrumentation added in `src/pages/POS.tsx` for click/focus/active-change/inactive-change in split payment modal.
- Live site access verified with `rafael / 123456` at `https://geladaosul.rsetbrasil.com.br/login`.
- Automated browser test reached `PDV`, added `Budweiser 330ml`, opened payment modal without concluding any sale.
- Automated split test on live site:
  - total `6,49`
  - typed `3,99` in `Pix`
  - clicked `Dinheiro`
  - cleared and typed `6,00` in `Dinheiro`
  - observed final state `Pix: 0,49` and `Dinheiro: 6,00`
  - did **not** reproduce `0,06` in this path

## Hypothesis Status
- A: Rejected as root cause.
- B: Rejected as root cause.
- C: Confirmed in a narrower form: the auto-balance/split conversion used an invalid formatter for computed numbers.
- D: Pending
- E: Pending

## Root Cause
- Computed split amounts were being converted with `formatCurrencyInput(String(number))`.
- This function interprets raw digits as cents, so:
  - `9` became `0,09`
  - `8` became `0,08`
  - `1.99` survived because `199` still maps to `1,99`
- This explains the exact symptom reported by the user:
  - `Dinheiro 9,00` + split with `Pix` could become `Dinheiro 0,09` and `Pix 9,90/0,99` depending on the path.

## Verification Conclusion
- Pending
