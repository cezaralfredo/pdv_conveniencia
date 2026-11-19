// @ts-check
// Pedidos (Presale): o que é "em aberto" e quando o pedido já tirou estoque.

/** Status de pedido ainda em andamento (aparecem em Pedidos e no PDV). */
export const OPEN_ORDER_STATUSES = ['pending', 'confirming', 'preparing', 'dispatched', 'awaiting_confirmation'];

/** @param {string | null | undefined} status */
export const isOpenOrderStatus = (status) => OPEN_ORDER_STATUSES.includes(String(status || ''));

const PDV_SOURCES = new Set(['pos', 'local']);

/**
 * O pedido já baixou o estoque dos itens ao ser salvo? Só o PDV faz isso;
 * pedido do catálogo, atacado, iFood ou Zé é gravado sem mexer no estoque.
 * `stockReserved` é gravado pelo PDV; pedido antigo sem o campo segue a regra
 * pela origem (sem origem = criado no PDV).
 * @param {{ source?: string|null, stockReserved?: boolean|null } | null | undefined} order
 */
export const orderReservesStock = (order) => {
  if (!order) return false;
  if (order.stockReserved === true || order.stockReserved === false) return order.stockReserved;
  return !order.source || PDV_SOURCES.has(order.source);
};
