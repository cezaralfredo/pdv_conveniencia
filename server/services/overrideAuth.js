import crypto from 'crypto';

// Sprint 1 da auditoria do PDV — Correção 3 (controle de desconto/preço manual).
//
// Token de autorização de sobreposição (desconto acima do limite / preço
// manual fora da camada oficial): emitido pelo servidor em
// POST /api/manager-auth/verify DEPOIS de validar a senha do gerente contra
// o banco (nunca confia em "autorização" que o cliente apenas afirma ter
// obtido) — ver server/routes/managerAuth.routes.js. Uso único, expira
// rápido; o checkout consome e recusa a venda se o token não existir, já
// tiver sido usado, tiver expirado, ou for de um tipo diferente do exigido.
//
// Singleton Map — uma única instância por processo. Nunca recriar fora
// deste módulo (mesmo padrão de activeSessions/roleCache/loginAttempts).
const pendingOverrides = new Map(); // token → { type, requesterId, requesterUsername, authorizerId, authorizerName, method, reason, expiresAt }

const OVERRIDE_TOKEN_TTL_MS = 5 * 60_000;

export function issueOverrideToken(meta) {
  const token = crypto.randomBytes(24).toString('hex');
  pendingOverrides.set(token, { ...meta, expiresAt: Date.now() + OVERRIDE_TOKEN_TTL_MS });
  return token;
}

// Uso único: remove o token no primeiro consumo, aprovado ou não — nunca
// pode ser reaproveitado numa segunda venda.
export function consumeOverrideToken(token, expectedType) {
  if (!token) return null;
  const entry = pendingOverrides.get(token);
  if (!entry) return null;
  pendingOverrides.delete(token);
  if (entry.expiresAt < Date.now()) return null;
  if (expectedType && entry.type !== expectedType) return null;
  return entry;
}

// Só para testes — limpa o Map entre casos sem depender da ordem de execução.
export function _clearOverrideTokensForTest() {
  pendingOverrides.clear();
}
