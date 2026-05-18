/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'sonner';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import Products from './pages/Products';
import POS from './pages/POS';
import Customers from './pages/Customers';
import Cashier from './pages/Cashier';
import Reports from './pages/Reports';
import InternalConsumption from './pages/InternalConsumption';
import Settings from './pages/Settings';
import Sales from './pages/Sales';
import ManagerAuthLogs from './pages/ManagerAuthLogs';
import CardFees from './pages/CardFees';
import Login from './pages/Login';
import Orders from './pages/Orders';
import Catalog from './pages/Catalog';
import Stock from './pages/Stock';
import { initializeDataPolling, stopDataPolling, hasPermission, Permission, getCurrentUser, clearSession } from './store/data';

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
        <Route path="/catalogo" element={<Catalog />} />
        
        <Route path="/" element={
          <PrivateRoute>
            <Layout />
          </PrivateRoute>
        }>
          <Route index element={<PrivateRoute permission="dashboard"><Dashboard /></PrivateRoute>} />
          <Route path="pdv" element={<PrivateRoute permission="pdv"><POS /></PrivateRoute>} />
          <Route path="produtos" element={<PrivateRoute permission="produtos"><Products /></PrivateRoute>} />
          <Route path="estoque" element={<PrivateRoute permission="produtos"><Stock /></PrivateRoute>} />
          <Route path="clientes" element={<PrivateRoute permission="clientes"><Customers /></PrivateRoute>} />
          <Route path="pedidos" element={<PrivateRoute permission="pedidos"><Orders /></PrivateRoute>} />
          <Route path="caixa" element={<PrivateRoute permission="caixa"><Cashier /></PrivateRoute>} />
          <Route path="relatorios" element={<PrivateRoute permission="relatorios"><Reports /></PrivateRoute>} />
          <Route path="consumo" element={<PrivateRoute permission="consumo"><InternalConsumption /></PrivateRoute>} />
          <Route path="vendas" element={<PrivateRoute permission="vendas"><Sales /></PrivateRoute>} />
          <Route path="configuracoes" element={<PrivateRoute permission="configuracoes"><Settings /></PrivateRoute>} />
          <Route path="autorizacoes" element={<PrivateRoute permission="configuracoes"><ManagerAuthLogs /></PrivateRoute>} />
          <Route path="taxas-cartao" element={<PrivateRoute permission="caixa"><CardFees /></PrivateRoute>} />
        </Route>
      </Routes>
    </Router>
    </>
  );
}
