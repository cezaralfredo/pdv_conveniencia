// Tema do painel: claro, escuro ou automático (segue o Windows/celular).
// A escolha fica neste aparelho (localStorage). O tema é aplicado como
// data-theme="light|dark" no <html>; o CSS do painel (src/index.css, bloco
// "Tema Apple") troca as cores por variáveis. Catálogo, login e PDV não usam.

export type ThemePref = 'light' | 'dark' | 'system';
const KEY = 'gs-theme';

export const getThemePref = (): ThemePref => {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'system';
  } catch {
    return 'system';
  }
};

const systemDark = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;

export const resolveTheme = (pref: ThemePref = getThemePref()): 'light' | 'dark' =>
  pref === 'system' ? (systemDark() ? 'dark' : 'light') : pref;

export const applyTheme = (pref: ThemePref = getThemePref()) => {
  if (typeof document === 'undefined') return;
  const resolved = resolveTheme(pref);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
  window.dispatchEvent(new CustomEvent('themeChanged', { detail: { pref, resolved } }));
};

export const setThemePref = (pref: ThemePref) => {
  try { localStorage.setItem(KEY, pref); } catch { /* modo privado: vale só nesta aba */ }
  applyTheme(pref);
};

let started = false;
/** Chamado uma vez no início do app: aplica o tema e acompanha o sistema. */
export const initTheme = () => {
  if (started || typeof window === 'undefined') return;
  started = true;
  applyTheme();
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (getThemePref() === 'system') applyTheme('system');
  });
};
