export type BeerType = 'puro_malte' | 'ultra' | 'sem_gluten' | 'comum';

export interface BeerTypeOption {
  key: BeerType | 'all';
  label: string;
  badge: string;
  emoji: string;
  description: string;
}

export const BEER_TYPE_OPTIONS: BeerTypeOption[] = [
  { key: 'all', label: 'Todas as Cervejas', badge: 'Todas', emoji: '🍺', description: 'Todas as cervejas cadastradas' },
  { key: 'puro_malte', label: 'Puro Malte', badge: 'Puro Malte', emoji: '🌾', description: 'Feitas 100% com malte de cevada (sem cereais não maltados)' },
  { key: 'ultra', label: 'Ultra / Low Carb', badge: 'Ultra', emoji: '⚡', description: 'Baixo teor de carboidratos e calorias reduzidas' },
  { key: 'sem_gluten', label: 'Sem Glúten', badge: 'Sem Glúten', emoji: '🌿', description: 'Cervejas seguras para celíacos e dietas sem glúten' },
  { key: 'comum', label: 'Tradicionais', badge: 'Tradicionais', emoji: '🍻', description: 'Cervejas tradicionais e com cereais não maltados' },
];

/**
 * Identifica se um produto é uma cerveja (pela categoria, nome ou tipo explícito).
 */
export function isBeerProduct(product: {
  name?: string | null;
  category?: string | null;
  beerType?: string | null;
}): boolean {
  if (product.beerType && ['puro_malte', 'ultra', 'sem_gluten', 'comum'].includes(product.beerType)) {
    return true;
  }
  const cat = (product.category || '').toLowerCase();
  if (cat.includes('cerveja') || cat.includes('chopp') || cat.includes('chope') || cat.includes('beer')) {
    return true;
  }
  const name = (product.name || '').toLowerCase();
  return /\b(cerveja|chopp|chope|heineken|amstel|spaten|stella|corona|budweiser|skol|brahma|antarctica|itaipava|eisenbahn|michelob|becks|beck's|bohemia|imperio|devassa|baden\s*baden|colorado)\b/i.test(name);
}

/**
 * Detecta o estilo/classificação da cerveja.
 * Respeita a escolha manual do produto (se houver) e usa heurística inteligente como fallback.
 */
export function detectBeerType(product: {
  name?: string | null;
  description?: string | null;
  category?: string | null;
  beerType?: string | null;
}): BeerType | null {
  // 1. Se foi definido manualmente no produto, respeita a escolha
  if (product.beerType === 'puro_malte' || product.beerType === 'ultra' || product.beerType === 'sem_gluten' || product.beerType === 'comum') {
    return product.beerType;
  }

  const name = product.name || '';
  const desc = product.description || '';
  const combined = `${name} ${desc}`.toLowerCase();

  // 2. Sem Glúten (prioridade alta de detecção para segurança)
  if (/\b(sem\s*gl[uú]ten|gluten\s*free|zero\s*gl[uú]ten)\b/i.test(combined)) {
    return 'sem_gluten';
  }

  // 3. Ultra / Low Carb
  if (/\b(ultra|low\s*carb|michelob\s*ultra|amstel\s*ultra)\b/i.test(combined)) {
    return 'ultra';
  }

  // 4. Puro Malte
  if (
    /\b(puro\s*malte|duplo\s*malte|100%\s*malte)\b/i.test(combined) ||
    /\b(heineken|spaten|eisenbahn|corona|becks|beck's|colorado|baden\s*baden|amstel(?!.*ultra)|stella(\s*artois)?(?!.*(gl[uú]ten|ultra))|bohemia\s*puro\s*malte|brahma\s*duplo\s*malte|cerveja\s*original|original\s*600|tiger|estrangeira)\b/i.test(name)
  ) {
    return 'puro_malte';
  }

  // 5. Se for cerveja mas não for nenhuma das anteriores, classifica como Tradicional/Comum
  if (isBeerProduct(product)) {
    return 'comum';
  }

  return null;
}

/**
 * Retorna as configurações visuais do selo da cerveja.
 */
export function getBeerTypeBadge(type: BeerType | null | undefined): {
  label: string;
  badge: string;
  emoji: string;
  bgClass: string;
  textClass: string;
  borderClass: string;
} | null {
  if (!type) return null;
  switch (type) {
    case 'puro_malte':
      return {
        label: 'Puro Malte',
        badge: 'Puro Malte',
        emoji: '🌾',
        bgClass: 'bg-amber-500/10 dark:bg-amber-500/20',
        textClass: 'text-amber-800 dark:text-amber-300',
        borderClass: 'border-amber-500/30',
      };
    case 'ultra':
      return {
        label: 'Ultra / Low Carb',
        badge: 'Ultra',
        emoji: '⚡',
        bgClass: 'bg-cyan-500/10 dark:bg-cyan-500/20',
        textClass: 'text-cyan-800 dark:text-cyan-300',
        borderClass: 'border-cyan-500/30',
      };
    case 'sem_gluten':
      return {
        label: 'Sem Glúten',
        badge: 'Sem Glúten',
        emoji: '🌿',
        bgClass: 'bg-emerald-500/10 dark:bg-emerald-500/20',
        textClass: 'text-emerald-800 dark:text-emerald-300',
        borderClass: 'border-emerald-500/30',
      };
    case 'comum':
      return {
        label: 'Tradicional',
        badge: 'Tradicional',
        emoji: '🍺',
        bgClass: 'bg-stone-500/10 dark:bg-stone-500/20',
        textClass: 'text-stone-700 dark:text-stone-300',
        borderClass: 'border-stone-500/25',
      };
    default:
      return null;
  }
}
