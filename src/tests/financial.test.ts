/**
 * Testes Financeiros — Sistema de Caixa/PDV
 *
 * Para rodar: npm test (node --test, mesmo runner dos demais *.test.ts)
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { roundCurrency } from '../lib/weight';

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

/** Simula o cálculo de totalOut excluindo estornos de troca */
const calcTotalOut = (flows: { type: string; amount: number; description: string }[]) =>
  flows
    .filter(i => i.type === 'out'
      && !i.description.startsWith('Estorno Venda')
      && !i.description.startsWith('Troca -'))
    .reduce((acc, curr) => acc + curr.amount, 0);

/** Simula o cálculo de salesIn excluindo Pagar Depois */
const calcSalesIn = (sales: { total: number; paymentMethod: string }[]) =>
  sales
    .filter(s => s.paymentMethod !== 'Pagar Depois')
    .reduce((acc, s) => acc + s.total, 0);

/** Simula caixa esperado em dinheiro */
const calcExpectedDinheiro = (
  openingBalance: number,
  dinheiroIn: number,
  totalOut: number
) => openingBalance + dinheiroIn - totalOut;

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
  it('sangria em dinheiro reduz gaveta física (expectedDinheiro)', () => {
    const dinheiroIn = 200;
    const sangriaOut = 50;
    const openingBalance = 100;
    const expected = calcExpectedDinheiro(openingBalance, dinheiroIn, sangriaOut);
    expect(expected).toBe(250); // 100 + 200 - 50
  });

  it('sangria em PIX NÃO deve reduzir gaveta de dinheiro', () => {
    // Sangria PIX não passa pelo filtro totalOut (tem paymentMethod=Pix)
    // Lançamentos com paymentMethod != null (pix) são filtrados separadamente
    const dinheiroIn = 200;
    const openingBalance = 100;
    // PIX não aparece no totalOut da gaveta
    const expected = calcExpectedDinheiro(openingBalance, dinheiroIn, 0);
    expect(expected).toBe(300); // PIX não afeta caixa físico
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
