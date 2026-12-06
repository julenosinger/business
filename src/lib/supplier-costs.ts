import { SUPPORTED_CURRENCIES } from './accounting/money'
import type { CurrencyCode, Product, SupplierCostTable, SupplierCostTier } from './types'

export function tierValidationError(tiers: readonly SupplierCostTier[]): [string, string] | null {
  const minima = new Set<number>()
  for (const tier of tiers) {
    if (!Number.isFinite(tier.minQty) || tier.minQty <= 0) {
      return ['Informe uma quantidade mínima maior que zero.', 'Enter a minimum quantity greater than zero.']
    }
    if (!Number.isFinite(tier.unitCost) || tier.unitCost < 0) {
      return ['Informe um custo unitário válido, maior ou igual a zero.', 'Enter a valid, non-negative unit cost.']
    }
    if (minima.has(tier.minQty)) {
      return ['Cada faixa deve ter uma quantidade mínima diferente.', 'Each tier must have a different minimum quantity.']
    }
    minima.add(tier.minQty)
  }
  return null
}

export function purchaseCostTier(table: SupplierCostTable | undefined, product: Product, currency: CurrencyCode, qty: number) {
  if (!table || table.environment !== product.environment || table.productId !== product.id ||
      table.currency !== currency || table.unit !== product.unit || !Number.isFinite(qty)) return undefined
  let best: SupplierCostTier | undefined
  for (const tier of table.tiers) {
    if (tier.minQty <= qty && (!best || tier.minQty > best.minQty)) best = tier
  }
  return best
}

// The table has its own scope because historical backups can contain several environments.
export function validSupplierCostTables(tables: readonly SupplierCostTable[]): boolean {
  const pairs = new Set<string>()
  for (const table of tables) {
    if (!table || !['mainnet', 'testnet'].includes(table.environment) ||
        typeof table.supplierId !== 'string' || !table.supplierId || typeof table.productId !== 'string' || !table.productId ||
        typeof table.unit !== 'string' || !SUPPORTED_CURRENCIES.includes(table.currency) ||
        !Array.isArray(table.tiers) || table.tiers.some(tier => !tier) || tierValidationError(table.tiers)) return false
    const key = JSON.stringify([table.environment, table.supplierId, table.productId])
    if (pairs.has(key)) return false
    pairs.add(key)
  }
  return true
}
