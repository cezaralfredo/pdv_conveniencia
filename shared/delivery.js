// @ts-check
// Entrega do catálogo: horário limite e taxa por faixa de distância. O
// catálogo mostra a taxa; o servidor confere a mesma regra ao gravar o pedido.

import { storeMinutesOfDay } from './dates.js';

/** @typedef {{ maxKm: number, fee: number }} DeliveryTier */

const EARLY_MORNING_END = 6 * 60;

/** "HH:MM" configurado em deliveryUntil, ou null. @param {string | null | undefined} value */
export const parseDeliveryUntil = (value) => {
  const v = String(value || '').trim();
  return /^\d{1,2}:\d{2}$/.test(v) ? v : null;
};

/**
 * Depois de deliveryUntil (e na madrugada, até 06:00), a entrega e a taxa são
 * combinadas com o atendente. Hora da loja.
 * @param {string | null | undefined} deliveryUntil
 * @param {Date} [now]
 */
export const isAfterDeliveryCutoff = (deliveryUntil, now = new Date()) => {
  const until = parseDeliveryUntil(deliveryUntil);
  if (!until) return false;
  const [h, m] = until.split(':').map(Number);
  const limit = h * 60 + m;
  const nowMins = storeMinutesOfDay(now);
  return limit < EARLY_MORNING_END
    ? (nowMins >= limit && nowMins < EARLY_MORNING_END)
    : (nowMins >= limit || nowMins < EARLY_MORNING_END);
};

/**
 * Faixas de entrega gravadas em CompanySettings.deliveryTiers (JSON),
 * ordenadas da mais perto para a mais longe. JSON inválido = sem faixas.
 * @param {string | null | undefined} json
 * @returns {DeliveryTier[]}
 */
export const parseDeliveryTiers = (json) => {
  try {
    const list = JSON.parse(json || '[]');
    if (!Array.isArray(list)) return [];
    return list
      .map(t => ({ maxKm: Number(t?.maxKm) || 0, fee: Math.round((Number(t?.fee) || 0) * 100) / 100 }))
      .sort((a, b) => a.maxKm - b.maxKm);
  } catch {
    return [];
  }
};

/** A faixa que cobre a distância, ou null (fora da área). @param {DeliveryTier[]} tiers @param {number} distanceKm */
export const deliveryTierFor = (tiers, distanceKm) => tiers.find(t => distanceKm <= t.maxKm) || null;

/**
 * Entrega grátis só a partir de um mínimo em produtos: abaixo dele, quem está
 * na faixa grátis paga a taxa da faixa seguinte.
 * @param {DeliveryTier[]} tiers
 */
export const freeDeliveryInfo = (tiers) => {
  const freeTier = tiers.find(t => t.fee === 0) || null;
  const after = freeTier ? freeTier.maxKm : -Infinity;
  const feeBelowMinimum = tiers.find(t => t.fee > 0 && t.maxKm > after)?.fee ?? 0;
  return { freeTier, feeBelowMinimum };
};

/**
 * Taxa cobrada: a da faixa, exceto faixa grátis com o pedido abaixo do mínimo.
 * @param {number} tierFee
 * @param {number} subtotal
 * @param {DeliveryTier[]} tiers
 * @param {number | null | undefined} freeDeliveryMinOrder
 */
export const chargedDeliveryFee = (tierFee, subtotal, tiers, freeDeliveryMinOrder) => {
  const minimum = Math.max(0, Number(freeDeliveryMinOrder) || 0);
  if (tierFee !== 0 || minimum <= 0 || subtotal + 0.004 >= minimum) return tierFee;
  const { feeBelowMinimum } = freeDeliveryInfo(tiers);
  return feeBelowMinimum > 0 ? feeBelowMinimum : tierFee;
};
