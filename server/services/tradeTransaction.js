import crypto from 'crypto';
import { createStockMovement } from './stock.js';
import { assertOverridesAuthorized } from './priceAuth.js';
import { collectOverrideTokens } from './overrideAuth.js';
import { paymentToCashType } from '../utils/formatting.js';
import { safeParseFloat } from '../utils/parsing.js';
import { expandItemsToStockDelta } from './kits.js';

// Corpo da transação de troca (Sprint 1 da auditoria do PDV) — chamado de
// dentro de `prisma.$transaction(tx => runTradeTransaction(tx, ...))` em
// server/routes/checkout.routes.js. Fica num módulo próprio, sem depender
// de middleware/auth.js (que puxa o cliente Prisma singleton e o
// setInterval de limpeza de sessão), pra poder ser testado isoladamente
// com um `tx` simulado, rápido e sem precisar de banco real — ver
// checkout.trade.test.js.
//
// Recebe o mesmo `tx` que o Prisma passa pro callback de $transaction; se
// qualquer chamada em `tx` lançar erro, a exceção sobe e o Prisma desfaz
// tudo automaticamente — nada aqui precisa (nem deve) engolir erro num
// try/catch silencioso.
// `stockChanges` continua aceito no parâmetro por compatibilidade com quem
// ainda chama esta função (checkout.routes.js repassa o que vier no
// payload), mas NUNCA é usado para decidir a movimentação de estoque — ver
// bloco "1." abaixo (F14 estendido à troca).
// `prepareTokens` (produção): lê e consome as autorizações de gerente dentro
// deste `tx` — ver server/services/overrideAuth.js. `consumeToken` direto
// continua aceito pros testes com `tx` simulado.
export async function runTradeTransaction(tx, { sale, cashFlowEntries, session, consumeToken, prepareTokens }) {
  const id = sale.id.toString();

  const existingSale = await tx.sale.findUnique({ where: { id }, include: { items: true } });
  if (!existingSale) throw new Error('Venda original não encontrada — não é possível concluir a troca.');

  // 0.5. Sprint 1 da auditoria do PDV — Correção 3: mesma checagem de
  // autorização do checkout normal (ver checkout.routes.js) — desconto
  // acima do limite ou item com preço fora da camada oficial também exige
  // token real numa troca, não só numa venda nova.
  const saleItemsForAuth = sale.items || [];
  const settingsForAuth = await tx.companySettings.findUnique({
    where: { id: 'company' },
    select: { discountAuthThresholdType: true, discountAuthThresholdValue: true },
  });
  const overrideProductIds = saleItemsForAuth.filter(si => si.priceOverride?.mode).map(si => si.productId).filter(Boolean);
  const overrideProducts = overrideProductIds.length > 0
    ? await tx.product.findMany({
        where: { id: { in: overrideProductIds } },
        select: {
          id: true, sellPrice: true, wholesalePrice: true, atacarejoPrice: true,
          promoPrice: true, promoActive: true, repricePrice: true, kitPrice: true,
          pricePerKg: true, boxPrice: true, wholesaleBoxPrice: true, boxQuantity: true,
        },
      })
    : [];
  const overrideTokens = prepareTokens
    ? await prepareTokens(tx, collectOverrideTokens(sale, saleItemsForAuth))
    : null;
  const appliedOverrides = assertOverridesAuthorized({
    sale: { ...sale, id, discount: safeParseFloat(sale.discount) },
    saleItems: saleItemsForAuth,
    productsById: new Map(overrideProducts.map(p => [p.id, p])),
    settings: settingsForAuth,
    consumeToken: overrideTokens ? overrideTokens.consume : consumeToken,
  });
  if (overrideTokens) await overrideTokens.commit(id);

  // 1. Deriva o ajuste de estoque a partir dos ITENS REAIS — itens
  // ORIGINAIS da venda (lidos agora, dentro desta transação) vs itens NOVOS
  // da requisição — NUNCA do `stockChanges` calculado pelo cliente (F14
  // estendido à troca). Expande kits nos componentes reais dos dois lados
  // (server/services/kits.js — mesma regra já usada em checkout/
  // cancelamento/edição); produto por peso, caixa/fardo, atacado e
  // atacarejo já chegam com `quantity` na unidade real de estoque.
  const { items: saleItems = [], ...saleData } = sale;
  const [oldExpanded, newExpanded] = await Promise.all([
    expandItemsToStockDelta(tx, existingSale.items),
    expandItemsToStockDelta(tx, saleItems),
  ]);
  const derivedDelta = new Map();
  for (const [productId, qty] of oldExpanded) derivedDelta.set(productId, (derivedDelta.get(productId) || 0) + qty);
  for (const [productId, qty] of newExpanded) derivedDelta.set(productId, (derivedDelta.get(productId) || 0) - qty);
  // delta > 0 → item removido/reduzido na troca → devolve ao estoque
  // delta < 0 → item novo/aumentado na troca → retira do estoque

  const stockChangesApplied = [];
  for (const [productId, delta] of derivedDelta) {
    if (!delta) continue;
    const product = await tx.product.findUnique({
      where: { id: productId },
      select: { id: true, name: true, stock: true },
    });
    if (!product) continue; // produto excluído — segue sem ajustar este item
    if (delta < 0 && product.stock < Math.abs(delta)) {
      throw new Error(`Estoque insuficiente para entregar "${product.name}" na troca.`);
    }

    const previousStock = product.stock;
    const rows = await tx.$queryRawUnsafe(
      `UPDATE "Product" SET stock = GREATEST(0, stock + $1) WHERE id = $2 RETURNING stock`,
      delta, productId
    );
    const newStock = rows[0]?.stock ?? previousStock;
    const actualDelta = Math.round((newStock - previousStock) * 1000) / 1000;

    if (actualDelta !== 0) {
      await createStockMovement(tx, {
        productId,
        productName:  product.name,
        operatorId:   session?.userId   || null,
        operatorName: session?.username || null,
        registerId:   sale.registerId   || null,
        type:        'trade',
        quantity:    actualDelta,
        previousStock, newStock,
        reason:      null,
        referenceId: id,
      });
    }
    stockChangesApplied.push({ productId, newStock });
  }

  // 2. Upsert da venda atualizada (mesmo id da venda original)
  const cleanSale = {
    total:         safeParseFloat(saleData.total),
    subtotal:      safeParseFloat(saleData.subtotal),
    deliveryFee:   safeParseFloat(saleData.deliveryFee),
    discount:       safeParseFloat(saleData.discount),
    cardFee:        safeParseFloat(saleData.cardFee),
    cardMachineFee: saleData.cardMachineFee != null ? safeParseFloat(saleData.cardMachineFee) : 0,
    cardBrand:      saleData.cardBrand ? String(saleData.cardBrand) : null,
    cardInstallments: saleData.cardInstallments != null ? parseInt(saleData.cardInstallments, 10) || null : null,
    usedCredit:     safeParseFloat(saleData.usedCredit),
    amountReceived: saleData.amountReceived != null ? safeParseFloat(saleData.amountReceived) : null,
    splitAmount1:  saleData.splitAmount1  != null ? safeParseFloat(saleData.splitAmount1)  : null,
    splitAmount2:  saleData.splitAmount2  != null ? safeParseFloat(saleData.splitAmount2)  : null,
    paymentMethod: saleData.paymentMethod || null,
    customerName:  saleData.customerName || null,
    customerId:    saleData.customerId || null,
    status:        'completed',
    registerId:    saleData.registerId || null,
    source:        'trade',
  };

  await tx.sale.update({ where: { id }, data: cleanSale });

  // 3. Substitui itens da venda (delete + insert na mesma transação)
  const buyPriceMap = new Map();
  if (saleItems.length > 0) {
    const productIds = [...new Set(saleItems.map(si => si.productId).filter(Boolean))];
    const productsForCost = await tx.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, buyPrice: true },
    });
    for (const p of productsForCost) buyPriceMap.set(p.id, p.buyPrice);
  }
  await tx.saleItem.deleteMany({ where: { saleId: id } });
  if (saleItems.length > 0) {
    await tx.saleItem.createMany({
      data: saleItems.map(si => {
        const subId = `${id}_${si.productId || 'item'}_${crypto.randomBytes(6).toString('hex')}`;
        const unitPrice = safeParseFloat(si.price || si.unitPrice);
        const qty       = safeParseFloat(si.quantity);
        return {
          id: subId, saleId: id,
          productId:    si.productId || null,
          productName:  si.name || si.productName || '',
          quantity:     qty, unitPrice,
          total:        Math.round(unitPrice * qty * 100) / 100,
          code:         si.code ? parseInt(si.code) : null,
          imageUrl:     si.imageUrl || null,
          isWholesale:  !!si.isWholesale,
          isBox:        !!si.isBox,
          isAtacarejo:  !!si.isAtacarejo,
          isCold:       !!si.isCold,
          isWeighted:   !!si.isWeighted,
          weightGrams:              safeParseFloat(si.weightGrams),
          weightIncrementGrams:     safeParseFloat(si.weightIncrementGrams),
          packageCount:             safeParseFloat(si.packageCount),
          packageWeightGrams:       safeParseFloat(si.packageWeightGrams),
          unit:         si.unit || null,
          buyPriceAtSale: si.productId ? (buyPriceMap.get(si.productId) ?? null) : null,
        };
      })
    });
  }

  // 4. Lançamento de caixa (diferença de preço da troca), mesma transação
  for (const entry of cashFlowEntries) {
    if (!entry.id) continue;
    await tx.cashFlow.upsert({
      where: { id: entry.id.toString() },
      update: {},
      create: {
        id:            entry.id.toString(),
        type:          entry.type || 'in',
        amount:        safeParseFloat(entry.amount),
        description:   entry.description || '',
        registerId:    entry.registerId || sale.registerId || null,
        operatorId:    session?.userId || null,
        paymentMethod: entry.paymentMethod || null,
        cashType:      paymentToCashType(entry.paymentMethod),
        date:          entry.date ? new Date(entry.date) : new Date(),
      }
    });
  }

  return { id, total: cleanSale.total, appliedOverrides, stockChangesApplied };
}
