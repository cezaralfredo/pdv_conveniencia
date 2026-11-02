/**
 * src/lib/pricing.ts
 *
 * Motor de precificação puro do Geladão Sul.
 * Sem acesso a DOM, React state ou store global.
 * Todas as entradas são parâmetros; todas as saídas são valores simples.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Todos os tiers de preço disponíveis em um produto. */
export type PriceMode =
  | 'unit'         // varejo padrão (sellPrice)
  | 'wholesale'    // atacado (wholesalePrice — por qty automático ou manual)
  | 'atacarejo'    // atacarejo (atacarejoPrice — por qty automático)
  | 'box'          // caixa/fardo varejo (boxPrice — preço pela caixa inteira)
  | 'wholesaleBox' // caixa/fardo atacado (wholesaleBoxPrice)
  | 'kit'          // kit/combo (kitPrice)
  | 'promo'        // preço promocional ativo (promoPrice)
  | 'reprice'      // repreço especial (repricePrice)
  | 'weight';      // produto pesável — cobrado por kg (pricePerKg)

/** Canal de venda — pode alterar qual preço base é usado. */
export type SalesChannel = 'pos' | 'ifood' | 'ze' | 'catalog';

/**
 * Campos de um produto necessários para cálculo de preço.
 * Intencionalmente separado do tipo Product do store para que
 * pricing.ts não dependa de nenhum módulo fora de src/lib.
 */
export type ProductPricingData = {
  id: string;
  sellPrice: number;
  wholesalePrice?: number;     // preço unitário atacado
  wholesaleMinQty?: number;    // qty mínima para ativar atacado automático (0 = manual apenas)
  atacarejoPrice?: number;     // preço unitário atacarejo
  atacarejoMinQty?: number;    // qty mínima para ativar atacarejo automático (0 = manual apenas)
  boxPrice?: number;           // preço da caixa/fardo inteiro (varejo)
  wholesaleBoxPrice?: number;  // preço da caixa/fardo inteiro (atacado)
  boxQuantity?: number;        // unidades por caixa/fardo
  boxType?: string;            // 'fardo' | 'caixa' | 'maço'
  promoPrice?: number;         // preço promocional por unidade
  promoActive?: boolean;       // se true, promoPrice sobrescreve sellPrice no varejo
  repricePrice?: number;       // repreço — usado em vendas especiais
  kitPrice?: number;           // preço do kit/combo
  isKit?: boolean;
  isWeighted?: boolean;        // produto vendido por peso
  pricePerKg?: number;         // preço por kg (produtos pesáveis)
  packageWeightGrams?: number; // gramas por pacote (ex: linguiça 5.000 g)
  ifoodPrice?: number;         // preço para o canal iFood
  ifoodCommission?: number;    // comissão iFood em % (para cálculo de margem externa)
};

/**
 * Campos mínimos de um item do carrinho necessários para
 * re-avaliação automática de preço ao mudar a quantidade.
 * Genérico (<T extends CartItemForPricing>) para preservar
 * todos os campos extras de SaleItem sem dependência desse tipo.
 */
export type CartItemForPricing = {
  productId: string;
  price: number;
  quantity: number;
  isBox?: boolean;
  isKit?: boolean;
  isWeighted?: boolean;
  isWholesale?: boolean;
  isAtacarejo?: boolean;
  overrideAuthToken?: string;
  priceOverride?: any;
};

/** Entrada para calculatePrice. */
export type PricingInput = {
  product: ProductPricingData;
  quantity: number;
  /** Modo explícito (operador escolheu um tier manualmente). Omitir = auto por qty. */
  mode?: PriceMode;
  /** Canal de venda — iFood usa ifoodPrice se configurado. */
  channel?: SalesChannel;
  /**
   * Cliente com acordo de atacado selecionado — quando true e o produto tem
   * wholesalePrice configurado, o tier automático (sem `mode` explícito)
   * entra em atacado direto, ignorando wholesaleMinQty (mesma regra do
   * atacado manual). Não afeta `mode` explícito nem produtos sem wholesalePrice.
   */
  preferWholesale?: boolean;
};

/** Resultado do cálculo de preço. */
export type PricingResult = {
  /** Preço por unidade (ou por kg para produtos pesáveis). */
  price: number;
  /** Tier ativo. */
  mode: PriceMode;
  /** true quando o tier é atacado ou caixa atacado. */
  isWholesale: boolean;
  /** true quando o tier é atacarejo. */
  isAtacarejo: boolean;
};

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

const n = (v: unknown): number => Number(v || 0);

// ---------------------------------------------------------------------------
// resolveUnitPriceTier
// ---------------------------------------------------------------------------

/**
 * Determina qual tier de preço se aplica a itens de UNIDADE
 * (não caixa, não kit, não pesável) dado o total de unidades no carrinho.
 *
 * Ordem de prioridade automática:
 *   1. Atacado    — wholesaleMinQty > 0 e quantity ≥ wholesaleMinQty
 *   2. Atacarejo  — atacarejoMinQty > 0 e quantity ≥ atacarejoMinQty
 *   3. Promoção   — promoActive = true e promoPrice > 0
 *   4. Varejo     — fallback (sellPrice)
 *
 * Importante: tiers com minQty = 0 são "manuais" — o operador os
 * ativa explicitamente e NÃO são ativados por quantidade automática.
 */
export function resolveUnitPriceTier(
  product: ProductPricingData,
  quantity: number,
  preferWholesale = false,
): { mode: PriceMode; price: number; isWholesale: boolean; isAtacarejo: boolean } {
  const sellPrice      = n(product.sellPrice);
  const wholesalePrice = n(product.wholesalePrice);
  const wholesaleMinQty = n(product.wholesaleMinQty);
  const atacarejoPrice  = n(product.atacarejoPrice);
  const atacarejoMinQty = n(product.atacarejoMinQty);

  // Cliente com acordo de atacado: entra direto no tier, igual ao atacado manual
  if (preferWholesale && wholesalePrice > 0) {
    return { mode: 'wholesale', price: wholesalePrice, isWholesale: true, isAtacarejo: false };
  }

  // Atacado automático: tem qty mínima configurada e quantidade atingiu o limiar
  if (wholesaleMinQty > 0 && wholesalePrice > 0 && quantity >= wholesaleMinQty) {
    return { mode: 'wholesale', price: wholesalePrice, isWholesale: true, isAtacarejo: false };
  }

  // Atacarejo automático: idem para o tier de atacarejo
  if (atacarejoMinQty > 0 && atacarejoPrice > 0 && quantity >= atacarejoMinQty) {
    return { mode: 'atacarejo', price: atacarejoPrice, isWholesale: false, isAtacarejo: true };
  }

  // Promoção ativa sobrescreve varejo, mas NÃO sobrescreve atacado/atacarejo por qty
  const promoPrice = product.promoActive && product.promoPrice && product.promoPrice > 0
    ? n(product.promoPrice)
    : 0;
  if (promoPrice > 0) {
    return { mode: 'promo', price: promoPrice, isWholesale: false, isAtacarejo: false };
  }

  return { mode: 'unit', price: sellPrice, isWholesale: false, isAtacarejo: false };
}

// ---------------------------------------------------------------------------
// getDefaultPrice
// ---------------------------------------------------------------------------

/**
 * Retorna o preço padrão de exibição ao selecionar um produto no PDV.
 *
 * - Canal iFood: usa ifoodPrice se configurado
 * - Produto pesável: usa pricePerKg (ou promoPrice se promoção ativa)
 * - Demais: usa promoPrice se promoção ativa, senão sellPrice
 */
export function getDefaultPrice(
  product: ProductPricingData,
  channel?: SalesChannel,
): number {
  // Canal iFood usa preço dedicado quando configurado
  if (channel === 'ifood' && product.ifoodPrice && product.ifoodPrice > 0) {
    return n(product.ifoodPrice);
  }

  // Pesável: promoção aplica no preço/kg; caso contrário pricePerKg
  if (product.isWeighted) {
    if (product.promoActive && product.promoPrice && product.promoPrice > 0) {
      return n(product.promoPrice);
    }
    return n(product.pricePerKg || product.sellPrice);
  }

  // Promoção ativa
  if (product.promoActive && product.promoPrice && product.promoPrice > 0) {
    return n(product.promoPrice);
  }

  return n(product.sellPrice);
}

// ---------------------------------------------------------------------------
// calculatePrice
// ---------------------------------------------------------------------------

/**
 * Ponto de entrada principal — calcula preço e modo para um produto.
 *
 * Se `mode` for fornecido:
 *   → preço fixo do tier escolhido (sem auto-switch por qty)
 *
 * Se `mode` for omitido:
 *   → auto-tier por quantidade via resolveUnitPriceTier
 *
 * Regras por modo explícito:
 *   'box'          → boxPrice        (caixa/fardo varejo, preço pela caixa)
 *   'wholesaleBox' → wholesaleBoxPrice (caixa/fardo atacado)
 *   'kit'          → kitPrice
 *   'reprice'      → repricePrice
 *   'weight'       → pricePerKg      (promoPrice se promoção ativa)
 *   'wholesale'    → wholesalePrice   (manual, ignora qty mínima)
 *   'atacarejo'    → atacarejoPrice   (manual)
 *   'promo'        → promoPrice       (manual)
 *   'unit'         → resolve por qty  (mesmo que omitir mode)
 *   undefined      → resolve por qty
 */
export function calculatePrice(input: PricingInput): PricingResult {
  const { product, quantity, mode, channel, preferWholesale } = input;

  // Canal iFood usa preço dedicado (sem auto-tier por qty)
  if (channel === 'ifood' && product.ifoodPrice && product.ifoodPrice > 0) {
    return { price: n(product.ifoodPrice), mode: 'unit', isWholesale: false, isAtacarejo: false };
  }

  if (mode === 'box') {
    return { price: n(product.boxPrice), mode: 'box', isWholesale: false, isAtacarejo: false };
  }

  if (mode === 'wholesaleBox') {
    return { price: n(product.wholesaleBoxPrice), mode: 'wholesaleBox', isWholesale: true, isAtacarejo: false };
  }

  if (mode === 'kit') {
    // Kit usa kitPrice; fallback para sellPrice se não configurado
    return { price: n(product.kitPrice || product.sellPrice), mode: 'kit', isWholesale: true, isAtacarejo: false };
  }

  if (mode === 'reprice') {
    return { price: n(product.repricePrice), mode: 'reprice', isWholesale: false, isAtacarejo: false };
  }

  if (mode === 'weight') {
    // Pesável: promoção no pricePerKg tem precedência
    const pricePerKg = product.promoActive && product.promoPrice && product.promoPrice > 0
      ? n(product.promoPrice)
      : n(product.pricePerKg || product.sellPrice);
    return { price: pricePerKg, mode: 'weight', isWholesale: false, isAtacarejo: false };
  }

  if (mode === 'wholesale') {
    // Atacado manual: ignora qty mínima
    return { price: n(product.wholesalePrice), mode: 'wholesale', isWholesale: true, isAtacarejo: false };
  }

  if (mode === 'atacarejo') {
    return { price: n(product.atacarejoPrice), mode: 'atacarejo', isWholesale: false, isAtacarejo: true };
  }

  if (mode === 'promo') {
    return { price: n(product.promoPrice), mode: 'promo', isWholesale: false, isAtacarejo: false };
  }

  // 'unit' ou sem modo: usa auto-tier baseado em quantidade
  const tier = resolveUnitPriceTier(product, quantity, preferWholesale);
  return { price: tier.price, mode: tier.mode, isWholesale: tier.isWholesale, isAtacarejo: tier.isAtacarejo };
}

// ---------------------------------------------------------------------------
// applyUnitPriceRules
// ---------------------------------------------------------------------------

/**
 * Re-avalia os preços de todos os itens de UNIDADE de um produto no carrinho
 * após uma mudança de quantidade (adição ou remoção de item).
 *
 * O que NÃO é reavaliado (preço fixo):
 *   - Itens de caixa/fardo (isBox = true)
 *   - Kits (isKit = true)
 *   - Produtos pesáveis (isWeighted = true)
 *   - Itens com preço "manual": operador escolheu wholesale/atacarejo
 *     num produto sem qty mínima configurada — sem limiar não há auto-switch
 *   - Itens com preço fora dos tiers conhecidos (ex: desconto manual pelo operador)
 *
 * Após reavaliação, itens com mesmo produto+preço+tipo são fundidos (merged)
 * para evitar duplicatas no carrinho quando o tier muda
 * (ex: 3 un varejo + 2 un varejo ao subir para atacado → 5 un atacado).
 *
 * Usa generic <T extends CartItemForPricing> para preservar todos os
 * campos extras do item (name, imageUrl, etc.) sem depender de SaleItem.
 */
export function applyUnitPriceRules<T extends CartItemForPricing>(
  items: T[],
  product: ProductPricingData,
  preferWholesale = false,
): T[] {
  const sellPrice       = n(product.sellPrice);
  const wholesalePrice  = n(product.wholesalePrice);
  const wholesaleMinQty = n(product.wholesaleMinQty);
  const atacarejoPrice  = n(product.atacarejoPrice);
  const atacarejoMinQty = n(product.atacarejoMinQty);

  const promoPrice = product.promoActive && product.promoPrice && product.promoPrice > 0
    ? n(product.promoPrice)
    : 0;

  // Conjunto de preços "automáticos": se o item está num desses será reavaliado.
  // Preços fora dessa lista são considerados sobrescritas manuais do operador.
  const eligiblePrices = [
    sellPrice,
    wholesalePrice,
    atacarejoPrice,
    ...(promoPrice > 0 ? [promoPrice] : []),
  ];

  // Item foi fixado manualmente (modo sem qty mínima configurada não faz auto-switch)
  // ou teve sobrescrita manual de preço/autorização
  const isManuallyFixed = (it: CartItemForPricing): boolean =>
    (!!it.isWholesale && wholesaleMinQty === 0) ||
    (!!it.isAtacarejo && atacarejoMinQty === 0) ||
    !!it.priceOverride ||
    !!it.overrideAuthToken;

  // Itens sujeitos a reavaliação automática
  const relevant = items.filter(it =>
    it.productId === product.id &&
    !it.isBox &&
    !it.isKit &&
    !it.isWeighted &&
    !isManuallyFixed(it) &&
    eligiblePrices.includes(n(it.price)),
  );

  if (relevant.length === 0) return items;

  // Soma a quantidade total para determinar o tier correto
  const totalQty = relevant.reduce((sum, it) => sum + n(it.quantity), 0);
  const { price: targetPrice, isWholesale, isAtacarejo } = resolveUnitPriceTier(product, totalQty, preferWholesale);

  // Aplica o novo preço/tier a todos os itens elegíveis
  const updated = items.map(it => {
    if (it.productId !== product.id)              return it;
    if (it.isBox || it.isKit || it.isWeighted)    return it;
    if (isManuallyFixed(it))                      return it;
    if (!eligiblePrices.includes(n(it.price)))    return it;
    return { ...it, price: targetPrice, isWholesale, isAtacarejo };
  });

  // Funde itens duplicados que surgem após a troca de tier
  const merged: T[] = [];
  for (const it of updated) {
    const key = [
      it.productId,
      n(it.price).toFixed(4),
      it.isBox  ? '1' : '0',
      it.isKit  ? '1' : '0',
      it.overrideAuthToken || 'none',
      it.priceOverride ? JSON.stringify(it.priceOverride) : 'none',
    ].join('|');

    const existing = merged.find(m =>
      [
        m.productId,
        n(m.price).toFixed(4),
        m.isBox ? '1' : '0',
        m.isKit ? '1' : '0',
        m.overrideAuthToken || 'none',
        m.priceOverride ? JSON.stringify(m.priceOverride) : 'none',
      ].join('|') === key,
    );

    if (existing) {
      existing.quantity = n(existing.quantity) + n(it.quantity);
    } else {
      merged.push({ ...it });
    }
  }

  return merged;
}

// ---------------------------------------------------------------------------
// suggestBetterTier / applyTierSuggestion
// ---------------------------------------------------------------------------
//
// Congelamento de preço no carrinho (Sprint 1 da auditoria do PDV):
// applyUnitPriceRules (acima) deixou de ser chamada automaticamente pelo PDV
// depois que um item entra no carrinho — mudar quantidade ou adicionar outra
// linha do mesmo produto nunca mais reprecifica sozinho. Em troca, quando a
// soma da quantidade no carrinho já bateria uma camada melhor, o PDV mostra
// uma sugestão (somente leitura) e só troca o preço se o operador confirmar
// explicitamente, via applyTierSuggestion.

const TIER_LABELS: Partial<Record<PriceMode, string>> = {
  unit: 'Varejo',
  wholesale: 'Atacado',
  atacarejo: 'Atacarejo',
  promo: 'Promoção',
};

export type TierSuggestion = {
  productId: string;
  totalQty: number;
  currentMode: PriceMode;
  currentLabel: string;
  currentPrice: number;
  suggestedMode: PriceMode;
  suggestedLabel: string;
  suggestedPrice: number;
  /** Economia total (R$) se a sugestão for aplicada nas linhas afetadas. */
  savings: number;
};

/**
 * Só CALCULA — nunca altera o carrinho. Verifica se a soma da quantidade de
 * um produto já qualificaria uma camada de preço melhor que a aplicada hoje
 * em alguma linha (ex.: várias adições de varejo que juntas bateram
 * wholesaleMinQty). Ignora caixa/fardo/kit/pesável (mesmas exclusões de
 * applyUnitPriceRules) e retorna null quando não há nada mais barato a
 * sugerir.
 */
export function suggestBetterTier<T extends CartItemForPricing>(
  cart: T[],
  product: ProductPricingData,
): TierSuggestion | null {
  const relevant = cart.filter(it =>
    it.productId === product.id && !it.isBox && !it.isKit && !it.isWeighted
  );
  if (relevant.length === 0) return null;

  const totalQty = relevant.reduce((sum, it) => sum + n(it.quantity), 0);
  const suggested = resolveUnitPriceTier(product, totalQty);

  // Só sugere linhas que hoje custam mais caro que a camada sugerida
  const worseLines = relevant.filter(it => n(it.price) > suggested.price + 0.001);
  if (worseLines.length === 0) return null;

  const reference = worseLines.reduce((max, it) => (n(it.price) > n(max.price) ? it : max), worseLines[0]);
  const currentMode: PriceMode = reference.isWholesale ? 'wholesale' : reference.isAtacarejo ? 'atacarejo' : 'unit';
  const savings = worseLines.reduce((sum, it) => sum + (n(it.price) - suggested.price) * n(it.quantity), 0);

  return {
    productId: product.id,
    totalQty,
    currentMode,
    currentLabel: TIER_LABELS[currentMode] || currentMode,
    currentPrice: n(reference.price),
    suggestedMode: suggested.mode,
    suggestedLabel: TIER_LABELS[suggested.mode] || suggested.mode,
    suggestedPrice: suggested.price,
    savings: Math.round(savings * 100) / 100,
  };
}

/**
 * Aplica uma sugestão de `suggestBetterTier` — ação explícita do operador
 * (nunca chamada automaticamente). Só altera as linhas do PRODUTO indicado
 * que estão hoje mais caras que o preço sugerido; linhas de outros produtos
 * e linhas já no preço certo não são tocadas.
 */
export function applyTierSuggestion<T extends CartItemForPricing>(
  cart: T[],
  suggestion: TierSuggestion,
): T[] {
  return cart.map(it => {
    if (it.productId !== suggestion.productId) return it;
    if (n(it.price) <= suggestion.suggestedPrice + 0.001) return it;
    return {
      ...it,
      price: suggestion.suggestedPrice,
      isWholesale: suggestion.suggestedMode === 'wholesale',
      isAtacarejo: suggestion.suggestedMode === 'atacarejo',
    };
  });
}

// ---------------------------------------------------------------------------
// officialPriceForMode / priceDeviatesFromOfficial / discountExceedsThreshold
// ---------------------------------------------------------------------------
//
// Controle de desconto e preço manual (Sprint 1 da auditoria do PDV,
// Correção 3). Espelham exatamente server/services/priceAuth.js — usadas
// aqui só para a checagem de UX (abrir o modal de autorização antes de
// tentar o checkout); a validação que realmente vale é a do servidor, que
// nunca confia no que o cliente afirma.

/** Preço "oficial" por unidade de uma camada, direto dos campos do produto. */
export function officialPriceForMode(product: ProductPricingData, mode: PriceMode): number | null {
  switch (mode) {
    case 'wholesale':
      return n(product.wholesalePrice);
    case 'atacarejo':
      return n(product.atacarejoPrice);
    case 'promo':
      return product.promoActive ? n(product.promoPrice) : n(product.sellPrice);
    case 'reprice':
      return n(product.repricePrice);
    case 'kit':
      return n(product.kitPrice) || n(product.sellPrice);
    case 'weight':
      return n(product.pricePerKg) || n(product.sellPrice);
    case 'box': {
      const qty = n(product.boxQuantity) || 1;
      return qty > 0 ? n(product.boxPrice) / qty : n(product.boxPrice);
    }
    case 'wholesaleBox': {
      const qty = n(product.boxQuantity) || 1;
      return qty > 0 ? n(product.wholesaleBoxPrice) / qty : n(product.wholesaleBoxPrice);
    }
    case 'unit':
    default:
      return n(product.sellPrice);
  }
}

/** Diferença pequena por arredondamento (≤ R$0,01) nunca conta como desvio. */
export function priceDeviatesFromOfficial(enteredPrice: number, officialPrice: number | null): boolean {
  if (officialPrice == null) return false;
  return Math.abs(n(enteredPrice) - n(officialPrice)) > 0.01;
}

/** Configuração mínima de CompanySettings necessária para checar o limite. */
export type DiscountThresholdSettings = {
  discountAuthThresholdType?: 'percent' | 'fixed' | string;
  discountAuthThresholdValue?: number;
};

/**
 * Verifica se um desconto ultrapassa o limite configurado. Sem valor
 * configurado (0/ausente), a trava fica desligada por padrão.
 */
export function discountExceedsThreshold(
  discount: number,
  subtotal: number,
  settings: DiscountThresholdSettings | null | undefined,
): boolean {
  const value = n(settings?.discountAuthThresholdValue);
  if (value <= 0) return false;
  const d = n(discount);
  if (d <= 0) return false;

  if (settings?.discountAuthThresholdType === 'fixed') {
    return d > value + 0.01;
  }
  const base = n(subtotal);
  if (base <= 0) return false;
  return (d / base) * 100 > value + 0.01;
}

// ---------------------------------------------------------------------------
// calcSimulatorPrice
// ---------------------------------------------------------------------------

/** Modo do simulador de precificação. */
export type SimMode = 'markup' | 'margem';

/** Resultado do simulador de precificação. */
export type SimulatorResult = {
  /** Preço de venda sugerido, arredondado a 2 casas decimais (R$). */
  price: number;
  /** Lucro bruto = price − cost, arredondado a 2 casas decimais (R$). */
  lucro: number;
  /** Margem real = lucro / price × 100, arredondada a 1 casa decimal (%). */
  margemReal: number;
  /** Markup real = lucro / cost × 100, arredondado a 1 casa decimal (%). */
  markupReal: number;
  /**
   * Preço formatado para o campo sellPriceInput ("12,50").
   * Usa vírgula como separador decimal, conforme padrão pt-BR do sistema.
   */
  priceForInput: string;
};

/**
 * Calcula o preço de venda sugerido a partir do custo e de um percentual,
 * em modo markup ou margem real, e retorna as métricas derivadas.
 *
 * Fórmulas:
 *   markup — Preço = Custo × (1 + pct / 100)
 *   margem — Preço = Custo ÷ (1 − pct / 100)
 *
 * Retorna null para entradas inválidas:
 *   - cost  ≤ 0 ou não-finito
 *   - pct   ≤ 0 ou não-finito
 *   - mode === 'margem' e pct ≥ 100 (divisão por zero ou preço negativo)
 */
export function calcSimulatorPrice(
  cost: number,
  pct: number,
  mode: SimMode,
): SimulatorResult | null {
  if (!Number.isFinite(cost) || cost <= 0)  return null;
  if (!Number.isFinite(pct)  || pct <= 0)   return null;
  if (mode === 'margem' && pct >= 100)       return null;

  const price = mode === 'markup'
    ? Math.round(cost * (1 + pct / 100) * 100) / 100
    : Math.round((cost / (1 - pct / 100)) * 100) / 100;

  const lucro     = Math.round((price - cost) * 100) / 100;
  const margemReal = price > 0 ? Math.round((lucro / price) * 1000) / 10 : 0;
  const markupReal = cost  > 0 ? Math.round((lucro / cost)  * 1000) / 10 : 0;
  const priceForInput = price.toFixed(2).replace('.', ',');

  return { price, lucro, margemReal, markupReal, priceForInput };
}

// ---------------------------------------------------------------------------
// calcWeightedAvgCost
// ---------------------------------------------------------------------------

/**
 * Calcula o custo médio ponderado (CMP) após uma entrada de estoque.
 *
 * Fórmula:
 *   novo_custo_medio = (estoque_atual × custo_medio_atual + entrada_qty × entrada_custo)
 *                      ─────────────────────────────────────────────────────────────────
 *                                    estoque_atual + entrada_qty
 *
 * Regras:
 *   - Se estoque atual for zero ou custo médio atual inválido:
 *     → custo médio = custo da nova entrada (primeira entrada)
 *   - Resultado arredondado a 2 casas decimais (valor monetário)
 *   - Válido para qualquer unidade base: UN, KG, G, L, ML
 *     (a unidade não altera a matemática — é responsabilidade do chamador
 *      garantir que currentStock e entryQty estão na mesma unidade)
 *
 * @param currentStock     Estoque atual (em unidade base — UN, KG, L, etc.)
 * @param currentAvgCost   Custo médio atual por unidade base (R$)
 * @param entryQty         Quantidade que está entrando (mesma unidade base)
 * @param entryUnitCost    Custo por unidade base da nova entrada (R$)
 * @returns                Novo custo médio ponderado (R$), arredondado a 2 casas
 */
export function calcWeightedAvgCost(
  currentStock: number,
  currentAvgCost: number,
  entryQty: number,
  entryUnitCost: number,
): number {
  // Validação básica
  if (!Number.isFinite(entryUnitCost) || entryUnitCost <= 0) return 0;
  if (!Number.isFinite(entryQty)      || entryQty <= 0)      return 0;

  // Estoque zero ou custo médio inválido → custo médio = custo da nova entrada
  if (!Number.isFinite(currentStock) || currentStock <= 0 ||
      !Number.isFinite(currentAvgCost) || currentAvgCost <= 0) {
    return Math.round(entryUnitCost * 100) / 100;
  }

  const totalValue = currentStock * currentAvgCost + entryQty * entryUnitCost;
  const totalQty   = currentStock + entryQty;

  return Math.round((totalValue / totalQty) * 100) / 100;
}
