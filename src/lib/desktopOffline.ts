// Ponte com o modo offline do app desktop (electron/offline.cjs + preload.cjs).
// No navegador (sem window.electronAPI) tudo aqui é inerte: isDesktopOffline()
// devolve false e o sistema funciona exatamente como antes.

type DesktopOfflineAPI = {
  isDesktopApp?: boolean;
  offlineStoreGet?: (key: string) => Promise<string | null>;
  offlineStoreSet?: (key: string, value: string | null) => Promise<boolean>;
  getConnectivity?: () => Promise<{ online: boolean; hasCopy: boolean }>;
  requestProbe?: () => void;
  cacheImages?: (items: { id: string; url: string }[]) => void;
  onConnectivity?: (cb: (status: { online: boolean }) => void) => () => void;
};

const api = (): DesktopOfflineAPI | undefined => {
  try { return (window as any).electronAPI as DesktopOfflineAPI | undefined; } catch { return undefined; }
};

/** Modo offline disponível: app desktop v1.1+ aberto pelo site (não o file:// antigo). */
export const isDesktopOffline = (): boolean => {
  const a = api();
  return !!a?.isDesktopApp && typeof a.offlineStoreGet === 'function'
    && typeof window !== 'undefined' && window.location.protocol !== 'file:';
};

export async function offlineGet<T>(key: string): Promise<T | null> {
  if (!isDesktopOffline()) return null;
  try {
    const raw = await api()!.offlineStoreGet!(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function offlineSet(key: string, value: unknown): Promise<boolean> {
  if (!isDesktopOffline()) return false;
  try {
    return !!(await api()!.offlineStoreSet!(key, value == null ? null : JSON.stringify(value)));
  } catch (err) {
    console.error('[offline] falha ao gravar no disco:', key, err);
    return false;
  }
}

/** Falha de rede (sem resposta do servidor) — diferente de erro HTTP (4xx/5xx). */
export const isNetworkError = (err: unknown): boolean =>
  !!err && ((err as any).name === 'TypeError' || (err as any).name === 'AbortError'
    || (err instanceof DOMException && err.name === 'AbortError'));

// ─── estado da conexão ───────────────────────────────────────────────────────
let online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
const listeners = new Set<(online: boolean) => void>();

export const isOnline = () => online;

export const setOnlineState = (value: boolean) => {
  if (online === value) return;
  online = value;
  listeners.forEach(l => { try { l(value); } catch {} });
};

export const onConnectivityChange = (cb: (online: boolean) => void) => {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
};

/** Pede ao app pra testar a conexão agora (ex.: uma venda acabou de falhar). */
export const requestConnectivityProbe = () => {
  try { api()?.requestProbe?.(); } catch {}
};

/** Pede ao app pra guardar no disco as fotos dos produtos (só baixa as novas). */
export const cacheProductImages = (items: { id: string; url: string }[]) => {
  if (!isDesktopOffline()) return;
  try { api()?.cacheImages?.(items.filter(i => i.id && i.url)); } catch {}
};

let initialized = false;
export const initDesktopConnectivity = async () => {
  if (initialized || !isDesktopOffline()) return;
  initialized = true;
  try {
    const status = await api()!.getConnectivity?.();
    if (status) setOnlineState(status.online);
  } catch {}
  api()!.onConnectivity?.(status => setOnlineState(!!status.online));
  window.addEventListener('offline', () => { setOnlineState(false); requestConnectivityProbe(); });
  window.addEventListener('online', () => requestConnectivityProbe());
};
