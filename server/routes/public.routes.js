export function registerPublicRoutes(app, { prisma, io, getSyncCache, setSyncCache }) {

  // Endpoint público — retorna apenas nome e logo para a tela de login (sem autenticação)
  app.get('/api/public/company', async (req, res) => {
    try {
      const settings = await prisma.companySettings.findUnique({
        where: { id: 'company' },
        select: { name: true, logoUrl: true, subtitle: true }
      });
      res.json(settings || { name: 'MR Bebidas', logoUrl: null, subtitle: 'Sistema de Gestão e PDV' });
    } catch {
      res.json({ name: 'MR Bebidas', logoUrl: null, subtitle: 'Sistema de Gestão e PDV' });
    }
  });

  // Pedido público do catálogo atacado — sem autenticação, clientes submetem direto
  app.post('/api/public/order', async (req, res) => {
    try {
      const { customerName, customerPhone, customerCompany, items, total } = req.body;
      if (!customerName || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Dados incompletos.' });
      }
      const presale = await prisma.presale.create({
        data: {
          status: 'pending',
          source: 'atacado',
          customerName: String(customerName).slice(0, 200),
          customerPhone: customerPhone ? String(customerPhone).slice(0, 50) : null,
          customerAddress: customerCompany ? String(customerCompany).slice(0, 200) : null,
          total: Number(total) || 0,
          subtotal: Number(total) || 0,
          items: {
            create: items.map(item => ({
              productId: item.productId || null,
              productName: String(item.name || item.productName || '').slice(0, 300),
              quantity: Number(item.quantity) || 1,
              unitPrice: Number(item.price) || 0,
              total: (Number(item.quantity) || 1) * (Number(item.price) || 0),
              unit: item.unit || 'UN',
              code: item.code ? Number(item.code) : null,
              isWholesale: true,
            })),
          },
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
    const cached = getSyncCache('public_catalog');
    if (cached) return res.json(cached);

    try {
      const [products, settings] = await Promise.all([
        prisma.product.findMany({
          where: { isActive: { not: false } },
          include: { category: { select: { name: true } }, unit: { select: { abbreviation: true } } },
          orderBy: { name: 'asc' },
        }),
        prisma.companySettings.findUnique({
          where: { id: 'company' },
          select: {
            name: true, subtitle: true, logoUrl: true, phone: true, address: true,
            businessHours: true, acceptedPayments: true, businessDescription: true,
            deliveryEnabled: true, deliveryTiers: true,
            storeLatitude: true, storeLongitude: true,
            catalogOnline: true,
          },
        }),
      ]);
      const formattedProducts = products.map(p => ({
        ...p,
        category: p.category?.name || '',
        unit: p.unit?.abbreviation || '',
        promoPrice: p.promoPrice || 0,
        promoActive: !!p.promoActive,
        superPromo: !!p.superPromo,
      }));
      const payload = { products: formattedProducts, settings: settings || {} };
      setSyncCache('public_catalog', payload, 60_000);
      res.json(payload);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // Busca pública por telefone — retorna só nome e endereço para pré-preencher checkout
  app.get('/api/public/customer-lookup', async (req, res) => {
    try {
      const phone = (req.query.phone || '').replace(/\D/g, '');
      if (phone.length < 8) return res.json(null);
      const customer = await prisma.customer.findFirst({
        where: { phone: { contains: phone } },
        select: { name: true, address: true },
      });
      res.json(customer || null);
    } catch {
      res.json(null);
    }
  });

}
