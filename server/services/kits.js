// F14 (auditoria de estoque) — expansão de kits para baixa/devolução de
// estoque. Regra replicada EXATAMENTE da lógica já usada (e testada) no
// cliente (src/pages/POS.tsx, computeStockChanges): um item de venda cujo
// produto é um kit (isKit=true) não baixa o próprio estoque do kit — baixa
// `kitItem.quantity * saleItem.quantity` de cada componente da receita.
// Qualquer outro item (comum, caixa/fardo, atacado, atacarejo ou por peso)
// já chega com `quantity` na unidade real de estoque (unidades ou kg —
// ver src/lib/weight.ts resolveWeightedSale, que grava `quantity: quantityKg`
// na linha do carrinho) — não precisa de nenhuma conversão adicional aqui.
//
// Usado por checkout (baixa), cancelamento/estorno (devolução) e edição de
// venda (diferença), para nunca depender de um `stockChanges` calculado no
// cliente — a mesma regra, calculada uma vez, nos dois lados.

// Busca a composição de cada kit em `kitProductIds` — Map<kitProductId, {productId, quantity}[]>
export async function getKitComponentsMap(client, kitProductIds) {
  const map = new Map();
  if (!kitProductIds || kitProductIds.length === 0) return map;
  const rows = await client.kitItem.findMany({
    where: { kitProductId: { in: kitProductIds } },
    select: { kitProductId: true, componentProductId: true, quantity: true },
  });
  for (const row of rows) {
    if (!map.has(row.kitProductId)) map.set(row.kitProductId, []);
    map.get(row.kitProductId).push({ productId: row.componentProductId, quantity: row.quantity });
  }
  return map;
}

// items: [{ productId, quantity }] (aceita qualquer objeto com esses dois
// campos — SaleItem, PresaleItem, o payload de checkout etc.). Retorna
// Map<productId real, quantidade total> — sempre a quantidade REAL de
// estoque a mexer, com kits já expandidos em seus componentes. Itens sem
// productId ou com quantidade <= 0 são ignorados.
export async function expandItemsToStockDelta(client, items) {
  const delta = new Map();
  const list = Array.isArray(items) ? items : [];
  const productIds = [...new Set(list.map(i => i.productId).filter(Boolean))];
  if (productIds.length === 0) return delta;

  const products = await client.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, isKit: true },
  });
  const isKitMap = new Map(products.map(p => [p.id, !!p.isKit]));
  const kitProductIds = products.filter(p => p.isKit).map(p => p.id);
  const kitComponentsMap = await getKitComponentsMap(client, kitProductIds);

  for (const item of list) {
    if (!item.productId) continue;
    const qty = Number(item.quantity) || 0;
    if (qty <= 0) continue;

    const components = isKitMap.get(item.productId) ? kitComponentsMap.get(item.productId) : null;
    if (components && components.length > 0) {
      for (const comp of components) {
        delta.set(comp.productId, (delta.get(comp.productId) || 0) + comp.quantity * qty);
      }
    } else {
      // Produto comum, caixa, atacado/atacarejo ou por peso — quantity já é
      // a quantidade real de estoque. Também cobre um kit sem receita
      // cadastrada (isKit=true mas sem KitItem): não há o que expandir, e
      // kits não têm estoque próprio rastreado, então nada é decrementado
      // (evita mexer no `stock` do produto-kit por engano).
      if (!isKitMap.get(item.productId)) {
        delta.set(item.productId, (delta.get(item.productId) || 0) + qty);
      }
    }
  }
  return delta;
}
