export type WeightInputMode = 'grams' | 'package';

const roundTo = (value: number, decimals: number) => {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
};

export const roundCurrency = (value: number) => roundTo(value, 2);

export const gramsToKg = (grams: number) => roundTo(grams / 1000, 3);

export const kgToGrams = (kg: number) => roundTo(kg * 1000, 0);

export const calculateWeightedPrice = (pricePerKg: number, weightGrams: number) => {
  if (!Number.isFinite(pricePerKg) || pricePerKg <= 0) {
    throw new Error('Preco por quilo invalido.');
  }
  if (!Number.isFinite(weightGrams) || weightGrams <= 0) {
    throw new Error('Peso invalido.');
  }

  return roundCurrency((weightGrams / 1000) * pricePerKg);
};

export const formatWeightLabel = (weightGrams?: number, quantityKg?: number) => {
  const grams = Number.isFinite(weightGrams) && Number(weightGrams) > 0
    ? Number(weightGrams)
    : kgToGrams(Number(quantityKg || 0));

  if (!grams || grams <= 0) return '0 g';
  if (grams < 1000) return `${roundTo(grams, 0)} g`;

  return `${gramsToKg(grams).toLocaleString('pt-BR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 3
  })} kg`;
};

export const formatWeightedStock = (stockKg: number) => {
  if (!Number.isFinite(stockKg) || stockKg <= 0) return '0 g em estoque';
  return `${formatWeightLabel(undefined, stockKg)} em estoque`;
};

export const resolveWeightedSale = ({
  mode,
  gramsInput,
  packageCountInput,
  packageWeightGrams,
  pricePerKg,
  availableStockKg,
}: {
  mode: WeightInputMode;
  gramsInput?: string | number;
  packageCountInput?: string | number;
  packageWeightGrams?: number;
  pricePerKg: number;
  availableStockKg: number;
}) => {
  const stockKg = Number(availableStockKg || 0);
  if (!Number.isFinite(stockKg) || stockKg <= 0) {
    throw new Error('Produto sem estoque disponivel.');
  }

  let weightGrams = 0;
  let incrementGrams = 0;
  let packageCount = 0;

  if (mode === 'grams') {
    weightGrams = Number(gramsInput);
    incrementGrams = weightGrams;
  } else {
    const pkgWeight = Number(packageWeightGrams || 0);
    packageCount = Number(packageCountInput);

    if (!Number.isFinite(pkgWeight) || pkgWeight <= 0) {
      throw new Error('Peso do pacote nao configurado.');
    }
    if (!Number.isFinite(packageCount) || packageCount <= 0) {
      throw new Error('Quantidade de pacotes invalida.');
    }

    incrementGrams = pkgWeight;
    weightGrams = roundTo(packageCount * pkgWeight, 0);
  }

  if (!Number.isFinite(weightGrams) || weightGrams <= 0) {
    throw new Error('Peso invalido.');
  }

  const quantityKg = gramsToKg(weightGrams);
  if (quantityKg > stockKg) {
    throw new Error('Peso maior que o estoque disponivel.');
  }

  const totalPrice = calculateWeightedPrice(pricePerKg, weightGrams);

  return {
    weightGrams,
    quantityKg,
    totalPrice,
    unitPricePerKg: roundCurrency(pricePerKg),
    incrementKg: gramsToKg(incrementGrams),
    incrementGrams,
    packageCount: packageCount || undefined,
    packageWeightGrams: packageCount ? Number(packageWeightGrams || 0) : undefined,
  };
};
