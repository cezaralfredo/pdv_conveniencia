/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'sonner';
import Layout from './components/Layout';
import Login from './pages/Login';
import { initializeDataPolling, stopDataPolling, hasPermission, Permission, getCurrentUser, clearSession } from './store/data';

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
const Stock = React.lazy(() => import('./pages/Stock'));
const ProductForm = React.lazy(() => import('./pages/ProductForm'));
const GoodsReceipt = React.lazy(() => import('./pages/GoodsReceipt'));

const PageLoader = () => (
  <div className="flex items-center justify-center h-64">
    <div className="w-8 h-8 border-4 border-mr-red border-t-transparent rounded-full animate-spin" />
  </div>
);

// Simple auth check (sem localStorage)
const PrivateRoute = ({ children, permission }: { children: React.ReactNode, permission?: Permission }) => {
  const user = getCurrentUser();

  if (!user) return <Navigate to="/login" />;
  if (!user.active) {
    clearSession();
    return <Navigate to="/login" />;
  }

  if (permission && !hasPermission(permission)) {
    // Se não tiver permissão para a página inicial (dashboard), tenta redirecionar para o PDV ou outra página segura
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
    // Inicia a sincronização e polling em tempo real com o PostgreSQL
    initializeDataPolling();

    // Cleanup quando o componente desmonta
    return () => {
      stopDataPolling();
    };
  }, []);

  return (
    <>
    <Toaster position="top-right" richColors duration={3500} />
    <Router>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/catalogo" element={<Suspense fallback={<PageLoader />}><Catalog /></Suspense>} />
        
        <Route path="/" element={
          <PrivateRoute>
            <Layout />
          </PrivateRoute>
        }>
          <Route index element={<PrivateRoute permission="dashboard"><Suspense fallback={<PageLoader />}><Dashboard /></Suspense></PrivateRoute>} />
          <Route path="pdv" element={<PrivateRoute permission="pdv"><Suspense fallback={<PageLoader />}><POS /></Suspense></PrivateRoute>} />
          <Route path="produtos" element={<PrivateRoute permission="produtos"><Suspense fallback={<PageLoader />}><Products /></Suspense></PrivateRoute>} />
          <Route path="produtos/novo" element={<PrivateRoute permission="produtos"><Suspense fallback={<PageLoader />}><ProductForm /></Suspense></PrivateRoute>} />
          <Route path="produtos/editar/:id" element={<PrivateRoute permission="produtos"><Suspense fallback={<PageLoader />}><ProductForm /></Suspense></PrivateRoute>} />
          <Route path="estoque" element={<PrivateRoute permission="produtos"><Suspense fallback={<PageLoader />}><Stock /></Suspense></PrivateRoute>} />
          <Route path="recebimento" element={<PrivateRoute permission="produtos"><Suspense fallback={<PageLoader />}><GoodsReceipt /></Suspense></PrivateRoute>} />
          <Route path="clientes" element={<PrivateRoute permission="clientes"><Suspense fallback={<PageLoader />}><Customers /></Suspense></PrivateRoute>} />
          <Route path="pedidos" element={<PrivateRoute permission="pedidos"><Suspense fallback={<PageLoader />}><Orders /></Suspense></PrivateRoute>} />
          <Route path="caixa" element={<PrivateRoute permission="caixa"><Suspense fallback={<PageLoader />}><Cashier /></Suspense></PrivateRoute>} />
          <Route path="relatorios" element={<PrivateRoute permission="relatorios"><Suspense fallback={<PageLoader />}><Reports /></Suspense></PrivateRoute>} />
          <Route path="consumo" element={<PrivateRoute permission="consumo"><Suspense fallback={<PageLoader />}><InternalConsumption /></Suspense></PrivateRoute>} />
          <Route path="vendas" element={<PrivateRoute permission="vendas"><Suspense fallback={<PageLoader />}><Sales /></Suspense></PrivateRoute>} />
          <Route path="configuracoes" element={<PrivateRoute permission="configuracoes"><Suspense fallback={<PageLoader />}><Settings /></Suspense></PrivateRoute>} />
          <Route path="autorizacoes" element={<PrivateRoute permission="configuracoes"><Suspense fallback={<PageLoader />}><ManagerAuthLogs /></Suspense></PrivateRoute>} />
          <Route path="taxas-cartao" element={<PrivateRoute permission="taxas_cartao"><Suspense fallback={<PageLoader />}><CardFees /></Suspense></PrivateRoute>} />
        </Route>
      </Routes>
    </Router>
    </>
  );
}
