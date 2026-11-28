import { MAX_LOGIN_ATTEMPTS, LOGIN_LOCK_MS } from '../utils/constants.js';

// Singleton Map — uma única instância por processo.
// Nunca recriar este Map fora deste módulo.
const loginAttempts = new Map(); // Map<chave, { count, firstAt, lockUntil }>

// Evita o Map crescer sem fim (uma chave por usuário+IP): ao passar do
// limite, descarta o que já não está travado nem conta mais nada.
const MAX_KEYS = 10_000;
const prune = (now) => {
  if (loginAttempts.size <= MAX_KEYS) return;
  for (const [key, rec] of loginAttempts) {
    const locked = rec.lockUntil && now < rec.lockUntil;
    const counting = rec.firstAt && now - rec.firstAt < LOGIN_LOCK_MS * 3;
    if (!locked && !counting) loginAttempts.delete(key);
  }
};

export const checkLoginRateLimit = (key) => {
  const rec = loginAttempts.get(key);
  if (!rec) return { allowed: true };
  if (rec.lockUntil && Date.now() < rec.lockUntil) {
    return { allowed: false, remaining: Math.ceil((rec.lockUntil - Date.now()) / 1000) };
  }
  return { allowed: true };
};

/**
 * Conta uma tentativa errada. `max` tentativas dentro de `windowMs` travam a
 * chave por `lockMs`. Padrão: 5 tentativas → 5 min (comportamento original).
 */
export const registerLoginFailure = (key, { max = MAX_LOGIN_ATTEMPTS, lockMs = LOGIN_LOCK_MS, windowMs = lockMs } = {}) => {
  const now = Date.now();
  prune(now);
  let rec = loginAttempts.get(key);
  if (!rec || (rec.firstAt && now - rec.firstAt > windowMs && !(rec.lockUntil && now < rec.lockUntil))) {
    rec = { count: 0, firstAt: now };
  }
  rec.count += 1;
  if (rec.count >= max) {
    rec.lockUntil = now + lockMs;
    rec.count = 0;
    rec.firstAt = now;
  }
  loginAttempts.set(key, rec);
};

export const clearLoginAttempts = (key) => loginAttempts.delete(key);

// ─── LOGIN (usuário + IP) ────────────────────────────────────────────────────
// Antes a trava era só pelo nome de usuário: qualquer pessoa errando a senha
// de "rafael" 5 vezes deixava o dono trancado fora, de qualquer lugar.
// Agora:
//  - trava local: 5 erros do MESMO IP para o usuário → 5 min (só esse IP);
//  - trava geral: 30 erros para o usuário, somando todos os IPs, em 15 min →
//    15 min (segura ataque distribuído sem travar o dono por 5 erros alheios).
const GLOBAL_MAX = 30;
const GLOBAL_LOCK_MS = 15 * 60 * 1000;

const localKey = (username, ip) => `login:${username}|${ip || 'unknown'}`;
const globalKey = (username) => `login-all:${username}`;

export const checkUserLogin = (username, ip) => {
  const local = checkLoginRateLimit(localKey(username, ip));
  if (!local.allowed) return local;
  return checkLoginRateLimit(globalKey(username));
};

export const registerUserLoginFailure = (username, ip) => {
  registerLoginFailure(localKey(username, ip));
  registerLoginFailure(globalKey(username), { max: GLOBAL_MAX, lockMs: GLOBAL_LOCK_MS, windowMs: GLOBAL_LOCK_MS });
};

export const clearUserLoginAttempts = (username, ip) => {
  clearLoginAttempts(localKey(username, ip));
  clearLoginAttempts(globalKey(username));
};
