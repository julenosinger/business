// Test fixtures only. Never import the ERP store or browser prices here.
export const catalog = [
  { name: 'Kit de café', kind: 'Produto', retail: 1800, wholesale: 1500 },
  { name: 'Garrafa térmica', kind: 'Produto', retail: 3200, wholesale: 2700 },
  { name: 'Consultoria', kind: 'Serviço', retail: 5000, wholesale: 5000 },
] as const
export type Cart = { mode: 'retail' | 'wholesale'; quantities: number[] }
export function total(cart: Cart) {
  if (!cart || !['retail','wholesale'].includes(cart.mode) || typeof cart.mode !== 'string' ||
    !Array.isArray(cart.quantities) || cart.quantities.length !== catalog.length) return null
  let sum = 0
  for (const [i,item] of catalog.entries()) {
    const qty = cart.quantities[i]
    if (!Number.isInteger(qty) || qty < 0 || qty > 99) return null
    sum += item[cart.mode] * qty
  }
  return sum
}
