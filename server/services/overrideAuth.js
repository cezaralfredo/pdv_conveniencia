import crypto from 'crypto';

// Sprint 1 da auditoria do PDV — Correção 3 (controle de desconto/preço manual).
//
// Token de autorização de sobreposição (desconto acima do limite / preço
// manual fora da camada oficial): emitido pelo servidor em
// POST /api/manager-auth/verify DEPOIS de validar a senha do gerente contra
// o banco (nunca confia em "autorização" que o cliente apenas afirma ter
// obtido) — ver server/routes/managerAuth.routes.js. Uso único; o checkout
// recusa a venda se o token não existir, já tiver sido usado, tiver expirado
// ou for de um tipo diferente do exigido.
//
// Guardado no banco (tabela OverrideToken, só o hash do token) em vez de um
// Map em memória: antes ele valia 5 minutos e sumia a cada restart/deploy,
// e era apagado no primeiro uso mesmo que a venda falhasse depois (estoque,
// crédito, conflito de concorrência refeito pelo withSerializableRetry) —
// então o operador digitava a senha e, na hora de fechar a venda, o sistema
// pedia a autorização de novo. Agora o consumo é gravado na MESMA transação
// da venda: se ela for desfeita, o consumo também é, e a autorização
// continua valendo na próxima tentativa.

const OVERRIDE_TOKEN_TTL_MS = 12 * 60 * 60_000; // um turno — a autorização é de uso único, então não precisa expirar rápido

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

const toEntry = (row) => ({
  type: row.type,
  requesterId: row.requesterId,
  requesterUsername: row.requesterUsername,
  authorizerId: row.authorizerId,
  authorizerName: row.authorizerName,
  method: row.method,
  reason: row.reason,
});

export async function issueOverrideToken(db, meta) {
  const token = crypto.randomBytes(24).toString('hex');
  await db.overrideToken.create({
    data: {
      tokenHash: hashToken(token),
      type: meta.type,
      requesterId: meta.requesterId || null,
      requesterUsername: meta.requesterUsername || null,
      authorizerId: meta.authorizerId || null,
      authorizerName: meta.authorizerName || null,
      method: meta.method || null,
      reason: meta.reason || null,
      expiresAt: new Date(Date.now() + (meta.ttlMs || OVERRIDE_TOKEN_TTL_MS)),
    },
  });
  // Limpeza oportunista de tokens vencidos — nunca derruba a emissão.
  db.overrideToken.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => {});
  return token;
}

// Todos os tokens que uma venda/edição carrega (desconto + preço manual por item).
export function collectOverrideTokens(sale, items) {
  return [sale?.discountOverrideToken, ...(items || []).map(i => i?.overrideAuthToken)].filter(Boolean);
}

// Carrega os tokens válidos (existentes, não usados, não vencidos) e devolve:
//  - `consume(token, type)`: síncrono, no formato que assertOverridesAuthorized
//    (priceAuth.js) espera. Cada token autoriza UMA sobreposição.
//  - `commit(saleId)`: marca como usados os tokens consumidos. Chamar com o
//    mesmo `db`/`tx` da venda — dentro de uma transação, é desfeito junto se
//    a venda falhar. Se outro pedido usou o mesmo token no meio tempo, lança
//    erro (a venda é rejeitada, sem autorização reaproveitada).
export async function prepareOverrideTokens(db, tokens) {
  const hashes = [...new Set((tokens || []).map(hashToken))];
  const rows = hashes.length > 0
    ? await db.overrideToken.findMany({
        where: { tokenHash: { in: hashes }, usedAt: null, expiresAt: { gt: new Date() } },
      })
    : [];
  const available = new Map(rows.map(r => [r.tokenHash, r]));
  const consumed = [];

  return {
    consume(token, expectedType) {
      if (!token) return null;
      const hash = hashToken(token);
      const row = available.get(hash);
      if (!row) return null;
      if (expectedType && row.type !== expectedType) return null;
      available.delete(hash);
      consumed.push(hash);
      return toEntry(row);
    },
    async commit(saleId) {
      if (consumed.length === 0) return;
      const { count } = await db.overrideToken.updateMany({
        where: { tokenHash: { in: consumed }, usedAt: null },
        data: { usedAt: new Date(), usedBySaleId: saleId ? String(saleId) : null },
      });
      if (count !== consumed.length) {
        throw new Error('Esta autorização de gerente já foi usada em outra venda. Autorize novamente.');
      }
    },
  };
}
