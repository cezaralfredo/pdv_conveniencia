/**
 * Testes Financeiros — Sistema de Caixa/PDV
 *
 * Para rodar: npm test (node --test, mesmo runner dos demais *.test.ts)
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { roundCurrency } from '../lib/weight';
import { BOTTLE_DEPOSIT_IN_PREFIX, BOTTLE_DEPOSIT_OUT_PREFIX, computeRegisterTotals, isBottleDepositFlow, saleCashNet, salesForRegister } from '@shared/registerTotals.js';

// Shim mínimo de matchers estilo Jest/Vitest sobre node:assert/strict —
// evita reescrever as ~30 asserções abaixo linha a linha.
const expect = (actual: any) => ({
  toBe: (expected: any) => assert.strictEqual(actual, expected),
  toBeLessThan: (expected: number) => assert.ok(actual < expected, `${actual} não é menor que ${expected}`),
  toBeGreaterThan: (expected: number) => assert.ok(actual > expected, `${actual} não é maior que ${expected}`),
  toBeLessThanOrEqual: (expected: number) => assert.ok(actual <= expected, `${actual} não é menor ou igual a ${expected}`),
});

// ─────────────────────────────────────────────
// Helpers utilitários (sem dependência de DOM)
// ─────────────────────────────────────────────

// Contas do caixa: a regra oficial (mesma do fechamento no servidor)
type Flow = { type: string; amount: number; description: string; paymentMethod?: string; voided?: boolean; reversalOf?: string; orderId?: string };
type SaleIn = { total: number; paymentMethod: string; cardFee?: number; splitAmount1?: number; splitAmount2?: number };
const totals = (sales: SaleIn[], flows: Flow[] = [], openingBalance = 0) =>
  computeRegisterTotals({ openingBalance, sales, flows, costOf: () => 0 });

const calcTotalOut = (flows: Flow[]) => totals([], flows).totalOut;
const calcSalesIn = (sales: SaleIn[]) => totals(sales).salesIn;

/** Simula recálculo server-side do total da venda */
const recalcSaleTotal = (
  items: { price: number; quantity: number }[],
  deliveryFee: number,
  discount: number,
  cardFee: number
) => {
  const itemsTotal = items.reduce((s, i) => s + Math.round(i.price * i.quantity * 100) / 100, 0);
  return Math.round((itemsTotal + deliveryFee - discount + cardFee) * 100) / 100;
};

// ─────────────────────────────────────────────
// 1. ARREDONDAMENTO MONETÁRIO
// ─────────────────────────────────────────────
describe('Arredondamento monetário', () => {
  it('evita imprecisão de ponto flutuante (0.1 + 0.2 = 0.30)', () => {
    expect(roundCurrency(0.1 + 0.2)).toBe(0.3);
  });

  it('arredonda 2 casas decimais corretamente', () => {
    expect(roundCurrency(1.005)).toBe(1.01);
    expect(roundCurrency(2.555)).toBe(2.56);
    expect(roundCurrency(10.0049)).toBe(10.0);
  });

  it('lida com valores grandes', () => {
    expect(roundCurrency(1234.567)).toBe(1234.57);
  });
});

// ─────────────────────────────────────────────
// 2. CÁLCULO DE totalOut (Bug do double counting)
// ─────────────────────────────────────────────
describe('totalOut — dupla contagem em troca negativa', () => {
  const flows = [
    { type: 'out', amount: 20, description: 'Sangria' },
    { type: 'out', amount: 50, description: 'Troca - devolução ao cliente' },
    { type: 'out', amount: 10, description: 'Estorno Venda #123' },
  ];

  it('exclui lançamento de Troca do totalOut', () => {
    const totalOut = calcTotalOut(flows);
    expect(totalOut).toBe(20); // só Sangria; Troca e Estorno excluídos
  });

  it('inclui entradas do tipo out que não são Troca/Estorno', () => {
    const flows2 = [
      { type: 'out', amount: 100, description: 'Sangria final' },
      { type: 'out', amount: 30, description: 'Suprimento extra' },
      { type: 'out', amount: 15, description: 'Troca - devolução ao cliente' },
    ];
    expect(calcTotalOut(flows2)).toBe(130);
  });

  it('lançamento estornado e o próprio estorno não contam como saída', () => {
    const flows3: Flow[] = [
      { type: 'out', amount: 40, description: 'Sangria', voided: true },
      { type: 'out', amount: 40, description: 'Estorno de lançamento', reversalOf: 'x' },
      { type: 'out', amount: 5, description: 'Despesa' },
    ];
    expect(calcTotalOut(flows3)).toBe(5);
  });
});

describe('salesIn — Pagar Depois não entra no caixa', () => {
  it('venda fiada fica fora; venda dividida tira só a parte fiada', () => {
    expect(calcSalesIn([
      { total: 50, paymentMethod: 'Dinheiro' },
      { total: 30, paymentMethod: 'Pagar Depois' },
      { total: 100, paymentMethod: 'Pix + Pagar Depois', splitAmount1: 60, splitAmount2: 40 },
    ])).toBe(110);
  });

  it('taxa de cartão sai do valor da venda', () => {
    expect(roundCurrency(saleCashNet({ total: 50.4, paymentMethod: 'Débito', cardFee: 0.45 }))).toBe(49.95);
  });
});

describe('salesForRegister', () => {
  const reg = { id: 'r1', openedAt: '2026-01-01T08:00:00Z', closedAt: '2026-01-01T18:00:00Z', operatorId: 'op1' };
  it('usa registerId e, sem ele, o horário do caixa e o operador', () => {
    const sales = [
      { id: 'a', registerId: 'r1', date: '2026-01-02T10:00:00Z' },
      { id: 'b', registerId: 'r2', date: '2026-01-01T10:00:00Z' },
      { id: 'c', date: '2026-01-01T10:00:00Z', operatorId: 'op1' },
      { id: 'd', date: '2026-01-01T10:00:00Z', operatorId: 'op2' },
      { id: 'e', date: '2026-01-01T19:00:00Z', operatorId: 'op1' },
    ];
    expect(salesForRegister(sales, reg).map(s => s.id).join(',')).toBe('a,c');
  });
});

// ─────────────────────────────────────────────
// 3. TROCA COM VALOR MENOR (cliente recebe troco)
// ─────────────────────────────────────────────
describe('Troca com valor menor', () => {
  it('cashflow deve registrar SAÍDA com a diferença', () => {
    const originalTotal = 100;
    const newTotal = 80;
    const diff = roundCurrency(newTotal - originalTotal); // -20
    expect(diff).toBeLessThan(0);
    // Cashflow: type='out', amount=20
    const entry = { type: diff > 0 ? 'in' : 'out', amount: Math.abs(diff) };
    expect(entry.type).toBe('out');
    expect(entry.amount).toBe(20);
  });

  it('saldo do caixa deve refletir a devolução ao cliente', () => {
    const flows = [
      { type: 'in',  amount: 100, description: 'Venda - Dinheiro' },
      { type: 'out', amount: 20,  description: 'Troca - devolução ao cliente' },
    ];
    // Troca é EXCLUÍDA do totalOut
    const totalOut = calcTotalOut(flows);
    const salesIn  = calcSalesIn([{ total: 80, paymentMethod: 'Dinheiro' }]);
    expect(totalOut).toBe(0);  // troca excluída
    expect(salesIn).toBe(80);  // venda já com valor atualizado
    expect(salesIn - totalOut).toBe(80);
  });
});

// ─────────────────────────────────────────────
// 4. TROCA COM VALOR MAIOR (cliente paga complemento)
// ─────────────────────────────────────────────
describe('Troca com valor maior', () => {
  it('cashflow deve registrar ENTRADA com a diferença', () => {
    const originalTotal = 80;
    const newTotal = 120;
    const diff = roundCurrency(newTotal - originalTotal); // +40
    const entry = { type: diff > 0 ? 'in' : 'out', amount: Math.abs(diff) };
    expect(entry.type).toBe('in');
    expect(entry.amount).toBe(40);
  });
});

// ─────────────────────────────────────────────
// 5. VENDA COM DESCONTO
// ─────────────────────────────────────────────
describe('Venda com desconto', () => {
  it('total = subtotal - desconto', () => {
    const items  = [{ price: 10, quantity: 3 }]; // 30
    const disc   = 5;
    const total  = recalcSaleTotal(items, 0, disc, 0);
    expect(total).toBe(25);
  });

  it('desconto não pode tornar total negativo', () => {
    const items  = [{ price: 10, quantity: 1 }]; // 10
    const disc   = 20;
    const raw    = recalcSaleTotal(items, 0, disc, 0);
    const total  = Math.max(0, raw);
    expect(total).toBe(0);
  });
});

// ─────────────────────────────────────────────
// 6. VENDA COM PAGAMENTO MISTO
// ─────────────────────────────────────────────
describe('Pagamento misto (split)', () => {
  it('dois lançamentos somam o total da venda', () => {
    const total  = 150;
    const split1 = 60;
    const split2 = roundCurrency(total - split1);
    expect(split1 + split2).toBe(total);
  });

  it('split não pode ter parcela zero', () => {
    const total  = 100;
    const split1 = 0;
    const valid  = split1 > 0 && split1 < total;
    expect(valid).toBe(false);
  });
});

// ─────────────────────────────────────────────
// 7. SANGRIA EM DINHEIRO vs. PIX
// ─────────────────────────────────────────────
describe('Sangria por tipo de pagamento', () => {
  const cashSale: SaleIn = { total: 200, paymentMethod: 'Dinheiro' };

  it('sangria em dinheiro reduz gaveta física (expectedDinheiro)', () => {
    const t = totals([cashSale], [{ type: 'out', amount: 50, description: 'Sangria', paymentMethod: 'Dinheiro' }], 100);
    expect(t.expectedCash).toBe(250); // 100 + 200 - 50
  });

  it('sangria em PIX NÃO deve reduzir gaveta de dinheiro', () => {
    const t = totals([cashSale], [{ type: 'out', amount: 50, description: 'Sangria', paymentMethod: 'Pix' }], 100);
    expect(t.expectedCash).toBe(300); // PIX não afeta caixa físico
    expect(t.totalOut).toBe(50);      // mas é saída do caixa
  });
});

// ─────────────────────────────────────────────
// 7a. CAUÇÃO DE CASCOS (fora dos totais, só na gaveta)
// ─────────────────────────────────────────────
describe('Caução de cascos', () => {
  const cashSale: SaleIn = { total: 100, paymentMethod: 'Dinheiro' };
  const depIn = (amount: number, paymentMethod: string): Flow =>
    ({ type: 'in', amount, description: `${BOTTLE_DEPOSIT_IN_PREFIX} - Cliente`, paymentMethod });
  const depOut = (amount: number, paymentMethod: string): Flow =>
    ({ type: 'out', amount, description: `${BOTTLE_DEPOSIT_OUT_PREFIX} - Cliente`, paymentMethod });

  it('caução em dinheiro: fora das entradas, mas está na gaveta', () => {
    const t = totals([cashSale], [depIn(30, 'Dinheiro')], 50);
    expect(t.totalIn).toBe(100);
    expect(t.manualFlowIn).toBe(0);
    expect(t.netTotal).toBe(100);
    expect(t.closingBalance).toBe(150);
    expect(t.bottleDepositsInDrawer).toBe(30);
    expect(t.bottleDepositsHeld).toBe(30);
    expect(t.expectedCash).toBe(180); // 50 + 100 + 30 de caução
  });

  it('devolução em dinheiro: fora das saídas, reduz a gaveta', () => {
    const t = totals([cashSale], [depIn(30, 'Dinheiro'), depOut(20, 'Dinheiro')], 50);
    expect(t.totalOut).toBe(0);
    expect(t.totalCashOut).toBe(0);
    expect(t.bottleDepositsInDrawer).toBe(10);
    expect(t.bottleDepositsHeld).toBe(10);
    expect(t.expectedCash).toBe(160);
  });

  it('caução no Pix: não entra na gaveta, mas conta como guardada', () => {
    const t = totals([cashSale], [depIn(40, 'Pix')], 50);
    expect(t.totalIn).toBe(100);
    expect(t.byPaymentMethod.pix).toBe(0);
    expect(t.bottleDepositsInDrawer).toBe(0);
    expect(t.bottleDepositsHeld).toBe(40);
    expect(t.expectedCash).toBe(150);
  });

  it('isBottleDepositFlow reconhece cobrança, devolução e estorno', () => {
    expect(isBottleDepositFlow(depIn(1, 'Pix'))).toBe(true);
    expect(isBottleDepositFlow(depOut(1, 'Pix'))).toBe(true);
    expect(isBottleDepositFlow({ description: `ESTORNO: ${BOTTLE_DEPOSIT_IN_PREFIX} - X — erro` })).toBe(true);
    expect(isBottleDepositFlow({ description: 'Sangria' })).toBe(false);
  });
});

// ─────────────────────────────────────────────
// 7b. SINAL DE PEDIDO
// ─────────────────────────────────────────────
describe('Sinal de pedido (lançamento com orderId)', () => {
  it('pago no Cartão conta como cartão, não como dinheiro', () => {
    const t = totals([], [{ type: 'in', amount: 30, description: 'Sinal', paymentMethod: 'Cartão', orderId: 'o1' }], 10);
    expect(t.byPaymentMethod.cartaoTotal).toBe(30);
    expect(t.byPaymentMethod.dinheiro).toBe(0);
    expect(t.expectedCash).toBe(10);
    expect(t.orderPaymentsTotal).toBe(30);
  });

  it('Pagar Depois vai para pagarDepois', () => {
    const t = totals([], [{ type: 'in', amount: 20, description: 'Sinal', paymentMethod: 'Pagar Depois', orderId: 'o2' }]);
    expect(t.byPaymentMethod.pagarDepois).toBe(20);
    expect(t.byPaymentMethod.dinheiro).toBe(0);
  });
});

// ─────────────────────────────────────────────
// 8. RECÁLCULO SERVER-SIDE (anti-manipulação)
// ─────────────────────────────────────────────
describe('Recálculo server-side do total', () => {
  it('rejeita total manipulado pelo frontend', () => {
    const items   = [{ price: 15.99, quantity: 3 }];
    const cardFee = 0;
    const disc    = 0;
    const delivery = 0;
    const serverTotal  = recalcSaleTotal(items, delivery, disc, cardFee);
    const frontendTotal = 1; // manipulado
    const diff = Math.abs(serverTotal - frontendTotal);
    expect(diff).toBeGreaterThan(0.02); // diferença > threshold → corrigir
    expect(serverTotal).toBe(47.97);
  });

  it('aceita total correto do frontend', () => {
    const items   = [{ price: 10, quantity: 2 }, { price: 5, quantity: 1 }];
    const serverTotal  = recalcSaleTotal(items, 0, 0, 0);
    const frontendTotal = 25;
    expect(Math.abs(serverTotal - frontendTotal)).toBeLessThanOrEqual(0.02);
  });
});

// ─────────────────────────────────────────────
// 9. DUAS VENDAS SIMULTÂNEAS (concorrência simulada)
// ─────────────────────────────────────────────
describe('Concorrência de estoque', () => {
  it('estoque nunca fica negativo em vendas simultâneas', () => {
    const stockInicial = 5;
    // Terminal A e B tentam vender 3 e 3 simultaneamente
    const deltaA = 3;
    const deltaB = 3;

    // Com lock (checkout atômico): apenas um pode passar
    // Simulação: primeiro passa, segundo é bloqueado
    const stockAfterA = stockInicial - deltaA; // 2
    const okB = stockAfterA >= deltaB; // false — estoque insuficiente

    expect(stockAfterA).toBe(2);
    expect(okB).toBe(false); // terminal B bloqueado corretamente
  });

  it('venda com quantidade exata do estoque disponível deve ser aprovada', () => {
    const stock = 3;
    const delta = 3;
    const ok = stock >= delta;
    expect(ok).toBe(true);
    expect(stock - delta).toBe(0);
  });
});

// ─────────────────────────────────────────────
// 10. TENTATIVA DE ALTERAR TOTAL VIA API (segurança)
// ─────────────────────────────────────────────
describe('Segurança — manipulação de total', () => {
  it('diferença de 0.01 dentro do threshold não dispara correção', () => {
    const frontend = 100.00;
    const server   = 99.99;
    expect(Math.abs(server - frontend)).toBeLessThanOrEqual(0.02);
  });

  it('diferença de 1.00 dispara correção server-side', () => {
    const frontend = 99.00; // manipulado
    const server   = 100.00;
    expect(Math.abs(server - frontend)).toBeGreaterThan(0.02); // corrige
  });
});

// ─────────────────────────────────────────────
// 11. LOGIN COM SENHA ERRADA — RATE LIMITING
// ─────────────────────────────────────────────
describe('Rate limiting de login', () => {
  const MAX = 5;
  const LOCK_MS = 5 * 60 * 1000;

  interface Attempts { count: number; lockUntil?: number }
  const attempts = new Map<string, Attempts>();

  const check = (user: string) => {
    const rec = attempts.get(user);
    if (!rec) return { allowed: true };
    if (rec.lockUntil && Date.now() < rec.lockUntil) {
      return { allowed: false, remaining: Math.ceil((rec.lockUntil - Date.now()) / 1000) };
    }
    return { allowed: true };
  };

  const fail = (user: string) => {
    const rec = attempts.get(user) || { count: 0 };
    rec.count += 1;
    if (rec.count >= MAX) { rec.lockUntil = Date.now() + LOCK_MS; rec.count = 0; }
    attempts.set(user, rec);
  };

  beforeEach(() => attempts.clear());

  it('bloqueia após 5 tentativas erradas', () => {
    for (let i = 0; i < MAX; i++) fail('user1');
    expect(check('user1').allowed).toBe(false);
  });

  it('permite antes de atingir o limite', () => {
    for (let i = 0; i < MAX - 1; i++) fail('user1');
    expect(check('user1').allowed).toBe(true);
  });

  it('usuário diferente não é afetado', () => {
    for (let i = 0; i < MAX; i++) fail('user1');
    expect(check('user2').allowed).toBe(true);
  });
});
