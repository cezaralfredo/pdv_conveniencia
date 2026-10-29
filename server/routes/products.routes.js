import { z } from 'zod';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { createStockMovement } from '../services/stock.js';
import { zodError, formatTitleCase } from '../utils/formatting.js';
import { reportProductSaveServerDebug } from '../utils/debug.js';
import { getSyncCache, invalidateSyncCache } from '../middleware/cache.js';
import { getRequestSessionId } from '../middleware/session.js';
import { safeParseFloat, safeParseInt } from '../utils/parsing.js';
import { purgeCatalog } from '../utils/cloudflare.js';
import { getKitComponentsMap } from '../services/kits.js';
import { normalizePromoDate, applyPromoSchedule } from '../services/promoExpiry.js';

const ProductPutSchema = z.object({
  name: z.string().min(1).max(500),
}).passthrough(); // todos os outros campos passam sem validação estrita

export function registerProductRoutes(app, { prisma, emitPush, emitPushNoInvalidate, io }) {

  app.get('/api/products', requireAuth, async (req, res) => {
    try {
      const products = await prisma.product.findMany({
        include: { category: { select: { name: true } }, unit: { select: { abbreviation: true } } },
        orderBy: { name: 'asc' }
      });

      // F14: composição dos kits — antes só vivia no navegador que editou o
      // produto por último e nunca chegava aos outros terminais. Uma única
      // query extra para todos os kits da lista (evita N+1).
      const kitProductIds = products.filter(p => p.isKit).map(p => p.id);
      const kitComponentsMap = await getKitComponentsMap(prisma, kitProductIds);

      // Mapeia de volta para o formato que o frontend espera (strings em vez de objetos)
      // purchaseHistory não é carregado aqui — buscar sob demanda via GET /api/products/:id
      const formatted = products.map(p => ({
        ...p,
        category: p.category?.name || '',
        unit: p.unit?.abbreviation || '',
        purchaseHistory: [], // dados permanecem no banco; carregados sob demanda
        promoPrice: p.promoPrice || 0,
        promoActive: !!p.promoActive,
        superPromo: !!p.superPromo,
        isActive: p.isActive !== false,
        kitItems: p.isKit ? (kitComponentsMap.get(p.id) || []) : undefined,
      }));

      res.json(formatted);
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // Endpoint dedicado para imagens — retorna só {id, imageUrl} de produtos com imagem.
  // Evita baixar 3+ MB de campos desnecessários só para atualizar as fotos no frontend.
  // Rota principal SEM "/images" no caminho: bloqueadores de anúncio filtram URLs
  // com "images" e derrubavam as fotos do PDV (ERR_BLOCKED_BY_CLIENT no Edge).
  const productMediaHandler = async (req, res) => {
    try {
      const rows = await prisma.product.findMany({
        where: { imageUrl: { not: null } },
        select: { id: true, imageUrl: true },
      });
      res.json(rows.filter(r => r.imageUrl));
    } catch (error) { res.status(500).json({ error: error.message }); }
  };
  app.get('/api/product-media', requireAuth, productMediaHandler);
  app.get('/api/products/images', requireAuth, productMediaHandler); // alias legado

  app.post('/api/products/sync', requireAuth, requirePermission('editar_produto'), async (req, res) => {
    try {
      const data = req.body;

      // Pre-fetch all categories and units in one query each (eliminates N+1)
      const uniqueCategories = [...new Set(data.map(d => d.category).filter(Boolean))];
      const uniqueUnits = [...new Set(data.map(d => d.unit).filter(Boolean))];
      const [existingCats, existingUnits] = await Promise.all([
        uniqueCategories.length ? prisma.category.findMany({ where: { name: { in: uniqueCategories } } }) : [],
        uniqueUnits.length ? prisma.unit.findMany({ where: { OR: [{ abbreviation: { in: uniqueUnits } }, { name: { in: uniqueUnits } }] } }) : [],
      ]);
      const categoryMap = new Map(existingCats.map(c => [c.name, c.id]));
      const unitMap = new Map([
        ...existingUnits.map(u => [u.abbreviation, u.id]),
        ...existingUnits.map(u => [u.name, u.id]),
      ]);

      // Todos os upserts dentro de uma única transaction — se qualquer produto falhar,
      // nenhum produto é salvo parcialmente
      await prisma.$transaction(async (tx) => {
        for (const item of data) {
          // Extrai metadados de movimentação antes da construção do productData
          const movType   = item._movementType   || null;
          const movReason = item._movementReason  || null;
          const movRef    = item._movementRef     || null;

          // Lê estoque atual para criar movimentação depois
          const prevProd = movType
            ? await tx.product.findUnique({ where: { id: item.id.toString() }, select: { stock: true, name: true } })
            : null;

          // Resolve Categoria por nome (usa mapa pré-carregado; cria se necessária)
          let categoryId = categoryMap.get(item.category) ?? null;
          if (item.category && !categoryId) {
            const newCat = await tx.category.create({ data: { name: item.category } });
            categoryId = newCat.id;
            categoryMap.set(item.category, categoryId);
          }

          // Resolve Unidade por abreviação ou nome (usa mapa pré-carregado)
          const unitId = unitMap.get(item.unit) ?? null;

          const productData = applyPromoSchedule({
            name: formatTitleCase(item.name),
            code: item.code ? safeParseInt(item.code) : undefined,
            description: item.description || '',
            buyPrice: safeParseFloat(item.buyPrice),
            sellPrice: safeParseFloat(item.sellPrice),
            isWeighted: !!item.isWeighted,
            pricePerKg: safeParseFloat(item.pricePerKg),
            packageWeightGrams: safeParseFloat(item.packageWeightGrams),
            wholesalePrice: safeParseFloat(item.wholesalePrice),
            atacarejoPrice: safeParseFloat(item.atacarejoPrice),
            atacarejoMinQty: safeParseInt(item.atacarejoMinQty),
            wholesaleMinQty: safeParseInt(item.wholesaleMinQty),
            boxPrice: safeParseFloat(item.boxPrice),
            wholesaleBoxPrice: safeParseFloat(item.wholesaleBoxPrice),
            boxQuantity: safeParseInt(item.boxQuantity),
            boxType: item.boxType || null,
            packagesConfig: item.packagesConfig || null,
            repricePrice: safeParseFloat(item.repricePrice),
            kitPrice: safeParseFloat(item.kitPrice),
            isKit: !!item.isKit,
            stock: safeParseFloat(item.stock),
            minStock: safeParseFloat(item.minStock),
            barcode: item.barcode || '',
            imageUrl: item.imageUrl || '',
            ifoodPrice: safeParseFloat(item.ifoodPrice),
            ifoodCommission: safeParseFloat(item.ifoodCommission),
            promoPrice: safeParseFloat(item.promoPrice),
            promoActive: !!item.promoActive,
            superPromo: !!item.superPromo,
            isActive: item.isActive !== false,
            // Só grava quando veio no payload — quem salva sem o campo não reexibe o produto
            ...(item.hideFromCatalog !== undefined && { hideFromCatalog: !!item.hideFromCatalog }),
            ...(item.beerType !== undefined && { beerType: item.beerType || null }),
            // Idem validade da oferta: quem salva sem os campos não apaga as datas
            ...(item.promoStart !== undefined && { promoStart: normalizePromoDate(item.promoStart) }),
            ...(item.promoEnd !== undefined && { promoEnd: normalizePromoDate(item.promoEnd) }),
            categoryId,
            unitId
          });

          const updateData = { ...productData };
          if (!item.packagesConfig) delete updateData.packagesConfig;

          await tx.product.upsert({
            where: { id: item.id.toString() },
            update: updateData,
            create: {
              id: item.id.toString(),
              ...productData
            }
          });

          // Sincroniza Histórico de Compras em paralelo (upsert por id — não apaga registros existentes)
          if (item.purchaseHistory && Array.isArray(item.purchaseHistory) && item.purchaseHistory.length > 0) {
            await Promise.all(item.purchaseHistory.map(historyItem =>
              tx.purchaseRecord.upsert({
                where: { id: historyItem.id.toString() },
                update: {
                  date: new Date(historyItem.date),
                  supplier: historyItem.supplier,
                  quantity: safeParseFloat(historyItem.quantity),
                  totalValue: safeParseFloat(historyItem.totalValue),
                  unitCost: safeParseFloat(historyItem.unitCost),
                  productId: item.id.toString()
                },
                create: {
                  id: historyItem.id.toString(),
                  date: new Date(historyItem.date),
                  supplier: historyItem.supplier,
                  quantity: safeParseFloat(historyItem.quantity),
                  totalValue: safeParseFloat(historyItem.totalValue),
                  unitCost: safeParseFloat(historyItem.unitCost),
                  productId: item.id.toString()
                }
              })
            ));
          }

          // F14 (auditoria de estoque): persiste a composição do kit — ver
          // comentário equivalente no PUT /api/products/:id.
          if (!item.isKit) {
            if (item.kitItems !== undefined) {
              await tx.kitItem.deleteMany({ where: { kitProductId: item.id.toString() } });
            }
          } else if (Array.isArray(item.kitItems)) {
            const validKitItems = item.kitItems.filter(ki => ki && ki.productId && Number(ki.quantity) > 0);
            await tx.kitItem.deleteMany({ where: { kitProductId: item.id.toString() } });
            if (validKitItems.length > 0) {
              await tx.kitItem.createMany({
                data: validKitItems.map(ki => ({
                  id: `kit_${item.id.toString()}_${ki.productId}_${Math.random().toString(36).slice(2, 8)}`,
                  kitProductId: item.id.toString(),
                  componentProductId: ki.productId,
                  quantity: safeParseFloat(ki.quantity),
                })),
              });
            }
          }

          // Registra movimentação se houver hint e estoque mudou
          if (movType && prevProd != null) {
            const prevStock = prevProd.stock;
            const newStock  = safeParseFloat(item.stock);
            const qty       = Math.round((newStock - prevStock) * 1000) / 1000;
            if (qty !== 0) {
              // Tenta obter sessão (endpoint sem auth obrigatória)
              const sessionId = getRequestSessionId(req);
              let opId = null; let opName = null;
              if (sessionId) {
                try {
                  const sess = await tx.session.findUnique({ where: { id: sessionId }, select: { userId: true, username: true } });
                  opId   = sess?.userId   || null;
                  opName = sess?.username || null;
                } catch (_) {}
              }
              await createStockMovement(tx, {
                productId:    item.id.toString(),
                productName:  prevProd.name || item.name || null,
                operatorId:   opId,
                operatorName: opName,
                registerId:   item._movementRegisterId || null,
                type:         movType,
                quantity:     qty,
                previousStock: prevStock,
                newStock,
                unitCost:     safeParseFloat(item.buyPrice) || null,
                totalCost:    null,
                reason:       movReason,
                referenceId:  movRef,
              });
            }
          }
        }
      }, { timeout: 30000 });

      io.emit('data:changed', { model: 'products' });
      purgeCatalog();
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: `Erro ao sincronizar produtos: ${error.message}` });
    }
  });

  app.delete('/api/products/:id', requireAuth, requirePermission('editar_produto'), async (req, res) => {
    try {
      await prisma.product.delete({ where: { id: req.params.id } });
      emitPush('product', 'delete', { id: req.params.id });
      purgeCatalog();
      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // Renumera o campo `code` de vários produtos numa única transação —
  // usa UPDATE parcial (só `code`), nunca toca em stock ou outros campos.
  // Antes disso, "atribuir códigos internos" reenviava o catálogo inteiro
  // (via /api/products/sync) só para mudar o code, sobrescrevendo o stock
  // de todo mundo com o valor desatualizado do cache do navegador.
  // Transação: `code` tem constraint @unique — trocar códigos entre dois
  // produtos fora de uma transação pode colidir transitoriamente.
  app.post('/api/products/codes-batch', requireAuth, async (req, res) => {
    try {
      const { changes } = req.body;
      if (!Array.isArray(changes) || changes.length === 0) {
        return res.status(400).json({ error: 'Array de mudanças é obrigatório.' });
      }
      await prisma.$transaction(async (tx) => {
        for (const { id, code } of changes) {
          if (!id || !Number.isFinite(code)) continue;
          await tx.product.update({ where: { id: id.toString() }, data: { code } });
        }
      });
      io.emit('data:changed', { model: 'products' });
      res.json({ success: true, count: changes.length });
    } catch (error) {
      console.error('[PRODUCT CODES BATCH]', error.message);
      res.status(400).json({ error: error.message });
    }
  });

  // Desativa promoActive de todos os produtos em promoção numa única UPDATE —
  // nunca reenvia o catálogo inteiro (via /api/products/sync), que sobrescrevia
  // o stock de todo mundo com o valor desatualizado do cache do navegador.
  app.post('/api/products/promotions/disable-all', requireAuth, requirePermission('editar_produto'), async (req, res) => {
    try {
      const result = await prisma.product.updateMany({
        // Inclui as agendadas (desligadas, com data de início)
        where: { OR: [{ promoActive: true }, { promoStart: { not: null } }] },
        // Limpa as datas também, senão a oferta religaria sozinha (promoExpiry.js)
        data: { promoActive: false, promoStart: null, promoEnd: null },
      });
      io.emit('data:changed', { model: 'products' });
      purgeCatalog();
      res.json({ success: true, count: result.count });
    } catch (error) {
      console.error('[PRODUCTS DISABLE ALL PROMOTIONS]', error.message);
      res.status(400).json({ error: error.message });
    }
  });

  // Validade da oferta em lote (tela de Etiquetas): grava só promoStart/promoEnd
  // dos produtos EM OFERTA da lista — os outros não mudam. Início no futuro
  // deixa a oferta agendada; fim já passado desliga (mesma regra do cadastro).
  app.post('/api/products/promotions/dates', requireAuth, requirePermission('editar_produto'), async (req, res) => {
    try {
      const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))].slice(0, 2000) : [];
      if (ids.length === 0) return res.status(400).json({ error: 'Nenhum produto informado.' });
      const promoStart = normalizePromoDate(req.body.promoStart);
      const promoEnd = normalizePromoDate(req.body.promoEnd);
      if (promoStart && promoEnd && promoStart > promoEnd) {
        return res.status(400).json({ error: 'A data inicial é depois da final.' });
      }
      const { promoActive } = applyPromoSchedule({ promoActive: true, promoStart, promoEnd });
      const where = { id: { in: ids }, promoActive: true, promoPrice: { gt: 0 } };
      const targets = await prisma.product.findMany({ where, select: { id: true } });
      const targetIds = targets.map(t => t.id);
      if (targetIds.length > 0) {
        await prisma.product.updateMany({ where: { id: { in: targetIds } }, data: { promoStart, promoEnd, promoActive } });
        invalidateSyncCache();
        io.emit('data:changed', { model: 'products' });
        purgeCatalog();
      }
      res.json({ success: true, products: targetIds.map(id => ({ id, promoStart, promoEnd, promoActive })) });
    } catch (error) {
      console.error('[PRODUCTS PROMO DATES]', error.message);
      res.status(400).json({ error: error.message });
    }
  });

  // Busca produto único com purchaseHistory completo — chamado sob demanda ao abrir edição
  app.get('/api/products/:id', requireAuth, async (req, res) => {
    try {
      const product = await prisma.product.findUnique({
        where: { id: req.params.id },
        include: {
          category: true,
          unit: true,
          purchaseHistory: { orderBy: { date: 'desc' } },
        },
      });
      if (!product) return res.status(404).json({ error: 'Produto não encontrado' });
      const kitItems = product.isKit
        ? (await getKitComponentsMap(prisma, [product.id])).get(product.id) || []
        : undefined;
      res.json({
        ...product,
        category: product.category?.name || '',
        unit: product.unit?.abbreviation || '',
        purchaseHistory: product.purchaseHistory || [],
        promoPrice: product.promoPrice || 0,
        promoActive: !!product.promoActive,
        superPromo: !!product.superPromo,
        isActive: product.isActive !== false,
        kitItems,
      });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // Fast single-record PUT for products (needs category/unit name→id resolution)
  app.put('/api/products/:id', requireAuth, requirePermission('editar_produto'), async (req, res) => {
    const parsedProduct = ProductPutSchema.safeParse(req.body);
    if (!parsedProduct.success) {
      return res.status(400).json({ error: 'Dados inválidos: ' + zodError(parsedProduct.error) });
    }
    try {
      const requestStartedAt = performance.now();
      const id = req.params.id;
      const item = req.body;
      const purchaseHistoryCount = Array.isArray(item.purchaseHistory) ? item.purchaseHistory.length : 0;
      // #region debug-point product-save-server-start
      void reportProductSaveServerDebug('A', 'product put started', {
        productId: id,
        purchaseHistoryCount,
        payloadSize: JSON.stringify(item).length,
        hasMovementType: Boolean(item._movementType),
      });
      // #endregion

      // F5 (auditoria de estoque): `_movementType`/`_movementReason`/`_movementRef`
      // eram metadados de um mecanismo que tentava registrar uma movimentação
      // de estoque a partir do `stock` absoluto enviado por este PUT. Esse
      // mecanismo nunca chegou a funcionar de verdade para produto NOVO
      // (existingForMovement era sempre null nesse caso, então a condição
      // abaixo nunca era satisfeita) e, para produto EXISTENTE, ficou
      // incompatível com a correção abaixo (que impede este endpoint de
      // gravar `stock` em produtos já existentes) — manter esse bloco
      // criaria movimentações fantasma, com previousStock/newStock que não
      // batem com nenhuma mudança real. Removido; mantém-se só a extração de
      // `movementType` para não quebrar o payload do debug-point no fim da
      // rota.
      const movementType = item._movementType || null;
      const movementStartedAt = performance.now();
      const movementFinishedAt = performance.now();

      const categoryStartedAt = performance.now();
      let categoryId = null;
      if (item.category) {
        let cat = await prisma.category.findFirst({ where: { name: item.category } });
        if (!cat) cat = await prisma.category.create({ data: { name: item.category } });
        categoryId = cat.id;
      }
      const categoryFinishedAt = performance.now();

      const unitStartedAt = performance.now();
      let unitId = null;
      if (item.unit) {
        const unit = await prisma.unit.findFirst({
          where: { OR: [{ abbreviation: item.unit }, { name: item.unit }] }
        });
        if (unit) unitId = unit.id;
      }
      const unitFinishedAt = performance.now();

      const productData = applyPromoSchedule({
        name: formatTitleCase(item.name),
        code: item.code ? safeParseInt(item.code) : undefined,
        description: item.description || '',
        buyPrice: safeParseFloat(item.buyPrice),
        sellPrice: safeParseFloat(item.sellPrice),
        isWeighted: !!item.isWeighted,
        pricePerKg: safeParseFloat(item.pricePerKg),
        packageWeightGrams: safeParseFloat(item.packageWeightGrams),
        wholesalePrice: safeParseFloat(item.wholesalePrice),
        atacarejoPrice: safeParseFloat(item.atacarejoPrice),
        atacarejoMinQty: safeParseInt(item.atacarejoMinQty),
        wholesaleMinQty: safeParseInt(item.wholesaleMinQty),
        boxPrice: safeParseFloat(item.boxPrice),
        wholesaleBoxPrice: safeParseFloat(item.wholesaleBoxPrice),
        boxQuantity: safeParseInt(item.boxQuantity),
        boxType: item.boxType || null,
        packagesConfig: item.packagesConfig || null,
        repricePrice: safeParseFloat(item.repricePrice),
        isKit: !!item.isKit,
        kitPrice: safeParseFloat(item.kitPrice),
        // F5 (auditoria de estoque): `stock` NUNCA entra aqui — este objeto
        // é usado tanto para `update` (produto existente) quanto, com
        // `stock` adicionado explicitamente, para `create` (produto novo)
        // logo abaixo. Ver comentário no upsert.
        minStock: safeParseFloat(item.minStock),
        barcode: item.barcode || '',
        imageUrl: item.imageUrl || '',
        ifoodPrice: safeParseFloat(item.ifoodPrice),
        ifoodCommission: safeParseFloat(item.ifoodCommission),
        promoPrice: safeParseFloat(item.promoPrice),
        promoActive: !!item.promoActive,
        superPromo: !!item.superPromo,
        isActive: item.isActive !== false,
        // Só grava quando veio no payload — quem salva sem o campo não reexibe o produto
        ...(item.hideFromCatalog !== undefined && { hideFromCatalog: !!item.hideFromCatalog }),
        ...(item.beerType !== undefined && { beerType: item.beerType || null }),
        // Idem validade da oferta: quem salva sem os campos não apaga as datas
        ...(item.promoStart !== undefined && { promoStart: normalizePromoDate(item.promoStart) }),
        ...(item.promoEnd !== undefined && { promoEnd: normalizePromoDate(item.promoEnd) }),
        categoryId,
        unitId,
      });

      const putUpdateData = { ...productData };
      if (!item.packagesConfig) delete putUpdateData.packagesConfig;

      // F5 (auditoria de estoque) — CORREÇÃO:
      // Produto EXISTENTE: `putUpdateData` nunca inclui `stock` — o Prisma
      // simplesmente não toca nessa coluna. Toda alteração de estoque de um
      // produto que já existe tem que passar pelo ajuste atômico
      // (/api/products/stock-adjust) ou pelas rotas de venda/cancelamento/
      // troca, nunca por este PUT de dados cadastrais.
      // Produto NOVO: sem risco de concorrência (a linha não existe ainda),
      // então o estoque inicial informado no formulário é gravado
      // normalmente — comportamento preservado sem nenhuma mudança.
      //
      // Antes, `stock` ia para os dois casos como valor absoluto vindo do
      // cliente. Um recebimento de mercadoria (ou a edição manual do
      // cadastro) fazia: 1) ajuste atômico de estoque, pega o `newStock`
      // certo do servidor; 2) chama este PUT com esse `newStock`. Se uma
      // venda concorrente decrementasse o estoque bem no intervalo entre os
      // passos 1 e 2 (duas chamadas HTTP separadas), o passo 2 sobrescrevia
      // esse decremento de volta para o valor "congelado" do passo 1 —
      // perdendo a baixa da venda concorrente silenciosamente.
      const upsertStartedAt = performance.now();
      await prisma.product.upsert({
        where: { id },
        update: putUpdateData,
        create: { id, ...productData, stock: safeParseFloat(item.stock) },
      });
      const upsertFinishedAt = performance.now();

      // Sincroniza purchaseHistory em paralelo (upsert por id — não apaga registros existentes)
      const purchaseHistoryStartedAt = performance.now();
      if (item.purchaseHistory && Array.isArray(item.purchaseHistory) && item.purchaseHistory.length > 0) {
        await Promise.all(item.purchaseHistory.map(record =>
          prisma.purchaseRecord.upsert({
            where: { id: record.id.toString() },
            update: { date: new Date(record.date), supplier: record.supplier, quantity: safeParseFloat(record.quantity), totalValue: safeParseFloat(record.totalValue), unitCost: safeParseFloat(record.unitCost), productId: id },
            create: { id: record.id.toString(), date: new Date(record.date), supplier: record.supplier, quantity: safeParseFloat(record.quantity), totalValue: safeParseFloat(record.totalValue), unitCost: safeParseFloat(record.unitCost), productId: id },
          })
        ));
      }
      const purchaseHistoryFinishedAt = performance.now();

      // F14 (auditoria de estoque): persiste a composição do kit — antes só
      // existia no navegador que editou o produto por último, então o
      // servidor nunca sabia os componentes reais pra dar baixa neles.
      // Substitui a receita inteira (delete + insert, mesma transação) só
      // quando o payload realmente trouxe `kitItems`; limpa se o produto
      // deixou de ser kit; não mexe se o campo nem veio (edição que não
      // envolve kit não pode apagar a receita existente).
      if (!item.isKit) {
        if (item.kitItems !== undefined) {
          await prisma.kitItem.deleteMany({ where: { kitProductId: id } });
        }
      } else if (Array.isArray(item.kitItems)) {
        const validKitItems = item.kitItems.filter(ki => ki && ki.productId && Number(ki.quantity) > 0);
        await prisma.$transaction([
          prisma.kitItem.deleteMany({ where: { kitProductId: id } }),
          ...(validKitItems.length > 0 ? [prisma.kitItem.createMany({
            data: validKitItems.map(ki => ({
              id: `kit_${id}_${ki.productId}_${Math.random().toString(36).slice(2, 8)}`,
              kitProductId: id,
              componentProductId: ki.productId,
              quantity: safeParseFloat(ki.quantity),
            })),
          })] : []),
        ]);
      }

      const pushStartedAt = performance.now();
      const _updProd = await prisma.product.findUnique({ where: { id } }).catch(() => null);

      if (_updProd) {
        const sharedCache = getSyncCache('fast_shared');
        if (sharedCache) {
          if (!sharedCache._productIdx) {
            sharedCache._productIdx = new Map(sharedCache.products.map(p => [p.id, p]));
          }

          const formattedProduct = {
            ..._updProd,
            category: item.category || sharedCache._productIdx.get(id)?.category || '',
            unit: item.unit || sharedCache._productIdx.get(id)?.unit || '',
            purchaseHistory: [],
            promoPrice: _updProd.promoPrice || 0,
            promoActive: !!_updProd.promoActive,
            superPromo: !!_updProd.superPromo,
          };

          const cached = sharedCache._productIdx.get(id);
          if (cached) Object.assign(cached, formattedProduct);
          else {
            sharedCache.products.push(formattedProduct);
            sharedCache._productIdx.set(id, formattedProduct);
          }

          if (item.category && sharedCache.category && Array.isArray(sharedCache.category)) {
            const hasCategory = sharedCache.category.some(c => c.name === item.category);
            if (!hasCategory) sharedCache.category.push({ id: categoryId || String(Date.now()), name: item.category });
          }

          purgeCatalog();
          emitPushNoInvalidate('product', 'update', formattedProduct);
        } else {
          purgeCatalog();
          emitPush('product', 'update', _updProd);
        }
      } else {
        purgeCatalog();
        io.emit('data:changed', { model: 'products' });
      }
      const pushFinishedAt = performance.now();
      // #region debug-point product-save-server-finish
      void reportProductSaveServerDebug('B', 'product put finished', {
        productId: id,
        purchaseHistoryCount,
        totalMs: Math.round(pushFinishedAt - requestStartedAt),
        categoryMs: Math.round(categoryFinishedAt - categoryStartedAt),
        unitMs: Math.round(unitFinishedAt - unitStartedAt),
        upsertMs: Math.round(upsertFinishedAt - upsertStartedAt),
        purchaseHistoryMs: Math.round(purchaseHistoryFinishedAt - purchaseHistoryStartedAt),
        movementMs: Math.round(movementFinishedAt - movementStartedAt),
        pushMs: Math.round(pushFinishedAt - pushStartedAt),
        movementType,
      });
      // #endregion
      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

}
