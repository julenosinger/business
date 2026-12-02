import { describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { renderToStaticMarkup } from 'react-dom/server'
import { Brand } from '../src/components/Brand'
import { BRAND_COPY, BRAND_NAME } from '../src/lib/brand'
import type { Account, Settings } from '../src/lib/types'

GlobalRegistrator.register()
const { setLang } = await import('../src/lib/i18n')
const { accountNote } = await import('../src/lib/note')

describe('eStockMerge branding', () => {
  test('shares a local icon between expanded and compact branding with accessible names', () => {
    const expanded = renderToStaticMarkup(<Brand />)
    const compact = renderToStaticMarkup(<Brand compact />)

    expect(expanded).toContain(`>${BRAND_NAME}</span>`)
    expect(expanded).toContain('alt=""')
    expect(compact).toContain(`alt="${BRAND_NAME}"`)
    for (const markup of [expanded, compact]) {
      expect(markup).toContain('src="/estockmerge.svg"')
      expect(markup).toContain('width="36" height="36"')
    }
  })

  test('uses the official capitalization and English positioning in public metadata', async () => {
    const html = await Bun.file(new URL('../index.html', import.meta.url)).text()
    expect(BRAND_NAME).toBe('eStockMerge')
    expect(html).toContain('<title>eStockMerge</title>')
    expect(html).toContain(BRAND_COPY.en.description)
    expect(html).toContain(BRAND_COPY.en.tagline)
    expect(html).toContain('href="/estockmerge.svg"')
    expect(BRAND_COPY.pt.description.startsWith('eStockMerge é')).toBe(true)
  })

  test('brands newly generated receipts while retaining the original merchant and financial record', () => {
    const settings: Settings = { company: 'Example Supply & Co.', branch: 'West', owner: 'Demo', currency: 'USDC', usdcRate: null, approvalLimit: null }
    const account: Account = {
      id: 'example-receivable',
      kind: 'receivable',
      description: 'Example order',
      contactName: 'Example customer',
      amount: 23.45,
      dueDate: '2026-12-02',
      category: 'Vendas',
      status: 'open',
      source: 'manual',
      currency: 'USDC',
    }
    const original = structuredClone({ settings, account })
    setLang('en')
    const receipt = accountNote(account, settings)
    expect(receipt).toContain('<html lang="en">')
    expect(receipt).toContain('Example Supply &amp; Co.')
    expect(receipt).toContain('23.45')
    expect(receipt).toContain('eStockMerge · Internal receipt')
    expect({ settings, account }).toEqual(original)
    setLang('pt')
    expect(accountNote(account, { ...settings, company: '' })).toContain('<h1>eStockMerge</h1>')
  })
})
