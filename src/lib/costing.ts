import { fromNumber, toDisplayNumber, merchandiseValue } from './accounting/money'
import type { CurrencyCode, Product } from './types'
/**
 * Política de valorização de estoque: custo médio ponderado móvel.
 *
 * Ao entrar mercadoria, o custo unitário do produto é recalculado como a média ponderada do saldo
 * anterior com a nova entrada — NUNCA o último custo de aquisição (que inflaria todo o estoque
 * antigo). O custo é mantido com precisão de ponto flutuante e arredondado apenas na agregação
 * (valor de estoque / CMV), preservando o custo histórico capturado em cada venda.
 */
export function weightedAverageCost(prevStock: number, prevCost: number, addedQty: number, addedCost: number): number {
  const total = prevStock + addedQty
  if (total <= 0) return prevCost
  return (prevStock * prevCost + addedQty * addedCost) / total
}

/**
 * Custo médio ponderado a partir do VALOR TOTAL adquirido (útil quando várias linhas do mesmo
 * produto são consolidadas): `addedValue = Σ (qty × cost)` de todas as entradas.
 */
export function weightedAverageFromValue(prevStock: number, prevCost: number, addedQty: number, addedValue: number): number {
  const total = prevStock + addedQty
  if (total <= 0) return prevCost
  return (prevStock * prevCost + addedValue) / total
}

export function sumAmounts(values: readonly number[], currency: CurrencyCode): number {
  let minor = 0n
  for (const value of values) {
    const amount = fromNumber(value, currency)
    if (amount === null) return NaN
    minor += amount
  }
  return toDisplayNumber(minor, currency)
}

export function inventoryValue(products: readonly Product[], currency: CurrencyCode): number {
  return merchandiseValue(products.map((p) => ({ quantity: p.stock, unitValue: p.cost })), currency, true) ?? NaN
}
