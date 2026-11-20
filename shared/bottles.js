// @ts-check
// Cascos (garrafas retornáveis): quantos o cliente levou, quantos trouxe
// vazios, quantos ficam pendentes no nome dele e a caução cobrada por eles.
// O PDV usa para montar o card "Cascos"; o servidor usa as mesmas contas no
// checkout (com a caução do produto lida do banco) e na devolução.
//
// A caução NÃO é receita da venda: entra no caixa como lançamento próprio
// ("Caução de cascos") e volta ao cliente quando ele devolve os cascos.

import { round2 } from './registerTotals.js';

/**
 * @typedef {{ productId?: string|null, name?: string|null, productName?: string|null,
 *   quantity?: number|null, isWeighted?: boolean|null }} CartLineLike
 * @typedef {{ id: string, name?: string|null, isReturnable?: boolean|null,
 *   bottleDeposit?: number|null, isWeighted?: boolean|null, isKit?: boolean|null }} ProductLike
 * @typedef {{ productId: string, productName: string, quantity: number, depositPerUnit: number }} BottleLine
 * @typedef {{ quantity: number, returnedQty?: number|null, depositPerUnit?: number|null }} LoanLike
 */

/** Quantidade inteira de cascos (nunca negativa). @param {unknown} n */
const toBottles = (n) => Math.max(0, Math.floor(Number(n) || 0));

/**
 * Cascos vendidos, somados por produto. A `quantity` da linha do carrinho já é
 * a contagem em unidades (um fardo de 12 entra como 12), então é a própria
 * quantidade de garrafas. Produto por peso e kit ficam de fora.
 * @param {CartLineLike[]} cartItems
 * @param {Map<string, ProductLike> | Record<string, ProductLike>} productsById
 * @returns {BottleLine[]}
 */
export const returnableLines = (cartItems, productsById) => {
  const get = (/** @type {string} */ id) => productsById instanceof Map ? productsById.get(id) : productsById[id];
  /** @type {Map<string, BottleLine>} */
  const byProduct = new Map();
  for (const item of cartItems || []) {
    if (!item.productId || item.isWeighted) continue;
    const product = get(item.productId);
    if (!product || !product.isReturnable || product.isWeighted || product.isKit) continue;
    const qty = toBottles(item.quantity);
    if (qty <= 0) continue;
    const line = byProduct.get(product.id);
    if (line) line.quantity += qty;
    else byProduct.set(product.id, {
      productId: product.id,
      productName: product.name || item.productName || item.name || '',
      quantity: qty,
      depositPerUnit: Math.max(0, round2(Number(product.bottleDeposit) || 0)),
    });
  }
  return [...byProduct.values()];
};

/**
 * Cascos que ficam pendentes: vendidos − trazidos (por produto). Produto sem
 * entrada em `broughtByProduct` conta como "trouxe todos". Só volta linhas
 * com pendência > 0.
 * @param {BottleLine[]} lines
 * @param {Record<string, number>} broughtByProduct
 * @returns {BottleLine[]}
 */
export const pendingBottles = (lines, broughtByProduct) => {
  /** @type {BottleLine[]} */
  const out = [];
  for (const line of lines || []) {
    const raw = broughtByProduct?.[line.productId];
    const brought = raw == null ? line.quantity : Math.min(line.quantity, toBottles(raw));
    const pending = line.quantity - brought;
    if (pending > 0) out.push({ ...line, quantity: pending });
  }
  return out;
};

/** Total de cascos das linhas. @param {{ quantity: number }[]} lines */
export const bottleCount = (lines) => (lines || []).reduce((s, l) => s + toBottles(l.quantity), 0);

/**
 * Caução total das linhas pendentes (quantidade × caução por casco).
 * @param {BottleLine[]} pendingLines
 */
export const depositTotal = (pendingLines) =>
  round2((pendingLines || []).reduce((s, l) => s + toBottles(l.quantity) * (Number(l.depositPerUnit) || 0), 0));

/**
 * @typedef {{ productId: string, productName: string, quantity: number, pending: number, depositPerUnit: number }} BottlesInfoLine
 * @typedef {{ lines: BottlesInfoLine[], pendingCount: number, depositTotal: number,
 *   chargeDeposit: boolean, notes: string|null }} BottlesInfo
 */

/**
 * Cascos combinados ao salvar um pedido (Presale.bottlesInfo). Os BottleLoan
 * só são gravados quando o pedido é finalizado no PDV; isto guarda o que foi
 * combinado pro comprovante e pra restaurar o card "Cascos" ao reabrir.
 * Volta null quando não há casco pendente.
 * @param {BottleLine[]} lines  linhas vendidas (returnableLines)
 * @param {Record<string, number>} broughtByProduct
 * @param {{ chargeDeposit?: boolean, depositBlocked?: boolean, notes?: string|null }} [opts]
 * @returns {BottlesInfo|null}
 */
export const buildBottlesInfo = (lines, broughtByProduct, opts = {}) => {
  const pending = pendingBottles(lines, broughtByProduct);
  if (pending.length === 0) return null;
  const chargeDeposit = opts.chargeDeposit !== false;
  const pendingById = new Map(pending.map(l => [l.productId, l.quantity]));
  const notes = String(opts.notes || '').trim() || null;
  return {
    lines: (lines || [])
      .filter(l => pendingById.has(l.productId))
      .map(l => ({
        productId: l.productId,
        productName: l.productName,
        quantity: toBottles(l.quantity),
        pending: pendingById.get(l.productId) || 0,
        depositPerUnit: Math.max(0, round2(Number(l.depositPerUnit) || 0)),
      })),
    pendingCount: bottleCount(pending),
    depositTotal: chargeDeposit && !opts.depositBlocked ? depositTotal(pending) : 0,
    chargeDeposit,
    notes,
  };
};

/**
 * Lê/normaliza o bottlesInfo de um pedido (string JSON ou objeto). Volta null
 * se vazio, inválido ou sem casco pendente.
 * @param {unknown} raw
 * @returns {BottlesInfo|null}
 */
export const parseBottlesInfo = (raw) => {
  let v = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return null; }
  }
  if (!v || typeof v !== 'object') return null;
  const obj = /** @type {Record<string, any>} */ (v);
  /** @type {BottlesInfoLine[]} */
  const lines = (Array.isArray(obj.lines) ? obj.lines : [])
    .filter((/** @type {any} */ l) => l && typeof l === 'object' && l.productId)
    .slice(0, 100)
    .map((/** @type {any} */ l) => {
      const quantity = toBottles(l.quantity);
      return {
        productId: String(l.productId),
        productName: String(l.productName || '').slice(0, 200),
        quantity,
        pending: Math.min(quantity, toBottles(l.pending)),
        depositPerUnit: Math.max(0, round2(Number(l.depositPerUnit) || 0)),
      };
    })
    .filter((/** @type {BottlesInfoLine} */ l) => l.pending > 0);
  const pendingCount = lines.reduce((s, l) => s + l.pending, 0);
  if (pendingCount <= 0) return null;
  const chargeDeposit = obj.chargeDeposit !== false;
  const maxDeposit = round2(lines.reduce((s, l) => s + l.pending * l.depositPerUnit, 0));
  return {
    lines,
    pendingCount,
    depositTotal: chargeDeposit ? Math.min(maxDeposit, Math.max(0, round2(Number(obj.depositTotal) || 0))) : 0,
    chargeDeposit,
    notes: obj.notes ? String(obj.notes).trim().slice(0, 500) || null : null,
  };
};

/**
 * Inverso de buildBottlesInfo: quantos cascos o cliente "trouxe" por produto,
 * pra restaurar o card "Cascos" ao carregar o pedido no PDV.
 * @param {BottlesInfo|null} info
 * @returns {Record<string, number>}
 */
export const broughtFromBottlesInfo = (info) => {
  /** @type {Record<string, number>} */
  const out = {};
  for (const l of info?.lines || []) out[l.productId] = Math.max(0, l.quantity - l.pending);
  return out;
};

/** Cascos ainda na rua de um empréstimo. @param {LoanLike} loan */
export const loanPending = (loan) => Math.max(0, toBottles(loan.quantity) - toBottles(loan.returnedQty));

/**
 * Quanto devolver de caução quando o cliente traz `quantityReturned` cascos.
 * Limita ao que ainda está pendente.
 * @param {LoanLike} loan
 * @param {number} quantityReturned
 */
export const refundFor = (loan, quantityReturned) => {
  const qty = Math.min(toBottles(quantityReturned), loanPending(loan));
  return round2(qty * (Number(loan.depositPerUnit) || 0));
};
