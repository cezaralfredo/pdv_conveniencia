// @ts-check
// Contas do caixa: quanto entrou por forma de pagamento, quanto deve haver na
// gaveta e o resultado por tipo de venda. É a regra do fechamento oficial
// (server/routes/cashRegister.routes.js); a tela do Caixa, o Início e os
// relatórios usam esta mesma função para mostrar os mesmos números.

import { isCardMethod, isCashDrawerMethod, paymentBucket, splitPaymentMethods, SPLIT_SEPARATOR } from './paymentMethods.js';

/** @param {number} n */
export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * @typedef {{ id?: string, total?: number|null, cardFee?: number|null, prepaidAmount?: number|null,
 *   paymentMethod?: string|null, splitAmount1?: number|null, splitAmount2?: number|null,
 *   registerId?: string|null, operatorId?: string|null, date?: string|Date, status?: string|null,
 *   items?: SaleItemLike[] }} SaleLike
 * @typedef {{ productId?: string, price?: number|null, unitPrice?: number|null, quantity?: number|null,
 *   isBox?: boolean|null, isWholesale?: boolean|null, isAtacarejo?: boolean|null, buyPriceAtSale?: number|null }} SaleItemLike
 * @typedef {{ type?: string, amount?: number|null, description?: string|null, paymentMethod?: string|null,
 *   orderId?: string|null, voided?: boolean|null, reversalOf?: string|null, registerId?: string|null }} CashFlowLike
 * @typedef {{ dinheiro: number, pix: number, debito: number, credito: number, parcelado: number,
 *   pagarDepois: number, cartaoTotal: number }} ByPaymentMethod
 */

// Descrições que o próprio sistema grava quando o lançamento só espelha uma
// venda/troca/ajuste (o valor já está na venda). Contrato com quem grava:
// POS ('Venda - …', 'Troca - …'), checkout.routes ('Ajuste Venda …').
const SALE_LINKED_IN_PREFIXES = ['Venda ', 'Troca -', 'Ajuste Venda'];
const SALE_LINKED_OUT_PREFIXES = ['Estorno Venda', 'Troca -'];

// Caução de cascos: dinheiro do cliente guardado até ele devolver os cascos —
// NÃO é dinheiro da loja e fica fora de todo número financeiro. Só aparece na
// gaveta ("Caução guardada"). O servidor grava as descrições com estes prefixos
// (checkout.routes, bottles.routes); fonte única para quem grava e quem lê.
export const BOTTLE_DEPOSIT_IN_PREFIX = 'Caução de cascos';
export const BOTTLE_DEPOSIT_OUT_PREFIX = 'Devolução de caução';

/**
 * Lançamento de caução de cascos (cobrança, devolução ou o estorno de um deles).
 * @param {CashFlowLike} f
 */
export const isBottleDepositFlow = (f) => {
  const d = String(f.description || '').replace(/^ESTORNO:\s*/, '');
  return d.startsWith(BOTTLE_DEPOSIT_IN_PREFIX) || d.startsWith(BOTTLE_DEPOSIT_OUT_PREFIX);
};

/** Lançamento que vale: não estornado e não é o próprio estorno. @param {CashFlowLike} f */
export const isActiveFlow = (f) => !f.voided && !f.reversalOf;

/** Sinal/pagamento parcial de pedido recebido no caixa. @param {CashFlowLike} f */
export const isOrderPayment = (f) => f.type === 'in' && !!f.orderId && isActiveFlow(f) && !isBottleDepositFlow(f);

/** Entrada manual (reforço, recebimento avulso) — não espelha venda nem pedido. @param {CashFlowLike} f */
export const isManualIn = (f) => {
  const d = f.description || '';
  return f.type === 'in' && !f.orderId && isActiveFlow(f) && !isBottleDepositFlow(f)
    && !SALE_LINKED_IN_PREFIXES.some(p => d.startsWith(p));
};

/** Saída real do caixa (despesa, sangria, devolução). @param {CashFlowLike} f */
export const isRealOut = (f) => {
  const d = f.description || '';
  return f.type === 'out' && isActiveFlow(f) && !isBottleDepositFlow(f)
    && !SALE_LINKED_OUT_PREFIXES.some(p => d.startsWith(p));
};

/** Saída que tira dinheiro da gaveta. @param {CashFlowLike} f */
export const isDrawerCashOut = (f) => isRealOut(f) && isCashDrawerMethod(f.paymentMethod);

/**
 * Quanto a venda trouxe em cada forma, sem a taxa de cartão (vai para a
 * operadora) e sem o sinal já recebido antes (prepaidAmount, contado no dia
 * em que entrou). Venda dividida: a taxa sai das partes no cartão,
 * proporcional ao valor de cada uma.
 * @param {SaleLike} sale
 * @returns {{ method: string, amount: number }[]}
 */
export const saleLegs = (sale) => {
  const pm = String(sale.paymentMethod || '');
  const fee = Number(sale.cardFee) || 0;
  if (pm.includes(SPLIT_SEPARATOR)) {
    const methods = splitPaymentMethods(pm);
    const amounts = [Number(sale.splitAmount1) || 0, Number(sale.splitAmount2) || 0];
    const cardCharged = methods.reduce((acc, m, i) => isCardMethod(m) ? acc + (amounts[i] || 0) : acc, 0);
    return methods.map((method, i) => {
      const amt = amounts[i] || 0;
      return { method, amount: isCardMethod(method) && cardCharged > 0 ? amt - fee * (amt / cardCharged) : amt };
    });
  }
  const due = (Number(sale.total) || 0) - (Number(sale.prepaidAmount) || 0);
  return [{ method: pm, amount: isCardMethod(pm) ? due - fee : due }];
};

/**
 * O que a venda colocou no caixa: sem taxa de cartão, sem sinal já recebido e
 * sem a parte "Pagar Depois" (fiado ainda não entrou).
 * @param {SaleLike} sale
 */
export const saleCashNet = (sale) => {
  const pagarDepois = saleLegs(sale).reduce((s, l) => paymentBucket(l.method) === 'pagarDepois' ? s + l.amount : s, 0);
  return (Number(sale.total) || 0) - (Number(sale.cardFee) || 0) - (Number(sale.prepaidAmount) || 0) - pagarDepois;
};

/** @returns {ByPaymentMethod} */
const emptyBuckets = () => ({ dinheiro: 0, pix: 0, debito: 0, credito: 0, parcelado: 0, pagarDepois: 0, cartaoTotal: 0 });

/** @param {ByPaymentMethod} b @param {string} method @param {number} amount */
const addToBucket = (b, method, amount) => {
  const bucket = paymentBucket(method);
  if (bucket === 'cartao') { b.cartaoTotal += amount; return; }
  b[bucket] += amount;
  if (bucket === 'debito' || bucket === 'credito' || bucket === 'parcelado') b.cartaoTotal += amount;
};

/**
 * Tipo de venda de um item: fardo/caixa fechada, atacado (atacado e
 * atacarejo) ou varejo.
 * @param {SaleItemLike} item
 * @returns {'fardo'|'atacado'|'varejo'}
 */
export const itemSaleTier = (item) =>
  item.isBox ? 'fardo' : (item.isWholesale || item.isAtacarejo) ? 'atacado' : 'varejo';

/**
 * Vendas que pertencem ao caixa: pelo registerId. Venda antiga sem registerId
 * entra pelo horário (entre a abertura e o fechamento) e pelo operador.
 * @template {SaleLike} T
 * @param {T[]} sales
 * @param {{ id: string, openedAt: string|Date, closedAt?: string|Date|null, operatorId?: string|null }} register
 * @returns {T[]}
 */
export const salesForRegister = (sales, register) => {
  const opened = new Date(register.openedAt).getTime();
  const closed = register.closedAt ? new Date(register.closedAt).getTime() : Infinity;
  return sales.filter(s => {
    if (s.registerId) return s.registerId === register.id;
    const t = new Date(s.date || 0).getTime();
    if (t < opened || t > closed) return false;
    return !s.operatorId || !register.operatorId || s.operatorId === register.operatorId;
  });
};

/**
 * Todos os números do caixa. `sales` já filtradas (do caixa e não canceladas),
 * `flows` são os lançamentos do caixa.
 * @param {{ openingBalance?: number|null, sales: SaleLike[], flows: CashFlowLike[],
 *   costOf: (item: SaleItemLike) => number }} input
 */
export const computeRegisterTotals = ({ openingBalance, sales, flows, costOf }) => {
  const byPaymentMethod = emptyBuckets();
  const tiers = { varejo: { total: 0, profit: 0 }, atacado: { total: 0, profit: 0 }, fardo: { total: 0, profit: 0 } };
  let salesPagarDepois = 0;

  for (const sale of sales) {
    for (const leg of saleLegs(sale)) {
      addToBucket(byPaymentMethod, leg.method, leg.amount);
      if (paymentBucket(leg.method) === 'pagarDepois') salesPagarDepois += leg.amount;
    }
    for (const item of sale.items || []) {
      const qty = Number(item.quantity) || 0;
      const revenue = (Number(item.unitPrice ?? item.price) || 0) * qty;
      const tier = tiers[itemSaleTier(item)];
      tier.total += revenue;
      tier.profit += revenue - (Number(costOf(item)) || 0) * qty;
    }
  }

  const orderFlows = flows.filter(isOrderPayment);
  for (const f of orderFlows) addToBucket(byPaymentMethod, f.paymentMethod || '', Number(f.amount) || 0);
  for (const k of /** @type {(keyof ByPaymentMethod)[]} */ (Object.keys(byPaymentMethod))) byPaymentMethod[k] = round2(byPaymentMethod[k]);

  const sum = (/** @type {CashFlowLike[]} */ list) => round2(list.reduce((a, f) => a + (Number(f.amount) || 0), 0));
  const salesIn = round2(sales.reduce((a, s) =>
    a + (Number(s.total) || 0) - (Number(s.cardFee) || 0) - (Number(s.prepaidAmount) || 0), 0) - salesPagarDepois);
  const manualIn = flows.filter(isManualIn);
  const manualFlowIn = sum(manualIn);
  const manualCashIn = sum(manualIn.filter(f => isCashDrawerMethod(f.paymentMethod)));
  const orderPaymentsTotal = sum(orderFlows);
  const totalIn = round2(salesIn + manualFlowIn + orderPaymentsTotal);
  const totalOut = sum(flows.filter(isRealOut));
  const totalCashOut = sum(flows.filter(isDrawerCashOut));
  const totalCardFees = round2(sales.reduce((a, s) => a + (Number(s.cardFee) || 0), 0));
  const opening = Number(openingBalance) || 0;
  const depositFlows = flows.filter(f => isActiveFlow(f) && isBottleDepositFlow(f));
  const signed = (/** @type {CashFlowLike} */ f) => (f.type === 'in' ? 1 : -1) * (Number(f.amount) || 0);
  const bottleDepositsHeld = round2(depositFlows.reduce((a, f) => a + signed(f), 0));
  const bottleDepositsInDrawer = round2(depositFlows
    .filter(f => isCashDrawerMethod(f.paymentMethod)).reduce((a, f) => a + signed(f), 0));
  // Gaveta: a caução paga em dinheiro está fisicamente lá (fora do resultado).
  const expectedCash = round2(opening + byPaymentMethod.dinheiro + manualCashIn - totalCashOut + bottleDepositsInDrawer);
  const netTotal = round2(totalIn - totalOut);

  return {
    byPaymentMethod,
    salesIn,
    manualFlowIn,
    manualCashIn,
    orderPaymentsTotal,
    totalIn,
    totalOut,
    totalCashOut,
    totalCardFees,
    openingBalance: opening,
    expectedCash,
    bottleDepositsHeld,
    bottleDepositsInDrawer,
    netTotal,
    closingBalance: round2(opening + netTotal),
    totalVarejo: round2(tiers.varejo.total),
    profitVarejo: round2(tiers.varejo.profit),
    totalAtacado: round2(tiers.atacado.total),
    profitAtacado: round2(tiers.atacado.profit),
    totalFardo: round2(tiers.fardo.total),
    profitFardo: round2(tiers.fardo.profit),
  };
};
