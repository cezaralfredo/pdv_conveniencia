/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState, Suspense } from 'react';
import { BrowserRouter, HashRouter, Routes, Route, Navigate } from 'react-router-dom';

const isElectron = typeof window !== 'undefined' && !!(window as any).electronAPI;
const Router = isElectron ? HashRouter : BrowserRouter;
import { Toaster, toast } from 'sonner';
import Layout from './components/Layout';
import Login from './pages/Login';
import { ErrorBoundary } from './components/ErrorBoundary';
import { initializeDataPolling, stopDataPolling, hasPermission, isDataReady, Permission, getCurrentUser, clearSession, fetchCompanyLogo, restoreSessionFromServer, isAuthResolved, initializeIframeMode } from '@/store/data';
import { startUpdateWatcher, applyUpdateAndReload } from '@/lib/appUpdate';

const Dashboard = React.lazy(() => import('./pages/Dashboard'));
const Products = React.lazy(() => import('./pages/Products'));
const POS = React.lazy(() => import('./pages/POS'));
const Customers = React.lazy(() => import('./pages/Customers'));
const Cashier = React.lazy(() => import('./pages/Cashier'));
const Reports = React.lazy(() => import('./pages/Reports'));
const InternalConsumption = React.lazy(() => import('./pages/InternalConsumption'));
const Settings = React.lazy(() => import('./pages/Settings'));
const Sales = React.lazy(() => import('./pages/Sales'));
const ManagerAuthLogs = React.lazy(() => import('./pages/ManagerAuthLogs'));
const CardFees = React.lazy(() => import('./pages/CardFees'));
const Orders = React.lazy(() => import('./pages/Orders'));
const Catalog = React.lazy(() => import('./pages/Catalog'));
const CatalogAtacado = React.lazy(() => import('./pages/CatalogAtacado'));
const Stock = React.lazy(() => import('./pages/Stock'));
const ProductForm = React.lazy(() => import('./pages/ProductForm'));
const GoodsReceipt = React.lazy(() => import('./pages/GoodsReceipt'));
const StockLedger = React.lazy(() => import('./pages/StockLedger'));
const PromoFlyer = React.lazy(() => import('./pages/PromoFlyer'));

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
      if (hasPermission('pdv')) return <Navigate to="/pdv" />;
      if (hasPermission('pedidos')) return <Navigate to="/pedidos" />;
    }
    return <Navigate to="/login" />;
  }

  return <>{children}</>;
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
    <Router>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/catalogo" element={<Suspense fallback={<PageLoader />}><Catalog /></Suspense>} />
        <Route path="/atacado" element={<Suspense fallback={<PageLoader />}><CatalogAtacado /></Suspense>} />
        <Route path="/produto-modal/:id" element={<PrivateRoute permission="produtos"><ErrorBoundary pageLevel><Suspense fallback={<PageLoader />}><ProductForm /></Suspense></ErrorBoundary></PrivateRoute>} />

        <Route path="/" element={
          <PrivateRoute>
            <Layout />
          </PrivateRoute>
        }>
          <Route index element={<PrivateRoute permission="dashboard">{wrap(<Suspense fallback={<PageLoader />}><Dashboard /></Suspense>)}</PrivateRoute>} />
          <Route path="pdv" element={<PrivateRoute permission="pdv">{wrap(<Suspense fallback={<PageLoader />}><POS /></Suspense>)}</PrivateRoute>} />
          <Route path="produtos" element={<PrivateRoute permission="produtos">{wrap(<Suspense fallback={<PageLoader />}><Products /></Suspense>)}</PrivateRoute>} />
          <Route path="produtos/novo" element={<PrivateRoute permission="produtos">{wrap(<Suspense fallback={<PageLoader />}><ProductForm /></Suspense>)}</PrivateRoute>} />
          <Route path="produtos/editar/:id" element={<PrivateRoute permission="produtos">{wrap(<Suspense fallback={<PageLoader />}><ProductForm /></Suspense>)}</PrivateRoute>} />
          <Route path="flyer-promocoes" element={<PrivateRoute permission="produtos">{wrap(<Suspense fallback={<PageLoader />}><PromoFlyer /></Suspense>)}</PrivateRoute>} />
          <Route path="estoque" element={<PrivateRoute permission="produtos">{wrap(<Suspense fallback={<PageLoader />}><Stock /></Suspense>)}</PrivateRoute>} />
          <Route path="recebimento" element={<PrivateRoute permission="produtos">{wrap(<Suspense fallback={<PageLoader />}><GoodsReceipt /></Suspense>)}</PrivateRoute>} />
          <Route path="estoque/extrato" element={<PrivateRoute permission="produtos">{wrap(<Suspense fallback={<PageLoader />}><StockLedger /></Suspense>)}</PrivateRoute>} />
          <Route path="clientes" element={<PrivateRoute permission="clientes">{wrap(<Suspense fallback={<PageLoader />}><Customers /></Suspense>)}</PrivateRoute>} />
          <Route path="pedidos" element={<PrivateRoute permission="pedidos">{wrap(<Suspense fallback={<PageLoader />}><Orders /></Suspense>)}</PrivateRoute>} />
          <Route path="caixa" element={<PrivateRoute permission="caixa">{wrap(<Suspense fallback={<PageLoader />}><Cashier /></Suspense>)}</PrivateRoute>} />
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
