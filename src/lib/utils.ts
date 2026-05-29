import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"
import { formatWeightedStock } from "./weight";

// ID seguro: timestamp base-36 + 7 chars aleatórios — collision-safe em multi-terminal
export const generateId = (): string =>
  `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export const formatCurrency = (value: number) => {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  }).format(value);
};

export const parseCurrency = (value: string | number) => {
  if (typeof value === 'number') return value;
  if (!value) return 0;
  
  // Remove dots (thousand separators)
  let cleanStr = value.toString().replace(/\./g, '');
  // Replace comma with dot for parsing
  cleanStr = cleanStr.replace(',', '.');
  // Remove any other non-numeric characters except dot and minus
  cleanStr = cleanStr.replace(/[^0-9.-]/g, '');
  
  const number = parseFloat(cleanStr);
  return isNaN(number) ? 0 : number;
};

export const formatCurrencyInput = (value: string) => {
  if (!value) return '';

  // Remove tudo que não é dígito
  const digits = value.replace(/\D/g, '');

  if (!digits) return '';

  // Converte para número e divide por 100 para ter os centavos
  const numberValue = parseInt(digits, 10) / 100;

  // Formata no padrão brasileiro (ex: 1.000,00)
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(numberValue);
};

export const formatPhone = (value: string) => {
  if (!value) return '';
  const digits = value.replace(/\D/g, '');

  if (digits.length <= 10) {
    return digits.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3');
  }
  return digits.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3');
};

// Formata o nome do produto com informações de unidade/fardo
export const formatProductDisplay = (
  productName: string,
  unit?: string,
  boxQuantity?: number
): string => {
  if (!productName) return '';
  return productName;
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
