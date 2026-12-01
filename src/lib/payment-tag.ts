import type { PaymentRequest } from './types'
import { parseMinor } from './accounting/money'

/** Only ChargeModal produces this marker, after its collision check succeeds. */
export function newPaymentTag(quoted: bigint, requested: bigint) {
  const tag = requested - quoted
  if (quoted <= 0n || tag < 100n || tag > 999n) throw Error('invalid_payment_tag')
  return { origin: 'erp_amount_identifier' as const, tagMinor: tag.toString(), requestedMinor: requested.toString() }
}

export function chargeBreakdown(r: PaymentRequest) {
  const quoted = r.quotedUsdcMinor && /^\d+$/.test(r.quotedUsdcMinor) ? BigInt(r.quotedUsdcMinor) : null
  const requested = parseMinor(r.amount, 'USDC')
  const received =
    r.depositEvidence && /^\d+$/.test(r.depositEvidence.receivedMinor) ? BigInt(r.depositEvidence.receivedMinor) : null
  const extra = requested !== null && quoted !== null ? requested - quoted : null
  const candidate = r.paymentRail === 'gateway_direct' && extra !== null && extra >= 100n && extra <= 999n
  const documented =
    candidate &&
    r.paymentTag?.origin === 'erp_amount_identifier' &&
    r.paymentTag.tagMinor === extra.toString() &&
    r.paymentTag.requestedMinor === requested?.toString()
  return {
    quoted,
    requested,
    received,
    tag: documented ? extra : null,
    historicalCandidate: !r.paymentTag && candidate ? extra : null,
    unidentified: received !== null && quoted !== null ? received - quoted - (documented ? extra : 0n) : null,
  }
}
