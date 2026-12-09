import { weightInGrams } from './quantity'

export interface PurchasePackaging {
  count: number
  kgPerPackage: number
  pricePerPackage: number
}

export function unpackPurchase(pack: PurchasePackaging): { qty: number; cost: number } | null {
  const grams = weightInGrams(pack.kgPerPackage)
  if (grams === null || grams <= 0 || !Number.isSafeInteger(pack.count) || pack.count <= 0 ||
    !Number.isSafeInteger(grams * pack.count) || !Number.isFinite(pack.pricePerPackage) || pack.pricePerPackage < 0) return null
  const qty = grams * pack.count / 1000
  const cost = pack.pricePerPackage / pack.kgPerPackage
  return Number.isFinite(cost) ? { qty, cost } : null
}

export function purchaseMoneyLine(item: { qty: number; cost: number; packaging?: PurchasePackaging }) {
  return item.packaging
    ? { quantity: item.packaging.count, unitValue: item.packaging.pricePerPackage }
    : { quantity: item.qty, unitValue: item.cost }
}
