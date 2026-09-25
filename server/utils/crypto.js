import crypto from 'crypto';
import { APP_HASH_PREFIX } from './constants.js';

// Senhas com scrypt + sal aleatório por senha (formato "scrypt$<sal>$<hash>").
// Antes: SHA-256 com prefixo fixo e público, sem sal — senha curta (PIN,
// 6 dígitos) saía em segundos por força bruta se o hash vazasse. Os formatos
// antigos (SHA-256 com prefixo e texto puro) continuam aceitos pra ninguém
// ficar sem acesso; `needsRehash` sinaliza pra regravar no formato novo no
// próximo uso bem-sucedido (login / autorização de gerente).
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };
const KEY_LENGTH = 32;

const legacySha256 = (password) =>
  crypto.createHash('sha256').update(APP_HASH_PREFIX + password).digest('hex');

export const isModernHash = (stored) => typeof stored === 'string' && stored.startsWith('scrypt$');

// Já é um hash (novo ou legado)? — pra não "hashear o hash" ao regravar configurações.
export const looksHashed = (value) => isModernHash(value) || /^[0-9a-f]{64}$/.test(String(value || ''));

export const hashPassword = (password) => {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, KEY_LENGTH, SCRYPT_PARAMS);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
};

export const verifyPassword = (plain, stored) => {
  if (!plain || !stored) return false;
  if (isModernHash(stored)) {
    const [, saltHex, hashHex] = stored.split('$');
    if (!saltHex || !hashHex) return false;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(String(plain), Buffer.from(saltHex, 'hex'), expected.length, SCRYPT_PARAMS);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  }
  if (stored === legacySha256(plain)) return true; // SHA-256 legado
  if (stored === plain) return true;               // texto puro legado
  return false;
};

export const needsRehash = (stored) => !isModernHash(stored);
