import crypto from 'crypto';
import prisma from '../db/client.js';
import { SESSION_COOKIE_NAME, SESSION_TTL_HOURS } from '../utils/constants.js';

// Singleton Map — uma única instância por processo.
// Nunca recriar este Map fora deste módulo.
export const activeSessions = new Map(); // sessionId → { userId, username, expiresAt }

// ─── COOKIES ─────────────────────────────────────────────────────────────────

// Helper interno — appenda Set-Cookie sem sobrescrever cabeçalhos anteriores
const appendSetCookie = (res, cookie) => {
  const current = res.getHeader('Set-Cookie');
  if (!current) {
    res.setHeader('Set-Cookie', cookie);
    return;
  }
  const next = Array.isArray(current) ? [...current, cookie] : [current, cookie];
  res.setHeader('Set-Cookie', next);
};

export const getCookieValue = (req, key) => {
  const raw = req.headers.cookie;
  if (!raw) return null;
  const pairs = raw.split(';');
  for (const pair of pairs) {
    const [name, ...rest] = pair.trim().split('=');
    if (name === key) return decodeURIComponent(rest.join('='));
  }
  return null;
};

export const getRequestSessionId = (req) => {
  const headerSessionId = req.headers['x-session-id'];
  if (typeof headerSessionId === 'string' && headerSessionId) return headerSessionId;
  return getCookieValue(req, SESSION_COOKIE_NAME);
};

export const setSessionCookie = (req, res, sessionId) => {
  const forwardedProto = req.headers['x-forwarded-proto'];
  const isSecure = req.secure || forwardedProto === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_HOURS * 3600}`,
  ];
  if (isSecure) parts.push('Secure');
  appendSetCookie(res, parts.join('; '));
};

export const clearSessionCookie = (req, res) => {
  const forwardedProto = req.headers['x-forwarded-proto'];
  const isSecure = req.secure || forwardedProto === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (isSecure) parts.push('Secure');
  appendSetCookie(res, parts.join('; '));
};

// ─── SESSÕES PERSISTENTES ────────────────────────────────────────────────────
// TTL de 30 dias — sliding window: expiresAt renova a cada uso em requireAuth

// `ttlMs` + `persist: false`: sessão curta só em memória (sessão elevada da
// autorização de gerente) — não vai pro banco, então o fallback do
// requireAuth nunca a encontra nem a renova por mais 30 dias.
export const createSession = async (userId, username, ip, { ttlMs, persist = true } = {}) => {
  const sessionId = `${Date.now().toString(36)}_${crypto.randomBytes(12).toString('hex')}`;
  const expiresAt = new Date(Date.now() + (ttlMs || SESSION_TTL_HOURS * 3600 * 1000));
  activeSessions.set(sessionId, { userId, username, expiresAt: expiresAt.getTime() });
  if (!persist) return sessionId;
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Session" ("id","userId","username","expiresAt","ip") VALUES ($1,$2,$3,$4,$5)`,
      sessionId, userId, username, expiresAt, ip || null
    );
  } catch { /* migration ainda não aplicada — sessão fica só em memória */ }
  return sessionId;
};

export const destroySession = async (sessionId) => {
  activeSessions.delete(sessionId);
  try {
    await prisma.$executeRawUnsafe(`DELETE FROM "Session" WHERE "id" = $1`, sessionId);
  } catch { /* migration pendente */ }
};

// Limpa sessões expiradas — roda a cada 30 min
export const cleanExpiredSessions = async () => {
  try {
    await prisma.$executeRawUnsafe(`DELETE FROM "Session" WHERE "expiresAt" < NOW()`);
    const now = Date.now();
    for (const [id, data] of activeSessions.entries()) {
      if (data.expiresAt && now > data.expiresAt) activeSessions.delete(id);
    }
  } catch { /* migration pendente */ }
};

// .unref() — não impede o processo de terminar sozinho quando este timer é o
// único "handle" pendente. No servidor real isso nunca importa (o listener
// HTTP já mantém o processo vivo); em testes que importam este módulo,
// evita que a suíte fique pendurada para sempre depois de todos os testes
// já terem passado (detectado ao adicionar testes de integração para F1/F3/
// F5/F6 — auditoria de estoque).
setInterval(cleanExpiredSessions, 30 * 60 * 1000).unref();
