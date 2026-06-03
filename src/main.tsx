import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

declare const __APP_BUILD_ID__: string;

// Detecta troca de build e descarta cache local de dados para evitar estado travado.
// Preserva sessão (geladao_session_id / geladao_user) — o usuário não é deslogado.
// Só executa reload se houver uma versão anterior diferente gravada; primeira carga passa direto.
const BUILD_VERSION_KEY = 'app_build_version';
const DATA_CACHE_KEYS   = ['_gc_products', '_gc_customers'];

function bustStaleLocalCache(): boolean {
  const stored  = localStorage.getItem(BUILD_VERSION_KEY);
  const current = __APP_BUILD_ID__;

  if (stored !== null && stored !== current) {
    DATA_CACHE_KEYS.forEach(k => {
      localStorage.removeItem(k);
      sessionStorage.removeItem(k);
    });
    localStorage.setItem(BUILD_VERSION_KEY, current);
    window.location.reload();
    return true;
  }

  localStorage.setItem(BUILD_VERSION_KEY, current);
  return false;
}

if (!bustStaleLocalCache()) {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
