// @ts-check
// Datas no horário da loja. O servidor roda em UTC e o navegador pode estar em
// outro fuso; "hoje", "a partir de quando" e "até quando" seguem a loja.

export const STORE_TIMEZONE = 'America/Fortaleza';

const DAY_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: STORE_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const TIME_FMT = new Intl.DateTimeFormat('en-GB', { timeZone: STORE_TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const DATETIME_FMT = new Intl.DateTimeFormat('pt-BR', { timeZone: STORE_TIMEZONE, dateStyle: 'short', timeStyle: 'short' });

/**
 * Dia na loja como "AAAA-MM-DD" (mesmo formato de promoStart/promoEnd e dos
 * campos de data das telas).
 * @param {Date | string | number} [when]
 */
export const storeDay = (when = new Date()) => DAY_FMT.format(new Date(when));

/**
 * Minutos desde a meia-noite, no horário da loja.
 * @param {Date | string | number} [when]
 */
export const storeMinutesOfDay = (when = new Date()) => {
  const [h, m] = TIME_FMT.format(new Date(when)).split(':').map(Number);
  return h * 60 + m;
};

/**
 * "dd/mm/aaaa hh:mm" no horário da loja (para textos gravados pelo servidor).
 * @param {Date | string | number} when
 */
export const formatStoreDateTime = (when) => DATETIME_FMT.format(new Date(when));
