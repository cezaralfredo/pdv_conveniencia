// Detecção de versão nova após deploy.
//
// O servidor expõe /api/version (hash do index.html do build atual). Quando o
// hash muda, o service worker é atualizado e a página recarrega — sem isso, o
// SW continuaria servindo o index.html antigo do precache até um F5 manual,
// que é exatamente o "deploy não atualiza na hora".

const CHECK_INTERVAL_MS = 3 * 60_000;

let _current: string | null = null;
let _updating = false;

const fetchVersion = async (): Promise<string | null> => {
  try {
    const res = await fetch('/api/version', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return data?.v || null;
  } catch {
    return null;
  }
};

// Atualiza o service worker e recarrega assim que ele assumir o controle
// (garante que o reload já sirva os assets novos, não o precache antigo).
// Fallback: se o SW não trocar em 15 s, recarrega mesmo assim.
export const applyUpdateAndReload = async (): Promise<void> => {
  if (_updating) return;
  _updating = true;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      navigator.serviceWorker.addEventListener(
        'controllerchange',
        () => window.location.reload(),
        { once: true }
      );
      await reg.update();
      setTimeout(() => window.location.reload(), 15_000);
      return;
    }
  } catch { /* sem service worker — segue para reload direto */ }
  window.location.reload();
};

// Inicia a vigilância de versão. Retorna função de cleanup.
// - canReload: quando definido, o reload automático só acontece se retornar
//   true (ex.: carrinho vazio); enquanto for false, tenta de novo a cada ciclo.
// - onUpdate: alternativa ao reload automático — chamado UMA vez quando há
//   versão nova (ex.: toast com botão "Atualizar" no PDV).
export const startUpdateWatcher = (opts: {
  canReload?: () => boolean;
  onUpdate?: () => void;
} = {}): (() => void) => {
  let notified = false;

  const check = async () => {
    // Aba em segundo plano não gasta rede; a checagem roda ao voltar ao foco
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible' && _current !== null) return;
    const v = await fetchVersion();
    if (!v) return;
    if (_current === null) {
      _current = v;
      return;
    }
    if (v === _current) return;
    if (opts.onUpdate) {
      if (!notified) {
        notified = true;
        opts.onUpdate();
      }
      return;
    }
    if (!opts.canReload || opts.canReload()) void applyUpdateAndReload();
    // canReload() === false: mantém o mismatch e re-tenta no próximo ciclo
  };

  void check();
  const interval = setInterval(() => void check(), CHECK_INTERVAL_MS);
  const onVisible = () => {
    if (document.visibilityState === 'visible') void check();
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    clearInterval(interval);
    document.removeEventListener('visibilitychange', onVisible);
  };
};
