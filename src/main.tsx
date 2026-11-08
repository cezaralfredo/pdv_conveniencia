import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initTheme } from './lib/theme';

initTheme();

declare const __APP_BUILD_ID__: string;

// Detecta troca de build e descarta cache local de dados para evitar estado travado.
// Usa sessionStorage apenas para metadado transitório do build, sem depender de localStorage.
const BUILD_VERSION_KEY = 'app_build_version';
const DATA_CACHE_KEYS   = ['_gc_products', '_gc_customers'];

function bustStaleLocalCache(): boolean {
  const stored  = sessionStorage.getItem(BUILD_VERSION_KEY);
  const current = __APP_BUILD_ID__;

  if (stored !== null && stored !== current) {
    DATA_CACHE_KEYS.forEach(k => {
      sessionStorage.removeItem(k);
    });
    sessionStorage.setItem(BUILD_VERSION_KEY, current);
    window.location.reload();
    return true;
  }

  if (stored !== current) {
    sessionStorage.setItem(BUILD_VERSION_KEY, current);
  }
  return false;
}

if (!bustStaleLocalCache()) {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
