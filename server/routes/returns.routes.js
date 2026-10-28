import { z } from 'zod';
import { requireAuth, getAccessScope } from '../middleware/auth.js';
import { safeParseFloat } from '../utils/parsing.js';
import { zodError, paymentToCashType } from '../utils/formatting.js';
import { getSyncCache } from '../middleware/cache.js';
import { createStockMovement } from '../services/stock.js';
import { expandItemsToStockDelta } from '../services/kits.js';
import { withSerializableRetry } from '../utils/dbRetry.js';
import { auditLog } from '../services/audit.js';
import { requireManagerApproval } from '../services/managerApproval.js';

const ReturnItemSchema = z.object({
  productId: z.string().min(1).optional().nullable(),
  name: z.string().optional(),
  quantity: z.number().positive(),
  price: z.number().min(0),
  reason: z.string().optional().nullable(),
}).passthrough();

const ExchangeItemSchema = z.object({
  productId: z.string().min(1).optional().nullable(),
  name: z.string().optional(),
  quantity: z.number().positive(),
  price: z.number().min(0),
}).passthrough();

const ProcessReturnSchema = z.object({
  id: z.string().min(1, 'id da devolução obrigatório'),
  returnItems: z.array(ReturnItemSchema).min(1, 'selecione ao menos um item para devolver'),
  exchangeItems: z.array(ExchangeItemSchema).default([]),
  resolution: z.enum(['refund', 'credit', 'exchange']),
  refundMethod: z.string().optional().nullable(),
  managerApprovalToken: z.string().max(200).optional(),
});

export function registerReturnsRoutes(app, { prisma, io }) {

  // --- PRODUCT RETURNS (DEVOLUÇÕES) ---

  app.get('/api/returns', requireAuth, async (req, res) => {
    try {
      const since90 = new Date();
      since90.setDate(since90.getDate() - 90);
      const returns = await prisma.productReturn.findMany({
        where: { date: { gte: since90 } },
        include: { returnItems: true, exchangeItems: true },
        orderBy: { date: 'desc' },
        take: 500,
      });
      res.json(returns);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // Legado — cria só o registro ProductReturn, sem estoque/caixa/crédito.
  // Mantido só para não quebrar um cliente ainda não atualizado; o fluxo
  // real passou a ser POST /api/sales/:id/return (atômico, ver abaixo).
  app.post('/api/returns', requireAuth, async (req, res) => {
    try {
      const {
        id, returnItems, exchangeItems,
        returnedTotal: bodyReturnedTotal, exchangeTotal: bodyExchangeTotal, balance: bodyBalance,
        date, ...rest
      } = req.body;

      // returnItems/exchangeItems são relações (ReturnItem[]/ExchangeItem[]), não
      // colunas JSON — precisam do wrapper `{ create: [...] }` do Prisma; um array
      // cru aqui lançava erro de validação e a devolução nunca era persistida com itens.
      const cleanReturnItems = Array.isArray(returnItems) ? returnItems.map(i => ({
        productId: i.productId,
        name: i.name,
        quantity: safeParseFloat(i.quantity),
        price: safeParseFloat(i.price),
        reason: i.reason || null,
      })) : [];
      const cleanExchangeItems = Array.isArray(exchangeItems) ? exchangeItems.map(i => ({
        productId: i.productId,
        name: i.name,
        quantity: safeParseFloat(i.quantity),
        price: safeParseFloat(i.price),
      })) : [];

      // Recalcula os totais a partir dos itens reais — nunca confia no total enviado
      // pelo cliente (o mesmo padrão usado para `sale.total` em crud.routes.js).
      const returnedTotal = Math.round(cleanReturnItems.reduce((s, i) => s + i.price * i.quantity, 0) * 100) / 100;
      const exchangeTotal = Math.round(cleanExchangeItems.reduce((s, i) => s + i.price * i.quantity, 0) * 100) / 100;
      const balance = Math.round((returnedTotal - exchangeTotal) * 100) / 100;

      if (Math.abs(safeParseFloat(bodyReturnedTotal) - returnedTotal) > 0.02 || Math.abs(safeParseFloat(bodyExchangeTotal) - exchangeTotal) > 0.02) {
        console.warn(`[AUDITORIA] Devolução: totais frontend (returnedTotal=${bodyReturnedTotal}, exchangeTotal=${bodyExchangeTotal}) != recalculado (returnedTotal=${returnedTotal}, exchangeTotal=${exchangeTotal}) — corrigindo`);
      }

      const ret = await prisma.productReturn.create({
        data: {
          ...rest,
          id: id ? id.toString() : undefined,
          date: date ? new Date(date) : new Date(),
          returnedTotal,
          exchangeTotal,
          balance,
          returnItems: { create: cleanReturnItems },
          exchangeItems: { create: cleanExchangeItems },
        },
        include: { returnItems: true, exchangeItems: true },
      });
      // Nome do modelo precisa bater com o que o cliente escuta em refreshSingleModel
      // ('productReturn', não 'returns') — senão o evento é descartado em silêncio
      // e outras telas abertas não recebem a devolução em tempo real.
      io.emit('data:changed', { model: 'productReturn' });
      res.json(ret);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // Rota legada: apagar o registro de uma devolução some com o histórico —
  // só admin/gerente, e fica no AuditLog.
  app.delete('/api/returns/:id', requireAuth, async (req, res) => {
    try {
      if (!(await getAccessScope(req)).canViewAll) {
        return res.status(403).json({ error: 'Você não tem permissão para esta ação.' });
      }
      await prisma.productReturn.delete({ where: { id: req.params.id } });
      auditLog({
        userId: req.sessionData?.userId, username: req.sessionData?.username,
        action: 'RETURN_DELETED', entityType: 'productReturn', entityId: req.params.id, ip: req.ip,
      });
      io.emit('data:changed', { model: 'productReturn' });
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // ============================================================
  // ENDPOINT ATÔMICO: DEVOLUÇÃO/TROCA (F11 — auditoria de estoque)
  //
  // Antes, este fluxo (Sales.tsx, modal "Devolver/Trocar") era feito pelo
  // CLIENTE em até 4 chamadas HTTP separadas e não transacionais: (1)
  // ajustar estoque por delta, (2) lançar diferença de caixa, (3) salvar o
  // ProductReturn, (4) creditar o cliente. Sem nenhuma delas expandir kits
  // corretamente (o delta ia pro productId do kit, que não tem estoque
  // próprio). Uma falha entre passos deixava estoque, caixa e o registro da
  // devolução inconsistentes entre si; duplo clique/retry podia devolver ou
  // retirar estoque duas vezes, criar dois ProductReturn, ou creditar o
  // cliente duas vezes.
  //
  // Agora tudo roda numa única transação Serializable, com a MESMA regra de
  // expansão de kit usada em checkout/cancelamento/edição/troca
  // (server/services/kits.js) e idempotência pelo id do próprio
  // ProductReturn (gerado uma única vez pelo cliente por tentativa — ver
  // Sales.tsx): se `id` já existe, nada é reaplicado, só devolve o registro
  // já persistido.
  // ============================================================
  app.post('/api/sales/:id/return', requireAuth, async (req, res) => {
    const parsed = ProcessReturnSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Payload inválido: ' + zodError(parsed.error) });
    }
    const { id: returnId, returnItems, exchangeItems, resolution, refundMethod } = parsed.data;
    const saleId = req.params.id.toString();
    const session = req.sessionData;

    try {
      const result = await withSerializableRetry(() => prisma.$transaction(async (tx) => {
        // Idempotência: reenvio de rede, retry do cliente ou duplo clique
        // que gerou a MESMA devolução (mesmo id) — não repete nenhum efeito
        // colateral (estoque, caixa, crédito), só devolve o que já existe.
        const existingReturn = await tx.productReturn.findUnique({
          where: { id: returnId },
          include: { returnItems: true, exchangeItems: true },
        });
        if (existingReturn) {
          return { alreadyProcessed: true, productReturn: existingReturn, stockChangesApplied: [], cashFlowEntryId: null, creditApplied: 0 };
        }
        // Devolução pode tirar dinheiro do caixa ou dar crédito: aprovação do
        // gerente conferida aqui, não só na tela.
        await requireManagerApproval(tx, { userId: session?.userId, token: parsed.data.managerApprovalToken, entityId: returnId });

        // 1. Valida a venda original
        const sale = await tx.sale.findUnique({ where: { id: saleId }, include: { items: true } });
        if (!sale) throw new Error('Venda original não encontrada.');

        // 2. Valida que a quantidade devolvida de cada produto não passa da
        // quantidade realmente vendida nesta venda.
        const soldQtyByProduct = new Map();
        for (const it of sale.items) {
          if (!it.productId) continue;
          soldQtyByProduct.set(it.productId, (soldQtyByProduct.get(it.productId) || 0) + safeParseFloat(it.quantity));
        }
        const returnQtyByProduct = new Map();
        for (const ri of returnItems) {
          if (!ri.productId) continue;
          returnQtyByProduct.set(ri.productId, (returnQtyByProduct.get(ri.productId) || 0) + ri.quantity);
        }
        for (const [productId, qty] of returnQtyByProduct) {
          const sold = soldQtyByProduct.get(productId) || 0;
          if (qty > sold + 0.001) {
            const productName = returnItems.find(ri => ri.productId === productId)?.name || productId;
            throw new Error(`Quantidade devolvida de "${productName}" (${qty}) é maior que a vendida nesta venda (${sold}).`);
          }
        }

        // 3. Expande kits nos componentes reais (mesma regra do checkout/
        // cancelamento/edição/troca) — devolução (returnItems) restaura
        // estoque, troca (exchangeItems) retira. Um kit devolvido/trocado
        // nunca mexe no "estoque" do produto-kit em si.
        const [returnDelta, exchangeDelta] = await Promise.all([
          expandItemsToStockDelta(tx, returnItems),
          expandItemsToStockDelta(tx, exchangeItems),
        ]);
        const netDelta = new Map();
        for (const [productId, qty] of returnDelta) netDelta.set(productId, (netDelta.get(productId) || 0) + qty);
        for (const [productId, qty] of exchangeDelta) netDelta.set(productId, (netDelta.get(productId) || 0) - qty);

        const stockChangesApplied = [];
        for (const [productId, delta] of netDelta) {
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
              productId, productName: product.name,
              operatorId:   session?.userId   || null,
              operatorName: session?.username || null,
              registerId:   sale.registerId   || null,
              type:        'return',
              quantity:    actualDelta,
              previousStock, newStock,
              reason:      actualDelta > 0 ? 'Devolução de produto' : 'Saída por troca',
              referenceId: saleId,
              idempotencyKey: `return_${returnId}_${productId}`,
            });
          }
          stockChangesApplied.push({ productId, newStock });
        }

        // 4. Totais recalculados no servidor — nunca confia no que o
        // cliente enviar (mesmo padrão do total de venda/edição).
        const returnedTotal = Math.round(returnItems.reduce((s, i) => s + i.price * i.quantity, 0) * 100) / 100;
        const exchangeTotal = Math.round(exchangeItems.reduce((s, i) => s + i.price * i.quantity, 0) * 100) / 100;
        const balance = Math.round((returnedTotal - exchangeTotal) * 100) / 100;

        // Caixa aberto do operador que está processando agora — mesmo
        // critério já usado na edição de venda (F6): nunca o registerId da
        // venda original, que já pode estar fechado.
        const activeRegister = await tx.cashRegister.findFirst({
          where: { operatorId: session?.userId || '__none__', status: 'open' },
          select: { id: true },
        });

        // 5. Cria o registro da devolução (ProductReturn + ReturnItem +
        // ExchangeItem, nested create — mesma transação de tudo acima).
        const productReturn = await tx.productReturn.create({
          data: {
            id: returnId,
            originalSaleId: saleId,
            customerId: sale.customerId || null,
            customerName: sale.customerName || null,
            returnedTotal, exchangeTotal, balance,
            resolution,
            refundMethod: resolution === 'refund' ? (refundMethod || null) : null,
            registerId: activeRegister?.id || sale.registerId || null,
            returnItems: {
              create: returnItems.map(ri => ({
                productId: ri.productId || null,
                name: ri.name || '',
                quantity: ri.quantity,
                price: ri.price,
                reason: ri.reason || null,
              })),
            },
            exchangeItems: {
              create: exchangeItems.map(ei => ({
                productId: ei.productId || null,
                name: ei.name || '',
                quantity: ei.quantity,
                price: ei.price,
              })),
            },
          },
          include: { returnItems: true, exchangeItems: true },
        });

        // 6. Lançamento de caixa pela diferença financeira — mesma regra do
        // fluxo anterior: refund → saída do valor total devolvido; exchange
        // com diferença → saída (troco) ou entrada (cobrança extra);
        // credit → sem lançamento de caixa (vira crédito no passo 7). Id
        // determinístico (baseado no returnId) como segunda camada de
        // defesa contra duplicidade, além do "já existe?" do topo.
        let cashFlowEntryId = null;
        if (activeRegister) {
          if (resolution === 'refund' && returnedTotal > 0) {
            cashFlowEntryId = `cf_return_${returnId}`;
            const m = refundMethod || 'Dinheiro';
            await tx.cashFlow.create({
              data: {
                id: cashFlowEntryId, type: 'out', amount: returnedTotal,
                description: `Devolução Venda #${saleId.slice(-6)} (${m})`,
                paymentMethod: m,
                cashType: paymentToCashType(m),
                registerId: activeRegister.id, operatorId: session?.userId || null,
              },
            });
          } else if (resolution === 'exchange' && balance !== 0) {
            cashFlowEntryId = `cf_return_${returnId}`;
            const isOut = balance > 0;
            await tx.cashFlow.create({
              data: {
                id: cashFlowEntryId, type: isOut ? 'out' : 'in', amount: Math.abs(balance),
                description: `Troca Venda #${saleId.slice(-6)} - ${isOut ? 'diferença devolvida' : 'diferença cobrada'}`,
                paymentMethod: 'Dinheiro',
                cashType: 'cash',
                registerId: activeRegister.id, operatorId: session?.userId || null,
              },
            });
          }
        }

        // 7. Crédito do cliente — delta atômico sobre o valor real do
        // banco (nunca cálculo absoluto a partir do cache local).
        let creditApplied = 0;
        if (resolution === 'credit' && sale.customerId && returnedTotal > 0) {
          await tx.$executeRawUnsafe(
            `UPDATE "Customer" SET credit = GREATEST(0, credit + $1) WHERE id = $2`,
            returnedTotal, sale.customerId
          );
          creditApplied = returnedTotal;
        }

        return {
          alreadyProcessed: false, productReturn, stockChangesApplied,
          cashFlowEntryId, creditApplied, customerId: sale.customerId || null,
        };
      }, { isolationLevel: 'Serializable', timeout: 15000 }));

      auditLog({
        userId: session?.userId, username: session?.username,
        action: result.alreadyProcessed ? 'RETURN_DEDUPED' : 'RETURN_PROCESSED',
        entityType: 'productReturn', entityId: result.productReturn.id,
        newValue: { originalSaleId: saleId, resolution, returnedTotal: result.productReturn.returnedTotal },
        ip: req.ip,
      });

      if (!result.alreadyProcessed) {
        io.emit('data:changed', { model: 'productReturn' });
        io.emit('data:changed', { model: 'productStock' });
        if (result.cashFlowEntryId) io.emit('data:changed', { model: 'cashFlow' });
        if (result.creditApplied > 0) io.emit('data:changed', { model: 'customer' });

        const sharedCache = getSyncCache('fast_shared');
        if (sharedCache) {
          if (!sharedCache._productIdx) {
            sharedCache._productIdx = new Map(sharedCache.products.map(p => [p.id, p]));
          }
          for (const { productId, newStock } of result.stockChangesApplied) {
            const p = sharedCache._productIdx.get(productId);
            if (p) p.stock = newStock;
          }
        }
      }

      res.json({ success: true, ...result });
    } catch (error) {
      console.error('[PROCESS RETURN]', error.message);
      auditLog({
        userId: session?.userId, username: session?.username,
        action: 'RETURN_FAILED', entityType: 'productReturn', entityId: returnId,
        meta: { error: error.message, saleId }, ip: req.ip,
      });
      res.status(error.status || 400).json({ error: error.message });
    }
  });

}
