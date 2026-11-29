import { parseBottlesInfo } from '../../shared/bottles.js';
import { normalizeDueDate } from '../../shared/paymentDue.js';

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
  if (cleanItem.cardMachineFee !== undefined) {
    cleanItem.cardMachineFee = safeParseFloat(cleanItem.cardMachineFee);
  }
  if (cleanItem.cardBrand !== undefined) {
    cleanItem.cardBrand = cleanItem.cardBrand ? String(cleanItem.cardBrand) : null;
  }
  if (cleanItem.cardInstallments !== undefined) {
    cleanItem.cardInstallments = cleanItem.cardInstallments != null ? parseInt(cleanItem.cardInstallments, 10) || null : null;
  }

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
  if (cleanItem.notes !== undefined) {
    cleanItem.notes = cleanItem.notes == null ? null : (String(cleanItem.notes).trim().slice(0, 1000) || null);
  }
  if (cleanItem.bottlesInfo !== undefined) {
    const info = parseBottlesInfo(cleanItem.bottlesInfo);
    cleanItem.bottlesInfo = info ? JSON.stringify(info) : null;
  }
  if (cleanItem.paymentDueDate !== undefined) {
    // Só "AAAA-MM-DD" válido; qualquer outra coisa vira null (sem data)
    cleanItem.paymentDueDate = normalizeDueDate(cleanItem.paymentDueDate);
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

// Padronização tipográfica inteligente para nomes de produtos (Title Case)
// Trata marcas, conectivos minúsculos (de, com, sem), unidades técnicas (350ml, 1L, 2L, 500g)
// e siglas preservadas em maiúsculas (IPA, ICE, etc.)
export const formatTitleCase = (str) => {
  if (!str || typeof str !== 'string') return '';
  const clean = str.trim().replace(/\s+/g, ' ');
  if (!clean) return '';

  const lowerWords = new Set([
    'de', 'da', 'do', 'das', 'dos',
    'com', 'sem', 'e', 'em', 'para',
    'pra', 'pro', 'pras', 'pros', 'por',
    'ao', 'aos', 'a', 'o', 'as', 'os'
  ]);

  const upperWords = new Set([
    'ipa', 'apa', 'pbr', 'pet', 'ice', 'rtd', 'gf', 'un', 'cx', 'fd', 'lt',
    'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'
  ]);

  const formatToken = (rawToken, isFirst) => {
    if (!rawToken) return '';
    const prefixMatch = rawToken.match(/^([([{"'«]+)/);
    const suffixMatch = rawToken.match(/([)\]}"'».,:;!]+)$/);
    const prefix = prefixMatch ? prefixMatch[1] : '';
    const suffix = suffixMatch ? suffixMatch[1] : '';
    const core = rawToken.slice(prefix.length, rawToken.length - suffix.length);
    if (!core) return rawToken;

    if (core.toLowerCase().startsWith('c/') || core.toLowerCase().startsWith('s/')) {
      const rest = core.slice(2);
      return prefix + (isFirst ? 'C/' : 'c/') + rest + suffix;
    }
    if (core.includes('/')) {
      return prefix + core.split('/').map((part, idx) => formatToken(part, isFirst && idx === 0)).join('/') + suffix;
    }
    if (core.includes('-')) {
      return prefix + core.split('-').map((part, idx) => formatToken(part, isFirst && idx === 0)).join('-') + suffix;
    }

    const lower = core.toLowerCase();
    if (upperWords.has(lower)) return prefix + lower.toUpperCase() + suffix;

    // Palavras que representam unidades isoladas
    if (lower === 'ml' || lower === 'g' || lower === 'kg') return prefix + lower + suffix;
    if (lower === 'l' || lower === 'lt' || lower === 'lts') return prefix + 'L' + suffix;

    // Padrões de volume/peso com número (ex: 350ml, 500g, 1kg)
    if (/^(\d+(?:[.,]\d+)?)(ml|g|kg)$/i.test(core)) {
      const m = core.match(/^(\d+(?:[.,]\d+)?)(ml|g|kg)$/i);
      return prefix + m[1] + m[2].toLowerCase() + suffix;
    }
    // Litros em maiúsculo 'L' (ex: 1L, 2L, 1.5L, 2,25L)
    if (/^(\d+(?:[.,]\d+)?)(l|lt)$/i.test(core)) {
      const m = core.match(/^(\d+(?:[.,]\d+)?)(l|lt)$/i);
      return prefix + m[1] + 'L' + suffix;
    }
    // Multiplicadores de pacote (ex: 12x350ml, 6x350ml, 12x1L)
    if (/^(\d+x\d+(?:[.,]\d+)?)(ml|g|kg)$/i.test(core)) {
      const m = core.match(/^(\d+x\d+(?:[.,]\d+)?)(ml|g|kg)$/i);
      return prefix + m[1].toLowerCase() + m[2].toLowerCase() + suffix;
    }
    if (/^(\d+x\d+(?:[.,]\d+)?)(l|lt)$/i.test(core)) {
      const m = core.match(/^(\d+x\d+(?:[.,]\d+)?)(l|lt)$/i);
      return prefix + m[1].toLowerCase() + 'L' + suffix;
    }

    // Preposições e conectivos em minúsculas (exceto quando é a primeira palavra)
    if (!isFirst && lowerWords.has(lower)) return prefix + lower + suffix;

    // Capitalização padrão (primeira letra maiúscula, restante minúscula)
    return prefix + lower.charAt(0).toUpperCase() + lower.slice(1) + suffix;
  };

  return clean.split(' ').map((w, i) => formatToken(w, i === 0)).join(' ');
};
