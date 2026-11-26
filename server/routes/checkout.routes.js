import crypto from 'crypto';
import { orderReservesStock } from '../../shared/orders.js';
import { z } from 'zod';
import { requireAuth, getAccessScope } from '../middleware/auth.js';
import { createStockMovement } from '../services/stock.js';
import { auditLog } from '../services/audit.js';
import { runTradeTransaction } from '../services/tradeTransaction.js';
import { assertOverridesAuthorized, OFFICIAL_PRICE_SELECT, DISCOUNT_THRESHOLD_SELECT } from '../services/priceAuth.js';
import { prepareOverrideTokens, collectOverrideTokens } from '../services/overrideAuth.js';
import { requireManagerApproval } from '../services/managerApproval.js';
import { zodError, formatRecordWithItems } from '../utils/formatting.js';
import { paymentToCashType, paymentBucket } from '../../shared/paymentMethods.js';
import { depositTotal } from '../../shared/bottles.js';
import { BOTTLE_DEPOSIT_IN_PREFIX, BOTTLE_DEPOSIT_OUT_PREFIX } from '../../shared/registerTotals.js';
import { safeParseFloat } from '../utils/parsing.js';
import { withSerializableRetry } from '../utils/dbRetry.js';
import { expandItemsToStockDelta } from '../services/kits.js';

// ─── Zod validation schemas ──────────────────────────────────────────────────
const CashFlowEntrySchema = z.object({
  id: z.string().min(1),
  type: z.enum(['in', 'out']),
  amount: z.number().positive(),
  description: z.string(),
}).passthrough();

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
  cashFlowEntries: z.array(CashFlowEntrySchema).default([]),
  managerApprovalToken: z.string().max(200).optional(),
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
  cashFlowEntries: z.array(CashFlowEntrySchema).default([]),
  // Venda feita no app desktop SEM internet e enviada depois (fila offline).
  // A venda já aconteceu de verdade (o cliente levou o produto), então falta
  // de estoque no servidor não a rejeita: baixa o que existe (estoque vai a 0)
  // e registra a divergência para conferência — ver passo 1.
  offline: z.boolean().optional(),
  offlineQueuedAt: z.string().max(40).optional(),
  // Cascos que o cliente levou e não devolveu (ver shared/bottles.js). A
  // caução por casco vem SEMPRE do produto no banco; do cliente só vale a
  // decisão de cobrar (depositTotal > 0) e a forma de pagamento.
  bottles: z.object({
    loans: z.array(z.object({
      productId: z.string().min(1),
      productName: z.string().max(200).optional(),
      quantity: z.number().int().positive().max(100000),
      depositPerUnit: z.number().min(0).optional(),
    })).max(200),
    depositTotal: z.number().min(0).optional().default(0),
    depositPaymentMethod: z.string().max(60).optional().nullable(),
    notes: z.string().max(1000).optional().nullable(),
  }).optional(),
  // Pedido que o cliente JÁ PAGOU ANTES (e ninguém deu baixa): vira venda e
  // baixa o estoque, mas não entra nada no caixa de hoje. Exige senha do
  // gerente (token de aprovação, conferido aqui) e só vale para pedido.
  paidBefore: z.object({
    method: z.string().min(1).max(60),
    managerApprovalToken: z.string().max(200).optional(),
  }).optional(),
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
    // Um `stockChanges` enviado pelo cliente é descartado pelo schema: o
    // servidor deriva a baixa de estoque sozinho a partir de `sale.items` (F14).
    const { sale, cashFlowEntries } = parsed.data;
    const bottles = parsed.data.bottles && parsed.data.bottles.loans.length > 0 ? parsed.data.bottles : null;
    const isOfflineSale = parsed.data.offline === true;
    const session = req.sessionData;
    const paidBefore = parsed.data.paidBefore || null;

    if (paidBefore) {
      if (!sale.presaleId) return res.status(400).json({ error: '"Já foi pago antes" só vale para pedido.' });
      if (isOfflineSale) return res.status(400).json({ error: '"Já foi pago antes" precisa de internet.' });
      if (cashFlowEntries.length > 0) return res.status(400).json({ error: 'Pedido pago antes não lança entrada no caixa.' });
      if ((Number(bottles?.depositTotal) || 0) > 0) return res.status(400).json({ error: 'Pedido pago antes não pode cobrar caução agora.' });
    }

    // Casco pendente fica no nome de alguém — sem cliente não há de quem cobrar.
    if (bottles && !sale.customerId && !String(sale.customerName || '').trim()) {
      return res.status(400).json({ error: 'Cascos pendentes exigem um cliente na venda.' });
    }

    // Venda só gera ENTRADA no caixa. Uma "saída" junto com a venda baixaria o
    // dinheiro esperado na gaveta sem aprovação nenhuma (o PDV nunca manda saída
    // aqui — devolução ao cliente vem da troca, que exige aprovação do gerente).
    if (cashFlowEntries.some(e => e.type === 'out')) {
      return res.status(400).json({ error: 'A venda não pode lançar saída de caixa.' });
    }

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
      const result = await withSerializableRetry(() => prisma.$transaction(async (tx) => {
        const id = sale.id.toString();

        // F1 (auditoria de estoque) — IDEMPOTÊNCIA DO CHECKOUT:
        // Descobre ANTES de qualquer efeito colateral se esta venda (mesmo
        // sale.id) já foi processada — reenvio de rede, retry do cliente
        // após timeout, ou duplo clique que escapou do guard visual.
        //
        // Uma checagem ingênua só em volta do decremento de estoque não
        // bastaria: esta mesma transação também consome crédito do cliente,
        // consome um TOKEN DE AUTORIZAÇÃO DE USO ÚNICO (desconto/preço
        // manual — ver server/services/overrideAuth.js, que o marca como
        // usado nesta mesma transação) e estorna sinal de pedido já recebido. Um
        // reenvio que rodasse de novo qualquer um desses passos criaria um
        // efeito colateral novo (crédito debitado de novo, token já usado
        // rejeitando uma venda legítima, sinal estornado de novo) mesmo que
        // o estoque estivesse protegido. Por isso a venda já existir é
        // tratada como "pare aqui" ANTES de tocar em qualquer um deles — a
        // criação da venda e todos os seus efeitos colaterais sempre
        // acontecem juntos, na mesma transação, então a venda existir já
        // garante que todos os efeitos de uma vez só já aconteceram.
        const existingSale = await tx.sale.findUnique({ where: { id } });
        const isNewSale = !existingSale;
        if (!isNewSale) {
          return {
            id,
            total: existingSale.total,
            presaleId: null,
            creditConsumed: 0,
            appliedOverrides: [],
            alreadyProcessed: true,
          };
        }

        // 0. Se a venda vem de um pedido (presaleId), garante que ele ainda está
        // aguardando confirmação. Sem isso, dois terminais confirmando o mesmo
        // pedido pré-finalizado quase ao mesmo tempo (ou duplo clique além do
        // bloqueio da UI) lançariam dois CashFlow de entrada para o mesmo
        // dinheiro. A leitura roda dentro da transação Serializable, então a
        // segunda chamada concorrente vê o status já atualizado e aborta aqui
        // em vez de duplicar o lançamento de caixa. Chega aqui só quando
        // isNewSale=true, então um retry do MESMO sale.id nunca esbarra
        // neste guard por causa do seu próprio sucesso anterior.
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

        // 1. Deriva a baixa de estoque a partir dos ITENS REAIS da venda —
        // NUNCA do `stockChanges` calculado pelo cliente (F14). Expande kits
        // em seus componentes reais (server/services/kits.js — mesma regra
        // já usada e testada no cliente); produto por peso, caixa/fardo,
        // atacado e atacarejo já chegam com `quantity` na unidade real de
        // estoque, sem conversão adicional necessária aqui.
        const { items: saleItems = [], ...saleData } = sale;
        const derivedDelta = await expandItemsToStockDelta(tx, saleItems);

        // F10: se a venda confirma um pedido pendente (presaleId), os itens
        // ORIGINAIS do pedido já reservaram estoque quando o pedido foi
        // criado/editado — subtrai essa reserva (também expandida por kit)
        // do que falta baixar agora. Calculado a partir do pedido REAL no
        // banco (dentro desta mesma transação), nunca do stockChanges que o
        // cliente montou comparando com o cache local dele (que podia estar
        // desatualizado ou nem ter carregado o pedido ainda).
        // Só desconta a reserva se o pedido REALMENTE reservou (criado no
        // PDV). Pedido do catálogo/atacado nunca baixou estoque: descontar
        // a "reserva" dele fazia a venda não baixar nada.
        let presaleReserved = false;
        if (presaleIdForGuard) {
          const presaleForDelta = await tx.presale.findUnique({
            where: { id: presaleIdForGuard },
            include: { items: true },
          });
          if (presaleForDelta && orderReservesStock(presaleForDelta)) {
            presaleReserved = true;
            const alreadyReserved = await expandItemsToStockDelta(tx, presaleForDelta.items);
            for (const [productId, qty] of alreadyReserved) {
              derivedDelta.set(productId, (derivedDelta.get(productId) || 0) - qty);
            }
          }
        }

        const stockChangesApplied = [];
        const stockShortages = []; // só venda offline (ver `isOfflineSale`)
        for (const [productId, delta] of derivedDelta) {
          if (delta === 0) continue;

          // < 0: o pedido reservou mais do que está sendo vendido (item
          // retirado ou quantidade reduzida no PDV antes de finalizar). A
          // sobra volta pro estoque aqui — antes ficava "reservada" pra
          // sempre, porque o pedido é concluído e nunca mais cancelado.
          if (delta < 0) {
            if (!presaleReserved) continue;
            const giveBack = Math.round(-delta * 1000) / 1000;
            const product = await tx.product.findUnique({
              where: { id: productId },
              select: { id: true, name: true, stock: true },
            });
            if (!product) continue; // produto excluído — nada a devolver
            const previousStock = product.stock;
            const newStock = Math.round((previousStock + giveBack) * 1000) / 1000;
            await tx.product.update({
              where: { id: productId },
              data: { stock: { increment: giveBack } },
            });
            await createStockMovement(tx, {
              productId,
              productName:  product.name,
              operatorId:   session?.userId   || null,
              operatorName: session?.username || null,
              registerId:   sale.registerId   || null,
              type:        'cancel_order',
              quantity:    giveBack,
              previousStock,
              newStock,
              unitCost:    null,
              totalCost:   null,
              reason:      'Item retirado do pedido ao finalizar',
              referenceId: sale.id?.toString() || null,
            });
            stockChangesApplied.push({ productId, delta: -giveBack, newStock });
            continue;
          }

          const product = await tx.product.findUnique({
            where: { id: productId },
            select: { id: true, name: true, stock: true },
          });
          if (!product) throw new Error(`Produto não encontrado: ${productId}`);

          // Venda offline: baixa só o que existe (o constraint stock >= 0
          // continua valendo) e registra quanto faltou. Venda normal: rejeita.
          let applied = delta;
          let shortage = 0;
          if (product.stock < delta) {
            if (!isOfflineSale) {
              // Mensagem amigável — não expõe valores internos ao frontend
              throw new Error('Estoque insuficiente para finalizar a venda.');
            }
            applied  = Math.max(0, Math.round(product.stock * 1000) / 1000);
            shortage = Math.round((delta - applied) * 1000) / 1000;
            stockShortages.push({ productId, productName: product.name, sold: delta, shortage });
          }

          const previousStock = product.stock;
          const newStock      = Math.round((previousStock - applied) * 1000) / 1000;

          // Decremento atômico via SQL: UPDATE "Product" SET stock = stock - delta
          // O constraint stock >= 0 é a última barreira caso dois terminais vendam o mesmo item
          if (applied > 0) {
            await tx.product.update({
              where: { id: productId },
              data: { stock: { decrement: applied } },
            });
          }

          // Registra movimentação de saída por venda. `unitCost` busca o
          // preço do item de venda correspondente quando existe diretamente
          // (produto comum); para componentes de kit não há uma linha de
          // venda 1:1, então fica sem preço unitário (totalCost null) — o
          // registro de estoque em si continua correto.
          const saleItem = saleItems.find(si => si.productId === productId);
          const unitPrice = saleItem ? safeParseFloat(saleItem.price || saleItem.unitPrice) : null;
          await createStockMovement(tx, {
            productId,
            productName:  product.name,
            operatorId:   session?.userId   || null,
            operatorName: session?.username || null,
            registerId:   sale.registerId   || null,
            type:        'sale',
            quantity:    -applied,
            previousStock,
            newStock,
            unitCost:    unitPrice,
            totalCost:   unitPrice != null ? Math.round(unitPrice * applied * 100) / 100 : null,
            reason:      shortage > 0
              ? `Venda offline: vendido ${delta}, estoque no servidor só tinha ${applied} (faltaram ${shortage}) — conferir estoque`
              : (isOfflineSale ? 'Venda offline sincronizada' : null),
            referenceId: sale.id?.toString() || null,
          });
          stockChangesApplied.push({ productId, delta: applied, newStock });
        }

        // 2. Prepara dados da venda (recálculo server-side obrigatório)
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
          status:        saleData.status || 'completed',
          registerId:    saleData.registerId || null,
          createdBy:     session?.username || null,   // sempre da sessão — não confiar no frontend
          operatorId:    session?.userId   || null,   // Sprint 3B: vínculo definitivo por userId
          source:        saleData.source || 'pos',
          date:          saleData.date ? new Date(saleData.date) : new Date(),
          notes:         saleData.notes ? String(saleData.notes).trim().slice(0, 1000) || null : null,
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

        // Sinal já recebido (lido do banco, nunca do cliente): fica registrado
        // na venda pra que o caixa conte só o restante na forma de pagamento
        // final. Limitado ao total (sinal maior que a venda não vira negativo).
        const prepaid = Math.round(priorOrderPayments.reduce((a, f) => a + (Number(f.amount) || 0), 0) * 100) / 100;
        cleanSale.prepaidAmount = Math.min(prepaid, Math.max(0, cleanSale.total));

        // Pago antes: o valor inteiro conta como já recebido (o caixa de hoje
        // soma total − prepaidAmount = 0). Sem taxa de cartão nem troco.
        if (paidBefore) {
          await requireManagerApproval(tx, { userId: session?.userId, token: paidBefore.managerApprovalToken, entityId: id });
          cleanSale.cardFee = 0;
          cleanSale.cardMachineFee = 0;
          cleanSale.amountReceived = null;
          cleanSale.splitAmount1 = null;
          cleanSale.splitAmount2 = null;
          cleanSale.paymentMethod = String(paidBefore.method).slice(0, 60);
          cleanSale.prepaidAmount = Math.max(0, cleanSale.total);
          const mark = `Pago antes (${cleanSale.paymentMethod}) — não entrou no caixa do dia`;
          cleanSale.notes = cleanSale.notes ? `${mark}\n${cleanSale.notes}`.slice(0, 1000) : mark;
        }

        // 2.6. Sprint 1 da auditoria do PDV — Correção 3: desconto acima do
        // limite configurado ou item com preço fora da camada oficial exige
        // um token de autorização REAL (emitido só depois de validar a
        // senha de gerente contra o banco, ver managerAuth.routes.js). Sem
        // token válido, lança erro aqui e a transação inteira é desfeita —
        // a autorização nunca é aceita só porque o cliente afirma tê-la.
        const settingsForAuth = await tx.companySettings.findUnique({
          where: { id: 'company' },
          select: DISCOUNT_THRESHOLD_SELECT,
        });
        const overrideProductIds = saleItems.filter(si => si.priceOverride?.mode).map(si => si.productId).filter(Boolean);
        const overrideProducts = overrideProductIds.length > 0
          ? await tx.product.findMany({
              where: { id: { in: overrideProductIds } },
              select: OFFICIAL_PRICE_SELECT,
            })
          : [];
        const productsById = new Map(overrideProducts.map(p => [p.id, p]));
        // Tokens lidos e marcados como usados DENTRO desta transação — se a
        // venda falhar ou for refeita (withSerializableRetry), o consumo é
        // desfeito junto e a autorização continua valendo.
        const overrideTokens = await prepareOverrideTokens(tx, collectOverrideTokens(sale, saleItems));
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
          consumeToken: overrideTokens.consume,
        });
        await overrideTokens.commit(id);

        // 2.5. Consome crédito do cliente atomicamente — valida saldo real do
        // banco (não o que o frontend acha que tem) e decrementa na mesma
        // transação. `isNewSale` já é garantidamente true aqui (o retorno
        // antecipado no topo cobre o caso contrário), evitando debitar duas
        // vezes numa reenvio/retry do mesmo checkout. Sem isso, dois
        // terminais podiam "gastar" o mesmo crédito ao mesmo tempo
        // (double-spend) — só o frontend limitava.
        if (cleanSale.usedCredit > 0 && cleanSale.customerId) {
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

        // 5.5. Cascos pendentes + caução (shared/bottles.js). Caução por casco
        // lida do produto no banco; o total é recalculado aqui. A caução não
        // entra no total da venda (não é receita): vira um lançamento de
        // entrada próprio, contado como entrada avulsa no fechamento.
        let bottleLoansCreated = 0;
        let bottleDepositCharged = 0;
        if (bottles) {
          const bottleProducts = await tx.product.findMany({
            where: { id: { in: [...new Set(bottles.loans.map(l => l.productId))] } },
            select: { id: true, name: true, isReturnable: true, bottleDeposit: true },
          });
          const bottleById = new Map(bottleProducts.map(p => [p.id, p]));
          const depositMethod = bottles.depositPaymentMethod || String(cleanSale.paymentMethod || '').split(' + ')[0] || 'Dinheiro';
          // Caução "fiado" não entra no caixa — o casco fica pendente sem caução.
          const charge = (bottles.depositTotal || 0) > 0 && paymentBucket(depositMethod) !== 'pagarDepois';
          const loanRows = bottles.loans.map(l => {
            const product = bottleById.get(l.productId);
            if (!product || !product.isReturnable) throw new Error('Produto não é retornável: ' + (product?.name || l.productName || l.productId));
            const lines = [{ productId: product.id, productName: product.name, quantity: l.quantity, depositPerUnit: Math.max(0, Number(product.bottleDeposit) || 0) }];
            const total = charge ? depositTotal(lines) : 0;
            return { ...lines[0], depositPerUnit: charge ? lines[0].depositPerUnit : 0, depositTotal: total };
          });
          bottleDepositCharged = Math.round(loanRows.reduce((s, r) => s + r.depositTotal, 0) * 100) / 100;
          const customerLabel = cleanSale.customerName || 'cliente';
          await tx.bottleLoan.createMany({
            data: loanRows.map(r => ({
              id: `${id}_bt_${crypto.randomBytes(6).toString('hex')}`,
              customerId: cleanSale.customerId,
              customerName: cleanSale.customerName,
              saleId: id,
              productId: r.productId,
              productName: r.productName,
              quantity: r.quantity,
              depositPerUnit: r.depositPerUnit,
              depositTotal: r.depositTotal,
              depositPaymentMethod: r.depositTotal > 0 ? depositMethod : null,
              notes: bottles.notes ? String(bottles.notes).trim() || null : null,
              registerId: cleanSale.registerId,
              operatorId: session?.userId || null,
            })),
          });
          bottleLoansCreated = loanRows.length;
          if (bottleDepositCharged > 0) {
            await tx.cashFlow.create({
              data: {
                id:            `${id}_caucao`,
                type:          'in',
                amount:        bottleDepositCharged,
                description:   `${BOTTLE_DEPOSIT_IN_PREFIX} - ${customerLabel}`,
                registerId:    cleanSale.registerId,
                operatorId:    session?.userId || null,
                paymentMethod: depositMethod,
                cashType:      paymentToCashType(depositMethod),
                date:          cleanSale.date,
              },
            });
          }
        }

        // 6. Se a venda originou de um pedido (presale), marca como completed na mesma transação
        const presaleId = sale.presaleId ? sale.presaleId.toString() : null;
        if (presaleId) {
          const presaleExists = await tx.presale.findUnique({ where: { id: presaleId }, select: { id: true } });
          if (presaleExists) {
            await tx.presale.update({ where: { id: presaleId }, data: { status: 'completed' } });
          }
        }

        // 6.5. O(s) sinal(is) recebido(s) antes (passo 0.5) NÃO são mais
        // estornados (nov/2026). Antes eram anulados e a venda inteira caía na
        // forma de pagamento final: sinal em dinheiro + resto no Pix virava
        // "tudo Pix" (gaveta faltando o sinal no fechamento), e sinal pago em
        // outro dia passava a contar no caixa de hoje, que nunca o recebeu.
        // Agora o sinal continua no caixa e na forma em que foi pago, e a venda
        // grava `prepaidAmount` — o caixa conta só total − prepaidAmount.

        return { id, total: cleanSale.total, presaleId, creditConsumed: isNewSale ? cleanSale.usedCredit : 0, appliedOverrides, stockChangesApplied, stockShortages, bottleLoansCreated, bottleDepositCharged };
      }, { isolationLevel: 'Serializable', timeout: 15000 }));

      // F1 — venda repetida (mesmo sale.id já processado antes): nenhum
      // efeito colateral rodou de novo dentro da transação acima, então
      // nada aqui fora dela pode reaplicar um também — nem o log de
      // auditoria como CRIAÇÃO, nem os emits de mudança, nem o decremento
      // do cache de estoque em memória (fast_shared), que é um estado à
      // parte do banco e precisa do mesmo cuidado de idempotência.
      if (result.alreadyProcessed) {
        auditLog({
          userId: session?.userId, username: session?.username,
          action: 'SALE_CHECKOUT_DEDUPED', entityType: 'sale', entityId: result.id,
          meta: { note: 'Reenvio do mesmo sale.id — nenhum efeito colateral reaplicado.' },
          ip: req.ip
        });
        return res.json({ success: true, saleId: result.id, total: result.total });
      }

      auditLog({
        userId: session?.userId, username: session?.username,
        action: 'SALE_CREATED', entityType: 'sale', entityId: result.id,
        newValue: { total: result.total, items: sale.items?.length, stockChanges: result.stockChangesApplied.length, creditConsumed: result.creditConsumed,
          ...(result.bottleLoansCreated > 0 ? { bottleLoans: result.bottleLoansCreated, bottleDeposit: result.bottleDepositCharged } : {}) },
        ...(isOfflineSale ? { meta: { offline: true, soldAt: sale.date || null, queuedAt: parsed.data.offlineQueuedAt || null } } : {}),
        ip: req.ip
      });
      // Divergência de estoque de venda offline: log próprio para conferência
      if (result.stockShortages.length > 0) {
        auditLog({
          userId: session?.userId, username: session?.username,
          action: 'OFFLINE_SALE_STOCK_SHORTAGE', entityType: 'sale', entityId: result.id,
          meta: { shortages: result.stockShortages, soldAt: sale.date || null },
          ip: req.ip
        });
      }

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
      if (result.bottleLoansCreated > 0) io.emit('data:changed', { model: 'bottleLoan' });

      // Atualiza estoque no fast_shared cache em vez de limpar — outros terminais servem do cache atualizado
      // sem precisar recarregar todos os produtos do banco a cada venda. Usa
      // o delta REALMENTE aplicado pelo servidor (result.stockChangesApplied
      // — já expandido por kit e líquido do que o pedido original reservava,
      // F14/F10), nunca o `stockChanges` que o cliente enviou.
      const sharedCache = getSyncCache('fast_shared');
      if (sharedCache) {
        // Indexa por id na primeira vez (O(1) lookup em vez de O(n) .find por venda)
        if (!sharedCache._productIdx) {
          sharedCache._productIdx = new Map(sharedCache.products.map(p => [p.id, p]));
        }
        for (const { productId, newStock } of result.stockChangesApplied) {
          const p = sharedCache._productIdx.get(productId);
          if (p) p.stock = newStock;
        }
      }
      // Notifica outros terminais para re-sincronizar produtos (sem limpar o cache do servidor)
      io.emit('data:changed', { model: 'productStock' });

      res.json({ success: true, saleId: result.id, total: result.total, stockShortages: result.stockShortages });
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

      res.status(error.status || 400).json({ error: clientMessage });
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
    // Um `stockChanges` enviado pelo cliente é descartado pelo schema:
    // runTradeTransaction deriva o ajuste de estoque dos itens reais (F14
    // estendido à troca — ver server/services/tradeTransaction.js).
    const { sale, cashFlowEntries } = parsed.data;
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
      const result = await withSerializableRetry(() => prisma.$transaction(
        async (tx) => {
          // Troca mexe numa venda já fechada (pode devolver dinheiro): exige a
          // aprovação do gerente conferida aqui, não só na tela Vendas.
          await requireManagerApproval(tx, { userId: session?.userId, token: parsed.data.managerApprovalToken, entityId: sale.id });
          return runTradeTransaction(tx, { sale, cashFlowEntries, session, prepareTokens: prepareOverrideTokens });
        },
        { isolationLevel: 'Serializable', timeout: 15000 }
      ));

      auditLog({
        userId: session?.userId, username: session?.username,
        action: 'TRADE_COMPLETED', entityType: 'sale', entityId: result.id,
        newValue: { total: result.total, items: sale.items?.length, stockChanges: result.stockChangesApplied.length },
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
        for (const { productId, newStock } of result.stockChangesApplied) {
          const p = sharedCache._productIdx.get(productId);
          if (p) p.stock = newStock;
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

      res.status(error.status || 400).json({ error: clientMessage });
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
      // withSerializableRetry: duas tentativas de cancelamento simultâneas
      // da MESMA venda disputam a mesma linha sob isolamento Serializable —
      // o Postgres aborta uma delas (serialization failure); a perdedora é
      // reexecutada automaticamente e, ao reconsultar, vê status='cancelled'
      // e devolve o resultado idempotente em vez de um erro transitório.
      const result = await withSerializableRetry(() => prisma.$transaction(async (tx) => {
        const sale = await tx.sale.findUnique({ where: { id }, include: { items: true } });
        if (!sale) throw new Error('Venda não encontrada.');
        if (sale.status === 'cancelled') {
          return { alreadyCancelled: true, restoredStock: [], creditRestored: 0 };
        }
        await requireManagerApproval(tx, { userId: session?.userId, token: req.body?.managerApprovalToken, entityId: id });

        // F14: expande kits nos componentes reais — cancelar uma venda com
        // um kit precisa devolver estoque aos COMPONENTES (o kit em si não
        // tem estoque próprio rastreado), nunca ao productId do kit.
        const qtyByProduct = await expandItemsToStockDelta(tx, sale.items);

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

        // Cascos da venda: encerra os pendentes e devolve a caução dos que
        // ainda não voltaram (sai do caixa aberto de quem cancela).
        let depositRefunded = 0;
        const openLoans = await tx.bottleLoan.findMany({ where: { saleId: id, status: 'open' } });
        if (openLoans.length > 0) {
          await tx.bottleLoan.updateMany({ where: { saleId: id, status: 'open' }, data: { status: 'cancelled', closedAt: new Date() } });
          const refundByMethod = new Map();
          for (const loan of openLoans) {
            const amount = Math.round((Number(loan.depositPerUnit) || 0) * Math.max(0, loan.quantity - loan.returnedQty) * 100) / 100;
            if (amount <= 0) continue;
            const method = loan.depositPaymentMethod || 'Dinheiro';
            refundByMethod.set(method, Math.round(((refundByMethod.get(method) || 0) + amount) * 100) / 100);
          }
          if (refundByMethod.size > 0) {
            const openRegister = await tx.cashRegister.findFirst({
              where: { operatorId: session?.userId || '__none__', status: 'open' },
              select: { id: true },
            });
            const registerId = openRegister?.id || sale.registerId || null;
            const who = openLoans[0].customerName || 'cliente';
            for (const [method, amount] of refundByMethod) {
              await tx.cashFlow.create({
                data: {
                  id: `cf_bottle_cancel_${id}_${crypto.randomBytes(6).toString('hex')}`,
                  type: 'out',
                  amount,
                  description: `${BOTTLE_DEPOSIT_OUT_PREFIX} - ${who} (venda cancelada)`,
                  paymentMethod: method,
                  cashType: paymentToCashType(method),
                  registerId,
                  operatorId: session?.userId || null,
                },
              });
              depositRefunded += amount;
            }
          }
        }

        await tx.sale.update({ where: { id }, data: { status: 'cancelled' } });
        return { alreadyCancelled: false, restoredStock, creditRestored, depositRefunded };
      }, { isolationLevel: 'Serializable', timeout: 15000 }));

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
      res.status(error.status || 400).json({ error: error.message });
    }
  });

  // ============================================================
  // ENDPOINT ATÔMICO: CANCELAMENTO DE PEDIDO PENDENTE (F9 — auditoria de estoque)
  //
  // Antes, cancelar um pedido pendente era: (1) ajustar estoque por delta
  // via /api/products/stock-adjust, (2) salvar o pedido com status=cancelled
  // via PUT — duas chamadas HTTP separadas, sem checagem de status dentro de
  // uma transação. Duas tentativas de cancelamento da mesma ordem quase ao
  // mesmo tempo (dois terminais, ou duplo clique) podiam ambas ler
  // status='pending' antes de qualquer uma escrever, e as duas devolviam o
  // estoque reservado — duplicando a devolução. Também não expandia kits: a
  // devolução ia para o productId do próprio kit (que não tem estoque
  // próprio rastreado) em vez dos componentes reais reservados na criação.
  //
  // Agora tudo roda numa única transação Serializable, com a mesma checagem
  // de status "já cancelado?" usada em /api/sales/:id/cancel (idempotente) e
  // a mesma expansão de kit (server/services/kits.js) usada no checkout.
  // ============================================================
  // Pedidos cancelados (aba "Cancelados" em Pedidos). O GET genérico de
  // presale só devolve os ativos — este traz os cancelados dos últimos N dias
  // (máx. 90), com quem cancelou e quando (do AuditLog PRESALE_CANCELLED).
  // Só administrador e gerente (pedido do dono: vendedor não vê cancelados).
  app.get('/api/presales/cancelled', requireAuth, async (req, res) => {
    try {
      const scope = await getAccessScope(req);
      if (!scope.isAdmin) return res.status(403).json({ error: 'Só administrador ou gerente pode ver os pedidos cancelados.' });
      const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 90);
      const since = new Date(Date.now() - days * 864e5);
      const rows = await prisma.presale.findMany({
        where: { status: 'cancelled', updatedAt: { gte: since } },
        include: { items: true },
        orderBy: { updatedAt: 'desc' },
        take: 500,
      });
      const logs = rows.length
        ? await prisma.auditLog.findMany({
            where: { action: 'PRESALE_CANCELLED', entityId: { in: rows.map(r => r.id) } },
            select: { entityId: true, username: true, createdAt: true },
          })
        : [];
      const logById = new Map(logs.map(l => [l.entityId, l]));
      res.json(rows.map(r => {
        const log = logById.get(r.id);
        return {
          ...formatRecordWithItems(r, { stripImageUrl: true }),
          cancelledAt: (log?.createdAt || r.updatedAt).toISOString(),
          cancelledBy: log?.username || null,
        };
      }));
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post('/api/presales/:id/cancel', requireAuth, async (req, res) => {
    const id = req.params.id.toString();
    const session = req.sessionData;

    try {
      const result = await withSerializableRetry(() => prisma.$transaction(async (tx) => {
        const presale = await tx.presale.findUnique({ where: { id }, include: { items: true } });
        if (!presale) throw new Error('Pedido não encontrado.');
        if (presale.status === 'cancelled') {
          return { alreadyCancelled: true, restoredStock: [] };
        }

        // F14: expande kits nos componentes reais — mesma regra do checkout/
        // cancelamento de venda. O estoque de um pedido pendente é reservado
        // (decrementado) na criação/edição do pedido já expandindo kits
        // (ver salvar pedido no POS.tsx), então a devolução precisa da
        // mesma expansão para devolver aos componentes certos.
        // Pedido que nunca reservou (catálogo/atacado/integrações) não tem
        // o que devolver — antes o cancelamento inflava o estoque.
        const qtyByProduct = orderReservesStock(presale)
          ? await expandItemsToStockDelta(tx, presale.items)
          : new Map();

        const restoredStock = [];
        for (const [productId, qty] of qtyByProduct) {
          if (!(qty > 0)) continue;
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
            registerId:   presale.registerId || null,
            type:         'cancel_order',
            quantity:     qty,
            previousStock,
            newStock,
            reason:       'Estorno por cancelamento de pedido',
            referenceId:  id,
          });
          restoredStock.push({ productId, newStock });
        }

        await tx.presale.update({ where: { id }, data: { status: 'cancelled' } });
        return { alreadyCancelled: false, restoredStock };
      }, { isolationLevel: 'Serializable', timeout: 15000 }));

      if (!result.alreadyCancelled) {
        auditLog({
          userId: session?.userId, username: session?.username,
          action: 'PRESALE_CANCELLED', entityType: 'presale', entityId: id,
          newValue: { restoredStock: result.restoredStock },
          ip: req.ip
        });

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

        io.emit('data:changed', { model: 'presale' });
        io.emit('data:changed', { model: 'productStock' });
      }

      res.json({ success: true, ...result });
    } catch (error) {
      console.error('[CANCEL PRESALE]', error.message);
      auditLog({
        userId: session?.userId, username: session?.username,
        action: 'PRESALE_CANCEL_FAILED', entityType: 'presale', entityId: id,
        meta: { error: error.message }, ip: req.ip
      });
      res.status(400).json({ error: error.message });
    }
  });

  // ============================================================
  // ENDPOINT ATÔMICO: EDIÇÃO DE VENDA (F6 — auditoria de estoque)
  //
  // Antes, a edição de venda era feita pelo CLIENTE em 2-4 chamadas HTTP
  // separadas e não transacionais: (1) ajustar estoque pela diferença,
  // (2) lançar a diferença de caixa, (3) excluir a venda (se ficou sem
  // itens) ou salvar a venda editada. Uma falha entre quaisquer dois passos
  // deixava o sistema num estado misto — ex.: estoque já ajustado para a
  // versão nova, mas a venda no banco ainda mostrando os itens antigos — e,
  // se o usuário tentasse salvar de novo, o delta era recalculado e
  // REAPLICADO sobre um estoque que já refletia a primeira tentativa,
  // duplicando o ajuste.
  //
  // Esta rota faz tudo dentro de UMA transação Serializable: se qualquer
  // etapa falhar, nada é persistido (nem estoque, nem venda, nem caixa).
  //
  // Idempotência sem precisar de idempotencyKey para a correção em si: o
  // delta de estoque é sempre calculado como "itens ATUAIS no banco (lidos
  // dentro desta mesma transação) vs itens NOVOS enviados" — nunca a partir
  // de um "original" que o navegador lembra. Isso significa que reenviar a
  // MESMA edição depois que ela já foi aplicada calcula delta zero
  // naturalmente (o "atual" já é o "novo"). Sob duas edições GENUINAMENTE
  // concorrentes da mesma venda, o Serializable força uma das duas a abortar
  // (P2034) e o withSerializableRetry a reexecuta — ao reler, ela já
  // vê o resultado da vencedora e recalcula o delta a partir dele, nunca a
  // partir de um estado obsoleto. `idempotencyKey` (opcional) ainda é aceito
  // e gravado no StockMovement para consistência com o restante do sistema
  // (F3) e para permitir detectar reenvios de rede idênticos sem nem
  // reler/recomputar nada.
  // ============================================================
  const SaleEditItemSchema = z.object({
    productId: z.string().optional().nullable(),
    quantity: z.number().min(0),
    price: z.union([z.number().min(0), z.undefined()]).optional(),
    unitPrice: z.union([z.number().min(0), z.undefined()]).optional(),
  }).passthrough();

  const SaleEditSchema = z.object({
    items: z.array(SaleEditItemSchema).default([]),
    idempotencyKey: z.string().min(1).max(200).optional(),
    managerApprovalToken: z.string().max(200).optional(),
  });

  app.post('/api/sales/:id/edit', requireAuth, async (req, res) => {
    const parsed = SaleEditSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Payload inválido: ' + zodError(parsed.error) });
    }
    const { items: newItems, idempotencyKey, managerApprovalToken } = parsed.data;
    const id = req.params.id.toString();
    const session = req.sessionData;

    try {
      const result = await withSerializableRetry(() => prisma.$transaction(async (tx) => {
        const existingSale = await tx.sale.findUnique({ where: { id }, include: { items: true } });
        if (!existingSale) throw new Error('Venda não encontrada.');

        // Reenvio de rede idêntico já aplicado — não recomputa nada.
        if (idempotencyKey) {
          const already = await tx.stockMovement.findFirst({ where: { idempotencyKey }, select: { id: true } });
          if (already) {
            return { id, total: existingSale.total, deleted: false, stockChangesApplied: [], cashFlowEntryId: null, deduped: true };
          }
        }
        await requireManagerApproval(tx, { userId: session?.userId, token: managerApprovalToken, entityId: id });

        // 1. Delta de estoque: itens ATUAIS no banco (lidos agora, dentro
        // desta transação) vs itens NOVOS — nunca a partir do que o cliente
        // acha que era o estado original. Expande kits nos componentes reais
        // dos dois lados (F14) antes de comparar — editar a quantidade de um
        // kit precisa ajustar os componentes, nunca o productId do kit em si.
        const [oldExpanded, newExpanded] = await Promise.all([
          expandItemsToStockDelta(tx, existingSale.items),
          expandItemsToStockDelta(tx, newItems),
        ]);
        const deltaByProduct = new Map();
        for (const [productId, qty] of oldExpanded) {
          deltaByProduct.set(productId, (deltaByProduct.get(productId) || 0) + qty);
        }
        for (const [productId, qty] of newExpanded) {
          deltaByProduct.set(productId, (deltaByProduct.get(productId) || 0) - qty);
        }
        // delta > 0 → item removido/reduzido → devolve ao estoque
        // delta < 0 → item adicionado/aumentado → retira do estoque

        const stockChangesApplied = [];
        for (const [productId, delta] of deltaByProduct) {
          if (!delta) continue;
          const product = await tx.product.findUnique({
            where: { id: productId },
            select: { id: true, name: true, stock: true },
          });
          if (!product) continue; // produto excluído — segue sem ajustar este item
          if (delta < 0 && product.stock < Math.abs(delta)) {
            throw new Error(`Estoque insuficiente para aumentar a quantidade de "${product.name}".`);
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
              registerId:   existingSale.registerId || null,
              type:        'edit_sale',
              quantity:    actualDelta,
              previousStock, newStock,
              reason:      'Edição de venda',
              referenceId: id,
              idempotencyKey: idempotencyKey || null,
            });
          }
          stockChangesApplied.push({ productId, newStock });
        }

        // 2. Recalcula o total server-side a partir dos itens novos — nunca
        // confia em total vindo do cliente (mesma regra do checkout). Sem
        // itens restantes, o total cai pra 0 (mesmo cálculo, recalcItems=0)
        // — trata igual ao caso "com itens" para que o lançamento de caixa
        // da diferença (passo 3) também rode nesse caso; deliveryFee/
        // discount/cardFee/forma de pagamento/cliente não são editáveis por
        // este modal — preserva os valores já persistidos.
        const recalcItems = newItems.reduce((s, i) => {
          return s + Math.round(safeParseFloat(i.price ?? i.unitPrice) * safeParseFloat(i.quantity) * 100) / 100;
        }, 0);
        const deliveryFee = safeParseFloat(existingSale.deliveryFee);
        const discount    = safeParseFloat(existingSale.discount);
        const cardFee     = safeParseFloat(existingSale.cardFee);
        const newTotal = Math.round((recalcItems + deliveryFee - discount + cardFee) * 100) / 100;

        // 3. Lançamento de caixa pela DIFERENÇA de total, na MESMA
        // transação — antes era uma chamada HTTP separada (saveCashFlow);
        // se ela falhasse depois do estoque já ter mudado, o caixa ficava
        // sem o ajuste sem ninguém perceber. Roda ANTES da decisão de
        // excluir ou não a venda: o comportamento antigo também lançava essa
        // diferença quando a venda ficava sem itens (a "saída" do valor
        // total devolvido ao cliente) — remover todos os itens não pode
        // pular esse lançamento. Atribuído ao caixa ABERTO do operador que
        // está editando agora (mesmo critério que o código anterior usava
        // via getCurrentRegister() no cliente) — nunca ao registerId
        // original da venda, que já pode estar fechado.
        let cashFlowEntryId = null;
        const difference = Math.round((newTotal - existingSale.total) * 100) / 100;
        if (difference !== 0 && existingSale.paymentMethod !== 'Pagar Depois') {
          const activeRegister = await tx.cashRegister.findFirst({
            where: { operatorId: session?.userId || '__none__', status: 'open' },
            select: { id: true },
          });
          if (activeRegister) {
            cashFlowEntryId = `cf_edit_${id}_${crypto.randomBytes(6).toString('hex')}`;
            await tx.cashFlow.create({
              data: {
                id: cashFlowEntryId,
                type: difference > 0 ? 'in' : 'out',
                amount: Math.abs(difference),
                description: `Ajuste Venda ${id.slice(-6)} (${difference > 0 ? 'Adição' : 'Troca/Remoção'})`,
                registerId: activeRegister.id,
                operatorId: session?.userId || null,
              },
            });
          }
        }

        // 4. Sem itens restantes → exclui a venda (estoque já foi
        // restaurado no passo 1 e a diferença de caixa já lançada no passo
        // 3, tudo na MESMA transação — nunca fica "estoque devolvido, venda
        // ainda existindo" nem o inverso).
        if (newItems.length === 0) {
          await tx.saleItem.deleteMany({ where: { saleId: id } });
          await tx.sale.delete({ where: { id } });
          return { id, total: 0, deleted: true, stockChangesApplied, cashFlowEntryId, deduped: false };
        }

        // 5. Substitui os itens (delete + insert, mesma transação)
        const productIds = [...new Set(newItems.map(i => i.productId).filter(Boolean))];
        const buyPriceMap = new Map();
        if (productIds.length > 0) {
          const productsForCost = await tx.product.findMany({
            where: { id: { in: productIds } },
            select: { id: true, buyPrice: true },
          });
          for (const p of productsForCost) buyPriceMap.set(p.id, p.buyPrice);
        }
        await tx.saleItem.deleteMany({ where: { saleId: id } });
        await tx.saleItem.createMany({
          data: newItems.map(si => {
            const subId = `${id}_${si.productId || 'item'}_${crypto.randomBytes(6).toString('hex')}`;
            const unitPrice = safeParseFloat(si.price ?? si.unitPrice);
            const qty = safeParseFloat(si.quantity);
            return {
              id: subId, saleId: id,
              productId:   si.productId || null,
              productName: si.name || si.productName || '',
              quantity: qty, unitPrice,
              total: Math.round(unitPrice * qty * 100) / 100,
              code: si.code ? parseInt(si.code) : null,
              imageUrl: si.imageUrl || null,
              isWholesale: !!si.isWholesale,
              isBox: !!si.isBox,
              isAtacarejo: !!si.isAtacarejo,
              isCold: !!si.isCold,
              isWeighted: !!si.isWeighted,
              weightGrams:          safeParseFloat(si.weightGrams),
              weightIncrementGrams: safeParseFloat(si.weightIncrementGrams),
              packageCount:         safeParseFloat(si.packageCount),
              packageWeightGrams:   safeParseFloat(si.packageWeightGrams),
              unit: si.unit || null,
              buyPriceAtSale: si.productId ? (buyPriceMap.get(si.productId) ?? null) : null,
            };
          }),
        });

        // 6. Atualiza a venda com o total recalculado (a diferença de caixa
        // já foi lançada no passo 3, antes da decisão de excluir ou não)
        await tx.sale.update({ where: { id }, data: { total: newTotal } });

        return { id, total: newTotal, deleted: false, stockChangesApplied, cashFlowEntryId, deduped: false };
      }, { isolationLevel: 'Serializable', timeout: 15000 }));

      auditLog({
        userId: session?.userId, username: session?.username,
        action: result.deleted ? 'SALE_DELETED_VIA_EDIT' : 'SALE_EDITED',
        entityType: 'sale', entityId: id,
        newValue: { total: result.total, itemCount: newItems.length, deduped: !!result.deduped },
        ip: req.ip,
      });

      io.emit('data:changed', { model: 'sale' });
      io.emit('data:changed', { model: 'productStock' });
      if (result.cashFlowEntryId) io.emit('data:changed', { model: 'cashFlow' });

      const sharedCache = getSyncCache('fast_shared');
      if (sharedCache) {
        if (!sharedCache._productIdx) {
          sharedCache._productIdx = new Map(sharedCache.products.map(p => [p.id, p]));
        }
        for (const { productId, newStock } of (result.stockChangesApplied || [])) {
          const p = sharedCache._productIdx.get(productId);
          if (p) p.stock = newStock;
        }
      }

      res.json({ success: true, saleId: result.id, total: result.total, deleted: result.deleted });
    } catch (error) {
      console.error('[SALE EDIT]', error.message);
      auditLog({
        userId: session?.userId, username: session?.username,
        action: 'SALE_EDIT_FAILED', entityType: 'sale', entityId: id,
        meta: { error: error.message }, ip: req.ip
      });
      res.status(error.status || 400).json({ error: error.message });
    }
  });

  // ============================================================
  // ENDPOINT ATÔMICO: AJUSTE DE CRÉDITO DO CLIENTE (delta, nunca absoluto)
  // Mesmo padrão do ajuste de estoque: nunca lê o crédito do cache do
  // navegador para calcular um novo valor — o delta é aplicado sobre o
  // valor real do banco numa única UPDATE relativa. Usado por: troco
  // convertido em crédito (venda/troca) e devolução com resolução "crédito".
  // ============================================================
  //
  // Crédito POSITIVO por quem não é admin/gerente: antes qualquer operador
  // dava qualquer valor a qualquer cliente, sem venda e sem rastro. Agora
  // precisa vir de uma venda (troco virando crédito) do MESMO cliente, feita
  // ou alterada (troca) nos últimos 30 min, uma única vez por venda. O valor
  // em si não tem como ser conferido (depende do dinheiro que o cliente
  // entregou), mas todo ajuste fica no AuditLog com operador e venda.
  const CREDIT_SALE_WINDOW_MS = 30 * 60_000;
  const creditError = (message, status) => Object.assign(new Error(message), { status });

  app.post('/api/customers/:id/adjust-credit', requireAuth, async (req, res) => {
    const id = req.params.id.toString();
    const delta = safeParseFloat(req.body?.delta);
    const saleId = req.body?.saleId ? String(req.body.saleId) : null;
    const session = req.sessionData;
    if (!delta) return res.status(400).json({ error: 'delta obrigatório e diferente de zero.' });

    try {
      const scope = await getAccessScope(req);
      const result = await withSerializableRetry(() => prisma.$transaction(async (tx) => {
        const customer = await tx.customer.findUnique({ where: { id }, select: { credit: true } });
        if (!customer) throw new Error('Cliente não encontrado.');
        if (delta < 0 && (customer.credit || 0) + delta < -0.01) {
          throw new Error('Crédito insuficiente.');
        }

        if (delta > 0 && !scope.canViewAll) {
          if (!saleId) throw creditError('Crédito para cliente só pode vir do troco de uma venda (ou ser lançado por um gerente).', 403);
          const sale = await tx.sale.findUnique({ where: { id: saleId }, select: { customerId: true, createdAt: true, updatedAt: true } });
          const lastTouched = sale ? Math.max(sale.createdAt?.getTime() || 0, sale.updatedAt?.getTime() || 0) : 0;
          if (!sale || sale.customerId !== id || Date.now() - lastTouched > CREDIT_SALE_WINDOW_MS) {
            throw creditError('Crédito não corresponde a uma venda recente deste cliente.', 403);
          }
          const already = await tx.$queryRawUnsafe(
            `SELECT 1 FROM "AuditLog" WHERE "action" = 'CUSTOMER_CREDIT_ADJUSTED' AND "entityId" = $1
               AND "meta"->>'saleId' = $2 AND ("meta"->>'delta')::float > 0 LIMIT 1`,
            id, saleId
          );
          if (already.length > 0) throw creditError('O crédito desta venda já foi lançado.', 409);
        }

        const rows = await tx.$queryRawUnsafe(
          `UPDATE "Customer" SET credit = GREATEST(0, credit + $1) WHERE id = $2 RETURNING credit`,
          delta, id
        );
        const newCredit = rows[0]?.credit ?? customer.credit;

        // Gravado na MESMA transação: é por ele que o "uma vez por venda" acima é conferido.
        await tx.$executeRawUnsafe(
          `INSERT INTO "AuditLog" ("id","userId","username","action","entityType","entityId","oldValue","newValue","meta","ip")
           VALUES ($1,$2,$3,'CUSTOMER_CREDIT_ADJUSTED','customer',$4,$5::jsonb,$6::jsonb,$7::jsonb,$8)`,
          `credit_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
          session?.userId || null, session?.username || null, id,
          JSON.stringify({ credit: customer.credit || 0 }),
          JSON.stringify({ credit: newCredit }),
          JSON.stringify({ delta, saleId }),
          req.ip || null
        );
        return { newCredit };
      }, { isolationLevel: 'Serializable', timeout: 15000 }));

      io.emit('data:changed', { model: 'customer' });
      res.json({ success: true, credit: result.newCredit });
    } catch (error) {
      console.error('[ADJUST CREDIT]', error.message);
      res.status(error.status || 400).json({ error: error.message });
    }
  });

}
