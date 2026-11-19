// @ts-check
// Preço oficial de cada faixa (varejo, atacado, fardo, promoção…) e as travas
// de preço manual e desconto. O PDV usa para saber quando pedir a senha do
// gerente; o servidor usa para conferir de verdade antes de gravar a venda.

const n = (/** @type {unknown} */ v) => Number(v || 0);

/**
 * @typedef {'unit'|'wholesale'|'atacarejo'|'promo'|'reprice'|'kit'|'weight'|'box'|'wholesaleBox'} PriceMode
 * @typedef {{ sellPrice?: number|null, wholesalePrice?: number|null, atacarejoPrice?: number|null,
 *   promoPrice?: number|null, promoActive?: boolean|null, repricePrice?: number|null, kitPrice?: number|null,
 *   pricePerKg?: number|null, boxPrice?: number|null, wholesaleBoxPrice?: number|null, boxQuantity?: number|null }} PricedProduct
 */

/** Campos do produto que `officialPriceForMode` lê (select do Prisma no servidor). */
export const OFFICIAL_PRICE_FIELDS = /** @type {const} */ ([
  'sellPrice', 'wholesalePrice', 'atacarejoPrice', 'promoPrice', 'promoActive', 'repricePrice',
  'kitPrice', 'pricePerKg', 'boxPrice', 'wholesaleBoxPrice', 'boxQuantity',
]);

/** Promoção ligada e com preço. @param {PricedProduct | null | undefined} product */
export const isPromoActive = (product) => !!product?.promoActive && n(product.promoPrice) > 0;

/**
 * Preço oficial por unidade de uma faixa, direto dos campos do produto.
 * @param {PricedProduct | null | undefined} product
 * @param {PriceMode | string | null | undefined} mode
 * @returns {number | null}
 */
export function officialPriceForMode(product, mode) {
  if (!product) return null;
  switch (mode) {
    case 'wholesale':
      return n(product.wholesalePrice);
    case 'atacarejo':
      return n(product.atacarejoPrice);
    case 'promo':
      return product.promoActive ? n(product.promoPrice) : n(product.sellPrice);
    case 'reprice':
      return n(product.repricePrice);
    case 'kit':
      return n(product.kitPrice) || n(product.sellPrice);
    case 'weight':
      return n(product.pricePerKg) || n(product.sellPrice);
    case 'box': {
      const qty = n(product.boxQuantity) || 1;
      return qty > 0 ? n(product.boxPrice) / qty : n(product.boxPrice);
    }
    case 'wholesaleBox': {
      const qty = n(product.boxQuantity) || 1;
      return qty > 0 ? n(product.wholesaleBoxPrice) / qty : n(product.wholesaleBoxPrice);
    }
    case 'unit':
    default:
      return n(product.sellPrice);
  }
}

/**
 * Diferença de arredondamento (até R$ 0,01) não conta como desvio.
 * @param {number | null | undefined} enteredPrice
 * @param {number | null | undefined} officialPrice
 */
export function priceDeviatesFromOfficial(enteredPrice, officialPrice) {
  if (officialPrice == null) return false;
  return Math.abs(n(enteredPrice) - n(officialPrice)) > 0.01;
}

/**
 * O desconto passou do limite configurado? Sem limite (0 ou vazio), a trava
 * fica desligada.
 * @param {number | null | undefined} discount
 * @param {number | null | undefined} subtotal
 * @param {{ discountAuthThresholdType?: string|null, discountAuthThresholdValue?: number|null } | null | undefined} settings
 */
export function discountExceedsThreshold(discount, subtotal, settings) {
  const value = n(settings?.discountAuthThresholdValue);
  if (value <= 0) return false;
  const d = n(discount);
  if (d <= 0) return false;
  if (settings?.discountAuthThresholdType === 'fixed') return d > value + 0.01;
  const base = n(subtotal);
  if (base <= 0) return false;
  return (d / base) * 100 > value + 0.01;
}
