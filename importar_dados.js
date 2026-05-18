import { PrismaClient } from '@prisma/client';
import fs from 'fs';
import path from 'path';
import { initializeApp } from 'firebase/app';
import { getFirestore, collection, getDocs, query, orderBy } from 'firebase/firestore';

const prisma = new PrismaClient();

const inputFile = process.argv[2] || process.env.IMPORT_FILE || 'products.json';
const importSource = process.env.IMPORT_SOURCE || 'file';
const overwriteBuyPrice = process.env.IMPORT_OVERWRITE_BUY_PRICE === 'true';
const copySaleToCost = process.env.IMPORT_PRICE_AS_COST === 'true';
const defaultStock = Number(process.env.IMPORT_DEFAULT_STOCK || 0);
const debugPrices = process.env.IMPORT_DEBUG_PRICES === 'true';

const firebaseConfig = {
  apiKey: process.env.VITE_FIREBASE_API_KEY,
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.VITE_FIREBASE_APP_ID,
  measurementId: process.env.VITE_FIREBASE_MEASUREMENT_ID,
};

const getString = (field) => {
  if (!field) return '';
  if (typeof field.stringValue === 'string') return field.stringValue.trim();
  return '';
};

const getStringFromFields = (fields, aliases) => getString(getFieldByAliases(fields, aliases));

const getNumber = (field) => {
  if (!field) return null;
  if (field.doubleValue !== undefined) {
    const value = Number(field.doubleValue);
    return Number.isFinite(value) ? value : null;
  }
  if (field.integerValue !== undefined) {
    const value = Number(field.integerValue);
    return Number.isFinite(value) ? value : null;
  }
  if (field.stringValue !== undefined) {
    const normalized = String(field.stringValue).replace(',', '.').trim();
    const value = Number(normalized);
    return Number.isFinite(value) ? value : null;
  }
  return null;
};

const getRawNumber = (value, depth = 0) => {
  if (value == null || value === '' || depth > 4) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;

    // Supports inputs like "R$ 12,90", "12.90", "1.234,56" and similar.
    const sanitized = trimmed.replace(/[^\d,.-]/g, '');
    if (!sanitized) return null;

    const hasComma = sanitized.includes(',');
    const hasDot = sanitized.includes('.');
    let normalized = sanitized;

    if (hasComma && hasDot) {
      normalized = sanitized.replace(/\./g, '').replace(',', '.');
    } else if (hasComma) {
      normalized = sanitized.replace(',', '.');
    }

    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const parsed = getRawNumber(entry, depth + 1);
      if (parsed != null) {
        return parsed;
      }
    }
    return null;
  }
  if (isPlainObject(value)) {
    const preferredKeys = ['value', 'amount', 'price', 'cost', 'total', 'number', 'valor', 'custo'];
    for (const key of preferredKeys) {
      if (value[key] !== undefined) {
        const parsed = getRawNumber(value[key], depth + 1);
        if (parsed != null) {
          return parsed;
        }
      }
    }
    for (const entry of Object.values(value)) {
      const parsed = getRawNumber(entry, depth + 1);
      if (parsed != null) {
        return parsed;
      }
    }
  }
  return null;
};

const normalizeFieldKey = (value) =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase();

const isPlainObject = (value) =>
  value != null && typeof value === 'object' && !Array.isArray(value);

const getFieldByAliases = (fields, aliases) => {
  if (!fields) return undefined;

  for (const alias of aliases) {
    if (fields[alias] !== undefined) {
      return fields[alias];
    }
  }

  const normalizedAliases = new Set(aliases.map(normalizeFieldKey));

  for (const [key, value] of Object.entries(fields)) {
    if (normalizedAliases.has(normalizeFieldKey(key))) {
      return value;
    }
  }

  return undefined;
};

const getNumberFromFields = (fields, aliases) => getNumber(getFieldByAliases(fields, aliases));

const getPreferredNumberFromFields = (fields, aliases) => {
  if (!fields) return null;

  let zeroCandidate = null;

  for (const alias of aliases) {
    const parsed = getNumber(getFieldByAliases(fields, [alias]));
    if (parsed == null) continue;
    if (parsed > 0) return parsed;
    if (zeroCandidate == null) {
      zeroCandidate = parsed;
    }
  }

  return zeroCandidate;
};

const toFirestoreField = (value) => {
  if (value == null) return undefined;
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? { integerValue: value }
      : { doubleValue: value };
  }
  if (typeof value === 'string') {
    return { stringValue: value };
  }
  if (typeof value === 'boolean') {
    return { booleanValue: value };
  }
  return undefined;
};

const buildFieldsFromPlainObject = (data) => {
  const fields = {};

  for (const [key, value] of Object.entries(data || {})) {
    const field = toFirestoreField(value);
    if (field !== undefined) {
      fields[key] = field;
    }
  }

  return fields;
};

const getPreferredRawNumber = (source, aliases) => {
  let zeroCandidate = null;

  for (const alias of aliases) {
    const rawValue = findValueByAliasesDeep(source, [alias]);
    const parsed = getRawNumber(rawValue);
    if (parsed == null) continue;
    if (parsed > 0) return parsed;
    if (zeroCandidate == null) {
      zeroCandidate = parsed;
    }
  }

  return zeroCandidate;
};

const findValueByAliasesDeep = (source, aliases, maxDepth = 4) => {
  const normalizedAliases = new Set(aliases.map(normalizeFieldKey));
  const visited = new Set();

  const search = (value, depth) => {
    if (!isPlainObject(value) || depth > maxDepth || visited.has(value)) {
      return undefined;
    }

    visited.add(value);

    for (const [key, entry] of Object.entries(value)) {
      if (normalizedAliases.has(normalizeFieldKey(key))) {
        return entry;
      }
    }

    for (const entry of Object.values(value)) {
      const found = search(entry, depth + 1);
      if (found !== undefined) {
        return found;
      }
    }

    return undefined;
  };

  return search(source, 0);
};

const normalizeName = (value) => String(value || '').replace(/\s+/g, ' ').trim();
const importCategory = normalizeName(process.env.IMPORT_CATEGORY || '');
const updateMode = process.env.IMPORT_UPDATE_MODE || 'full';

async function getOrCreateCategoryId(categoryName) {
  const normalized = normalizeName(categoryName);
  if (!normalized) return null;

  const existing = await prisma.category.findFirst({
    where: { name: normalized }
  });

  if (existing) return existing.id;

  const created = await prisma.category.create({
    data: { name: normalized }
  });

  return created.id;
}

async function loadFirestoreProducts() {
  if (!firebaseConfig.apiKey || !firebaseConfig.projectId || !firebaseConfig.appId) {
    throw new Error('Credenciais do Firebase incompletas. Defina as variáveis VITE_FIREBASE_* no ambiente.');
  }

  const app = initializeApp(firebaseConfig, `import-${Date.now()}`);
  const db = getFirestore(app);

  const snapshots = await getDocs(query(collection(db, 'products'), orderBy('name')));
  return snapshots.docs.map((doc) => {
    const data = doc.data() || {};
    const fields = buildFieldsFromPlainObject(data);

    const legacySellPrice =
      getPreferredRawNumber(data, ['preco1', 'preco 1', 'preço1', 'preço 1', 'Preço 1', 'precoVenda', 'preco_venda', 'valorVenda']) ??
      getRawNumber(data.sellPrice) ??
      getRawNumber(data.salePrice) ??
      getRawNumber(data.venda) ??
      getRawNumber(data.price);

    const legacyBuyPrice =
      getPreferredRawNumber(data, ['custo', 'Custo', 'precoCusto', 'preco_custo', 'custoCompra', 'valorCusto', 'cost', 'coldCost', 'retailCost', 'costPrice', 'buyPrice', 'purchasePrice']) ??
      getRawNumber(data.buyPrice) ??
      getRawNumber(data.costPrice) ??
      getRawNumber(data.cost) ??
      getRawNumber(data.coldCost) ??
      getRawNumber(data.retailCost);

    const resolvedName = normalizeName(String(findValueByAliasesDeep(data, ['name', 'nome']) || data.name || data.nome || ''));
    const resolvedDescription = normalizeName(String(findValueByAliasesDeep(data, ['description', 'descricao']) || data.description || data.descricao || ''));
    const resolvedCategory = normalizeName(String(findValueByAliasesDeep(data, ['category', 'categoria']) || data.category || data.categoria || ''));

    if (fields.name === undefined && resolvedName) {
      fields.name = { stringValue: resolvedName };
    }
    if (fields.description === undefined && resolvedDescription) {
      fields.description = { stringValue: resolvedDescription };
    }
    if (fields.category === undefined && resolvedCategory) {
      fields.category = { stringValue: resolvedCategory };
    }
    if (fields.sellPrice === undefined && legacySellPrice != null) {
      fields.sellPrice = { doubleValue: legacySellPrice };
    }
    if (fields.buyPrice === undefined && legacyBuyPrice != null) {
      fields.buyPrice = { doubleValue: legacyBuyPrice };
    }

    if (debugPrices) {
      const productName = resolvedName || doc.id;
      const fieldKeys = Object.keys(data).slice(0, 20).join(', ');
      const rawCost = getPreferredRawNumber(data, ['cost', 'coldCost', 'retailCost', 'costPrice', 'buyPrice', 'purchasePrice', 'custo', 'Custo']);
      console.log(`[DEBUG IMPORT] ${productName} | sell=${legacySellPrice ?? 'null'} | cost=${legacyBuyPrice ?? 'null'} | rawCost=${JSON.stringify(rawCost)} | keys=${fieldKeys}`);
    }

    return {
      name: `projects/${firebaseConfig.projectId}/databases/(default)/documents/products/${doc.id}`,
      fields
    };
  });
}

async function main() {
  let data;
  let sourceLabel;

  if (importSource === 'firebase') {
    data = await loadFirestoreProducts();
    sourceLabel = `firebase:${firebaseConfig.projectId}`;
  } else {
    const filePath = path.resolve(inputFile);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Arquivo não encontrado: ${filePath}`);
    }

    const raw = fs.readFileSync(filePath, 'utf-8');
    data = JSON.parse(raw);
    sourceLabel = filePath;
  }

  if (!Array.isArray(data)) {
    throw new Error('A fonte de importação precisa retornar um array de produtos.');
  }

  let processed = 0;
  let imported = 0;
  let skipped = 0;
  const codeAggregate = await prisma.product.aggregate({
    _max: {
      code: true
    }
  });
  let nextGeneratedCode = Number(codeAggregate._max.code || 0) + 1;

  for (const item of data) {
    processed++;

    if (!item?.fields) {
      skipped++;
      continue;
    }

    const firestoreName = String(item.name || '');
    const id = firestoreName.split('/').pop() || `firebase_${processed}`;

    const name = normalizeName(getStringFromFields(item.fields, ['name', 'nome']));
    if (!name) {
      skipped++;
      continue;
    }

    const description = normalizeName(getStringFromFields(item.fields, ['description', 'descricao']));
    const categoryName = normalizeName(getStringFromFields(item.fields, ['category', 'categoria']));

    if (importCategory && categoryName.toLowerCase() !== importCategory.toLowerCase()) {
      skipped++;
      continue;
    }

    const sellPrice =
      getPreferredNumberFromFields(item.fields, ['preco1', 'preco 1', 'preço1', 'preço 1', 'Preço 1', 'precoVenda', 'preco_venda']) ??
      getPreferredNumberFromFields(item.fields, ['sellPrice', 'salePrice', 'venda', 'price', 'valorVenda']) ??
      0;

    const importedBuyPrice =
      getPreferredNumberFromFields(item.fields, ['custo', 'Custo', 'precoCusto', 'preco_custo', 'custoCompra', 'valorCusto', 'cost', 'coldCost', 'retailCost']) ??
      getPreferredNumberFromFields(item.fields, ['buyPrice', 'costPrice', 'purchasePrice']);

    const existing = await prisma.product.findUnique({
      where: { id }
    });

    const generatedCode = existing?.code && existing.code > 0
      ? existing.code
      : nextGeneratedCode++;

    const categoryId = await getOrCreateCategoryId(categoryName);

    const buyPrice = overwriteBuyPrice
      ? (importedBuyPrice ?? (copySaleToCost ? sellPrice : 0))
      : (existing?.buyPrice && existing.buyPrice > 0
          ? existing.buyPrice
          : (importedBuyPrice ?? (copySaleToCost ? sellPrice : 0)));

    if (updateMode === 'sellPriceOnly' && existing) {
      await prisma.product.update({
        where: { id },
        data: {
          sellPrice
        }
      });

      imported++;
      console.log(`Preço atualizado: ${name} | venda=${sellPrice.toFixed(2)} | categoria=${categoryName || 'Sem categoria'}`);
      continue;
    }

    await prisma.product.upsert({
      where: { id },
      update: {
        name,
        description: description || null,
        sellPrice,
        buyPrice,
        categoryId,
        stock: existing?.stock ?? defaultStock,
        imageUrl: existing?.imageUrl || '',
        barcode: existing?.barcode || '',
        code: generatedCode,
        boxQuantity: existing?.boxQuantity ?? 1,
        boxType: existing?.boxType ?? 'fardo',
        wholesalePrice: existing?.wholesalePrice ?? 0,
        wholesaleMinQty: existing?.wholesaleMinQty ?? 0,
        boxPrice: existing?.boxPrice ?? 0,
        wholesaleBoxPrice: existing?.wholesaleBoxPrice ?? 0,
        repricePrice: existing?.repricePrice ?? 0,
        kitPrice: existing?.kitPrice ?? 0,
        isKit: existing?.isKit ?? false,
        ifoodPrice: existing?.ifoodPrice ?? 0,
        ifoodCommission: existing?.ifoodCommission ?? 0,
        promoPrice: existing?.promoPrice ?? 0,
        promoActive: existing?.promoActive ?? false,
        unitId: existing?.unitId ?? null
      },
      create: {
        id,
        name,
        description: description || null,
        sellPrice,
        buyPrice,
        categoryId,
        stock: defaultStock,
        imageUrl: '',
        barcode: '',
        code: generatedCode,
        boxQuantity: 1,
        boxType: 'fardo',
        wholesalePrice: 0,
        wholesaleMinQty: 0,
        boxPrice: 0,
        wholesaleBoxPrice: 0,
        repricePrice: 0,
        kitPrice: 0,
        isKit: false,
        ifoodPrice: 0,
        ifoodCommission: 0,
        promoPrice: 0,
        promoActive: false
      }
    });

    imported++;
    console.log(`Importado: ${name} | venda=${sellPrice.toFixed(2)} | custo=${Number(buyPrice).toFixed(2)} | categoria=${categoryName || 'Sem categoria'}`);
  }

  console.log('\nImportação concluída');
  console.log(`Origem: ${sourceLabel}`);
  console.log(`Processados: ${processed}`);
  console.log(`Importados/Atualizados: ${imported}`);
  console.log(`Ignorados: ${skipped}`);
  console.log(`Filtro categoria: ${importCategory || 'todas'}`);
  console.log(`Modo atualização: ${updateMode}`);
  console.log(`Modo custo: ${overwriteBuyPrice ? 'sobrescrevendo' : 'preservando custo existente'}`);
}

main()
  .catch((e) => {
    console.error('Erro fatal na importação:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
