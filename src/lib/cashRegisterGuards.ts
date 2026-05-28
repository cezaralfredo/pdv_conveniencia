// Lógica de negócio pura para validação de unicidade de caixa aberto.
// Extraída do server.js para permitir testes unitários sem dependência de DB.

export type OpenRegisterCheckResult =
  | { ok: true }
  | { ok: false; status: 409; error: string; hint: string };

/**
 * Verifica se um novo caixa pode ser aberto para o operador.
 * @param existingOpenId  ID do caixa já aberto encontrado no banco (null se não existir)
 * @param isNewRecord     true quando o upsert vai criar um registro novo
 * @param incomingStatus  status que vem no payload ('open' | 'closed' | undefined)
 * @param operatorId      userId do operador (null para admin sem operador)
 */
export function validateOpenRegister(
  existingOpenId: string | null,
  isNewRecord: boolean,
  incomingStatus: string | undefined,
  operatorId: string | null
): OpenRegisterCheckResult {
  if (!isNewRecord) return { ok: true };
  if ((incomingStatus ?? 'open') !== 'open') return { ok: true };
  if (!operatorId) return { ok: true };
  if (!existingOpenId) return { ok: true };

  return {
    ok: false,
    status: 409,
    error: 'Este operador já possui um caixa aberto.',
    hint: 'Feche o caixa atual antes de abrir um novo.',
  };
}

/**
 * Detecta violação do índice parcial CashRegister_operator_open_unique.
 * Cobre o erro Prisma (P2002) e o código PostgreSQL nativo (23505).
 */
export function isOpenRegisterConflict(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as Record<string, unknown>;
  const msg   = String(e.message ?? '').toLowerCase();
  const code  = String(e.code ?? '');
  // meta.target pode ser string ou array — normaliza para string lowercase
  const rawTarget = (e as any).meta?.target;
  const meta = (Array.isArray(rawTarget) ? rawTarget.join(',') : String(rawTarget ?? '')).toLowerCase();
  const isUniqueViolation = code === 'P2002' || code === '23505' || msg.includes('unique constraint');
  const isOurIndex =
    msg.includes('cashregister_operator_open_unique') ||
    meta.includes('cashregister_operator_open_unique') ||
    msg.includes('operator_open_unique');
  return isUniqueViolation && isOurIndex;
}
