'use strict';

// Confere a senha do gerente SEM INTERNET contra o pacote baixado do servidor
// e devolve a prova (HMAC) presa a uma operação. Mesma conta do servidor —
// ver server/services/offlineApproval.js. Separado de offline.cjs para poder
// ser testado sem o Electron (server/services/offlineApproval.test.js).
const crypto = require('crypto');

const scryptAsync = (pw, salt, len, params) => new Promise((resolve, reject) =>
  crypto.scrypt(pw, salt, len, params, (err, key) => (err ? reject(err) : resolve(key))));

async function approveWithBundle({ password, bundle, payload }) {
  if (typeof password !== 'string' || !password || typeof payload !== 'string' || payload.length > 500
    || !bundle || !Array.isArray(bundle.credentials)) {
    return { ok: false, error: 'Dados de autorização inválidos.' };
  }
  const pp = bundle.passwordParams || {};
  const cp = bundle.checkParams || {};
  const pwParams = { N: Number(pp.N) || 16384, r: Number(pp.r) || 8, p: Number(pp.p) || 1 };
  const checkParams = { N: Number(cp.N) || 32768, r: Number(cp.r) || 8, p: Number(cp.p) || 1, maxmem: 64 * 1024 * 1024 };
  for (const cred of bundle.credentials.slice(0, 50)) {
    if (!cred || typeof cred.salt !== 'string' || typeof cred.check !== 'string') continue;
    try {
      const h = await scryptAsync(password, Buffer.from(cred.salt, 'hex'), Number(pp.keyLength) || 32, pwParams);
      const check = await scryptAsync(h, String(bundle.checkSalt || ''), 32, checkParams);
      const expected = Buffer.from(cred.check, 'hex');
      if (expected.length === check.length && crypto.timingSafeEqual(expected, check)) {
        const proof = crypto.createHmac('sha256', h).update(payload).digest('hex');
        return { ok: true, credId: cred.credId, name: cred.name, proof };
      }
    } catch (err) {
      console.error('[offline] falha ao conferir senha:', err && err.message);
    }
  }
  return { ok: false, error: 'Senha incorreta ou usuário não autorizado.' };
}

module.exports = { approveWithBundle };
