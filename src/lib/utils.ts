import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"
import { formatWeightedStock } from "./weight";

// ID seguro: timestamp base-36 + 7 chars aleatórios — collision-safe em multi-terminal
export const generateId = (): string =>
  `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// Quais vendas pertencem a um caixa: usado tanto pelo fechamento de caixa
// quanto pelo Dashboard ("Vendas Hoje") — precisa ser a MESMA regra nos dois
// lugares, senão os totais divergem (raiz do "caixa não bate com as vendas
// do dia"). Vendas sem registerId gravado (pode acontecer na troca de turno)
// caem no fallback por data de abertura + operador.
export function filterSalesForRegister<T extends { registerId?: string | null; date: string | Date; operatorId?: string | null }>(
  sales: T[],
  register: { id: string; openedAt: string | Date; operatorId?: string | null } | null
): T[] {
  if (!register) return [];
  return sales.filter(s => {
    if (s.registerId) return s.registerId === register.id;
    const saleDate = new Date(s.date).getTime();
    const openDate = new Date(register.openedAt).getTime();
    const operatorMatch = !register.operatorId || !s.operatorId || s.operatorId === register.operatorId;
    return saleDate >= openDate && operatorMatch;
  });
}

// Valor de uma venda que efetivamente entra no caixa: sem a taxa de cartão
// (vai pra operadora) e sem a parte "Pagar Depois" (não é dinheiro que
// entrou ainda — vira crédito do cliente). Cobre pagamento simples e
// dividido (ex: "Pix + Pagar Depois"). Mesma regra usada no fechamento de
// caixa (Cashier.tsx/calculateFinancials) — usar aqui evita duas contas
// escritas separadas que divergem quando há venda fiada no dia.
// Sinal de pedido recebido antes (prepaidAmount) também fica de fora: ele já
// entrou no caixa como lançamento próprio, no dia e na forma em que foi pago.
export function getSaleCashNet(sale: { total: number; cardFee?: number | null; paymentMethod?: string | null; splitAmount1?: number | null; splitAmount2?: number | null; prepaidAmount?: number | null }): number {
  const total = (Number(sale.total) || 0) - (Number(sale.prepaidAmount) || 0);
  const fee = Number(sale.cardFee) || 0;
  const pm = String(sale.paymentMethod || '');

  if (pm.includes(' + ')) {
    const methods = pm.split(' + ');
    const amounts = [Number(sale.splitAmount1) || 0, Number(sale.splitAmount2) || 0];
    const pagarDepoisAmt = methods.reduce((acc, method, i) => method === 'Pagar Depois' ? acc + (amounts[i] || 0) : acc, 0);
    return (total - fee) - pagarDepoisAmt;
  }

  if (pm === 'Pagar Depois') return 0;
  return total - fee;
}

// Instâncias criadas uma única vez — Intl.NumberFormat é pesado e não deve ser recriado por chamada
const _fmtBRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const _fmtDec = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const _reNonDigit = /\D/g;
const _reDot = /\./g;
const _reComma = /,/;
const _reNonNum = /[^0-9.-]/g;

export const formatCurrency = (value: number) => _fmtBRL.format(value);

// Hoje na loja, "AAAA-MM-DD" (mesmo formato de promoStart/promoEnd)
export const localToday = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

// "2026-10-05" → "05/10"
export const formatShortDate = (isoDate?: string | null) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ''));
  return m ? `${m[3]}/${m[2]}` : '';
};

// Como o produto é vendido: KIT, ou a unidade cadastrada (UN, CX, KG…); sem
// unidade = UN. Usado no catálogo e nas etiquetas de preço.
const UNIT_ALIASES: Record<string, string> = { UND: 'UN', UNID: 'UN', UNIDADE: 'UN', CAIXA: 'CX' };
export const saleUnitOf = (p: { isKit?: boolean; category?: string | null; unit?: string | null }) => {
  // Kits cadastrados só pela categoria "Kit" (sem marcar isKit) também contam
  if (p.isKit || String(p.category || '').trim().toUpperCase() === 'KIT') return 'KIT';
  const u = String(p.unit || '').trim().toUpperCase().replace(/\.$/, '');
  return UNIT_ALIASES[u] || u || 'UN';
};

export const parseCurrency = (value: string | number) => {
  if (typeof value === 'number') return value;
  if (!value) return 0;
  let s = value.toString().replace(_reDot, '').replace(_reComma, '.').replace(_reNonNum, '');
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
};

export const formatCurrencyInput = (value: string) => {
  if (!value) return '';
  const digits = value.replace(_reNonDigit, '');
  if (!digits) return '';
  return _fmtDec.format(parseInt(digits, 10) / 100);
};

// Máscara progressiva de telefone BR: formata enquanto digita.
// (85) 9864-3849 com 10 dígitos, (85) 98643-8493 com 11 (máximo).
export const formatPhone = (value: string) => {
  if (!value) return '';
  const d = value.replace(/\D/g, '').slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : '';
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
};

// Padronização tipográfica inteligente para nomes de produtos (Title Case)
// Trata marcas, conectivos minúsculos (de, com, sem), unidades técnicas (350ml, 1L, 2L, 500g)
// e siglas preservadas em maiúsculas (IPA, ICE, etc.)
export const formatTitleCase = (str: string): string => {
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

  const formatToken = (rawToken: string, isFirst: boolean): string => {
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
      return prefix + (m ? m[1] + m[2].toLowerCase() : core) + suffix;
    }
    // Litros em maiúsculo 'L' (ex: 1L, 2L, 1.5L, 2,25L)
    if (/^(\d+(?:[.,]\d+)?)(l|lt)$/i.test(core)) {
      const m = core.match(/^(\d+(?:[.,]\d+)?)(l|lt)$/i);
      return prefix + (m ? m[1] + 'L' : core) + suffix;
    }
    // Multiplicadores de pacote (ex: 12x350ml, 6x350ml, 12x1L)
    if (/^(\d+x\d+(?:[.,]\d+)?)(ml|g|kg)$/i.test(core)) {
      const m = core.match(/^(\d+x\d+(?:[.,]\d+)?)(ml|g|kg)$/i);
      return prefix + (m ? m[1].toLowerCase() + m[2].toLowerCase() : core) + suffix;
    }
    if (/^(\d+x\d+(?:[.,]\d+)?)(l|lt)$/i.test(core)) {
      const m = core.match(/^(\d+x\d+(?:[.,]\d+)?)(l|lt)$/i);
      return prefix + (m ? m[1].toLowerCase() + 'L' : core) + suffix;
    }

    // Preposições e conectivos em minúsculas (exceto quando é a primeira palavra)
    if (!isFirst && lowerWords.has(lower)) return prefix + lower + suffix;

    // Capitalização padrão (primeira letra maiúscula, restante minúscula)
    return prefix + lower.charAt(0).toUpperCase() + lower.slice(1) + suffix;
  };

  return clean.split(' ').map((w, i) => formatToken(w, i === 0)).join(' ');
};

// Formata o nome do produto com informações de unidade/fardo e tipografia padronizada
export const formatProductDisplay = (
  productName: string,
  _unit?: string,
  _boxQuantity?: number
): string => {
  if (!productName) return '';
  return formatTitleCase(productName);
};

const BOX_TYPE_ABBR: Record<string, string> = {
  fardo: 'FD', caixa: 'CX', cx: 'CX', fd: 'FD',
  maco: 'MRC', maço: 'MRC', mrc: 'MRC',
  cartela: 'CTLA', ctla: 'CTLA', pack: 'PACK',
  unidade: 'UN', un: 'UN',
};

export const getDisplayQuantity = (qty: number, boxQuantity?: number, isBox?: boolean, boxType?: string, unit?: string): string => {
  if (isBox && boxQuantity && boxQuantity > 1) {
    const key = (boxType || '').toLowerCase();
    const label = BOX_TYPE_ABBR[key] || boxType?.toUpperCase() || 'FD';
    return `${qty / boxQuantity} ${label}`;
  }
  return `${qty} ${unit ? unit.toUpperCase() : 'UN'}`;
};

export const getDisplayPrice = (unitPrice: number, qty: number, boxQuantity?: number, isBox?: boolean): number => {
  if (isBox && boxQuantity && boxQuantity > 0) {
    return unitPrice * boxQuantity;
  }
  return unitPrice;
};

export const formatStockDisplay = (stock: number, boxQuantity?: number, isWeighted?: boolean, boxType?: string): string => {
  if (isWeighted) {
    return formatWeightedStock(stock);
  }
  if (!boxQuantity || boxQuantity <= 1) {
    return `${stock} Unid. em estoque`;
  }

  if (stock <= 0) return '0 em estoque';

  // Strip trailing numbers from boxType (e.g. "fardo 6" → "Fardo", "caixa24" → "Caixa")
  const rawLabel = boxType ? (boxType.charAt(0).toUpperCase() + boxType.slice(1).toLowerCase()) : 'Caixa';
  const label = rawLabel.replace(/\s*\d+\s*$/g, '').trim() || 'Caixa';
  const boxes = Math.floor(stock / boxQuantity);
  const units = stock % boxQuantity;

  const parts = [`${stock} Unid.`];
  if (boxes > 0) parts.push(`(${boxes} ${label}${boxes > 1 ? 's' : ''}${units > 0 ? ` + ${units} Unid.` : ''})`);

  return `${parts.join(' ')} em estoque`;
};

// URL da logo versionada por build: cada deploy gera uma URL nova, furando a
// entrada antiga no cache de borda do Cloudflare sem depender de purge por API.
// fresh=true fura qualquer cache (usado quando a logo acabou de ser alterada).
export const companyLogoUrl = (fresh = false): string => {
  if (fresh) return `/api/company/logo?v=${Date.now()}`;
  const build = typeof __APP_BUILD_TIME__ !== 'undefined'
    ? __APP_BUILD_TIME__.replace(/\D/g, '').slice(0, 14)
    : '';
  return build ? `/api/company/logo?b=${build}` : '/api/company/logo';
};

// Sprint 2 (UX/UI do PDV) — Fase 1: critério de "produto simples", usado no
// PDV pra decidir se um clique no card soma direto no carrinho ou abre o
// modal de quantidade/preço/camada. "Simples" = não há nenhuma decisão real
// pra tomar: preço único, sem peso, sem camada alternativa configurada.
// Promoção ativa NÃO conta como camada — só troca qual é o preço único
// aplicável (mesma regra que getDefaultPrice já usa em pricing.ts), não
// cria uma escolha nova pro operador. Medido em produção (2026-08-25):
// 79 de 164 produtos ativos (48%) se qualificam por este critério.
export type SimpleProductCheck = {
  isWeighted?: boolean;
  isKit?: boolean;
  sellPrice?: number;
  wholesalePrice?: number;
  atacarejoPrice?: number;
  boxPrice?: number;
  boxQuantity?: number;
  repricePrice?: number;
  kitPrice?: number;
};

// Sprint 2 (UX/UI do PDV) — Fase 2: guarda contra clique duplo/acidental no
// atalho de pagamento rápido. O 1º clique preenche o valor e mostra "Confirmar
// X — R$Y"; o 2º clique de verdade finaliza a venda — mas um duplo-clique do
// mouse na mesma posição dispara dois eventos de clique bem próximos no
// tempo, e sem essa guarda isso equivaleria a "preencher + confirmar" sem o
// operador ter realmente decidido duas vezes.
export function shouldConfirmQuickPay(pendingAt: number, now: number, minDelayMs = 400): boolean {
  return now - pendingAt >= minDelayMs;
}

export function isSimpleProduct(product: SimpleProductCheck): boolean {
  return (
    !product.isWeighted &&
    !product.isKit &&
    !((product.wholesalePrice || 0) > 0) &&
    !((product.atacarejoPrice || 0) > 0) &&
    !((product.boxPrice || 0) > 0 && (product.boxQuantity || 0) > 1) &&
    !((product.repricePrice || 0) > 0) &&
    !((product.kitPrice || 0) > 0) &&
    (product.sellPrice || 0) > 0
  );
}

export const formatCpfCnpj = (value: string) => {
  if (!value) return '';
  const digits = value.replace(/\D/g, '');
  
  if (digits.length <= 11) {
    return digits.replace(/(\d{3})(\d{0,3})(\d{0,3})(\d{0,2})/, (match, p1, p2, p3, p4) => {
      let result = p1;
      if (p2) result += `.${p2}`;
      if (p3) result += `.${p3}`;
      if (p4) result += `-${p4}`;
      return result;
    });
  } else {
    return digits.replace(/(\d{2})(\d{0,3})(\d{0,3})(\d{0,4})(\d{0,2})/, (match, p1, p2, p3, p4, p5) => {
      let result = p1;
      if (p2) result += `.${p2}`;
      if (p3) result += `.${p3}`;
      if (p4) result += `/${p4}`;
      if (p5) result += `-${p5}`;
      return result;
    }).slice(0, 18);
  }
};

/**
 * Normaliza uma string para comparações de busca:
 * - Remove acentos e diacríticos (ex.: á -> a, ç -> c, õ -> o)
 * - Converte para minúsculas
 * - Remove espaços extras nas extremidades
 */
export function normalizeSearch(str: string | number | null | undefined): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/**
 * Verifica se um texto (ou array de campos pesquisáveis) atende ao termo de busca:
 * - Insensível a acentuação e maiúsculas/minúsculas ("máfia" acha "MÁFIA", "mafia" acha "MÁFIA")
 * - Permite busca multi-termo por palavras soltas em qualquer ordem (ex: "lata skol" acha "Cerveja Skol Lata")
 */
export function matchesSearch(
  text: string | number | null | undefined | (string | number | null | undefined)[],
  query: string | number | null | undefined
): boolean {
  if (query === null || query === undefined) return true;
  const normQuery = normalizeSearch(query);
  if (!normQuery) return true;

  const targetStr = Array.isArray(text)
    ? text.filter(v => v !== null && v !== undefined).join(' ')
    : String(text ?? '');

  const normTarget = normalizeSearch(targetStr);
  if (!normTarget) return false;

  // Se o alvo contém a busca inteira diretamente
  if (normTarget.includes(normQuery)) return true;

  // Busca por termos individuais separados por espaço
  const tokens = normQuery.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) {
    return tokens.every(token => normTarget.includes(token));
  }

  return false;
}
