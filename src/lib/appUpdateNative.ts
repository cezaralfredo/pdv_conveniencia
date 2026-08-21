// Auto-update do APK Android — só roda dentro do app nativo (Capacitor),
// nunca no navegador/catálogo público/Electron. Diferente de appUpdate.ts
// (que detecta mudança no site em si), aqui a "versão" é a do próprio APK:
// mudanças raras que ficam gravadas na casca nativa (ex.: a URL fixa que o
// app carrega) e por isso não se atualizam sozinhas como o resto do site.
//
// Servidor expõe /api/app-version (releases/android-version.json, editado à
// mão a cada novo APK) com { versionCode, versionName, apkUrl }. O plugin
// nativo ApkUpdaterPlugin.java baixa o APK e abre a instalação sozinho —
// falta só o toque final de confirmação, que é do próprio Android.

import { Capacitor, registerPlugin } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';

interface ApkUpdaterPlugin {
  downloadAndInstall(options: { url: string }): Promise<void>;
}

const ApkUpdater = registerPlugin<ApkUpdaterPlugin>('ApkUpdater');

const fetchAppVersion = async (): Promise<{ versionCode: number; apkUrl: string } | null> => {
  try {
    const res = await fetch('/api/app-version', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data?.versionCode || !data?.apkUrl) return null;
    return { versionCode: data.versionCode, apkUrl: data.apkUrl };
  } catch {
    return null;
  }
};

export const downloadAndInstallUpdate = (apkUrl: string): Promise<void> =>
  ApkUpdater.downloadAndInstall({ url: apkUrl });

// Verifica ao abrir e a cada vez que o app volta ao primeiro plano.
// onUpdate é chamado com a URL do APK assim que detectar versão mais nova.
export const startNativeUpdateWatcher = (onUpdate: (apkUrl: string) => void): (() => void) => {
  if (!Capacitor.isNativePlatform()) return () => {};

  let notified = false;

  const check = async () => {
    if (notified) return;
    const [info, installed] = await Promise.all([
      fetchAppVersion(),
      CapacitorApp.getInfo().catch(() => null),
    ]);
    if (!info || !installed) return;
    const installedCode = parseInt(installed.build, 10) || 0;
    if (info.versionCode > installedCode) {
      notified = true;
      onUpdate(info.apkUrl);
    }
  };

  void check();
  const listenerPromise = CapacitorApp.addListener('resume', () => void check());
  return () => { void listenerPromise.then(l => l.remove()); };
};
