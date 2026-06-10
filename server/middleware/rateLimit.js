import { MAX_LOGIN_ATTEMPTS, LOGIN_LOCK_MS } from '../utils/constants.js';

// Singleton Map — uma única instância por processo.
// Nunca recriar este Map fora deste módulo.
export const loginAttempts = new Map(); // Map<username, { count, lockUntil }>

export const checkLoginRateLimit = (username) => {
  const rec = loginAttempts.get(username);
  if (!rec) return { allowed: true };
  if (rec.lockUntil && Date.now() < rec.lockUntil) {
    return { allowed: false, remaining: Math.ceil((rec.lockUntil - Date.now()) / 1000) };
  }
  return { allowed: true };
};

export const registerLoginFailure = (username) => {
  const rec = loginAttempts.get(username) || { count: 0 };
  rec.count += 1;
  if (rec.count >= MAX_LOGIN_ATTEMPTS) {
    rec.lockUntil = Date.now() + LOGIN_LOCK_MS;
    rec.count = 0;
  }
  loginAttempts.set(username, rec);
};

export const clearLoginAttempts = (username) => loginAttempts.delete(username);
