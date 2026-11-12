import { getSyncCache, setSyncCache, deleteSyncCache } from '../middleware/cache.js';
import { getKitComponentsMap } from './kits.js';
import { publicProductImageUrl } from './productImages.js';

// Catálogo público — payload compartilhado por /catalogo e /atacado.
// A logoUrl (base64 ~2 MB) NUNCA entra neste payload: é servida por /api/company/logo,
// que tem cache próprio no browser e no Cloudflare.

const CATALOG_CACHE_KEY = 'public_catalog';
const CATALOG_TTL_MS = 300_000; // 5 min — purgeCatalog() invalida antes quando produto/config muda

// Single-flight: várias requisições simultâneas com cache frio compartilham a mesma build,
// em vez de disparar N queries idênticas no banco.
let _building = null;
// Sobe a cada edição de produto/configuração. Uma montagem que começou ANTES
// da edição não entra no cache (senão gravava por 5 min o catálogo antigo
// logo depois da limpeza) — e quem pedir depois da edição não reaproveita ela.
let _generation = 0;

export function invalidatePublicCatalog() {
  _generation++;
  _building = null;
  deleteSyncCache(CATALOG_CACHE_KEY);
}

export async function buildPublicCatalogPayload(prisma) {
  const [products, settings, categoryRows] = await Promise.all([
    prisma.product.findMany({
      // Desativados e marcados "ocultar do catálogo" ficam de fora
      where: { isActive: { not: false }, hideFromCatalog: { not: true } },
      include: { category: { select: { name: true } }, unit: { select: { abbreviation: true } } },
      orderBy: { name: 'asc' },
    }),
    prisma.companySettings.findUnique({
      where: { id: 'company' },
      select: {
        name: true, subtitle: true, phone: true, address: true,
        businessHours: true, acceptedPayments: true, businessDescription: true,
        deliveryEnabled: true, deliveryTiers: true, deliveryUntil: true,
        storeLatitude: true, storeLongitude: true,
        catalogOnline: true, freeDeliveryMinOrder: true,
        debitoFeeType: true, debitoFeeValue: true,
        creditoFeeType: true, creditoFeeValue: true,
      },
    }),
    prisma.category.findMany({ select: { name: true, sortOrder: true } }),
  ]);
  // Ordem dos blocos do catálogo, escolhida em Produtos → Categorias
  // (arrastando). Sem ordem definida: depois das ordenadas, alfabética.
  const categoryOrder = categoryRows
    .slice()
    .sort((a, b) => {
      const ra = a.sortOrder ?? Number.MAX_SAFE_INTEGER;
      const rb = b.sortOrder ?? Number.MAX_SAFE_INTEGER;
      return ra !== rb ? ra - rb : a.name.localeCompare(b.name, 'pt-BR');
    })
    .map(c => c.name);
  // Componentes dos kits: o estoque de um kit é o dos componentes (o kit em
  // si não tem estoque próprio) — sem isso o catálogo mostrava kit esgotado
  // ou com estoque errado.
  const kitComponentsMap = await getKitComponentsMap(prisma, products.filter(p => p.isKit).map(p => p.id));

  // SÓ o que os catálogos (/catalogo e /atacado) exibem. Antes ia o registro
  // inteiro — preço de custo, comissão do iFood, código de barras, estoque
  // mínimo… — para qualquer visitante. A foto vem pela rota otimizada
  // (/api/public/product-image), nunca a URL original.
  const formattedProducts = products.map(p => ({
    id: p.id,
    code: p.code,
    name: p.name,
    description: p.description,
    category: p.category?.name || '',
    unit: p.unit?.abbreviation || '',
    sellPrice: p.sellPrice,
    promoPrice: p.promoPrice || 0,
    promoActive: !!p.promoActive,
    superPromo: !!p.superPromo,
    wholesalePrice: p.wholesalePrice,
    wholesaleMinQty: p.wholesaleMinQty,
    wholesaleBoxPrice: p.wholesaleBoxPrice,
    boxPrice: p.boxPrice,
    boxQuantity: p.boxQuantity,
    boxType: p.boxType,
    packagesConfig: p.packagesConfig,
    stock: p.stock,
    isActive: p.isActive !== false,
    isKit: !!p.isKit,
    kitItems: p.isKit ? (kitComponentsMap.get(p.id) || []) : undefined,
    beerType: p.beerType || null,
    imageUrl: publicProductImageUrl(p),
  }));
  return { products: formattedProducts, settings: settings || {}, categoryOrder };
}

export async function getPublicCatalog(prisma) {
  const cached = getSyncCache(CATALOG_CACHE_KEY);
  if (cached) return cached;
  if (!_building) {
    const generation = _generation;
    const building = buildPublicCatalogPayload(prisma)
      .then(payload => {
        if (generation === _generation) setSyncCache(CATALOG_CACHE_KEY, payload, CATALOG_TTL_MS);
        return payload;
      })
      .finally(() => { if (_building === building) _building = null; });
    _building = building;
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
