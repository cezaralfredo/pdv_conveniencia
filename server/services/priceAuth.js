// Sprint 1 da auditoria do PDV — Correção 3 (controle de desconto/preço manual).
//
// Regras de negócio puras (sem Prisma, sem Express) — testáveis isoladamente.
// Espelham o suficiente de src/lib/pricing.ts (TS, do lado do cliente) pra
// verificar no SERVIDOR se um desconto/preço realmente destoa do esperado,
// sem confiar em nenhum valor que o cliente afirme sobre si mesmo.

const n = (v) => Number(v || 0);

/**
 * Verifica se um desconto ultrapassa o limite configurado em CompanySettings.
 * `settings` pode ser null/parcial — sem valor configurado (0 ou ausente), a
 * trava fica desligada por padrão (não bloqueia ninguém sem configuração prévia).
 */
export function discountExceedsThreshold(discount, subtotal, settings) {
  const value = n(settings?.discountAuthThresholdValue);
  if (value <= 0) return false;
  const d = n(discount);
  if (d <= 0) return false;

  if (settings?.discountAuthThresholdType === 'fixed') {
    return d > value + 0.01;
  }
  // percentual (padrão)
  const base = n(subtotal);
  if (base <= 0) return false;
  return (d / base) * 100 > value + 0.01;
}

/**
 * Preço "oficial" por unidade pra uma camada, calculado a partir dos campos
 * reais do produto no banco — nunca a partir do que o cliente enviou. Cobre
 * as mesmas camadas de src/lib/pricing.ts (PriceMode), exceto 'unit'/sem
 * modo (fallback = sellPrice).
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
 * Diferença pequena por arredondamento (ex.: 6,999999999 vs 7,00) não conta
 * como desvio — só diferenças de verdade (pra mais ou pra menos) exigem
 * autorização.
 */
export function priceDeviatesFromOfficial(enteredPrice, officialPrice) {
  if (officialPrice == null) return false; // camada sem preço configurado — nada a comparar
  return Math.abs(n(enteredPrice) - n(officialPrice)) > 0.01;
}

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
