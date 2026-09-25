import { getPublicCatalog } from '../services/publicCatalog.js';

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

const MAX_ORDER_ITEMS = 100;
const MAX_ITEM_QTY = 10_000;

export function registerPublicRoutes(app, { prisma, io, getSyncCache, setSyncCache }) {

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
            select: { id: true, name: true, code: true, wholesalePrice: true, isActive: true, unit: { select: { abbreviation: true } } },
          })
        : [];
      const productsById = new Map(products.map(p => [p.id, p]));

      const orderItems = [];
      for (const item of items) {
        const product = productsById.get(String(item?.productId || ''));
        const quantity = Math.floor(Number(item?.quantity));
        if (!product || product.isActive === false || !(product.wholesalePrice > 0)) {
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

      const presale = await prisma.presale.create({
        data: {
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
      res.json({ success: true, orderId: presale.id });
    } catch (error) {
      console.error('[PUBLIC ORDER]', error);
      res.status(500).json({ error: 'Erro ao registrar pedido.' });
    }
  });

  app.get('/api/public/catalog', async (req, res) => {
    setPublicCache(res, 60);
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
