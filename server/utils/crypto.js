import crypto from 'crypto';
import { APP_HASH_PREFIX } from './constants.js';

// SHA-256 com prefixo fixo — pode ser replicado no frontend (data.ts)
export const hashPassword = (password) =>
  crypto.createHash('sha256').update(APP_HASH_PREFIX + password).digest('hex');

// Compara senha: aceita hash novo OU plaintext legado (migra na primeira comparação bem-sucedida)
export const verifyPassword = (plain, stored) => {
  if (!plain || !stored) return false;
  if (stored === hashPassword(plain)) return true;  // hash novo
  if (stored === plain) return true;                 // plaintext legado — migra no login
  return false;
};
