// Ponte com o plugin nativo PixListener (app Android, versão 1.0.5+): lê as
// notificações de Pix do app do Itaú no celular da loja e manda pro sistema.
import { Capacitor, registerPlugin } from '@capacitor/core';

export interface PixListenerStatus {
  permissionGranted: boolean;
  configured: boolean;
  pending: number;
  lastCaptured: string;
}

interface PixListenerPlugin {
  status(): Promise<PixListenerStatus>;
  openPermissionSettings(): Promise<void>;
  configure(options: { apiBase: string; token: string }): Promise<void>;
  disable(): Promise<void>;
  flush(): Promise<void>;
}

const PixListener = registerPlugin<PixListenerPlugin>('PixListener');

export const isPixListenerAvailable = () =>
  Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('PixListener');

export const pixListener = PixListener;
