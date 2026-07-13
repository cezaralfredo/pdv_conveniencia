import { getSyncCache, setSyncCache } from '../middleware/cache.js';

// Catálogo público — payload compartilhado por /catalogo e /atacado.
// A logoUrl (base64 ~2 MB) NUNCA entra neste payload: é servida por /api/company/logo,
// que tem cache próprio no browser e no Cloudflare.

const CATALOG_CACHE_KEY = 'public_catalog';
const CATALOG_TTL_MS = 300_000; // 5 min — purgeCatalog() invalida antes quando produto/config muda

// Single-flight: várias requisições simultâneas com cache frio compartilham a mesma build,
// em vez de disparar N queries idênticas no banco.
let _building = null;

export async function buildPublicCatalogPayload(prisma) {
  const [products, settings] = await Promise.all([
    prisma.product.findMany({
      where: { isActive: { not: false } },
      include: { category: { select: { name: true } }, unit: { select: { abbreviation: true } } },
      orderBy: { name: 'asc' },
    }),
    prisma.companySettings.findUnique({
      where: { id: 'company' },
      select: {
        name: true, subtitle: true, phone: true, address: true,
        businessHours: true, acceptedPayments: true, businessDescription: true,
        deliveryEnabled: true, deliveryTiers: true,
        storeLatitude: true, storeLongitude: true,
        catalogOnline: true,
        debitoFeeType: true, debitoFeeValue: true,
        creditoFeeType: true, creditoFeeValue: true,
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
  return { products: formattedProducts, settings: settings || {} };
}

export async function getPublicCatalog(prisma) {
  const cached = getSyncCache(CATALOG_CACHE_KEY);
  if (cached) return cached;
  if (!_building) {
    _building = buildPublicCatalogPayload(prisma)
      .then(payload => {
        setSyncCache(CATALOG_CACHE_KEY, payload, CATALOG_TTL_MS);
        return payload;
      })
      .finally(() => { _building = null; });
  }
  return _building;
}

// Aquecimento no boot — primeiro visitante após restart não paga a build
export async function warmPublicCatalog(prisma) {
  try {
    const payload = await getPublicCatalog(prisma);
    console.log(`✅ Catálogo público aquecido: ${payload.products.length} produtos`);
  } catch (e) {
    console.warn('⚠️ Falha ao aquecer catálogo público (não crítico):', e.message);
  }
}
