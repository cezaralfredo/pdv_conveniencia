import prisma from '../db/client.js';
import { activeSessions, getRequestSessionId } from './session.js';
import { auditLog } from '../services/audit.js';
import { SESSION_TTL_HOURS, ROLE_CACHE_TTL } from '../utils/constants.js';

// ─── CONTROLE DE ACESSO POR OPERADOR ─────────────────────────────────────────
// Cache de roles para evitar query DB a cada request (TTL 5 min).
// Singleton Map — nunca recriar fora deste módulo.
export const roleCache = new Map(); // userId → { isAdmin, permissions, cachedAt }

// Invalida cache quando role do usuário é alterada
export const invalidateRoleCache = (userId) => roleCache.delete(userId);

// Busca (com cache) isAdmin + lista de permissões do usuário autenticado.
const fetchRoleInfo = async (userId) => {
  const cached = roleCache.get(userId);
  if (cached && Date.now() - cached.cachedAt < ROLE_CACHE_TTL) return cached;

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { role: true },
    });
    const roleId   = (user?.roleId   || '').toLowerCase();
    const roleName = (user?.role?.name || '').toLowerCase();
    const isAdmin  = roleId === 'admin' || roleId === 'gerente' ||
                     roleName.includes('admin') || roleName.includes('gerente');
    const info = { isAdmin, permissions: user?.role?.permissions || [], cachedAt: Date.now() };
    roleCache.set(userId, info);
    return info;
  } catch {
    return { isAdmin: false, permissions: [], cachedAt: Date.now() };
  }
};

// { isAdmin, permissions } do usuário — pra rotas que liberam parte da ação
// por permissão (ex.: configurações: só catalogOnline sem 'configuracoes').
export const getPermissionInfo = (userId) =>
  userId ? fetchRoleInfo(userId) : Promise.resolve({ isAdmin: false, permissions: [] });

// Retorna escopo de acesso do operador autenticado
// isAdmin → vê tudo; !isAdmin → vê apenas seus próprios dados
export const getAccessScope = async (req) => {
  const session = req.sessionData;
  if (!session?.userId) return { userId: null, username: null, isAdmin: false, canViewAll: false };

  const { userId, username } = session;
  const info = await fetchRoleInfo(userId);
  return { userId, username, isAdmin: info.isAdmin, canViewAll: info.isAdmin };
};

// ─── MIDDLEWARE DE PERMISSÃO GRANULAR ────────────────────────────────────────
// Bloqueia a rota se o operador não for admin/gerente e não tiver a permissão
// explícita no papel (role.permissions). Usar DEPOIS de requireAuth na cadeia
// de middlewares (depende de req.sessionData). Sem isso, o RBAC só existia na
// tela — qualquer usuário autenticado podia chamar a API direto (DevTools) e
// contornar a checagem do frontend.
export const requirePermission = (permission) => async (req, res, next) => {
  const session = req.sessionData;
  if (!session?.userId) return res.status(401).json({ error: 'Autenticação necessária.' });

  const info = await fetchRoleInfo(session.userId);
  if (info.isAdmin || info.permissions.includes(permission)) return next();

  auditLog({
    userId: session.userId, username: session.username,
    action: 'PERMISSION_DENIED',
    meta: { permission, path: req.path, method: req.method },
    ip: req.ip,
  });
  return res.status(403).json({ error: 'Você não tem permissão para esta ação.' });
};

// ─── AUTENTICAÇÃO MIDDLEWARE ──────────────────────────────────────────────────
// Verifica memória primeiro (rápido); fallback DB para sobreviver a restarts do servidor
export const requireAuth = async (req, res, next) => {
  const sessionId = getRequestSessionId(req);
  if (!sessionId) {
    auditLog({ action: 'UNAUTHORIZED_ACCESS', meta: { path: req.path, method: req.method }, ip: req.ip });
    return res.status(401).json({ error: 'Autenticação necessária.' });
  }
  const inMem = activeSessions.get(sessionId);
  if (inMem) {
    if (inMem.expiresAt && Date.now() > inMem.expiresAt) {
      activeSessions.delete(sessionId);
    } else {
      req.sessionData = inMem;
      return next();
    }
  }
  // Fallback: consulta DB (handles server restart sem perder sessões ativas)
  try {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT "id", "userId", "username", "expiresAt" FROM "Session" WHERE "id" = $1 LIMIT 1`,
      sessionId
    );
    const session = Array.isArray(rows) ? rows[0] : null;
    if (!session || new Date(session.expiresAt) < new Date()) {
      return res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' });
    }
    const newExpiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3600 * 1000);
    const data = { userId: session.userId, username: session.username, expiresAt: newExpiresAt.getTime() };
    activeSessions.set(sessionId, data);
    req.sessionData = data;
    // Sliding window: renova expiresAt a cada uso para usuários ativos nunca serem deslogados
    prisma.$executeRawUnsafe(
      `UPDATE "Session" SET "lastSeen" = NOW(), "expiresAt" = $2 WHERE "id" = $1`,
      sessionId, newExpiresAt
    ).catch(() => {});
    next();
  } catch {
    // Tabela Session ainda não existe (migration pendente) — comportamento legado
    return res.status(401).json({ error: 'Autenticação necessária.' });
  }
};
