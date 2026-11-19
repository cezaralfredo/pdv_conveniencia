// Autorização de desconto e preço manual no SERVIDOR: confere a venda contra
// os preços do banco, sem confiar no que o cliente afirma. As regras de preço
// são as mesmas do PDV (shared/pricing.js).
import {
  OFFICIAL_PRICE_FIELDS, discountExceedsThreshold, officialPriceForMode, priceDeviatesFromOfficial,
} from '../../shared/pricing.js';

export { discountExceedsThreshold, officialPriceForMode, priceDeviatesFromOfficial };

const n = (v) => Number(v || 0);

/** `select` do Prisma com o id e os campos que a conferência de preço lê. */
export const OFFICIAL_PRICE_SELECT = Object.fromEntries([['id', true], ...OFFICIAL_PRICE_FIELDS.map(f => [f, true])]);

/** Configurações que a trava de desconto lê (select do Prisma em CompanySettings). */
export const DISCOUNT_THRESHOLD_SELECT = { discountAuthThresholdType: true, discountAuthThresholdValue: true };

/**
 * Checagem central de autorização — chamada de dentro de /api/checkout e
 * /api/checkout/trade, ANTES de persistir qualquer coisa. Nunca confia em
 * "já foi autorizado" vindo do cliente: exige um token de sobreposição
 * (emitido só depois de validar a senha de gerente contra o banco, ver
 * server/routes/managerAuth.routes.js) e o CONSOME aqui — se o desconto ou
 * algum item destoar do esperado sem um token válido pro tipo certo, lança
 * erro e a transação inteira é desfeita (nenhuma venda parcialmente
 * autorizada).
 *
 * `consumeToken` é injetado (não importa consumeOverrideToken direto) pra
 * essa função ser testável com um fake, sem depender do Map em memória real.
 *
 * Retorna a lista de sobreposições realmente aplicadas (pra gravar AuditLog
 * DEPOIS que a venda for persistida com sucesso — nunca antes, e nunca só
 * pela tentativa).
 */
export function assertOverridesAuthorized({ sale, saleItems, productsById, settings, consumeToken }) {
  const applied = [];

  const subtotal = (saleItems || []).reduce(
    (sum, si) => sum + n(si.price ?? si.unitPrice) * n(si.quantity),
    0
  );

  if (discountExceedsThreshold(sale.discount, subtotal, settings)) {
    const entry = consumeToken(sale.discountOverrideToken, 'discount');
    if (!entry) {
      throw new Error('Desconto acima do limite exige autorização de gerente.');
    }
    applied.push({
      type: 'discount',
      entityId: sale.id,
      oldValue: { discount: 0 },
      newValue: { discount: n(sale.discount), subtotal },
      ...entry,
    });
  }

  for (const si of saleItems || []) {
    if (!si.priceOverride?.mode) continue;
    const product = productsById.get(si.productId);
    const official = officialPriceForMode(product, si.priceOverride.mode);
    if (!priceDeviatesFromOfficial(si.price ?? si.unitPrice, official)) continue;

    const entry = consumeToken(si.overrideAuthToken, 'manualPrice');
    if (!entry) {
      throw new Error(`Preço manual de "${si.name || si.productName || si.productId}" exige autorização de gerente.`);
    }
    applied.push({
      type: 'manualPrice',
      entityId: si.productId,
      oldValue: { price: official },
      newValue: { price: n(si.price ?? si.unitPrice), mode: si.priceOverride.mode },
      ...entry,
    });
  }

  return applied;
}

// ---------------------------------------------------------------------------
// Extensão para PUT /api/sale/:id (edição de venda) — Sprint 1, Correção 3
// ---------------------------------------------------------------------------
//
// A edição genérica de venda (server/routes/crud.routes.js) é outro caminho
// que grava discount/preço de item, fora do checkout — sem essa checagem
// aqui também, dava pra contornar a autorização de gerente do checkout só
// editando a venda direto por ali. SaleItem não guarda um "mode" explícito
// (só os booleans isBox/isWholesale/isAtacarejo/isKit/isWeighted que já
// existem hoje), então a camada é inferida a partir deles; promoção ativa é
// tratada à parte porque não tem boolean próprio no item.
export function inferSaleItemPriceMode(item, product, price) {
  if (item.isWeighted) return 'weight';
  if (item.isBox && item.isWholesale) return 'wholesaleBox';
  if (item.isBox) return 'box';
  if (item.isKit) return 'kit';
  if (item.isWholesale) return 'wholesale';
  if (item.isAtacarejo) return 'atacarejo';
  if (product?.promoActive && n(product.promoPrice) > 0 && Math.abs(n(price) - n(product.promoPrice)) <= 0.01) {
    return 'promo';
  }
  return 'unit';
}

/**
 * Decide se a edição de uma venda precisa de autorização — só quando o
 * desconto ou o preço de algum item está de fato MUDANDO em relação ao que
 * já está persistido. Reenviar o mesmo desconto/preço já gravado (ex.:
 * editar só a forma de pagamento) nunca deve pedir autorização de novo —
 * essa é a diferença central para o checkout, que sempre avalia do zero.
 *
 * `existingDiscount` null significa venda nova (upsert-create): conta
 * sempre como "mudou". `existingItemsById` só importa quando
 * `hasSubItemsPayload` é true (edição que substitui os itens).
 */
export function resolveSaleEditAuthorization({
  id,
  cleanDiscount,
  discountOverrideToken,
  hasSubItemsPayload,
  rawItems,
  existingDiscount,
  existingItemsById,
  productsById,
  settings,
  consumeToken,
}) {
  const isNewSale = existingDiscount == null;
  const discountChanged = isNewSale || Math.abs(n(existingDiscount) - n(cleanDiscount)) > 0.01;

  const saleItems = (rawItems || []).map((si) => {
    const price = n(si.price ?? si.unitPrice);
    const stored = si.id ? existingItemsById.get(si.id) : undefined;
    const priceChanged = hasSubItemsPayload && (stored === undefined || Math.abs(n(stored) - price) > 0.01);
    const product = productsById.get(si.productId);
    return {
      productId: si.productId,
      price,
      quantity: n(si.quantity),
      name: si.name || si.productName,
      ...(priceChanged
        ? { priceOverride: { mode: inferSaleItemPriceMode(si, product, price) }, overrideAuthToken: si.overrideAuthToken }
        : {}),
    };
  });

  return assertOverridesAuthorized({
    sale: { id, discount: discountChanged ? n(cleanDiscount) : 0, discountOverrideToken },
    saleItems,
    productsById,
    settings,
    consumeToken,
  });
}
