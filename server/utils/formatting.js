// stripImageUrl: quando true, omite imageUrl dos itens no payload (Fase 3B — sync only).
// O campo continua salvo no banco; o frontend resolve via productId → state.products.
export const formatRecordWithItems = (record, { stripImageUrl = false } = {}) => {
  if (!record) return record;
  const formatted = { ...record };
  if (record.items) {
    formatted.items = record.items.map(item => {
      const mapped = {
        ...item,
        price: item.price ?? item.unitPrice ?? 0,
        name: item.name || item.productName || ''
      };
      if (stripImageUrl) delete mapped.imageUrl;
      return mapped;
    });
  }
  return formatted;
};

// Formata erros Zod em mensagem legível (Zod v4 usa .issues; v3 usava .errors)
export const zodError = (err) => (err.issues ?? err.errors ?? []).map(e => `${e.path.join('.')}: ${e.message}`).join('; ');

// Mapeia forma de pagamento para enum cashType
export const paymentToCashType = (method) => {
  if (!method) return 'other';
  const m = method.toLowerCase();
  if (m.includes('dinheiro')) return 'cash';
  if (m.includes('pix')) return 'pix';
  if (m.includes('débito') || m.includes('debito')) return 'debit';
  if (m.includes('parcelado')) return 'installment';
  if (m.includes('crédito') || m.includes('credito')) return 'credit';
  if (m.includes('pagar depois') || m.includes('fiado')) return 'credit_usage';
  return 'other';
};

// Detecta violação do índice parcial de caixa aberto (PG error code 23505 + index name)
export const isOpenRegisterConflict = (err) => {
  if (!err) return false;
  const msg  = (err.message || '').toLowerCase();
  const code = err.code || '';
  // meta.target pode ser string ou array no Prisma — normaliza para lowercase
  const rawTarget = err.meta?.target;
  const meta = (Array.isArray(rawTarget) ? rawTarget.join(',') : String(rawTarget ?? '')).toLowerCase();
  const isUniqueViolation = code === 'P2002' || code === '23505' || msg.includes('unique constraint');
  const isOurIndex =
    msg.includes('cashregister_operator_open_unique') ||
    meta.includes('cashregister_operator_open_unique') ||
    msg.includes('operator_open_unique');
  return isUniqueViolation && isOurIndex;
};
