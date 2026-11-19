import { CUSTOMER_SYNC_SELECT, SYNC_FAST_CACHE_TTL_MS } from '../utils/constants.js';
import { DEFAULT_ROLES } from '../../shared/roles.js';
import { hashPassword } from '../utils/crypto.js';
import { setSyncCache } from '../middleware/cache.js';

export async function seedDefaultData(prisma) {
  try {
    for (const role of DEFAULT_ROLES) {
      await prisma.role.upsert({ where: { id: role.id }, update: {}, create: role });
    }
    const userCount = await prisma.user.count();
    if (userCount === 0) {
      await prisma.user.create({
        data: { id: 'admin_default', name: 'Administrador', username: 'admin',
                password: hashPassword('admin123'), active: true, roleId: 'admin' },
      });
      console.log('✅ Usuário admin padrão criado. Login: admin / Senha: admin123');
      console.log('⚠️  Altere a senha após o primeiro acesso!');
    }
  } catch (e) { console.warn('⚠️ Seed:', e.message); }
}

export async function warmSyncCache(prisma) {
  try {
    const [products, category, unit, customer, companySettings, user, role] = await Promise.all([
      prisma.product.findMany({ include: { category: { select: { name: true } }, unit: { select: { abbreviation: true } } }, orderBy: { name: 'asc' } }),
      prisma.category.findMany(),
      prisma.unit.findMany(),
      prisma.customer.findMany({ select: CUSTOMER_SYNC_SELECT }),
      // omit logoUrl: sem isso, todo terminal baixava ~2 MB no sync/fast nos primeiros
      // 5 minutos após restart (o cache aquecido incluía a logo completa)
      prisma.companySettings.findUnique({ where: { id: 'company' }, omit: { logoUrl: true, managerPassword: true } }),
      prisma.user.findMany({ select: { id: true, name: true, username: true, active: true, roleId: true } }),
      prisma.role.findMany(),
    ]);
    const formattedProducts = products.map(p => {
      const { imageUrl, ...productWithoutImage } = p;
      return {
        ...productWithoutImage,
        // URLs curtas vão no cache aquecido; base64 legado fica fora do payload
        imageUrl: imageUrl && !imageUrl.startsWith('data:') ? imageUrl : undefined,
        category: p.category?.name || '',
        unit: p.unit?.abbreviation || '',
        purchaseHistory: [],
        promoPrice: p.promoPrice || 0,
        promoActive: !!p.promoActive,
        superPromo: !!p.superPromo,
      };
    });
    const payload = {
      products: formattedProducts, category, unit, customer,
      companySettings: companySettings ? [companySettings] : [],
      user, role,
    };
    setSyncCache('fast_shared', payload, SYNC_FAST_CACHE_TTL_MS);
    console.log(`✅ Cache aquecido: ${products.length} produtos, ${user.length} usuários prontos para todos os operadores`);
  } catch (e) { console.warn('⚠️ Falha ao aquecer cache (não crítico):', e.message); }
}
