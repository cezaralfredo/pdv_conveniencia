// @ts-check
// "Cliente vai pagar em" — dia combinado para o cliente pagar um pedido
// (Presale.paymentDueDate), escolhido ao Salvar Pedido no PDV.
// Guardado como "AAAA-MM-DD" no dia da loja (sem hora/fuso): é uma data
// combinada, não um instante.
import { storeDay } from './dates.js';

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Normaliza o valor recebido: "AAAA-MM-DD" válido ou null.
 * @param {unknown} value
 * @returns {string | null}
 */
export const normalizeDueDate = (value) => {
  if (value == null) return null;
  const s = String(value).trim().slice(0, 10);
  const m = ISO_DAY.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  // 2026-02-31 etc. não existe
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  if (y < 2000 || y > 2100) return null;
  return s;
};

/**
 * Soma dias a um "AAAA-MM-DD".
 * @param {string} day
 * @param {number} days
 */
export const addDays = (day, days) => {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
};

/** Diferença em dias inteiros (b - a) entre dois "AAAA-MM-DD". */
const diffDays = (/** @type {string} */ a, /** @type {string} */ b) => {
  const toUtc = (/** @type {string} */ s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000);
};

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/**
 * "05/12/2026" (completo) ou "05/12" (curto).
 * @param {string} day
 * @param {{ short?: boolean }} [opts]
 */
export const formatDueDate = (day, { short = false } = {}) => {
  const [y, m, d] = day.split('-');
  return short ? `${d}/${m}` : `${d}/${m}/${y}`;
};

/**
 * Situação do pagamento combinado, relativa a hoje (dia da loja).
 * - late: data já passou ("Venceu 03/12 · 2 dias")
 * - today: vence hoje
 * - soon/future: amanhã ou depois
 * @param {unknown} value
 * @param {string} [today]
 * @returns {null | { day: string, status: 'late' | 'today' | 'soon' | 'future', days: number, label: string }}
 */
export const dueInfo = (value, today = storeDay()) => {
  const day = normalizeDueDate(value);
  if (!day) return null;
  const days = diffDays(today, day);
  const [y, m, d] = day.split('-').map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  if (days < 0) {
    const late = -days;
    return { day, status: 'late', days, label: `Venceu ${formatDueDate(day, { short: true })} · ${late} ${late === 1 ? 'dia' : 'dias'}` };
  }
  if (days === 0) return { day, status: 'today', days, label: 'Paga hoje' };
  if (days === 1) return { day, status: 'soon', days, label: `Paga amanhã (${weekday})` };
  return { day, status: 'future', days, label: `Paga em ${formatDueDate(day, { short: true })} (${weekday})` };
};
