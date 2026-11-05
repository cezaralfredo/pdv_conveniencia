/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState, Suspense } from 'react';
import { BrowserRouter, HashRouter, Routes, Route, Navigate } from 'react-router-dom';

// HashRouter só quando o app desktop carrega a cópia embutida (file://, instaladores
// antigos até v1.0.4). A partir da v1.1 o app abre o site direto (https) e usa as
// mesmas rotas /painel/... do navegador.
const isElectronFile = typeof window !== 'undefined' && !!(window as any).electronAPI && window.location.protocol === 'file:';
const Router = isElectronFile ? HashRouter : BrowserRouter;
import { Toaster, toast } from 'sonner';
import Layout from './components/Layout';
import Login from './pages/Login';
import { ErrorBoundary } from './components/ErrorBoundary';
import OfflineStatus from './components/OfflineStatus';
import { initializeDataPolling, stopDataPolling, hasPermission, isDataReady, Permission, getCurrentUser, clearSession, fetchCompanyLogo, restoreSessionFromServer, isAuthResolved, initializeIframeMode } from '@/store/data';
import { startUpdateWatcher, applyUpdateAndReload } from '@/lib/appUpdate';
import { startNativeUpdateWatcher, downloadAndInstallUpdate } from '@/lib/appUpdateNative';

// React.lazy com auto-recuperação: se o chunk da tela sumiu do servidor
// (deploy novo no meio da sessão), recarrega a página uma única vez para
// pegar o index.html novo — em vez de travar num spinner infinito.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lazyPage = (importer: () => Promise<any>) =>
  React.lazy(() =>
    importer().catch(() => {
      const key = 'chunk_reload_at';
      const last = Number(sessionStorage.getItem(key) || 0);
      if (Date.now() - last > 30_000) {
        sessionStorage.setItem(key, String(Date.now()));
        window.location.reload();
      }
      // Mantém o Suspense até o reload acontecer (evita crash do ErrorBoundary)
      return new Promise<never>(() => {});
    })
  );

const Dashboard = lazyPage(() => import('./pages/Dashboard'));
const Products = lazyPage(() => import('./pages/Products'));
const PriceLabels = lazyPage(() => import('./pages/PriceLabels'));
const POS = lazyPage(() => import('./pages/POS'));
const POS2 = lazyPage(() => import('./pages/POS2'));
const Customers = lazyPage(() => import('./pages/Customers'));
const Cashier = lazyPage(() => import('./pages/Cashier'));
const Reports = lazyPage(() => import('./pages/Reports'));
const InternalConsumption = lazyPage(() => import('./pages/InternalConsumption'));
const Settings = lazyPage(() => import('./pages/Settings'));
const Sales = lazyPage(() => import('./pages/Sales'));
const ManagerAuthLogs = lazyPage(() => import('./pages/ManagerAuthLogs'));
const CardFees = lazyPage(() => import('./pages/CardFees'));
const Orders = lazyPage(() => import('./pages/Orders'));
const Catalog = lazyPage(() => import('./pages/Catalog'));
const CatalogPreview = lazyPage(() => import('./pages/CatalogPreview'));
const CatalogAtacado = lazyPage(() => import('./pages/CatalogAtacado'));
const Stock = lazyPage(() => import('./pages/Stock'));
const ProductForm = lazyPage(() => import('./pages/ProductForm'));
const GoodsReceipt = lazyPage(() => import('./pages/GoodsReceipt'));
const StockLedger = lazyPage(() => import('./pages/StockLedger'));
const Payables = lazyPage(() => import('./pages/Payables'));
const EmployeeAdvances = lazyPage(() => import('./pages/EmployeeAdvances'));
const Receivables = lazyPage(() => import('./pages/Receivables'));
const CashFlowForecast = lazyPage(() => import('./pages/CashFlowForecast'));
const PurchaseOrder = lazyPage(() => import('./pages/PurchaseOrder'));
const PixReceipts = lazyPage(() => import('./pages/PixReceipts'));

const PageLoader = () => (
  <div className="flex items-center justify-center h-64">
    <div className="w-8 h-8 border-4 border-mr-red border-t-transparent rounded-full animate-spin" />
  </div>
);

// Auth check — waits for initial data load before applying permission checks
const PrivateRoute = ({ children, permission }: { children: React.ReactNode, permission?: Permission }) => {
  const [ready, setReady] = useState(isDataReady());
  const [authResolved, setAuthResolved] = useState(isAuthResolved());

  useEffect(() => {
    if (ready) return;
    const onReady = () => setReady(true);
    window.addEventListener('dataReady', onReady);
    return () => window.removeEventListener('dataReady', onReady);
  }, [ready]);

  useEffect(() => {
    if (authResolved) return;
    const onResolved = () => setAuthResolved(true);
    window.addEventListener('authResolved', onResolved);
    return () => window.removeEventListener('authResolved', onResolved);
  }, [authResolved]);

  const user = getCurrentUser();

  if (!authResolved) return <PageLoader />;
  if (!user) {
    if (typeof window !== 'undefined' && window !== window.parent) {
      window.parent.postMessage({ type: 'session:expired' }, window.location.origin);
      return <PageLoader />;
    }
    return <Navigate to="/login" />;
  }
  if (!user.active) {
    clearSession();
    return <Navigate to="/login" />;
  }

  // Show loading spinner while roles/permissions are still being fetched
  if (!ready) return <PageLoader />;

  if (permission && !hasPermission(permission)) {
    if (permission === 'dashboard') {
      if (hasPermission('pdv')) return <Navigate to="/painel/pdv" />;
      if (hasPermission('pedidos')) return <Navigate to="/painel/pedidos" />;
    }
    return <Navigate to="/login" />;
  }

  return <>{children}</>;
};

// Raiz do site ("/"): visitante sem login vê o catálogo público direto;
// quem já está logado é mandado pro painel interno em "/painel".
const RootGate = () => {
  const [authResolved, setAuthResolved] = useState(isAuthResolved());

  useEffect(() => {
    if (authResolved) return;
    const onResolved = () => setAuthResolved(true);
    window.addEventListener('authResolved', onResolved);
    return () => window.removeEventListener('authResolved', onResolved);
  }, [authResolved]);

  if (!authResolved) return <PageLoader />;

  if (getCurrentUser()) {
    return <Navigate to="/painel" replace />;
  }

  return <Suspense fallback={<PageLoader />}><Catalog /></Suspense>;
};

export default function App() {
  useEffect(() => {
    let cancelled = false;
    const isInIframe = typeof window !== 'undefined' && window !== window.parent;
    void restoreSessionFromServer()
      .finally(() => {
        if (cancelled) return;
        if (isInIframe) {
          const productId = window.location.pathname.split('/').pop() ?? '';
          void initializeIframeMode(productId);
        } else {
          void initializeDataPolling().then(() => { void fetchCompanyLogo(); });
        }
      });
    return () => {
      cancelled = true;
      if (!isInIframe) stopDataPolling();
    };
  }, []);

  useEffect(() => {
    // Detecta deploy novo e oferece atualização via toast (reload manual — nunca
    // interrompe uma venda). Catálogos públicos têm watcher próprio com
    // auto-reload; dentro de iframe não se recarrega nada.
    const path = window.location.pathname;
    const isInIframe = window !== window.parent;
    if (isInIframe || path.startsWith('/catalogo') || path.startsWith('/atacado')) return;
    return startUpdateWatcher({
      onUpdate: () => {
        toast.info('Nova versão do sistema disponível', {
          description: 'Clique em Atualizar para carregar a versão mais recente.',
          duration: Infinity,
          action: { label: 'Atualizar', onClick: () => { void applyUpdateAndReload(); } },
        });
      },
    });
  }, []);

  useEffect(() => {
    // App Android: verifica se a casca nativa (URL fixa, permissões, etc.) tem
    // versão mais nova e oferece baixar+instalar — no-op fora do app nativo.
    return startNativeUpdateWatcher((apkUrl) => {
      toast.info('Nova versão do app disponível', {
        description: 'Baixe e instale para continuar recebendo atualizações automaticamente.',
        duration: Infinity,
        action: {
          label: 'Baixar e instalar',
          onClick: () => {
            void downloadAndInstallUpdate(apkUrl).catch((err) => {
              toast.error(err?.message || 'Não foi possível iniciar o download');
            });
          },
        },
      });
    });
  }, []);

  useEffect(() => {
    const handleSessionExpired = () => {
      if (window !== window.parent) {
        // Dentro do iframe: delega ao parent para fechar modal e redirecionar
        window.parent.postMessage({ type: 'session:expired' }, window.location.origin);
        return;
      }
      stopDataPolling();
      toast.error('Sessão expirada. Faça login novamente.');
      window.location.href = '/login';
    };
    window.addEventListener('session:expired', handleSessionExpired);
    return () => window.removeEventListener('session:expired', handleSessionExpired);
  }, []);

  const wrap = (node: React.ReactNode) => (
    <ErrorBoundary pageLevel>
      {node}
    </ErrorBoundary>
  );

  return (
    <ErrorBoundary>
    <Toaster position="top-right" richColors duration={3500} />
    <OfflineStatus />
    <Router>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/catalogo" element={<Suspense fallback={<PageLoader />}><Catalog /></Suspense>} />
        <Route path="/catalogo-preview" element={<Suspense fallback={<PageLoader />}><CatalogPreview /></Suspense>} />
        <Route path="/atacado" element={<Suspense fallback={<PageLoader />}><CatalogAtacado /></Suspense>} />
        <Route path="/painel/produto-modal/:id" element={<PrivateRoute permission="produtos"><ErrorBoundary pageLevel><Suspense fallback={<PageLoader />}><ProductForm /></Suspense></ErrorBoundary></PrivateRoute>} />

        <Route path="/" element={<RootGate />} />

        <Route path="/painel" element={<PrivateRoute><Layout /></PrivateRoute>}>
          <Route index element={<PrivateRoute permission="dashboard">{wrap(<Suspense fallback={<PageLoader />}><Dashboard /></Suspense>)}</PrivateRoute>} />
          <Route path="pdv" element={<PrivateRoute permission="pdv">{wrap(<Suspense fallback={<PageLoader />}><POS /></Suspense>)}</PrivateRoute>} />
          <Route path="pdv2" element={<PrivateRoute permission="pdv">{wrap(<Suspense fallback={<PageLoader />}><POS2 /></Suspense>)}</PrivateRoute>} />
          <Route path="produtos" element={<PrivateRoute permission="produtos">{wrap(<Suspense fallback={<PageLoader />}><Products /></Suspense>)}</PrivateRoute>} />
          <Route path="produtos/etiquetas" element={<PrivateRoute permission="produtos">{wrap(<Suspense fallback={<PageLoader />}><PriceLabels /></Suspense>)}</PrivateRoute>} />
          <Route path="produtos/novo"element={<PrivateRoute permission="produtos">{wrap(<Suspense fallback={<PageLoader />}><ProductForm /></Suspense>)}</PrivateRoute>} />
          <Route path="produtos/editar/:id" element={<PrivateRoute permission="produtos">{wrap(<Suspense fallback={<PageLoader />}><ProductForm /></Suspense>)}</PrivateRoute>} />
          <Route path="estoque" element={<PrivateRoute permission="produtos">{wrap(<Suspense fallback={<PageLoader />}><Stock /></Suspense>)}</PrivateRoute>} />
          <Route path="recebimento" element={<PrivateRoute permission="produtos">{wrap(<Suspense fallback={<PageLoader />}><GoodsReceipt /></Suspense>)}</PrivateRoute>} />
          <Route path="estoque/extrato" element={<PrivateRoute permission="produtos">{wrap(<Suspense fallback={<PageLoader />}><StockLedger /></Suspense>)}</PrivateRoute>} />
          <Route path="pedido-compra" element={<PrivateRoute permission="pedido_compra">{wrap(<Suspense fallback={<PageLoader />}><PurchaseOrder /></Suspense>)}</PrivateRoute>} />
          <Route path="clientes" element={<PrivateRoute permission="clientes">{wrap(<Suspense fallback={<PageLoader />}><Customers /></Suspense>)}</PrivateRoute>} />
          <Route path="pedidos" element={<PrivateRoute permission="pedidos">{wrap(<Suspense fallback={<PageLoader />}><Orders /></Suspense>)}</PrivateRoute>} />
          <Route path="caixa" element={<PrivateRoute permission="caixa">{wrap(<Suspense fallback={<PageLoader />}><Cashier /></Suspense>)}</PrivateRoute>} />
          <Route path="contas-pagar" element={<PrivateRoute permission="caixa">{wrap(<Suspense fallback={<PageLoader />}><Payables /></Suspense>)}</PrivateRoute>} />
          <Route path="contas-receber" element={<PrivateRoute permission="caixa">{wrap(<Suspense fallback={<PageLoader />}><Receivables /></Suspense>)}</PrivateRoute>} />
          <Route path="vales" element={<PrivateRoute permission="vales">{wrap(<Suspense fallback={<PageLoader />}><EmployeeAdvances /></Suspense>)}</PrivateRoute>} />
          <Route path="recebimentos-pix" element={<PrivateRoute permission="caixa">{wrap(<Suspense fallback={<PageLoader />}><PixReceipts /></Suspense>)}</PrivateRoute>} />
          <Route path="fluxo-caixa"element={<PrivateRoute permission="caixa">{wrap(<Suspense fallback={<PageLoader />}><CashFlowForecast /></Suspense>)}</PrivateRoute>} />
          <Route path="relatorios" element={<PrivateRoute permission="relatorios">{wrap(<Suspense fallback={<PageLoader />}><Reports /></Suspense>)}</PrivateRoute>} />
          <Route path="consumo" element={<PrivateRoute permission="consumo">{wrap(<Suspense fallback={<PageLoader />}><InternalConsumption /></Suspense>)}</PrivateRoute>} />
          <Route path="vendas" element={<PrivateRoute permission="vendas">{wrap(<Suspense fallback={<PageLoader />}><Sales /></Suspense>)}</PrivateRoute>} />
          <Route path="configuracoes" element={<PrivateRoute permission="configuracoes">{wrap(<Suspense fallback={<PageLoader />}><Settings /></Suspense>)}</PrivateRoute>} />
          <Route path="autorizacoes" element={<PrivateRoute permission="configuracoes">{wrap(<Suspense fallback={<PageLoader />}><ManagerAuthLogs /></Suspense>)}</PrivateRoute>} />
          <Route path="taxas-cartao" element={<PrivateRoute permission="taxas_cartao">{wrap(<Suspense fallback={<PageLoader />}><CardFees /></Suspense>)}</PrivateRoute>} />
        </Route>
      </Routes>
    </Router>
    </ErrorBoundary>
  );
}
