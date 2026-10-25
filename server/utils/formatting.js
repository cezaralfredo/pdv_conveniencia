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

// Sanitização compartilhada do Presale — usada pela rota de sync em lote
// (POST /api/presale/sync) E pela rota de update individual (PUT /api/presale/:id).
// Extraída depois de um bug real: as duas rotas tinham cada uma sua própria cópia
// dessa lógica e uma delas ficou desatualizada, apagando o troco da pré-finalização
// (amountReceived) silenciosamente a cada save. Import de safeParseFloat fica a
// cargo de quem chama, para não criar dependência circular entre utils.
//
// `!== undefined` preserva a distinção entre "campo não enviado" (não mexe na
// coluna) e "enviado como null" (limpa a coluna) — usado para desfazer uma
// pré-finalização em `clearOrderPayment` (Orders.tsx).
export const sanitizePresaleItem = (cleanItem, safeParseFloat) => {
  cleanItem.total       = safeParseFloat(cleanItem.total);
  cleanItem.subtotal    = safeParseFloat(cleanItem.subtotal);
  cleanItem.deliveryFee = safeParseFloat(cleanItem.deliveryFee);
  cleanItem.discount    = safeParseFloat(cleanItem.discount);
  cleanItem.cardFee     = safeParseFloat(cleanItem.cardFee);

  if (cleanItem.amountReceived !== undefined) {
    cleanItem.amountReceived = cleanItem.amountReceived == null ? null : safeParseFloat(cleanItem.amountReceived);
  }
  if (cleanItem.splitAmount1 !== undefined) {
    cleanItem.splitAmount1 = cleanItem.splitAmount1 == null ? null : safeParseFloat(cleanItem.splitAmount1);
  }
  if (cleanItem.splitAmount2 !== undefined) {
    cleanItem.splitAmount2 = cleanItem.splitAmount2 == null ? null : safeParseFloat(cleanItem.splitAmount2);
  }
  if (cleanItem.usedCredit !== undefined) {
    cleanItem.usedCredit = cleanItem.usedCredit == null ? null : safeParseFloat(cleanItem.usedCredit);
  }
  if (cleanItem.changeAsCredit !== undefined) {
    cleanItem.changeAsCredit = !!cleanItem.changeAsCredit;
  }
  if (cleanItem.payments !== undefined) {
    cleanItem.payments = Array.isArray(cleanItem.payments) ? cleanItem.payments : null;
  }
  if (cleanItem.stockReserved !== undefined) {
    cleanItem.stockReserved = cleanItem.stockReserved == null ? null : !!cleanItem.stockReserved;
  }
  if (cleanItem.orderNumber !== undefined) {
    cleanItem.orderNumber = cleanItem.orderNumber == null ? null : parseInt(cleanItem.orderNumber, 10);
  }
  return cleanItem;
};

// Campos que nunca saem do servidor, em nenhuma resposta nem push de socket.
// A senha gerencial é verificada só no servidor (managerAuth.routes.js) — o
// navegador não precisa dela pra nada.
export const withoutSettingsSecrets = (cfg) => {
  if (!cfg) return cfg;
  const { managerPassword: _secret, ...rest } = cfg;
  return rest;
};

export const withoutUserSecrets = (user) => {
  if (!user) return user;
  const { password: _secret, ...rest } = user;
  return rest;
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
