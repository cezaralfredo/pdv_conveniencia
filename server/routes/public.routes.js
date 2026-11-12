import path from 'path';
import { getPublicCatalog } from '../services/publicCatalog.js';
import { getOptimizedProductImage, productImageVersion, snapWidth, warmProductImages } from '../services/productImages.js';
import { assertSafeUrl } from './media.routes.js';

// Endpoints públicos são cacheáveis: o middleware global aplica no-store em tudo,
// então removemos esses headers aqui para o browser e o Cloudflare poderem cachear.
// purgeCatalog() invalida o Cloudflare quando produto/configuração muda.
const setPublicCache = (res, maxAge, swr = 300) => {
  res.removeHeader('Surrogate-Control');
  res.removeHeader('Pragma');
  res.removeHeader('Expires');
  res.set('Cache-Control', `public, max-age=${maxAge}, stale-while-revalidate=${swr}`);
};

// IP real do cliente: atrás do Traefik o req.ip é o do proxy; o último item
// do X-Forwarded-For é o que o Traefik anotou (não dá pra forjar pelo cliente).
const clientIp = (req) => {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
  return xff.pop() || req.ip || 'unknown';
};

// Limite simples por IP (memória) pras rotas públicas que gravam/consultam
// dados — sem ele dava pra lotar a fila de pedidos ou varrer telefones.
const makeRateLimiter = (max, windowMs) => {
  const hits = new Map();
  return (req) => {
    const ip = clientIp(req);
    const now = Date.now();
    if (hits.size > 10_000) hits.clear();
    const entry = hits.get(ip);
    if (!entry || entry.resetAt <= now) {
      hits.set(ip, { count: 1, resetAt: now + windowMs });
      return true;
    }
    entry.count += 1;
    return entry.count <= max;
  };
};
const allowPublicOrder = makeRateLimiter(5, 10 * 60_000);
const allowCustomerLookup = makeRateLimiter(20, 10 * 60_000);
const allowCatalogOrder = makeRateLimiter(5, 10 * 60_000);

// Mesma regra do catálogo (Catalog.tsx): depois de deliveryUntil, e na
// madrugada até 06:00, a entrega é combinada com o atendente. Hora da loja
// (o servidor roda em UTC).
const isAfterDeliveryCutoff = (deliveryUntil, now = new Date()) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(deliveryUntil || '').trim());
  if (!m) return false;
  const limit = Number(m[1]) * 60 + Number(m[2]);
  const [h, min] = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Fortaleza', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(now).split(':').map(Number);
  const nowMins = h * 60 + min;
  const EARLY = 6 * 60;
  return limit < EARLY ? (nowMins >= limit && nowMins < EARLY) : (nowMins >= limit || nowMins < EARLY);
};

const MAX_ORDER_ITEMS = 100;
const MAX_ITEM_QTY = 10_000;

export function registerPublicRoutes(app, { prisma, io, getSyncCache, setSyncCache, uploadsDir = path.resolve('uploads'), warmImages = false }) {
  if (warmImages) {
    // Depois do boot (sem disputar com o aquecimento dos caches principais)
    setTimeout(() => {
      warmProductImages({ prisma, uploadsDir, assertSafeUrl })
        .catch(err => console.warn('⚠️ Pré-geração das fotos do catálogo (não crítico):', err.message));
    }, 20_000).unref();
  }


  // Endpoint público — nome/subtítulo para a tela de login (sem autenticação).
  // logoUrl NÃO vem aqui (~2 MB base64): o frontend busca via /api/company/logo (cache 1h).
  app.get('/api/public/company', async (req, res) => {
    setPublicCache(res, 300);
    try {
      const settings = await prisma.companySettings.findUnique({
        where: { id: 'company' },
        select: { name: true, subtitle: true }
      });
      res.json(settings || { name: '', subtitle: '' });
    } catch {
      res.json({ name: '', subtitle: '' });
    }
  });

  // Pedido público do catálogo atacado — sem autenticação, clientes submetem direto
  // Preço e total vêm do CADASTRO (preço de atacado de cada produto) — antes
  // eram os que o navegador mandava, então dava pra pedir qualquer coisa a
  // R$ 0,01. Só entram produtos ativos com preço de atacado; loja offline
  // não recebe pedido.
  app.post('/api/public/order', async (req, res) => {
    if (!allowPublicOrder(req)) {
      return res.status(429).json({ error: 'Muitos pedidos em sequência. Aguarde alguns minutos.' });
    }
    try {
      const { customerName, customerPhone, customerCompany, items } = req.body || {};
      if (!customerName || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Dados incompletos.' });
      }
      if (items.length > MAX_ORDER_ITEMS) {
        return res.status(400).json({ error: `Pedido com itens demais (máximo ${MAX_ORDER_ITEMS}).` });
      }

      const settings = await prisma.companySettings.findUnique({ where: { id: 'company' }, select: { catalogOnline: true } });
      if (settings?.catalogOnline === false) {
        return res.status(403).json({ error: 'A loja não está recebendo pedidos no momento.' });
      }

      const productIds = [...new Set(items.map(i => i?.productId).filter(Boolean).map(String))];
      const products = productIds.length > 0
        ? await prisma.product.findMany({
            where: { id: { in: productIds } },
            select: { id: true, name: true, code: true, wholesalePrice: true, isActive: true, hideFromCatalog: true, unit: { select: { abbreviation: true } } },
          })
        : [];
      const productsById = new Map(products.map(p => [p.id, p]));

      const orderItems = [];
      for (const item of items) {
        const product = productsById.get(String(item?.productId || ''));
        const quantity = Math.floor(Number(item?.quantity));
        if (!product || product.isActive === false || product.hideFromCatalog === true || !(product.wholesalePrice > 0)) {
          return res.status(400).json({ error: 'Um dos produtos não está mais disponível no atacado. Atualize a página.' });
        }
        if (!(quantity >= 1 && quantity <= MAX_ITEM_QTY)) {
          return res.status(400).json({ error: 'Quantidade inválida.' });
        }
        const unitPrice = product.wholesalePrice;
        orderItems.push({
          productId: product.id,
          productName: product.name.slice(0, 300),
          quantity,
          unitPrice,
          total: Math.round(unitPrice * quantity * 100) / 100,
          unit: product.unit?.abbreviation || 'UN',
          code: product.code ?? null,
          isWholesale: true,
        });
      }
      const total = Math.round(orderItems.reduce((s, i) => s + i.total, 0) * 100) / 100;

      const maxOrder = await prisma.presale.aggregate({ _max: { orderNumber: true } });
      const nextOrderNumber = (maxOrder._max.orderNumber || 0) + 1;

      const presale = await prisma.presale.create({
        data: {
          orderNumber: nextOrderNumber,
          status: 'pending',
          source: 'atacado',
          customerName: String(customerName).slice(0, 200),
          customerPhone: customerPhone ? String(customerPhone).slice(0, 50) : null,
          customerAddress: customerCompany ? String(customerCompany).slice(0, 200) : null,
          total,
          subtotal: total,
          items: { create: orderItems },
        },
        include: { items: true },
      });
      io.emit('data:changed', { model: 'presale' }); // notifica todos os clientes em tempo real
      res.json({ success: true, orderId: presale.id, orderNumber: presale.orderNumber });
    } catch (error) {
      console.error('[PUBLIC ORDER]', error);
      res.status(500).json({ error: 'Erro ao registrar pedido.' });
    }
  });

  // Pedido público do catálogo de VAREJO (/catalogo). Antes a página gravava
  // pelo sync do painel (/api/presale/sync, exige login) — pro cliente sem
  // sessão falhava calado e o pedido só existia na mensagem do WhatsApp.
  // Preço vem do CADASTRO (promoção ativa ou preço de varejo); a taxa de
  // entrega só é aceita se for uma das faixas configuradas, e depois do
  // horário de entrega (deliveryUntil) ela fica a combinar (0).
  app.post('/api/public/catalog-order', async (req, res) => {
    if (!allowCatalogOrder(req)) {
      return res.status(429).json({ error: 'Muitos pedidos em sequência. Aguarde alguns minutos.' });
    }
    try {
      const { customerName, customerPhone, customerAddress, deliveryMethod, deliveryFee, paymentMethod, items } = req.body || {};
      if (!customerName || !customerPhone || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Dados incompletos.' });
      }
      if (items.length > MAX_ORDER_ITEMS) {
        return res.status(400).json({ error: `Pedido com itens demais (máximo ${MAX_ORDER_ITEMS}).` });
      }

      const settings = await prisma.companySettings.findUnique({
        where: { id: 'company' },
        select: { catalogOnline: true, deliveryTiers: true, deliveryUntil: true, freeDeliveryMinOrder: true },
      });
      if (settings?.catalogOnline === false) {
        return res.status(403).json({ error: 'A loja não está recebendo pedidos no momento.' });
      }

      const productIds = [...new Set(items.map(i => i?.productId).filter(Boolean).map(String))];
      const products = productIds.length > 0
        ? await prisma.product.findMany({
            where: { id: { in: productIds } },
            select: {
              id: true, name: true, code: true, sellPrice: true, promoPrice: true, promoActive: true,
              isActive: true, hideFromCatalog: true, imageUrl: true, unit: { select: { abbreviation: true } },
            },
          })
        : [];
      const productsById = new Map(products.map(p => [p.id, p]));

      const orderItems = [];
      for (const item of items) {
        const product = productsById.get(String(item?.productId || ''));
        const quantity = Math.floor(Number(item?.quantity));
        const unitPrice = product
          ? (product.promoActive && product.promoPrice > 0 ? product.promoPrice : product.sellPrice)
          : 0;
        if (!product || product.isActive === false || product.hideFromCatalog === true || !(unitPrice > 0)) {
          return res.status(400).json({ error: 'Um dos produtos não está mais disponível. Atualize a página.' });
        }
        if (!(quantity >= 1 && quantity <= MAX_ITEM_QTY)) {
          return res.status(400).json({ error: 'Quantidade inválida.' });
        }
        orderItems.push({
          productId: product.id,
          productName: product.name.slice(0, 300),
          quantity,
          unitPrice,
          total: Math.round(unitPrice * quantity * 100) / 100,
          unit: product.unit?.abbreviation || 'UN',
          code: product.code ?? null,
          imageUrl: product.imageUrl && !product.imageUrl.startsWith('data:') ? product.imageUrl.slice(0, 1000) : null,
        });
      }
      const subtotal = Math.round(orderItems.reduce((s, i) => s + i.total, 0) * 100) / 100;


      let fee = 0;
      if (deliveryMethod === 'delivery' && !isAfterDeliveryCutoff(settings?.deliveryUntil)) {
        let tiers = [];
        try { tiers = (JSON.parse(settings?.deliveryTiers || '[]') || []).map(t => ({ maxKm: Number(t?.maxKm) || 0, fee: Math.round((Number(t?.fee) || 0) * 100) / 100 })); } catch {}
        const asked = Math.round((Number(deliveryFee) || 0) * 100) / 100;
        fee = tiers.some(t => t.fee === asked) ? asked : 0;
        // Entrega grátis só a partir do mínimo em produtos: abaixo dele a faixa
        // grátis paga a taxa da próxima faixa (mesma regra da tela — aqui
        // garante que não dá pra pedir grátis mandando 0 direto)
        const minFree = Number(settings?.freeDeliveryMinOrder) || 0;
        if (fee === 0 && minFree > 0 && subtotal + 0.004 < minFree) {
          const freeTier = tiers.filter(t => t.fee === 0).sort((a, b) => a.maxKm - b.maxKm)[0];
          const next = tiers.filter(t => t.fee > 0 && (!freeTier || t.maxKm > freeTier.maxKm)).sort((a, b) => a.maxKm - b.maxKm)[0];
          if (next) fee = next.fee;
        }
      }

      const maxOrder = await prisma.presale.aggregate({ _max: { orderNumber: true } });
      const nextOrderNumber = (maxOrder._max.orderNumber || 0) + 1;

      const presale = await prisma.presale.create({
        data: {
          orderNumber: nextOrderNumber,
          status: 'pending',
          source: 'catalog',
          stockReserved: false,
          customerName: String(customerName).slice(0, 200),
          customerPhone: String(customerPhone).slice(0, 50),
          customerAddress: customerAddress ? String(customerAddress).slice(0, 400) : null,
          paymentMethod: paymentMethod ? String(paymentMethod).slice(0, 50) : null,
          subtotal,
          deliveryFee: fee,
          total: Math.round((subtotal + fee) * 100) / 100,
          items: { create: orderItems },
        },
        include: { items: true },
      });
      io.emit('data:changed', { model: 'presale' }); // notifica todos os clientes em tempo real
      res.json({ success: true, orderId: presale.id, orderNumber: presale.orderNumber, total: presale.total });
    } catch (error) {
      console.error('[PUBLIC CATALOG ORDER]', error);
      res.status(500).json({ error: 'Erro ao registrar pedido.' });
    }
  });

  // Foto otimizada de um produto (WebP no tamanho pedido, cache em disco e de
  // 1 ano no navegador — a URL leva a versão da foto). Ver services/productImages.js.
  app.get('/api/public/product-image/:id', async (req, res) => {
    const id = String(req.params.id);
    const width = snapWidth(req.query.w);
    let product;
    try {
      product = await prisma.product.findUnique({ where: { id }, select: { id: true, imageUrl: true } });
    } catch {
      return res.status(500).end();
    }
    if (!product?.imageUrl) return res.status(404).end();
    try {
      const { buffer } = await getOptimizedProductImage({
        prisma, productId: product.id, imageUrl: product.imageUrl, width, uploadsDir, assertSafeUrl,
      });
      const versionMatches = req.query.v === productImageVersion(product.imageUrl);
      res.removeHeader('Surrogate-Control');
      res.removeHeader('Pragma');
      res.removeHeader('Expires');
      res.set('Cache-Control', versionMatches ? 'public, max-age=31536000, immutable' : 'public, max-age=300');
      res.type('image/webp').send(buffer);
    } catch (err) {
      // Não deu pra otimizar (site de origem fora, formato estranho): cai pra
      // foto original, se for um link externo — melhor lenta do que sumida.
      console.warn(`[PRODUCT IMAGE] ${id}: ${err.message}`);
      if (/^https?:\/\//i.test(product.imageUrl)) return res.redirect(302, product.imageUrl);
      res.status(404).end();
    }
  });

  app.get('/api/public/catalog', async (req, res) => {
    // Sem cache no navegador: produto editado aparece no próximo carregamento.
    // O cache que alivia o banco é o do servidor (getPublicCatalog), limpo a
    // cada edição; o payload é pequeno (só campos públicos, gzip).
    setPublicCache(res, 0, 0);
    res.set('Cache-Control', 'no-cache');
    try {
      res.json(await getPublicCatalog(prisma));
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // Busca pública por telefone — retorna só nome e endereço para pré-preencher checkout.
  // Exige o telefone COMPLETO (10-11 dígitos, comparado só pelos dígitos): antes
  // bastavam 8 dígitos em "contém", o que permitia varrer endereços de
  // clientes chutando números — e ainda não achava telefones salvos com
  // máscara "(85) 9…". Limitada por IP.
  app.get('/api/public/customer-lookup', async (req, res) => {
    if (!allowCustomerLookup(req)) return res.status(429).json(null);
    try {
      const phone = String(req.query.phone || '').replace(/\D/g, '');
      if (phone.length < 10 || phone.length > 11) return res.json(null);
      const rows = await prisma.$queryRawUnsafe(
        `SELECT "name", "address" FROM "Customer"
         WHERE regexp_replace(COALESCE("phone", ''), '\\D', '', 'g') IN ($1, $2)
         LIMIT 1`,
        phone, `55${phone}`
      );
      res.json(rows[0] || null);
    } catch {
      res.json(null);
    }
  });

}
