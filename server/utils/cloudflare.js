import { deleteSyncCache } from '../middleware/cache.js';
import { clearLogoCache } from '../routes/sync.routes.js';

/**
 * Apaga o cache do catálogo público e da logo:
 *  1. Cache em memória do Node.js (imediato)
 *  2. Cache do Cloudflare via API (fire-and-forget, não bloqueia a resposta)
 *
 * Requer no .env:
 *   CLOUDFLARE_ZONE_ID   — ID da zona (aba Overview do domínio no Cloudflare)
 *   CLOUDFLARE_API_TOKEN — token com permissão "Cache Purge"
 *   APP_URL              — URL pública da app, ex: https://mrbebidas.rsetbrasil.com.br
 */
export function purgeCatalog() {
  deleteSyncCache('public_catalog');
  clearLogoCache();

  const zoneId = process.env.CLOUDFLARE_ZONE_ID;
  const token  = process.env.CLOUDFLARE_API_TOKEN;
  const appUrl = process.env.APP_URL;
  if (!zoneId || !token || !appUrl) return;

  fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ files: [
      `${appUrl}/api/public/catalog`,
      `${appUrl}/api/public/company`,
      `${appUrl}/api/company/logo`,
    ]}),
  }).catch(err => console.warn('[CF Purge]', err.message));
}
