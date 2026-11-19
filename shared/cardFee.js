// @ts-check
// Taxa de cartão (maquininha Ton): tabela por bandeira/parcelas, cálculo da
// taxa repassada ao cliente, extração da taxa embutida num valor bruto e o
// resumo de taxa de uma venda. Regras puras — usadas pelo site e prontas para
// o servidor.

import { isCardMethod } from './paymentMethods.js';

/**
 * @typedef {'visa_master'|'elo_amex'} CardBrandId
 * @typedef {'percent'|'fixed'} CardFeeType
 * @typedef {{ label: string, debito: number, creditoVista: number, parcelado: Record<string, number> }} CardBrandRates
 * @typedef {{ provider: string, planName: string, passCardFeeToCustomer?: boolean,
 *   defaultBrand?: CardBrandId, brands: Record<CardBrandId, CardBrandRates> }} CardFeesConfig
 * @typedef {{ cardFeesConfig?: string|null, passCardFeeToCustomer?: boolean|null,
 *   debitoFeeType?: CardFeeType, debitoFeeValue?: number,
 *   creditoFeeType?: CardFeeType, creditoFeeValue?: number,
 *   parceladoFeeType?: CardFeeType, parceladoFeeValue?: number }} CardFeeSettings
 * @typedef {{ brand?: CardBrandId|null, installments?: number|null }} CardFeeCalcOptions
 * @typedef {{ type: CardFeeType, val: number, brand: CardBrandId, brandLabel: string, installments: number }} CardFeeRateInfo
 */

/** Plano Ton "De R$ 6 mil a R$ 10 mil (Recebe na hora)". @type {Record<CardBrandId, CardBrandRates>} */
const TON_6K_10K_RATES = {
  visa_master: {
    label: 'Mastercard e Visa',
    debito: 1.34,
    creditoVista: 3.31,
    parcelado: {
      '2': 7.18, '3': 8.56, '4': 9.44, '5': 10.31, '6': 11.17,
      '7': 12.00, '8': 12.50, '9': 12.55, '10': 12.58, '11': 12.61,
      '12': 12.66, '13': 13.80, '14': 14.75, '15': 15.65, '16': 17.15,
      '17': 17.98, '18': 18.98, '19': 19.48, '20': 19.98, '21': 20.48,
    },
  },
  elo_amex: {
    label: 'Elo e Amex',
    debito: 2.63,
    creditoVista: 4.60,
    parcelado: {
      '2': 8.62, '3': 10.00, '4': 10.88, '5': 11.75, '6': 12.61,
      '7': 13.44, '8': 13.94, '9': 13.99, '10': 14.17, '11': 14.86,
      '12': 14.95, '13': 16.09, '14': 17.04, '15': 17.94, '16': 19.44,
      '17': 20.27, '18': 21.27, '19': 21.77, '20': 22.27, '21': 22.77,
    },
  },
};

/** @type {CardFeesConfig} */
export const DEFAULT_TON_CARD_FEES_CONFIG = {
  provider: 'Ton',
  planName: 'De R$ 6 mil a R$ 10 mil (Recebe na hora)',
  passCardFeeToCustomer: false,
  defaultBrand: 'visa_master',
  brands: TON_6K_10K_RATES,
};

/**
 * Taxas "planas" antigas (debitoFeeValue/creditoFeeValue/parceladoFeeValue):
 * espelham Visa/Master à vista e 2x da tabela Ton.
 */
export const DEFAULT_FLAT_CARD_FEES = Object.freeze({
  debito: TON_6K_10K_RATES.visa_master.debito,
  credito: TON_6K_10K_RATES.visa_master.creditoVista,
  parcelado: TON_6K_10K_RATES.visa_master.parcelado['2'],
});

/** @param {CardBrandId} brand */
const brandDisplayLabel = (brand) => (brand === 'elo_amex' ? 'Elo / Amex' : 'Visa / Master');

/**
 * @param {CardFeeSettings | null | undefined} [settings]
 * @returns {CardFeesConfig}
 */
export const parseCardFeesConfig = (settings) => {
  const raw = settings?.cardFeesConfig;
  if (raw && typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.brands) {
        return {
          provider: parsed.provider || DEFAULT_TON_CARD_FEES_CONFIG.provider,
          planName: parsed.planName || DEFAULT_TON_CARD_FEES_CONFIG.planName,
          passCardFeeToCustomer:
            settings?.passCardFeeToCustomer !== undefined
              ? Boolean(settings.passCardFeeToCustomer)
              : Boolean(parsed.passCardFeeToCustomer),
          defaultBrand: parsed.defaultBrand === 'elo_amex' ? 'elo_amex' : 'visa_master',
          brands: {
            visa_master: {
              label: parsed.brands.visa_master?.label || TON_6K_10K_RATES.visa_master.label,
              debito: Number(parsed.brands.visa_master?.debito ?? TON_6K_10K_RATES.visa_master.debito),
              creditoVista: Number(parsed.brands.visa_master?.creditoVista ?? TON_6K_10K_RATES.visa_master.creditoVista),
              parcelado: {
                ...TON_6K_10K_RATES.visa_master.parcelado,
                ...(parsed.brands.visa_master?.parcelado || {}),
              },
            },
            elo_amex: {
              label: parsed.brands.elo_amex?.label || TON_6K_10K_RATES.elo_amex.label,
              debito: Number(parsed.brands.elo_amex?.debito ?? TON_6K_10K_RATES.elo_amex.debito),
              creditoVista: Number(parsed.brands.elo_amex?.creditoVista ?? TON_6K_10K_RATES.elo_amex.creditoVista),
              parcelado: {
                ...TON_6K_10K_RATES.elo_amex.parcelado,
                ...(parsed.brands.elo_amex?.parcelado || {}),
              },
            },
          },
        };
      }
    } catch {
      // fallback below
    }
  }
  return {
    ...DEFAULT_TON_CARD_FEES_CONFIG,
    passCardFeeToCustomer: Boolean(settings?.passCardFeeToCustomer),
    brands: {
      visa_master: {
        ...TON_6K_10K_RATES.visa_master,
        debito: settings?.debitoFeeValue && settings.debitoFeeValue > 0 ? settings.debitoFeeValue : TON_6K_10K_RATES.visa_master.debito,
        creditoVista: settings?.creditoFeeValue && settings.creditoFeeValue > 0 ? settings.creditoFeeValue : TON_6K_10K_RATES.visa_master.creditoVista,
        parcelado: {
          ...TON_6K_10K_RATES.visa_master.parcelado,
          ...(settings?.parceladoFeeValue && settings.parceladoFeeValue > 0 ? { '2': settings.parceladoFeeValue } : {}),
        },
      },
      elo_amex: {
        ...TON_6K_10K_RATES.elo_amex,
        parcelado: { ...TON_6K_10K_RATES.elo_amex.parcelado },
      },
    },
  };
};

/**
 * Altera uma taxa de uma bandeira (débito, crédito à vista ou parcela "N") e
 * devolve novas configurações. Em Visa/Master também atualiza as taxas planas.
 * @template {CardFeeSettings} T
 * @param {T} settings
 * @param {CardBrandId} brand
 * @param {'debito'|'creditoVista'|string} field
 * @param {number} value
 * @returns {T}
 */
export const withBrandRate = (settings, brand, field, value) => {
  const currentCfg = parseCardFeesConfig(settings);
  const targetBrand = { ...currentCfg.brands[brand], parcelado: { ...currentCfg.brands[brand].parcelado } };
  if (field === 'debito') targetBrand.debito = value;
  else if (field === 'creditoVista') targetBrand.creditoVista = value;
  else targetBrand.parcelado[field] = value;

  const nextCfg = {
    ...currentCfg,
    brands: {
      ...currentCfg.brands,
      [brand]: targetBrand,
    },
  };
  /** @type {T} */
  const nextSettings = {
    ...settings,
    cardFeesConfig: JSON.stringify(nextCfg),
  };
  if (brand === 'visa_master') {
    if (field === 'debito') {
      nextSettings.debitoFeeType = 'percent';
      nextSettings.debitoFeeValue = value;
    } else if (field === 'creditoVista') {
      nextSettings.creditoFeeType = 'percent';
      nextSettings.creditoFeeValue = value;
    } else if (field === '2') {
      nextSettings.parceladoFeeType = 'percent';
      nextSettings.parceladoFeeValue = value;
    }
  }
  return nextSettings;
};

/**
 * Volta para a tabela oficial Ton (mantém a escolha de repassar a taxa).
 * @template {CardFeeSettings} T
 * @param {T} settings
 * @returns {T}
 */
export const withOfficialTonRates = (settings) => ({
  ...settings,
  debitoFeeType: 'percent',
  debitoFeeValue: DEFAULT_FLAT_CARD_FEES.debito,
  creditoFeeType: 'percent',
  creditoFeeValue: DEFAULT_FLAT_CARD_FEES.credito,
  parceladoFeeType: 'percent',
  parceladoFeeValue: DEFAULT_FLAT_CARD_FEES.parcelado,
  cardFeesConfig: JSON.stringify({
    ...DEFAULT_TON_CARD_FEES_CONFIG,
    passCardFeeToCustomer: Boolean(settings.passCardFeeToCustomer),
  }),
});

/**
 * @param {string} method
 * @param {CardFeeSettings | null} settings
 * @param {CardFeeCalcOptions} [options]
 * @returns {CardFeeRateInfo}
 */
export const getCardFeeRateInfo = (method, settings, options) => {
  /** @type {CardBrandId} */
  const brand = options?.brand === 'elo_amex' ? 'elo_amex' : 'visa_master';
  const brandLabel = brandDisplayLabel(brand);
  const m = (method || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const inst = m === 'credito parcelado' ? Math.min(21, Math.max(2, Number(options?.installments) || 2)) : 1;

  if (!settings) {
    return { type: 'percent', val: 0, brand, brandLabel, installments: inst };
  }

  const hasTonConfig = Boolean(settings.cardFeesConfig);
  const hasExplicitOptions = Boolean(options?.brand || options?.installments);

  if (hasTonConfig || hasExplicitOptions) {
    const cfg = parseCardFeesConfig(settings);
    const brandRates = cfg.brands[brand] || cfg.brands.visa_master;
    if (m === 'debito') {
      if (!hasExplicitOptions && settings.debitoFeeType === 'fixed') {
        return { type: 'fixed', val: settings.debitoFeeValue || 0, brand, brandLabel, installments: 1 };
      }
      const val = brand === 'visa_master' && !hasTonConfig && settings.debitoFeeValue != null
        ? settings.debitoFeeValue
        : brandRates.debito;
      return { type: 'percent', val: Number(val) || 0, brand, brandLabel, installments: 1 };
    }
    if (m === 'credito' || m === 'cartao') {
      if (!hasExplicitOptions && settings.creditoFeeType === 'fixed') {
        return { type: 'fixed', val: settings.creditoFeeValue || 0, brand, brandLabel, installments: 1 };
      }
      const val = brand === 'visa_master' && !hasTonConfig && settings.creditoFeeValue != null
        ? settings.creditoFeeValue
        : brandRates.creditoVista;
      return { type: 'percent', val: Number(val) || 0, brand, brandLabel, installments: 1 };
    }
    if (m === 'credito parcelado') {
      if (!hasExplicitOptions && settings.parceladoFeeType === 'fixed') {
        return { type: 'fixed', val: settings.parceladoFeeValue || 0, brand, brandLabel, installments: inst };
      }
      const val = brand === 'visa_master' && !hasTonConfig && inst === 2 && settings.parceladoFeeValue != null
        ? settings.parceladoFeeValue
        : (brandRates.parcelado[String(inst)] ?? brandRates.parcelado['2'] ?? 0);
      return { type: 'percent', val: Number(val) || 0, brand, brandLabel, installments: inst };
    }
    return { type: 'percent', val: 0, brand, brandLabel, installments: 1 };
  }

  if (m === 'debito') {
    return { type: settings.debitoFeeType || 'percent', val: settings.debitoFeeValue || 0, brand, brandLabel, installments: 1 };
  }
  if (m === 'credito' || m === 'cartao') {
    return { type: settings.creditoFeeType || 'percent', val: settings.creditoFeeValue || 0, brand, brandLabel, installments: 1 };
  }
  if (m === 'credito parcelado') {
    return { type: settings.parceladoFeeType || 'percent', val: settings.parceladoFeeValue || 0, brand, brandLabel, installments: inst };
  }
  return { type: 'percent', val: 0, brand, brandLabel, installments: 1 };
};

/**
 * Taxa de cartão sobre um valor base (mínimo R$ 0,01 quando há taxa %).
 * @param {number} baseAmount
 * @param {string} method
 * @param {CardFeeSettings | null} settings
 * @param {CardFeeCalcOptions} [options]
 * @returns {number}
 */
export const computeCardFee = (baseAmount, method, settings, options) => {
  if (!settings || baseAmount <= 0) return 0;
  const { type, val } = getCardFeeRateInfo(method, settings, options);
  if (val <= 0) return 0;
  if (type === 'fixed') return val;
  const raw = (baseAmount * val) / 100;
  return Math.max(0.01, parseFloat(raw.toFixed(2)));
};

/**
 * Identifica se um produto ou item de venda é cigarro/tabacaria
 * (tanto vendido na unidade avulsa quanto na carteira/maço/caixa).
 * Cigarros sempre repassam a taxa do cartão (Débito, Crédito, Crédito Parcelado)
 * ao cliente, mesmo quando `passCardFeeToCustomer` geral da loja está desativado.
 * @param {{ name?: string|null, category?: string|null, unit?: string|null, boxType?: string|null } | null} [item]
 * @returns {boolean}
 */
export const isCigaretteProduct = (item) => {
  if (!item) return false;
  /** @param {string | null | undefined} s */
  const norm = (s) =>
    String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .trim();

  const cat = norm(item.category);
  if (cat.includes('cigarro') || cat.includes('tabacaria') || cat.includes('tabaco') || cat.includes('fumigeno') || cat.includes('fumo')) {
    return true;
  }

  const unit = norm(item.unit);
  const boxType = norm(item.boxType);
  if (unit === 'mrc' || unit === 'maco' || unit === 'carteira' || boxType === 'mrc' || boxType === 'maco' || boxType === 'carteira') {
    return true;
  }

  const name = norm(item.name);
  return /\b(cigarro|cigarros|carteira|maco|dunhill|carlton|marlboro|malboro|rothmans|lucky\s*strike|hollywood|minister|derby|kent|chesterfield|gudang|sampoerna|palheiro|paieiro|camel)\b/i.test(name);
};

/**
 * Extrai a taxa de cartão que está embutida num valor bruto (repasse simples adicionado ao cliente).
 * Se o valor bruto é G = B + (B * v / 100) = B * (1 + v / 100),
 * então B = G / (1 + v / 100), e a taxa é G - B = G * (v / (100 + v)).
 * @param {number} grossAmount
 * @param {string} method
 * @param {CardFeeSettings | null} settings
 * @param {CardFeeCalcOptions} [options]
 * @returns {number}
 */
export const extractCardFeeFromGross = (grossAmount, method, settings, options) => {
  if (!settings || grossAmount <= 0) return 0;
  const { type, val } = getCardFeeRateInfo(method, settings, options);
  if (val <= 0) return 0;
  if (type === 'fixed') return Math.min(val, grossAmount);
  const fee = grossAmount * (val / (100 + val));
  return parseFloat(fee.toFixed(2));
};

/**
 * @typedef {{
 *   hasCard: boolean,
 *   cardMethods: string[],
 *   brand: CardBrandId,
 *   brandLabel: string,
 *   installments: number,
 *   ratePct: number,
 *   passedToCustomer: boolean,
 *   customerFee: number,
 *   machineFee: number,
 *   cardGrossAmount: number,
 *   netFromMachine: number,
 *   saleNetTotal: number,
 * }} SaleCardFeeInfo
 * customerFee: taxa repassada ao cliente (embutida em sale.total);
 * machineFee: taxa descontada pela maquininha (Ton);
 * cardGrossAmount: valor passado na maquininha;
 * netFromMachine: valor líquido que a loja recebe da maquininha;
 * saleNetTotal: total líquido da venda após taxa da maquininha.
 */

/**
 * Calcula para qualquer venda (com ou sem repasse de taxa ao cliente) o valor
 * cobrado na maquininha, a taxa da maquininha Ton e o valor líquido a receber.
 * @param {{ total: number, paymentMethod?: string|null, cardFee?: number|null, cardMachineFee?: number|null,
 *   cardBrand?: string|null, cardInstallments?: number|null, splitAmount1?: number|null,
 *   splitAmount2?: number|null, prepaidAmount?: number|null }} sale
 * @param {CardFeeSettings | null} settings
 * @returns {SaleCardFeeInfo}
 */
export const getSaleCardFeeInfo = (sale, settings) => {
  const pm = String(sale.paymentMethod || '');
  const methods = pm.includes(' + ') ? pm.split(' + ').map(s => s.trim()) : [pm];
  const cardMethods = methods.filter(isCardMethod);
  /** @type {CardBrandId} */
  const brand = sale.cardBrand === 'elo_amex' ? 'elo_amex' : 'visa_master';
  const brandLabel = brandDisplayLabel(brand);
  const installments = Number(sale.cardInstallments) || (cardMethods.includes('Crédito Parcelado') ? 2 : 1);
  const total = Number(sale.total) || 0;
  const customerFee = Math.round((Number(sale.cardFee) || 0) * 100) / 100;

  if (cardMethods.length === 0) {
    return {
      hasCard: false,
      cardMethods: [],
      brand,
      brandLabel,
      installments: 1,
      ratePct: 0,
      passedToCustomer: false,
      customerFee: 0,
      machineFee: 0,
      cardGrossAmount: 0,
      netFromMachine: 0,
      saleNetTotal: total,
    };
  }

  let cardGrossAmount = 0;
  let computedMachineFee = 0;
  let primaryRatePct = 0;

  if (pm.includes(' + ') && (sale.splitAmount1 != null || sale.splitAmount2 != null)) {
    const amounts = [Number(sale.splitAmount1) || 0, Number(sale.splitAmount2) || 0];
    methods.forEach((m, idx) => {
      if (isCardMethod(m)) {
        const legAmt = Math.max(0, amounts[idx] || 0);
        cardGrossAmount += legAmt;
        const rateInfo = getCardFeeRateInfo(m, settings, { brand, installments });
        if (primaryRatePct === 0) primaryRatePct = rateInfo.val;
        computedMachineFee += computeCardFee(legAmt, m, settings, { brand, installments });
      }
    });
  } else {
    const due = Math.max(0, total - (Number(sale.prepaidAmount) || 0));
    cardGrossAmount = due;
    const primaryMethod = cardMethods[0];
    const rateInfo = getCardFeeRateInfo(primaryMethod, settings, { brand, installments });
    primaryRatePct = rateInfo.val;
    computedMachineFee = computeCardFee(due, primaryMethod, settings, { brand, installments });
  }

  cardGrossAmount = Math.round(cardGrossAmount * 100) / 100;
  const savedMachineFee = Number(sale.cardMachineFee) || 0;
  // Venda anterior ao controle Ton (sem bandeira e sem taxa da máquina gravadas):
  // não recalcula com a tabela atual — usa só a taxa que foi gravada na época.
  // Assim relatórios e caixas de meses passados não mudam.
  const isLegacySale = !sale.cardBrand && savedMachineFee <= 0;
  const machineFee = Math.round(
    (savedMachineFee > 0 ? savedMachineFee
      : customerFee > 0 ? customerFee
      : isLegacySale ? 0
      : computedMachineFee) * 100
  ) / 100;
  if (isLegacySale && machineFee === 0) primaryRatePct = 0;
  const netFromMachine = Math.max(0, Math.round((cardGrossAmount - machineFee) * 100) / 100);
  const saleNetTotal = Math.max(0, Math.round((total - machineFee) * 100) / 100);

  return {
    hasCard: true,
    cardMethods,
    brand,
    brandLabel,
    installments,
    ratePct: primaryRatePct,
    passedToCustomer: customerFee > 0,
    customerFee,
    machineFee,
    cardGrossAmount,
    netFromMachine,
    saleNetTotal,
  };
};

/**
 * Reconstrói os lançamentos de caixa (CashFlow) a partir dos dados de pagamento
 * gravados numa Sale ou num Presale pré-finalizado. Usado tanto ao concluir uma
 * venda na hora (POS) quanto ao confirmar depois um pedido pré-finalizado
 * (troco/maquininha pendente) — mesma convenção de "paymentMethod.split(' + ')"
 * já usada para exibir pagamentos divididos em Sales.tsx.
 * @param {{ paymentMethod: string, total: number, cardFee?: number, splitAmount1?: number|null,
 *   splitAmount2?: number|null, registerId?: string|null, companySettings: CardFeeSettings | null,
 *   descriptionPrefix?: string, newId: () => string }} params
 * @returns {Array<{ id: string, type: 'in', amount: number, description: string, date: string,
 *   registerId: string, paymentMethod: string }>}
 */
export const buildPaymentCashFlowEntries = (params) => {
  const { paymentMethod, total, cardFee = 0, splitAmount1, splitAmount2, registerId, companySettings, descriptionPrefix = 'Venda', newId } = params;
  if (!registerId || !paymentMethod || paymentMethod === 'Pagar Depois') return [];
  const now = new Date().toISOString();

  if (splitAmount1 != null && splitAmount2 != null) {
    const parts = paymentMethod.split(' + ');
    /** @type {Array<[string, number]>} */
    const legs = [[parts[0] || paymentMethod, splitAmount1], [parts[1] || paymentMethod, splitAmount2]];
    const shouldExtractFee = cardFee > 0 || (companySettings?.passCardFeeToCustomer ?? (companySettings?.cardFeesConfig ? false : true));
    return legs
      .filter(([, amt]) => amt > 0)
      .map(([method, amt]) => ({
        id: newId(),
        type: /** @type {'in'} */ ('in'),
        amount: isCardMethod(method) && shouldExtractFee
          ? Math.round((amt - extractCardFeeFromGross(amt, method, companySettings)) * 100) / 100
          : amt,
        description: `${descriptionPrefix} - ${method}`,
        date: now,
        registerId,
        paymentMethod: method,
      }));
  }

  const net = isCardMethod(paymentMethod) ? Math.round((total - cardFee) * 100) / 100 : total;
  return [{ id: newId(), type: 'in', amount: net, description: `${descriptionPrefix} - ${paymentMethod}`, date: now, registerId, paymentMethod }];
};
