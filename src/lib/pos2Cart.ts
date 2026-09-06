import type { SaleItem } from '../store/data';

// Only combine ordinary lines with the same price and sale conditions.
export function addPOS2CartItem(cart: SaleItem[], item: SaleItem) {
  const index = cart.findIndex(row =>
    row.productId === item.productId && row.price === item.price &&
    row.unit === item.unit && row.buyPriceAtSale === item.buyPriceAtSale &&
    !!row.isBox === !!item.isBox && row.boxQuantity === item.boxQuantity &&
    !!row.isWholesale === !!item.isWholesale && !!row.isAtacarejo === !!item.isAtacarejo &&
    !row.isWeighted && !item.isWeighted && !row.isKit && !item.isKit &&
    !row.priceOverride && !item.priceOverride
  );
  if (index === -1) return { items: [...cart, item], index: cart.length };
  return {
    items: cart.map((row, i) => i === index ? { ...row, quantity: row.quantity + item.quantity } : row),
    index,
  };
}
