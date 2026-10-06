// Oferta com data: o produto guarda promoStart/promoEnd ("AAAA-MM-DD", hora
// da loja) e aparece na etiqueta como "Oferta válida de … a …". O próprio
// cadastro (promoActive) é ligado/desligado pelas datas — vale para catálogo,
// PDV e etiquetas de uma vez, sem cada tela recalcular:
//   - salvar com início no FUTURO grava a oferta desligada (agendada);
//   - no dia do início ela liga sozinha;
//   - depois da data final ela desliga sozinha.
// Desligar a oferta à mão no cadastro limpa as datas (senão ela religaria).
// Roda na subida do servidor e a cada 10 min (a virada do dia cai em até 10 min).
import { invalidateSyncCache } from '../middleware/cache.js';
import { purgeCatalog } from '../utils/cloudflare.js';

const PROMO_CHECK_INTERVAL_MS = 10 * 60_000;

// Data de hoje na loja (o servidor roda em UTC)
export const storeToday = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

// "AAAA-MM-DD" válido ou null (vazio/lixo apaga a data)
export const normalizePromoDate = (value) => {
  const s = String(value ?? '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};

// Ao salvar (só quando o payload trouxe as datas):
//  - oferta ligada fora do período fica desligada (início no futuro =
//    agendada; fim no passado = vencida);
//  - oferta desligada À MÃO (início já chegou) perde as datas — senão o
//    job abaixo religaria na próxima rodada. Agendada (início no futuro)
//    mantém as datas.
export const applyPromoSchedule = (data, today = storeToday()) => {
  if (!('promoStart' in data) && !('promoEnd' in data)) return data;
  const { promoStart, promoEnd } = data;
  if (data.promoActive) {
    if ((promoStart && promoStart > today) || (promoEnd && promoEnd < today)) return { ...data, promoActive: false };
    return data;
  }
  if (!promoStart || promoStart <= today) return { ...data, promoStart: null, promoEnd: null };
  return data;
};

export async function expirePromotions({ prisma, io, now = new Date() }) {
  const today = storeToday(now);
  // Datas no formato AAAA-MM-DD comparam certo como texto
  const expired = await prisma.product.updateMany({
    where: { promoActive: true, promoEnd: { not: null, lt: today } },
    data: { promoActive: false },
  });
  const started = await prisma.product.updateMany({
    where: {
      promoActive: false,
      promoPrice: { gt: 0 },
      promoStart: { not: null, lte: today },
      OR: [{ promoEnd: null }, { promoEnd: { gte: today } }],
    },
    data: { promoActive: true },
  });
  if (expired.count > 0 || started.count > 0) {
    invalidateSyncCache();
    purgeCatalog();
    io?.emit('data:changed', { model: 'products' });
    console.log(`🏷️ Ofertas por data (${today}): ${started.count} ligada(s), ${expired.count} vencida(s) desligada(s).`);
  }
  return { expired: expired.count, started: started.count };
}

export function startPromoExpiryJob({ prisma, io }) {
  const run = () => expirePromotions({ prisma, io })
    .catch(err => console.warn('⚠️ Desligar ofertas vencidas (não crítico):', err.message));
  run();
  setInterval(run, PROMO_CHECK_INTERVAL_MS).unref();
}
