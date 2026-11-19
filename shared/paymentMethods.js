// @ts-check
// Formas de pagamento: a lista única que o site (PDV, caixa, relatórios) e o
// servidor (fechamento de caixa, lançamentos) usam para classificar dinheiro.

/**
 * @typedef {'dinheiro'|'pix'|'debito'|'credito'|'parcelado'|'cartao'|'pagarDepois'} PaymentBucket
 * @typedef {'cash'|'pix'|'debit'|'credit'|'installment'|'credit_usage'|'other'} CashType
 * @typedef {{ key: string, label: string, short: string, bucket: PaymentBucket, isCard: boolean, cashType: CashType }} PaymentMethodInfo
 */

/** @type {PaymentMethodInfo[]} */
export const PAYMENT_METHODS = [
  { key: 'Dinheiro',          label: 'Dinheiro',          short: 'Dinheiro',  bucket: 'dinheiro',    isCard: false, cashType: 'cash' },
  { key: 'Pix',               label: 'Pix',               short: 'Pix',       bucket: 'pix',         isCard: false, cashType: 'pix' },
  { key: 'Débito',            label: 'Débito',            short: 'Débito',    bucket: 'debito',      isCard: true,  cashType: 'debit' },
  { key: 'Crédito',           label: 'Crédito',           short: 'Crédito',   bucket: 'credito',     isCard: true,  cashType: 'credit' },
  { key: 'Crédito Parcelado', label: 'Crédito Parcelado', short: 'Parcelado', bucket: 'parcelado',   isCard: true,  cashType: 'installment' },
  { key: 'Cartão',            label: 'Cartão',            short: 'Cartão',    bucket: 'cartao',      isCard: true,  cashType: 'other' },
  { key: 'Pagar Depois',      label: 'Pagar Depois',      short: 'Fiado',     bucket: 'pagarDepois', isCard: false, cashType: 'credit_usage' },
  { key: 'Outros',            label: 'Outros',            short: 'Outros',    bucket: 'dinheiro',    isCard: false, cashType: 'other' },
];

const BY_KEY = new Map(PAYMENT_METHODS.map(m => [m.key, m]));

/** @param {string | null | undefined} method */
export const paymentMethodInfo = (method) => BY_KEY.get(String(method || '').trim());

/** @param {string | null | undefined} method */
export const isCardMethod = (method) => paymentMethodInfo(method)?.isCard === true;

/**
 * Para onde o valor vai no fechamento. Forma vazia ou desconhecida conta como
 * dinheiro (regra histórica do fechamento de caixa).
 * @param {string | null | undefined} method
 * @returns {PaymentBucket}
 */
export const paymentBucket = (method) => paymentMethodInfo(method)?.bucket ?? 'dinheiro';

/**
 * Lançamento que mexe na gaveta física: sem forma, Dinheiro ou Outros.
 * @param {string | null | undefined} method
 */
export const isCashDrawerMethod = (method) => {
  const m = String(method || '').trim();
  return !m || m === 'Dinheiro' || m === 'Outros';
};

/**
 * Tipo de caixa gravado no lançamento (coluna CashFlow.cashType).
 * @param {string | null | undefined} method
 * @returns {CashType}
 */
export const paymentToCashType = (method) => paymentMethodInfo(method)?.cashType ?? 'other';

/** Separador de "Pix + Dinheiro" no paymentMethod de uma venda dividida. */
export const SPLIT_SEPARATOR = ' + ';

/**
 * As formas de uma venda, na ordem em que foram pagas.
 * @param {string | null | undefined} paymentMethod
 */
export const splitPaymentMethods = (paymentMethod) =>
  String(paymentMethod || '').split(SPLIT_SEPARATOR).map(s => s.trim());
