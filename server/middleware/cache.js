import { SYNC_CACHE_TTL_MS } from '../utils/constants.js';

// Singleton Map — uma única instância por processo.
// Nunca recriar este Map fora deste módulo.
const syncAllCache = new Map(); // key: cacheKey, value: { data, expiresAt }

export function getSyncCache(key) {
  const entry = syncAllCache.get(key);
  if (entry && Date.now() < entry.expiresAt) return entry.data;
  syncAllCache.delete(key);
  return null;
}

export function setSyncCache(key, data, ttl = SYNC_CACHE_TTL_MS) {
  syncAllCache.set(key, { data, expiresAt: Date.now() + ttl });
}

// Invalida apenas o cache compartilhado (produtos, clientes, configs).
// Caches por usuário (op_${userId}) são independentes e não precisam ser limpos.
export function invalidateSyncCache() {
  syncAllCache.delete('fast_shared');
}

export function deleteSyncCache(key) {
  syncAllCache.delete(key);
}
