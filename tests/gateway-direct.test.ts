import { depositFixture } from './gateway-proof-fixture'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { Store } from '../src/lib/store'

try {
  GlobalRegistrator.register()
} catch {
  // já registrado
}

const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { StoreProvider, useStore } = await import('../src/lib/store')
const { setNetwork } = await import('../src/lib/network')
const { gatewayDirectDepositor, gatewayDirectReceiving, verifyGatewayDirectRequest } = await import('../src/lib/gateway-direct')
const { gatewayConfigFor } = await import('../src/lib/gateway-config')
const { requestToInvoice, decodeInvoice, encodeInvoice } = await import('../src/lib/invoice')
import type { Settings } from '../src/lib/types'

const DEPOSITOR = '0x000000000000000000000000000000000000dEaD'
const HASH = '0x' + 'ab'.repeat(32)
const PAYER = '0x' + 'cd'.repeat(20)

let captured: Store | null = null
function Capture(): null {
  const store = useStore()
  React.useEffect(() => {
    captured = store
  })
  return null
}
function renderStore(): { store: () => Store; unmount: () => void } {
  captured = null
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  React.act(() => root.render(React.createElement(StoreProvider, null, React.createElement(Capture))))
  return {
    store: () => captured!,
    unmount: () => {
      React.act(() => root.unmount())
      container.remove()
      captured = null
    },
  }
}
function commit<T>(store: () => Store, op: (s: Store) => T): T {
  let out: T = undefined as unknown as T
  React.act(() => {
    out = op(store())
  })
  return out
}

beforeEach(() => {
  localStorage.clear()
  setNetwork('mainnet')
})
afterEach(() => {
  localStorage.clear()
})

describe('Gateway direto (sem backend) — resolução do depositor', () => {
  test('resolve o depositor a partir de treasuryDepositors', () => {
    expect(gatewayDirectDepositor({ treasuryDepositors: { mainnet: DEPOSITOR } }, 'mainnet')).toBe(DEPOSITOR)
  })

  test('usa treasuryRecipients como fallback', () => {
    expect(gatewayDirectDepositor({ treasuryRecipients: { mainnet: DEPOSITOR } }, 'mainnet')).toBe(DEPOSITOR)
  })

  test('sem configuração retorna null (configuração pendente)', () => {
    expect(gatewayDirectDepositor({}, 'mainnet')).toBeNull()
  })

  test('rejeita contratos do Gateway como depositor', () => {
    const cfg = gatewayConfigFor('mainnet')
    expect(gatewayDirectDepositor({ treasuryDepositors: { mainnet: cfg.gatewayWallet } }, 'mainnet')).toBeNull()
    expect(gatewayDirectDepositor({ treasuryDepositors: { mainnet: cfg.gatewayMinter } }, 'mainnet')).toBeNull()
    expect(gatewayDirectDepositor({ treasuryDepositors: { mainnet: cfg.usdcToken } }, 'mainnet')).toBeNull()
  })

  test('gatewayDirectReceiving retorna contexto Arc Mainnet com depositor', () => {
    const cfg = gatewayConfigFor('mainnet')
    const ctx = gatewayDirectReceiving({ treasuryDepositors: { mainnet: DEPOSITOR } }, 'mainnet')
    expect(ctx).not.toBeNull()
    expect(ctx!.chainId).toBe(5042)
    expect(ctx!.gatewayWallet.toLowerCase()).toBe(cfg.gatewayWallet.toLowerCase())
    expect(ctx!.token.toLowerCase()).toBe(cfg.usdcToken.toLowerCase())
    expect(ctx!.depositor).toBe(DEPOSITOR)
  })

  test('gatewayDirectReceiving retorna null sem depositor', () => {
    expect(gatewayDirectReceiving({}, 'mainnet')).toBeNull()
  })
})

describe('Gateway direto — baixa automática (receiveGatewayDirect)', () => {
  test('liquida a obrigação exatamente pelo valor recebido e marca a cobrança como paga', () => {
    const { store, unmount } = renderStore()
    // Configura a conta institucional (necessária para a verificação de integridade).
    commit(store, (s) => s.updateSettings({ treasuryDepositors: { mainnet: DEPOSITOR } }))
    const accId = commit(store, (s) => s.addAccount({ kind: 'receivable', description: 'Venda', contactName: 'Cliente', amount: 40, dueDate: '2026-12-31', category: 'Vendas' }))
    const reqId = commit(store, (s) =>
      s.addRequest({
        accountId: accId,
        description: 'Venda',
        fiatAmount: 15,
        amount: '15.000308',
        chainKey: 'Arc',
        chainId: 5042,
        recipient: gatewayConfigFor('mainnet').gatewayWallet,
        depositor: DEPOSITOR,
        fromBlock: '1',
        paymentRail: 'gateway_direct',
      }),
    )
    expect(commit(store, (s) => s.receiveGatewayDirect(reqId, HASH, PAYER, 'https://x/0x'))).toEqual({ ok: false, reason: 'no_evidence' })
    const res = commit(store, (s) => s.receiveGatewayDirect(reqId, HASH, PAYER, 'https://x/' + HASH, depositFixture(HASH, DEPOSITOR, PAYER, '15.000308')))
    expect(res).toEqual({ ok: true })
    const acc = store().data.accounts.find((a) => a.id === accId)!
    expect((acc.settlements ?? []).reduce((s, x) => s + x.amount, 0)).toBe(15)
    expect(acc.status).toBe('open') // 15 < 40, permanece aberta
    expect(store().data.requests.find((r) => r.id === reqId)?.status).toBe('paid')
    expect(store().data.requests.find((r) => r.id === reqId)?.txHash).toBe(HASH)
    unmount()
  })

  test('não baixa cobrança legada nem circle_gateway', () => {
    const { store, unmount } = renderStore()
    const accId = commit(store, (s) => s.addAccount({ kind: 'receivable', description: 'Venda', contactName: 'Cliente', amount: 40, dueDate: '2026-12-31', category: 'Vendas' }))
    const legacy = commit(store, (s) => s.addRequest({ accountId: accId, description: 'x', fiatAmount: 10, amount: '10.000308', chainKey: 'Arc', chainId: 5042, recipient: '0x000000000000000000000000000000000000000a', fromBlock: '1', paymentRail: 'legacy_transfer' }))
    const gateway = commit(store, (s) => s.addRequest({ accountId: accId, description: 'x', fiatAmount: 10, amount: '10.000309', chainKey: 'Arc', chainId: 5042, recipient: '0x000000000000000000000000000000000000000a', fromBlock: '1', paymentRail: 'circle_gateway' }))
    commit(store, (s) => s.receiveGatewayDirect(legacy, HASH, PAYER, 'https://x'))
    commit(store, (s) => s.receiveGatewayDirect(gateway, HASH, PAYER, 'https://x'))
    expect(store().data.requests.find((r) => r.id === legacy)?.status).toBe('open')
    expect(store().data.requests.find((r) => r.id === gateway)?.status).toBe('open')
    unmount()
  })
})

describe('Gateway direto — fatura pública (invoice)', () => {
  test('requestToInvoice inclui rail e dp apenas para gateway_direct', () => {
    const base = { id: 'r1', accountId: 'a1', description: 'Venda', fiatAmount: 10, amount: '10.000308', chainKey: 'Arc' as const, chainId: 5042, recipient: gatewayConfigFor('mainnet').gatewayWallet, createdAt: '', fromBlock: '1', status: 'open' as const }
    const direct = requestToInvoice({ ...base, paymentRail: 'gateway_direct', depositor: DEPOSITOR }, 'Merchant')
    expect(direct.rail).toBe('gateway_direct')
    expect(direct.dp).toBe(DEPOSITOR)

    const legacy = requestToInvoice({ ...base, paymentRail: 'legacy_transfer' }, 'Merchant')
    expect(legacy.rail).toBeUndefined()
    expect(legacy.dp).toBeUndefined()
  })

  test('decodeInvoice preserva rail e dp (round-trip)', () => {
    const inv = { v: 1 as const, to: gatewayConfigFor('mainnet').gatewayWallet, ch: 'Arc' as const, amt: '10.000308', ref: 'r1', desc: 'Venda', who: 'Merchant', rail: 'gateway_direct' as const, dp: DEPOSITOR }
    const decoded = decodeInvoice(encodeInvoice(inv))
    expect(decoded).not.toBeNull()
    expect(decoded!.rail).toBe('gateway_direct')
    expect(decoded!.dp).toBe(DEPOSITOR)
  })

  test('decodeInvoice ignora dp inválido', () => {
    const inv = { v: 1 as const, to: gatewayConfigFor('mainnet').gatewayWallet, ch: 'Arc' as const, amt: '10.000308', ref: 'r1', desc: 'Venda', who: 'Merchant', rail: 'gateway_direct' as const, dp: 'not-an-address' }
    const decoded = decodeInvoice(encodeInvoice(inv))
    expect(decoded).not.toBeNull()
    expect(decoded!.dp).toBeUndefined()
  })
})

describe('Gateway direto — verificação de integridade (verifyGatewayDirectRequest)', () => {
  const cfg = gatewayConfigFor('mainnet')
  const settings = (over: Partial<Settings> = {}): Settings => ({ company: 'X', branch: 'Y', owner: 'Z', currency: 'USDC', usdcRate: null, approvalLimit: null, ...over })
  const base = { paymentRail: 'gateway_direct' as const, chainId: 5042, recipient: cfg.gatewayWallet, depositor: DEPOSITOR }

  test('aceita cobrança válida e devolve o depositor', () => {
    expect(verifyGatewayDirectRequest(base, settings({ treasuryDepositors: { mainnet: DEPOSITOR } }), 'mainnet')).toEqual({ ok: true, depositor: DEPOSITOR })
  })

  test('rejeita via diferente de gateway_direct', () => {
    expect(verifyGatewayDirectRequest({ ...base, paymentRail: 'legacy_transfer' }, settings({ treasuryDepositors: { mainnet: DEPOSITOR } }), 'mainnet')).toEqual({ ok: false, reason: 'wrong_rail' })
  })

  test('rejeita chain divergente', () => {
    expect(verifyGatewayDirectRequest({ ...base, chainId: 999 }, settings({ treasuryDepositors: { mainnet: DEPOSITOR } }), 'mainnet')).toEqual({ ok: false, reason: 'wrong_chain' })
  })

  test('rejeita destinatário que não é o GatewayWallet oficial', () => {
    expect(verifyGatewayDirectRequest({ ...base, recipient: '0x000000000000000000000000000000000000000a' }, settings({ treasuryDepositors: { mainnet: DEPOSITOR } }), 'mainnet')).toEqual({ ok: false, reason: 'invalid_gateway_wallet' })
  })

  test('rejeita sem depositor configurado', () => {
    expect(verifyGatewayDirectRequest(base, settings(), 'mainnet')).toEqual({ ok: false, reason: 'invalid_depositor' })
  })

  test('rejeita depositor divergente do configurado', () => {
    expect(verifyGatewayDirectRequest({ ...base, depositor: '0x000000000000000000000000000000000000000b' }, settings({ treasuryDepositors: { mainnet: DEPOSITOR } }), 'mainnet')).toEqual({ ok: false, reason: 'invalid_depositor' })
  })
})

describe('Gateway direto — rejeições na baixa (receiveGatewayDirect)', () => {
  const gw = () => gatewayConfigFor('mainnet').gatewayWallet
  const account = (store: () => Store): string => commit(store, (s) => s.addAccount({ kind: 'receivable', description: 'Venda', contactName: 'Cliente', amount: 40, dueDate: '2026-12-31', category: 'Vendas' }))
  const request = (store: () => Store, accId: string, over: Partial<Parameters<Store['addRequest']>[0]> = {}): string =>
    commit(store, (s) =>
      s.addRequest({
        accountId: accId,
        description: 'Venda',
        fiatAmount: 15,
        amount: '15.000308',
        chainKey: 'Arc',
        chainId: 5042,
        recipient: gw(),
        depositor: DEPOSITOR,
        fromBlock: '1',
        paymentRail: 'gateway_direct',
        ...over,
      }),
    )

  test('rejeita hash inválido sem baixar a conta', () => {
    const { store, unmount } = renderStore()
    commit(store, (s) => s.updateSettings({ treasuryDepositors: { mainnet: DEPOSITOR } }))
    const reqId = request(store, account(store))
    const res = commit(store, (s) => s.receiveGatewayDirect(reqId, 'nao-e-hash', PAYER, 'https://x'))
    expect(res).toEqual({ ok: false, reason: 'invalid_tx' })
    expect(store().data.requests.find((r) => r.id === reqId)?.status).toBe('open')
    unmount()
  })

  test('rejeita tx duplicada (replay) — a mesma tx não baixa duas contas', () => {
    const { store, unmount } = renderStore()
    commit(store, (s) => s.updateSettings({ treasuryDepositors: { mainnet: DEPOSITOR } }))
    const req1 = request(store, account(store))
    const req2 = request(store, account(store), { amount: '16.000309' })
    expect(commit(store, (s) => s.receiveGatewayDirect(req1, HASH, PAYER, 'https://x/' + HASH, depositFixture(HASH, DEPOSITOR, PAYER, '15.000308'))).ok).toBe(true)
    expect(commit(store, (s) => s.receiveGatewayDirect(req2, HASH, PAYER, 'https://x'))).toEqual({ ok: false, reason: 'duplicate_tx' })
    expect(store().data.requests.find((r) => r.id === req2)?.status).toBe('open')
    unmount()
  })

  test('rejeita sem depositor institucional configurado', () => {
    const { store, unmount } = renderStore()
    // sem treasuryDepositors/treasuryRecipients
    const reqId = request(store, account(store))
    const res = commit(store, (s) => s.receiveGatewayDirect(reqId, HASH, PAYER, 'https://x'))
    expect(res).toEqual({ ok: false, reason: 'invalid_depositor' })
    expect(store().data.requests.find((r) => r.id === reqId)?.status).toBe('open')
    unmount()
  })

  test('rejeita destinatário que não é o GatewayWallet oficial', () => {
    const { store, unmount } = renderStore()
    commit(store, (s) => s.updateSettings({ treasuryDepositors: { mainnet: DEPOSITOR } }))
    const reqId = request(store, account(store), { recipient: '0x000000000000000000000000000000000000000a' })
    const res = commit(store, (s) => s.receiveGatewayDirect(reqId, HASH, PAYER, 'https://x'))
    expect(res).toEqual({ ok: false, reason: 'invalid_gateway_wallet' })
    unmount()
  })

  test('rejeita chain divergente da rede atual', () => {
    const { store, unmount } = renderStore()
    commit(store, (s) => s.updateSettings({ treasuryDepositors: { mainnet: DEPOSITOR } }))
    const reqId = request(store, account(store), { chainId: 999 } as never)
    const res = commit(store, (s) => s.receiveGatewayDirect(reqId, HASH, PAYER, 'https://x'))
    expect(res).toEqual({ ok: false, reason: 'wrong_chain' })
    unmount()
  })
})

describe('Gateway direto — integridade do PaymentRequest (imutabilidade)', () => {
  test('campos financeiros não mudam via updateRequest; scannedTo ainda muda', () => {
    const { store, unmount } = renderStore()
    commit(store, (s) => s.updateSettings({ treasuryDepositors: { mainnet: DEPOSITOR } }))
    const accId = commit(store, (s) => s.addAccount({ kind: 'receivable', description: 'Venda', contactName: 'Cliente', amount: 40, dueDate: '2026-12-31', category: 'Vendas' }))
    const reqId = commit(store, (s) =>
      s.addRequest({ accountId: accId, description: 'Venda', fiatAmount: 15, amount: '15.000308', chainKey: 'Arc', chainId: 5042, recipient: gatewayConfigFor('mainnet').gatewayWallet, depositor: DEPOSITOR, fromBlock: '1', paymentRail: 'gateway_direct' }),
    )
    commit(store, (s) =>
      s.updateRequest(reqId, {
        amount: '999',
        recipient: '0x000000000000000000000000000000000000000a',
        depositor: '0x000000000000000000000000000000000000000b',
        paymentRail: 'legacy_transfer' as never,
        chainId: 1 as never,
      }),
    )
    const r = store().data.requests.find((x) => x.id === reqId)!
    expect(r.amount).toBe('15.000308')
    expect(r.recipient.toLowerCase()).toBe(gatewayConfigFor('mainnet').gatewayWallet.toLowerCase())
    expect(r.depositor).toBe(DEPOSITOR)
    expect(r.paymentRail).toBe('gateway_direct')
    expect(r.chainId).toBe(5042)
    // campo não-financeiro continua editável
    commit(store, (s) => s.updateRequest(reqId, { scannedTo: '123' }))
    expect(store().data.requests.find((x) => x.id === reqId)!.scannedTo).toBe('123')
    unmount()
  })
})
