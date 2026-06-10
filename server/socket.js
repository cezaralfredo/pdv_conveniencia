import { invalidateSyncCache } from './middleware/cache.js';
import { FAST_SYNC_MODELS } from './utils/constants.js';

// Recebe a instância io já criada em server.js — não cria novo servidor.
// Instala o interceptor em io.emit e retorna os helpers de push.
export function setupSocketEmitters(io) {
  // Invalida cache SOMENTE quando modelos do fast sync mudam.
  // Vendas, pedidos, cashFlow etc. NÃO limpam o cache de produtos/clientes.
  const _ioEmit = io.emit.bind(io);
  io.emit = (event, ...args) => {
    if (event === 'data:changed') {
      const model = args[0]?.model;
      if (!model || FAST_SYNC_MODELS.has(model)) invalidateSyncCache();
    }
    return _ioEmit(event, ...args);
  };

  // Push do registro específico → clientes atualizam estado local sem HTTP extra (~10x mais rápido)
  const emitPush = (model, action, record) => {
    if (FAST_SYNC_MODELS.has(model)) invalidateSyncCache();
    _ioEmit('data:push', { model, action, record });
  };

  // #region debug-point system-slow-flow-push-no-invalidate
  const emitPushNoInvalidate = (model, action, record) => {
    _ioEmit('data:push', { model, action, record });
  };
  // #endregion

  return { emitPush, emitPushNoInvalidate };
}
