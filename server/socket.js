import prisma from './db/client.js';
import { invalidateSyncCache } from './middleware/cache.js';
import { activeSessions, getCookieValue } from './middleware/session.js';
import { FAST_SYNC_MODELS, SESSION_COOKIE_NAME } from './utils/constants.js';

// Sala dos terminais logados. O registro completo (data:push) só vai pra ela —
// antes ia pra TODA conexão, sem login e com CORS aberto: qualquer pessoa na
// internet recebia preço de custo, dados de clientes, hash de senha de usuário
// e a senha gerencial sempre que algo era salvo. Os catálogos públicos
// continuam conectados (sem sessão) e recebem só o aviso `data:changed`, que
// já os faz recarregar pela rota pública.
const AUTH_ROOM = 'auth';

const isValidSession = async (sessionId) => {
  if (!sessionId || typeof sessionId !== 'string') return false;
  const inMem = activeSessions.get(sessionId);
  if (inMem) return !inMem.expiresAt || Date.now() <= inMem.expiresAt;
  try {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT 1 FROM "Session" WHERE "id" = $1 AND "expiresAt" > NOW() LIMIT 1`,
      sessionId
    );
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return false;
  }
};

// Recebe a instância io já criada em server.js — não cria novo servidor.
// Instala o interceptor em io.emit e retorna os helpers de push.
export function setupSocketEmitters(io) {
  // Nunca recusa a conexão (catálogo público precisa dela) — só decide se entra
  // na sala dos logados. Sessão vem do handshake (terminal) ou do cookie.
  io.use(async (socket, next) => {
    try {
      const sessionId = socket.handshake.auth?.sessionId
        || getCookieValue({ headers: socket.handshake.headers }, SESSION_COOKIE_NAME);
      if (await isValidSession(sessionId)) socket.join(AUTH_ROOM);
    } catch { /* sem sessão válida: conexão pública */ }
    next();
  });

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

  const push = (model, action, record) => {
    io.to(AUTH_ROOM).emit('data:push', { model, action, record });
    io.except(AUTH_ROOM).emit('data:changed', { model });
  };

  // Push do registro específico → clientes atualizam estado local sem HTTP extra (~10x mais rápido)
  const emitPush = (model, action, record) => {
    if (FAST_SYNC_MODELS.has(model)) invalidateSyncCache();
    push(model, action, record);
  };

  const emitPushNoInvalidate = (model, action, record) => {
    push(model, action, record);
  };

  return { emitPush, emitPushNoInvalidate };
}
