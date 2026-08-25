import crypto from 'crypto';
import { z } from 'zod';
import { requireAuth, getAccessScope } from '../middleware/auth.js';
import { createStockMovement } from '../services/stock.js';
import { auditLog } from '../services/audit.js';
import { runTradeTransaction } from '../services/tradeTransaction.js';
import { assertOverridesAuthorized } from '../services/priceAuth.js';
import { consumeOverrideToken } from '../services/overrideAuth.js';
import { zodError, paymentToCashType } from '../utils/formatting.js';
import { safeParseFloat } from '../utils/parsing.js';

// ─── Zod validation schemas ──────────────────────────────────────────────────
const StockChangeSchema = z.object({
  productId: z.string().min(1, 'productId obrigatório'),
  delta: z.number().positive('delta deve ser positivo'),
});

const CashFlowEntrySchema = z.object({
  id: z.string().min(1),
  type: z.enum(['in', 'out']),
  amount: z.number().positive(),
  description: z.string(),
}).passthrough();

// Delta assinado — positivo devolve ao estoque, negativo retira (mesma
// convenção de StockAdjustChange/stock-adjust), diferente do delta
// sempre-positivo de StockChangeSchema usado pelo checkout normal.
const TradeStockChangeSchema = z.object({
  productId: z.string().min(1, 'productId obrigatório'),
  delta: z.number().refine(v => v !== 0, 'delta não pode ser zero'),
});

const TradeCheckoutSchema = z.object({
  sale: z.object({
    id: z.string().min(1, 'ID da venda obrigatório'),
    total: z.number().min(0),
    items: z.array(z.object({
      productId: z.string().optional().nullable(),
      quantity: z.number().min(0),
      price: z.union([z.number().min(0), z.undefined()]).optional(),
      unitPrice: z.union([z.number().min(0), z.undefined()]).optional(),
    }).passthrough()).optional().default([]),
  }).passthrough(),
  stockChanges: z.array(TradeStockChangeSchema).default([]),
  cashFlowEntries: z.array(CashFlowEntrySchema).default([]),
});

const CheckoutSchema = z.object({
  sale: z.object({
    id: z.string().min(1, 'ID da venda obrigatório'),
    total: z.number().min(0),
    items: z.array(z.object({
      productId: z.string().optional().nullable(),
      quantity: z.number().min(0),
      price: z.union([z.number().min(0), z.undefined()]).optional(),
      unitPrice: z.union([z.number().min(0), z.undefined()]).optional(),
    }).passthrough()).optional().default([]),
  }).passthrough(),
  stockChanges: z.array(StockChangeSchema).default([]),
  cashFlowEntries: z.array(CashFlowEntrySchema).default([]),
});

export function registerCheckoutRoutes(app, { prisma, io, getSyncCache }) {

  // ============================================================
  // ENDPOINT ATÔMICO: CHECKOUT (venda + baixa de estoque)
  // Usa Prisma $transaction com isolamento Serializable para
  // prevenir race conditions em múltiplos terminais simultâneos
  // ============================================================
  app.post('/api/checkout', requireAuth, async (req, res) => {
    const parsed = CheckoutSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Payload inválido: ' + zodError(parsed.error) });
    }
    const { sale, stockChanges, cashFlowEntries } = parsed.data;
    const session = req.sessionData;

    // Valida posse do caixa ANTES da transação (evita rollback desnecessário)
    if (sale.registerId) {
      try {
        const scope = await getAccessScope(req);
        if (!scope.canViewAll) {
          const reg = await prisma.cashRegister.findUnique({
            where: { id: sale.registerId.toString() },
            select: { operatorId: true, status: true },
          });
          if (!reg) {
            return res.status(400).json({ error: 'Caixa não encontrado.' });
          }
          if (reg.operatorId && reg.operatorId !== scope.userId) {
            return res.status(403).json({ error: 'Caixa não pertence ao operador atual.' });
          }
        }
      } catch (e) {
        console.warn('[CHECKOUT] Falha ao validar caixa:', e.message);
      }
    }

    try {
      const result = await prisma.$transaction(async (tx) => {
        // 0. Se a venda vem de um pedido (presaleId), garante que ele ainda está
        // aguardando confirmação. Sem isso, dois terminais confirmando o mesmo
        // pedido pré-finalizado quase ao mesmo tempo (ou duplo clique além do
        // bloqueio da UI) lançariam dois CashFlow de entrada para o mesmo
        // dinheiro. A leitura roda dentro da transação Serializable, então a
        // segunda chamada concorrente vê o status já atualizado e aborta aqui
        // em vez de duplicar o lançamento de caixa.
        const presaleIdForGuard = sale.presaleId ? sale.presaleId.toString() : null;
        if (presaleIdForGuard) {
          const presaleGuard = await tx.presale.findUnique({
            where: { id: presaleIdForGuard },
            select: { status: true },
          });
          if (presaleGuard && presaleGuard.status === 'completed') {
            throw new Error('Este pedido já foi confirmado anteriormente.');
          }
        }

        // 0.5. Sinal/pagamento parcial já recebido por este pedido antes da
        // confirmação (lançado avulso no caixa via "Receber" em Pedidos, com
        // orderId preenchido). O total da venda (passo 2) continua CHEIO —
        // esses lançamentos avulsos são estornados depois que a venda for
        // criada (passo 6.5), já que o valor deles passa a estar embutido
        // nesse total; sem isso, contava duas vezes no caixa.
        let priorOrderPayments = [];
        if (presaleIdForGuard) {
          priorOrderPayments = await tx.cashFlow.findMany({
            where: { orderId: presaleIdForGuard, type: 'in', voided: false },
          });
        }

        // 1. Valida e decrementa estoque de cada produto
        for (const { productId, delta } of stockChanges) {
          if (!delta || delta <= 0) continue;

          // Lê apenas os campos necessários para a validação pré-decremento
          const product = await tx.product.findUnique({
            where: { id: productId },
            select: { id: true, name: true, stock: true },
          });
          if (!product) throw new Error(`Produto não encontrado: ${productId}`);
          if (product.stock < delta) {
            // Mensagem amigável — não expõe valores internos ao frontend
            throw new Error('Estoque insuficiente para finalizar a venda.');
          }

          const previousStock = product.stock;
          const newStock      = Math.round((previousStock - delta) * 1000) / 1000;

          // Decremento atômico via SQL: UPDATE "Product" SET stock = stock - delta
          // O constraint stock >= 0 é a última barreira caso dois terminais vendam o mesmo item
          await tx.product.update({
            where: { id: productId },
            data: { stock: { decrement: delta } },
          });

          // Registra movimentação de saída por venda
          const saleItem = (sale.items || []).find(si => si.productId === productId);
          const unitPrice = saleItem ? safeParseFloat(saleItem.price || saleItem.unitPrice) : null;
          await createStockMovement(tx, {
            productId,
            productName:  product.name,
            operatorId:   session?.userId   || null,
            operatorName: session?.username || null,
            registerId:   sale.registerId   || null,
            type:        'sale',
            quantity:    -delta,
            previousStock,
            newStock,
            unitCost:    unitPrice,
            totalCost:   unitPrice != null ? Math.round(unitPrice * delta * 100) / 100 : null,
            reason:      null,
            referenceId: sale.id?.toString() || null,
          });
        }

        // 2. Prepara dados da venda (recálculo server-side obrigatório)
        const { items: saleItems = [], ...saleData } = sale;
        const id = sale.id.toString();

        const cleanSale = {
          total:         safeParseFloat(saleData.total),
          subtotal:      safeParseFloat(saleData.subtotal),
          deliveryFee:   safeParseFloat(saleData.deliveryFee),
          discount:      safeParseFloat(saleData.discount),
          cardFee:       safeParseFloat(saleData.cardFee),
          usedCredit:    safeParseFloat(saleData.usedCredit),
          amountReceived: saleData.amountReceived != null ? safeParseFloat(saleData.amountReceived) : null,
          splitAmount1:  saleData.splitAmount1  != null ? safeParseFloat(saleData.splitAmount1)  : null,
          splitAmount2:  saleData.splitAmount2  != null ? safeParseFloat(saleData.splitAmount2)  : null,
          paymentMethod: saleData.paymentMethod || null,
          customerName:  saleData.customerName || null,
          customerId:    saleData.customerId || null,
          status:        saleData.status || 'completed',
          registerId:    saleData.registerId || null,
          createdBy:     session?.username || null,   // sempre da sessão — não confiar no frontend
          operatorId:    session?.userId   || null,   // Sprint 3B: vínculo definitivo por userId
          source:        saleData.source || 'pos',
          date:          saleData.date ? new Date(saleData.date) : new Date(),
        };

        // Recalculo server-side contra manipulação do frontend. Desconta
        // usedCredit (crédito do cliente, validado no passo 2.5) — sem isso,
        // toda venda com crédito usado parece "manipulada" (total menor que a
        // soma dos itens) e o servidor reescrevia de volta pro valor cheio,
        // cobrando o cliente de novo pelo que já foi pago com crédito.
        //
        // sale.total SEMPRE representa o valor CHEIO da venda (bate com os
        // itens), mesmo quando parte já foi paga como sinal de pedido — isso
        // mantém recibo/histórico corretos. O sinal já recebido não entra
        // aqui: ele é estornado do caixa separadamente no passo 6.5, já que
        // o valor dele passa a estar embutido neste total.
        if (saleItems.length > 0) {
          const recalcItems = saleItems.reduce((s, i) => {
            return s + Math.round(safeParseFloat(i.price || i.unitPrice) * safeParseFloat(i.quantity) * 100) / 100;
          }, 0);
          const recalcTotal = Math.round(
            (recalcItems + cleanSale.deliveryFee - cleanSale.discount + cleanSale.cardFee - cleanSale.usedCredit) * 100
          ) / 100;
          if (Math.abs(recalcTotal - cleanSale.total) > 0.02) {
            console.warn(`[CHECKOUT] Venda ${id}: total frontend=${cleanSale.total} recalculado=${recalcTotal} — corrigindo`);
            cleanSale.total = recalcTotal;
          }
        }

        // 2.6. Sprint 1 da auditoria do PDV — Correção 3: desconto acima do
        // limite configurado ou item com preço fora da camada oficial exige
        // um token de autorização REAL (emitido só depois de validar a
        // senha de gerente contra o banco, ver managerAuth.routes.js). Sem
        // token válido, lança erro aqui e a transação inteira é desfeita —
        // a autorização nunca é aceita só porque o cliente afirma tê-la.
        const settingsForAuth = await tx.companySettings.findUnique({
          where: { id: 'company' },
          select: { discountAuthThresholdType: true, discountAuthThresholdValue: true },
        });
        const overrideProductIds = saleItems.filter(si => si.priceOverride?.mode).map(si => si.productId).filter(Boolean);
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
        const productsById = new Map(overrideProducts.map(p => [p.id, p]));
        const appliedOverrides = assertOverridesAuthorized({
          // cleanSale filtra pra só os campos conhecidos da tabela — não
          // carrega discountOverrideToken, então precisa vir do `sale`
          // original (passthrough), senão um desconto autorizado de verdade
          // seria rejeitado por "faltar" o token que na real só foi
          // descartado aqui.
          sale: { ...cleanSale, id, discountOverrideToken: sale.discountOverrideToken },
          saleItems,
          productsById,
          settings: settingsForAuth,
          consumeToken: consumeOverrideToken,
        });

        // 2.5. Consome crédito do cliente atomicamente — valida saldo real do
        // banco (não o que o frontend acha que tem) e decrementa na mesma
        // transação. Só roda na CRIAÇÃO da venda (nunca em upsert de venda já
        // existente), evitando debitar duas vezes numa reenvio/retry do
        // mesmo checkout. Sem isso, dois terminais podiam "gastar" o mesmo
        // crédito ao mesmo tempo (double-spend) — só o frontend limitava.
        const existingSale = await tx.sale.findUnique({ where: { id }, select: { id: true } });
        const isNewSale = !existingSale;
        if (isNewSale && cleanSale.usedCredit > 0 && cleanSale.customerId) {
          const customer = await tx.customer.findUnique({
            where: { id: cleanSale.customerId },
            select: { credit: true },
          });
          if (!customer || (customer.credit || 0) < cleanSale.usedCredit - 0.01) {
            throw new Error('Crédito insuficiente para finalizar a venda.');
          }
          await tx.customer.update({
            where: { id: cleanSale.customerId },
            data: { credit: { decrement: cleanSale.usedCredit } },
          });
        }

        // 3. Upsert da venda
        await tx.sale.upsert({
          where: { id },
          update: cleanSale,
          create: { id, ...cleanSale }
        });

        // 3.5. Captura preço de custo de cada produto no momento da venda
        const buyPriceMap = new Map();
        if (saleItems.length > 0) {
          const productIds = [...new Set(saleItems.map(si => si.productId).filter(Boolean))];
          const productsForCost = await tx.product.findMany({
            where: { id: { in: productIds } },
            select: { id: true, buyPrice: true },
          });
          for (const p of productsForCost) buyPriceMap.set(p.id, p.buyPrice);
        }

        // 4. Substitui itens da venda (delete + insert dentro da mesma transação)
        if (saleItems.length > 0) {
          await tx.saleItem.deleteMany({ where: { saleId: id } });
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

        // 5. Insere lançamentos de caixa (cashFlow) na mesma transação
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
              registerId:    entry.registerId || null,
              operatorId:    session?.userId || null,  // Sprint 3B
              paymentMethod: entry.paymentMethod || null,
              cashType:      paymentToCashType(entry.paymentMethod),
              date:          entry.date ? new Date(entry.date) : new Date(),
            }
          });
        }

        // 6. Se a venda originou de um pedido (presale), marca como completed na mesma transação
        const presaleId = sale.presaleId ? sale.presaleId.toString() : null;
        if (presaleId) {
          const presaleExists = await tx.presale.findUnique({ where: { id: presaleId }, select: { id: true } });
          if (presaleExists) {
            await tx.presale.update({ where: { id: presaleId }, data: { status: 'completed' } });
          }
        }

        // 6.5. Estorna o(s) sinal(is) recebido(s) antes da confirmação (passo 0.5)
        // — o valor deles já está embutido no total cheio da venda (passo 2),
        // então o lançamento avulso original ficaria duplicando o valor no
        // Total Geral do caixa. Só roda numa venda NOVA (isNewSale), pra não
        // reestornar de novo num retry/upsert da mesma venda já existente.
        //
        // Sem lançamento de reversão aqui de propósito: o dinheiro/pix do
        // sinal foi mesmo recebido, então precisa continuar contando no
        // detalhamento por forma de pagamento e na gaveta (o cálculo de
        // byPM/dinheiro em Cashier.tsx e cashRegister.routes.js já inclui
        // lançamentos estornados de propósito, só o Total Geral exclui). Um
        // lançamento de saída "fantasma" aqui subtrairia esse valor de novo
        // do Total Geral (dessa vez pra menos), reproduzindo o mesmo tipo de
        // bug só que ao contrário. Só marcar voided=true já é suficiente:
        // exclui do Total Geral e mantém o motivo registrado (auditoria).
        if (isNewSale && priorOrderPayments.length > 0) {
          for (const entry of priorOrderPayments) {
            await tx.cashFlow.update({
              where: { id: entry.id },
              data: {
                voided: true,
                voidedAt: new Date(),
                voidedBy: session?.username || null,
                voidedReason: 'Pedido confirmado como venda — valor já contabilizado no total da venda',
              },
            });
            await tx.$executeRawUnsafe(
              `INSERT INTO "CashFlowVoid" ("id","originalEntryId","voidedBy","reason","reversalEntryId")
               VALUES ($1,$2,$3,$4,NULL) ON CONFLICT ("originalEntryId") DO NOTHING`,
              `void_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
              entry.id, session?.username || null,
              'Pedido confirmado como venda — valor já contabilizado no total da venda'
            );
          }
        }

        return { id, total: cleanSale.total, presaleId, creditConsumed: isNewSale ? cleanSale.usedCredit : 0, appliedOverrides };
      }, { isolationLevel: 'Serializable', timeout: 15000 });

      auditLog({
        userId: session?.userId, username: session?.username,
        action: 'SALE_CREATED', entityType: 'sale', entityId: result.id,
        newValue: { total: result.total, items: sale.items?.length, stockChanges: stockChanges.length, creditConsumed: result.creditConsumed },
        ip: req.ip
      });

      // Sprint 1 da auditoria do PDV — Correção 3: log da AÇÃO REALMENTE
      // APLICADA (só chega aqui se a venda foi persistida com sucesso — uma
      // autorização aprovada que depois a venda falhar/for cancelada não
      // gera este registro, só o ManagerAuthLog da tentativa em si).
      for (const ov of result.appliedOverrides) {
        auditLog({
          userId: ov.requesterId, username: ov.requesterUsername,
          action: ov.type === 'discount' ? 'DISCOUNT_APPLIED' : 'MANUAL_PRICE_OVERRIDE',
          entityType: ov.type === 'discount' ? 'sale' : 'product',
          entityId: ov.entityId,
          oldValue: ov.oldValue, newValue: ov.newValue,
          meta: { reason: ov.reason, authorizerId: ov.authorizerId, authorizerName: ov.authorizerName, method: ov.method, saleId: result.id },
          ip: req.ip,
        });
      }

      io.emit('data:changed', { model: 'sale' });
      io.emit('data:changed', { model: 'cashFlow' });
      if (result.presaleId) io.emit('data:changed', { model: 'presale' });
      if (result.creditConsumed > 0) io.emit('data:changed', { model: 'customer' });

      // Atualiza estoque no fast_shared cache em vez de limpar — outros terminais servem do cache atualizado
      // sem precisar recarregar todos os produtos do banco a cada venda.
      const sharedCache = getSyncCache('fast_shared');
      if (sharedCache) {
        // Indexa por id na primeira vez (O(1) lookup em vez de O(n) .find por venda)
        if (!sharedCache._productIdx) {
          sharedCache._productIdx = new Map(sharedCache.products.map(p => [p.id, p]));
        }
        for (const { productId, delta } of stockChanges) {
          const p = sharedCache._productIdx.get(productId);
          if (p) p.stock = Math.max(0, Math.round((p.stock - delta) * 1000) / 1000);
        }
      }
      // Notifica outros terminais para re-sincronizar produtos (sem limpar o cache do servidor)
      io.emit('data:changed', { model: 'productStock' });

      res.json({ success: true, saleId: result.id, total: result.total });
    } catch (error) {
      console.error('[CHECKOUT]', error.message);
      auditLog({
        userId: session?.userId, username: session?.username,
        action: 'SALE_FAILED', meta: { error: error.message }, ip: req.ip
      });

      // Converte erros de constraint do banco em mensagem amigável para o operador
      const isStockConstraint =
        error.message?.includes('Product_stock_non_negative') ||
        error.message?.includes('stock_non_negative') ||
        error.message?.includes('violates check constraint');
      const clientMessage = isStockConstraint
        ? 'Estoque insuficiente para finalizar a venda.'
        : error.message;

      res.status(400).json({ error: clientMessage });
    }
  });

  // ============================================================
  // ENDPOINT ATÔMICO: TROCA (atualiza a venda original + estoque + caixa)
  // Antes, o fluxo de troca fazia isso em chamadas separadas no cliente
  // (ajuste de estoque, depois PUT da venda sem await/checagem, depois
  // cashflow) — se a rede falhasse entre uma chamada e outra, o estoque
  // já tinha mudado mas a venda podia não ser salva, sem erro nenhum na
  // tela. Aqui tudo entra na mesma transação Serializable: se qualquer
  // etapa falhar, nada é persistido (nem estoque, nem venda, nem caixa).
  // O ajuste de crédito do cliente (troco→crédito, restaurar usedCredit)
  // continua como uma chamada separada — mesmo padrão já aceito pela
  // venda normal (ver comentário no branch normal do checkout), que
  // também trata esse ajuste como um delta atômico à parte.
  // ============================================================
  app.post('/api/checkout/trade', requireAuth, async (req, res) => {
    const parsed = TradeCheckoutSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Payload inválido: ' + zodError(parsed.error) });
    }
    const { sale, stockChanges, cashFlowEntries } = parsed.data;
    const session = req.sessionData;
    const id = sale.id.toString();

    // Valida posse do caixa ANTES da transação (mesmo padrão do checkout normal)
    if (sale.registerId) {
      try {
        const scope = await getAccessScope(req);
        if (!scope.canViewAll) {
          const reg = await prisma.cashRegister.findUnique({
            where: { id: sale.registerId.toString() },
            select: { operatorId: true },
          });
          if (reg && reg.operatorId && reg.operatorId !== scope.userId) {
            return res.status(403).json({ error: 'Caixa não pertence ao operador atual.' });
          }
        }
      } catch (e) {
        console.warn('[CHECKOUT/TRADE] Falha ao validar caixa:', e.message);
      }
    }

    try {
      const result = await prisma.$transaction(
        (tx) => runTradeTransaction(tx, { sale, stockChanges, cashFlowEntries, session, consumeToken: consumeOverrideToken }),
        { isolationLevel: 'Serializable', timeout: 15000 }
      );

      auditLog({
        userId: session?.userId, username: session?.username,
        action: 'TRADE_COMPLETED', entityType: 'sale', entityId: result.id,
        newValue: { total: result.total, items: sale.items?.length, stockChanges: stockChanges.length },
        ip: req.ip
      });

      for (const ov of result.appliedOverrides) {
        auditLog({
          userId: ov.requesterId, username: ov.requesterUsername,
          action: ov.type === 'discount' ? 'DISCOUNT_APPLIED' : 'MANUAL_PRICE_OVERRIDE',
          entityType: ov.type === 'discount' ? 'sale' : 'product',
          entityId: ov.entityId,
          oldValue: ov.oldValue, newValue: ov.newValue,
          meta: { reason: ov.reason, authorizerId: ov.authorizerId, authorizerName: ov.authorizerName, method: ov.method, saleId: result.id },
          ip: req.ip,
        });
      }

      io.emit('data:changed', { model: 'sale' });
      if (cashFlowEntries.length > 0) io.emit('data:changed', { model: 'cashFlow' });

      const sharedCache = getSyncCache('fast_shared');
      if (sharedCache) {
        if (!sharedCache._productIdx) {
          sharedCache._productIdx = new Map(sharedCache.products.map(p => [p.id, p]));
        }
        for (const { productId, delta } of stockChanges) {
          const p = sharedCache._productIdx.get(productId);
          if (p) p.stock = Math.max(0, Math.round((p.stock + delta) * 1000) / 1000);
        }
      }
      io.emit('data:changed', { model: 'productStock' });

      res.json({ success: true, saleId: result.id, total: result.total });
    } catch (error) {
      console.error('[CHECKOUT/TRADE]', error.message);
      auditLog({
        userId: session?.userId, username: session?.username,
        action: 'TRADE_FAILED', entityType: 'sale', entityId: id,
        meta: { error: error.message }, ip: req.ip
      });

      const isStockConstraint =
        error.message?.includes('Product_stock_non_negative') ||
        error.message?.includes('stock_non_negative') ||
        error.message?.includes('violates check constraint');
      const clientMessage = isStockConstraint
        ? 'Estoque insuficiente para concluir a troca.'
        : error.message;

      res.status(400).json({ error: clientMessage });
    }
  });

  // ============================================================
  // ENDPOINT ATÔMICO: CANCELAMENTO DE VENDA
  // Estorno de estoque com INCREMENT no banco (nunca escrita absoluta
  // vinda do cliente — estado local desatualizado gravava estoque errado),
  // estorno de crédito e status 'cancelled' na mesma transação.
  // Idempotente: cancelar venda já cancelada não estorna de novo.
  // ============================================================
  app.post('/api/sales/:id/cancel', requireAuth, async (req, res) => {
    const id = req.params.id.toString();
    const session = req.sessionData;

    try {
      const result = await prisma.$transaction(async (tx) => {
        const sale = await tx.sale.findUnique({ where: { id }, include: { items: true } });
        if (!sale) throw new Error('Venda não encontrada.');
        if (sale.status === 'cancelled') {
          return { alreadyCancelled: true, restoredStock: [], creditRestored: 0 };
        }

        // Agrupa quantidades por produto (mesmo produto pode aparecer em mais de um item)
        const qtyByProduct = new Map();
        for (const it of sale.items) {
          const qty = safeParseFloat(it.quantity);
          if (!it.productId || !(qty > 0)) continue;
          qtyByProduct.set(it.productId, (qtyByProduct.get(it.productId) || 0) + qty);
        }

        const restoredStock = [];
        for (const [productId, qty] of qtyByProduct) {
          const product = await tx.product.findUnique({
            where: { id: productId },
            select: { id: true, name: true, stock: true },
          });
          if (!product) continue; // produto excluído — segue sem estornar este item

          const previousStock = product.stock;
          const newStock = Math.round((previousStock + qty) * 1000) / 1000;
          await tx.product.update({
            where: { id: productId },
            data: { stock: { increment: qty } },
          });
          await createStockMovement(tx, {
            productId,
            productName:  product.name,
            operatorId:   session?.userId   || null,
            operatorName: session?.username || null,
            registerId:   sale.registerId   || null,
            type:         'cancel_sale',
            quantity:     qty,
            previousStock,
            newStock,
            reason:       'Estorno por cancelamento de venda',
            referenceId:  id,
          });
          restoredStock.push({ productId, qty, newStock });
        }

        // Estorna crédito usado do cliente
        let creditRestored = 0;
        const usedCredit = safeParseFloat(sale.usedCredit);
        if (usedCredit > 0 && sale.customerId) {
          const customer = await tx.customer.findUnique({
            where: { id: sale.customerId },
            select: { credit: true },
          });
          if (customer) {
            await tx.customer.update({
              where: { id: sale.customerId },
              data: { credit: Math.round(((customer.credit || 0) + usedCredit) * 100) / 100 },
            });
            creditRestored = usedCredit;
          }
        }

        await tx.sale.update({ where: { id }, data: { status: 'cancelled' } });
        return { alreadyCancelled: false, restoredStock, creditRestored };
      }, { isolationLevel: 'Serializable', timeout: 15000 });

      if (!result.alreadyCancelled) {
        auditLog({
          userId: session?.userId, username: session?.username,
          action: 'SALE_CANCELLED', entityType: 'sale', entityId: id,
          newValue: { restoredStock: result.restoredStock, creditRestored: result.creditRestored },
          ip: req.ip
        });

        // Atualiza estoque no fast_shared cache (mesmo padrão do checkout)
        const sharedCache = getSyncCache('fast_shared');
        if (sharedCache) {
          if (!sharedCache._productIdx) {
            sharedCache._productIdx = new Map(sharedCache.products.map(p => [p.id, p]));
          }
          for (const { productId, newStock } of result.restoredStock) {
            const p = sharedCache._productIdx.get(productId);
            if (p) p.stock = newStock;
          }
        }

        io.emit('data:changed', { model: 'sale' });
        io.emit('data:changed', { model: 'productStock' });
        if (result.creditRestored > 0) io.emit('data:changed', { model: 'customer' });
      }

      res.json({ success: true, ...result });
    } catch (error) {
      console.error('[CANCEL SALE]', error.message);
      auditLog({
        userId: session?.userId, username: session?.username,
        action: 'SALE_CANCEL_FAILED', entityType: 'sale', entityId: id,
        meta: { error: error.message }, ip: req.ip
      });
      res.status(400).json({ error: error.message });
    }
  });

  // ============================================================
  // ENDPOINT ATÔMICO: AJUSTE DE CRÉDITO DO CLIENTE (delta, nunca absoluto)
  // Mesmo padrão do ajuste de estoque: nunca lê o crédito do cache do
  // navegador para calcular um novo valor — o delta é aplicado sobre o
  // valor real do banco numa única UPDATE relativa. Usado por: troco
  // convertido em crédito (venda/troca) e devolução com resolução "crédito".
  // ============================================================
  app.post('/api/customers/:id/adjust-credit', requireAuth, async (req, res) => {
    const id = req.params.id.toString();
    const delta = safeParseFloat(req.body?.delta);
    if (!delta) return res.status(400).json({ error: 'delta obrigatório e diferente de zero.' });

    try {
      const result = await prisma.$transaction(async (tx) => {
        const customer = await tx.customer.findUnique({ where: { id }, select: { credit: true } });
        if (!customer) throw new Error('Cliente não encontrado.');
        if (delta < 0 && (customer.credit || 0) + delta < -0.01) {
          throw new Error('Crédito insuficiente.');
        }
        const rows = await tx.$queryRawUnsafe(
          `UPDATE "Customer" SET credit = GREATEST(0, credit + $1) WHERE id = $2 RETURNING credit`,
          delta, id
        );
        return { newCredit: rows[0]?.credit ?? customer.credit };
      }, { isolationLevel: 'Serializable', timeout: 15000 });

      io.emit('data:changed', { model: 'customer' });
      res.json({ success: true, credit: result.newCredit });
    } catch (error) {
      console.error('[ADJUST CREDIT]', error.message);
      res.status(400).json({ error: error.message });
    }
  });

}
