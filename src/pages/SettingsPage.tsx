import { PreservationPanel } from '@/components/PreservationPanel'
import { uiAction } from '@/lib/ui-action'
import { JuneSettings } from '@/components/chat/JuneSettings'
import { useRef, useState } from 'react'
import { Archive, Building2, Coins, Database, Download, FlaskConical, Landmark, ShieldCheck, Trash2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Field, inputCls } from '@/components/ui'
import { KpiTile } from '@/components/ds/KpiTile'
import { PageTop } from '@/components/ds/PageTop'
import { PanelTitle, TCard } from '@/components/ds/Panel'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { useNetwork } from '@/lib/network'
import { gatewayConfigFor, validateBeneficiary, resolveGatewayTreasury } from '@/lib/gateway-config'
import { isSandbox } from '@/lib/environment-policy'
import { EnvironmentReview } from '@/components/EnvironmentReview'
import { deviceTimeZone, validTimeZone } from '@/lib/business-date'
import { num, parseNum } from '@/lib/format'
import { getLang, locale, t } from '@/lib/i18n'
import { BRAND_COPY, BRAND_NAME } from '@/lib/brand'
import { CompanyRegistration } from '@/components/RegistrationFields'
import { Brand } from '@/components/Brand'
import { exportBackup, lastBackupAt, parseBackup } from '@/lib/backup'
import type { CurrencyCode } from '@/lib/types'

export function SettingsPage() {
  const [policyDocument,setPolicyDocument] = useState('')
  const { data, snapshot, recoverOperationalItem, updateSettings, resetAll, importData, clearSandboxData, loadSandboxDemo } = useStore()
  const network = useNetwork()
  const fileRef = useRef<HTMLInputElement>(null)
  const [lastBackup, setLastBackup] = useState<number | null>(lastBackupAt())
  const s = data.settings
  const [rate, setRate] = useState(s.usdcRate ? String(s.usdcRate) : '')
  const [limitText, setLimitText] = useState(s.approvalLimit ? String(s.approvalLimit) : '')
  // Beneficiário por ambiente: o estado sincroniza com a rede ativa (nunca transfere entre ambientes).
  const [recipient, setRecipient] = useState('')
  const [recipientEnv, setRecipientEnv] = useState<typeof network | null>(null)
  if (recipientEnv !== network) {
    setRecipientEnv(network)
    setRecipient(s.treasuryRecipients?.[network] ?? '')
  }
  const gw = (() => {
    try {
      return gatewayConfigFor(network)
    } catch {
      return null
    }
  })()
  const treasury = (() => {
    try {
      return resolveGatewayTreasury(network)
    } catch {
      return null
    }
  })()

  const saveRecipient = async () => {
    const v = recipient.trim()
    if (v !== '') {
      const check = validateBeneficiary(v, network)
      if (!check.ok) {
        toast.error(t('Beneficiário inválido: use um endereço válido que não seja um contrato do Gateway.', 'Invalid recipient: use a valid address that is not a Gateway contract.'))
        return
      }
    }
    (await updateSettings({
      treasuryRecipients: { ...(s.treasuryRecipients ?? {}), [network]: v },
    }))
    toast.success(t('Beneficiário institucional salvo para este ambiente.', 'Institutional recipient saved for this environment.'))
  }

  const saveLimit = async () => {
    const v = parseNum(limitText)
    if (limitText.trim() === '') {
      (await updateSettings({ approvalLimit: null }))
      toast.success(t('Limite removido.', 'Limit removed.'))
    } else if (v > 0) {
      (await updateSettings({ approvalLimit: v }))
      toast.success(t('Limite salvo.', 'Limit saved.'))
    } else {
      toast.error(t('Informe um número maior que zero.', 'Enter a number greater than zero.'))
    }
  }

  const saveRate = async () => {
    const v = parseNum(rate)
    if (rate.trim() === '') {
      (await updateSettings({ usdcRate: null }))
      toast.success(t('Cotação removida.', 'Rate removed.'))
    } else if (v > 0) {
      (await updateSettings({ usdcRate: v }))
      toast.success(t('Cotação salva.', 'Rate saved.'))
    } else {
      toast.error(t('Informe um número maior que zero.', 'Enter a number greater than zero.'))
    }
  }

  const doExport = async () => {
    exportBackup(await snapshot())
    setLastBackup(lastBackupAt())
    toast.success(t('Download solicitado. Confira o arquivo no destino protegido.', 'Download requested. Verify the file in protected storage.'))
  }

  const doImport = async (file: File) => {
    const res = parseBackup(await file.text())
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    const { products, sales, accounts } = res.counts
    const ok = window.confirm(
      t(
        `Restaurar este backup? Os dados atuais serão substituídos por ${products} produto(s), ${sales} venda(s) e ${accounts} conta(s).`,
        `Restore this backup? Current data will be replaced by ${products} product(s), ${sales} sale(s) and ${accounts} bill(s).`,
      ),
    )
    if (ok) (await importData(res.data))
  }

  const doClearTestnet = async () => {
    // Re-verifica o ambiente no momento da execução (proteção contra troca de rede).
    if (!isSandbox(network)) {
      toast.error(t('A limpeza de dados de teste só está disponível na Testnet (Sandbox).', 'Test data clearing is only available on Testnet (Sandbox).'))
      return
    }
    const ok = window.confirm(
      t(
        'Remover todos os dados cadastrados na Testnet? Os dados da Mainnet, registros não classificados e configurações compartilhadas serão preservados.',
        'Remove all Testnet records? Mainnet data, unclassified records and shared settings will be preserved.',
      ),
    )
    if (ok) (await clearSandboxData())
  }

  const doResetAll = async () => {
    // Operação global destrutiva: exige backup automático + confirmação reforçada.
    const ok = window.confirm(
      t(
        'Apagar TODOS os dados do negócio neste navegador? Esta ação é definitiva e um backup será exportado antes.',
        'Delete ALL business data in this browser? This is permanent and a backup will be exported first.',
      ),
    )
    if (!ok) return
    exportBackup(await snapshot())
    const confirm = window.confirm(t('Confirmar a exclusão total dos dados? Esta ação não pode ser desfeita após sair.', 'Confirm deleting all data? This cannot be undone after leaving.'))
    if (confirm) (await resetAll())
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageTop title={t('Configurações', 'Settings')} subtitle={t('Dados da empresa, moeda e parâmetros da tesouraria.', 'Company details, currency and treasury parameters.')} />

      <EnvironmentReview />

      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
        <KpiTile tone="sky" icon={<Building2 size={20} />} label={t('Moeda do app', 'App currency')} value={s.currency} sub={s.company || '—'} />
        <KpiTile
          tone="violet"
          icon={<Coins size={20} />}
          label={t('Cotação do USDC', 'USDC rate')}
          value={s.currency === 'USDC' ? '1 USDC' : s.usdcRate ? `${num(s.usdcRate)} ${s.currency}` : '—'}
          sub={s.currency === 'USDC' ? t('A moeda do app já é USDC', 'The app currency is already USDC') : s.usdcRate ? t('por 1 USDC', 'per 1 USDC') : t('Não definida', 'Not set')}
        />
        <KpiTile
          tone="warn"
          icon={<ShieldCheck size={20} />}
          label={t('Limite de segurança', 'Safety limit')}
          value={s.approvalLimit ? `${num(s.approvalLimit)} USDC` : '—'}
          sub={s.approvalLimit ? t('Confirmação extra acima disso', 'Extra confirmation above this') : t('Sem limite definido', 'No limit set')}
        />
        <KpiTile
          tone="ok"
          icon={<Archive size={20} />}
          label={t('Último backup', 'Last backup')}
          value={lastBackup ? new Date(lastBackup).toLocaleDateString(locale()) : t('Nunca', 'Never')}
          valueTone={lastBackup ? undefined : 'bad'}
          sub={lastBackup ? t('Exportação solicitada', 'Export requested') : t('Faça um backup', 'Make a backup')}
        />
      </div>

      <div className="grid items-start gap-4 sm:gap-5 xl:grid-cols-2">
        <div className="space-y-4 sm:space-y-5">
          <TCard className="p-4 sm:p-5">
            <PanelTitle icon={<Building2 size={18} />} title={t('Empresa', 'Company')} subtitle={t('Salvo automaticamente ao digitar', 'Saved automatically as you type')} />
            <div className="mt-4 space-y-3">
              <Field label={t('Nome da empresa', 'Company name')}>
                <input className={inputCls} value={s.company} onChange={uiAction(async (e) => (await updateSettings({ company: e.target.value })))} />
              </Field>
              <CompanyRegistration key={JSON.stringify(s.businessRegistration)} value={s.businessRegistration} save={uiAction(async businessRegistration => (await updateSettings({ businessRegistration })))} />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t('Filial', 'Branch')}>
                  <input className={inputCls} value={s.branch} onChange={uiAction(async (e) => (await updateSettings({ branch: e.target.value })))} />
                </Field>
                <Field label={t('Responsável', 'Owner')}>
                  <input className={inputCls} value={s.owner} onChange={uiAction(async (e) => (await updateSettings({ owner: e.target.value })))} />
                </Field>
              </div>
              <Field label={t('Fuso horário contábil da empresa', 'Company accounting time zone')}>
                <input className={inputCls} key={s.accountingTimeZone} defaultValue={s.accountingTimeZone || deviceTimeZone()} onBlur={uiAction(async (e) => {
                  const zone = e.target.value.trim()
                  if (validTimeZone(zone)) (await updateSettings({ accountingTimeZone: zone }))
                  else {
                    toast.error(t('Informe um fuso IANA válido.', 'Enter a valid IANA time zone.'))
                    e.target.value = s.accountingTimeZone || deviceTimeZone()
                  }
                })} />
              </Field>
              <Field label={t('Moeda contábil e de exibição', 'Accounting and display currency')} hint={t('Troca o símbolo e a moeda padrão de novos registros. Os valores já lançados não são convertidos e registros antigos mantêm a moeda em que foram feitos.', 'Changes the symbol and the default currency of new records. Existing amounts are not converted and old records keep the currency they were made in.')}>
                <select className={inputCls} value={s.currency} onChange={uiAction(async (e) => (await updateSettings({ currency: e.target.value as CurrencyCode })))}>
                  <option value="USDC">{t('USDC (Circle)', 'USDC (Circle)')}</option>
                  <option value="BRL">{t('Real (BRL)', 'Brazilian real (BRL)')}</option>
                  <option value="USD">{t('Dólar (USD)', 'US dollar (USD)')}</option>
                  <option value="EUR">Euro (EUR)</option>
                </select>
              </Field>
              <ul className="space-y-1 rounded-xl border border-line bg-fill/5 p-3 text-xs text-muted">
                <li>
                  <b className="text-ink">{t('Moeda contábil e de exibição', 'Accounting and display currency')}:</b> {s.currency}
                </li>
                <li>
                  <b className="text-ink">{t('Ativo de liquidação da tesouraria', 'Treasury settlement asset')}:</b> USDC ({t('Circle Gateway', 'Circle Gateway')})
                </li>
                <li>{t('USD e USDC são moedas diferentes: nunca são tratadas como iguais nem convertidas automaticamente.', 'USD and USDC are different currencies: they are never treated as equal or converted automatically.')}</li>
              </ul>
            </div>
          </TCard>

          <TCard className="p-4 sm:p-5">
            <PanelTitle icon={<Landmark size={18} />} title={t('Tesouraria', 'Treasury')} subtitle={t('Parâmetros dos pagamentos em USDC', 'Parameters for USDC payments')} />
            <div className="mt-4 space-y-4">
              {s.currency === 'USDC' ? (
                <p className="rounded-xl border border-line bg-fill/5 p-3 text-sm text-muted">{t('A moeda do app já é USDC, então não há cotação a definir: os valores em USDC seguem 1 para 1 com o app.', 'The app currency is already USDC, so there is no rate to set: USDC amounts map 1 to 1 with the app.')}</p>
              ) : (
              <form
                onSubmit={uiAction(async (e) => {
                  e.preventDefault()
                  await saveRate()
                })}
              >
                <Field
                  label={t(`Cotação: ${s.currency} por 1 USDC`, `Rate: ${s.currency} per 1 USDC`)}
                  hint={t('Opcional. Você define o valor. Usado para sugerir o valor em USDC ao pagar contas. Deixe em branco para remover.', 'Optional. You set the value. Used to suggest the USDC amount when paying bills. Leave blank to remove.')}
                >
                  <div className="flex gap-2">
                    <input className={inputCls} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder={t('Ex.: informe sua cotação', 'E.g. enter your rate')} />
                    <Button type="submit">{t('Salvar', 'Save')}</Button>
                  </div>
                </Field>
              </form>
              )}
              <form
                onSubmit={uiAction(async (e) => {
                  e.preventDefault()
                  await saveLimit()
                })}
              >
                <Field
                  label={t('Limite de segurança (USDC)', 'Safety limit (USDC)')}
                  hint={t('Opcional. Envios acima deste valor pedem uma confirmação extra antes de assinar. Deixe em branco para remover.', 'Optional. Transfers above this amount ask for an extra confirmation before signing. Leave blank to remove.')}
                >
                  <div className="flex gap-2">
                    <input className={inputCls} inputMode="decimal" value={limitText} onChange={(e) => setLimitText(e.target.value)} placeholder="Ex.: 1000" />
                    <Button type="submit">{t('Salvar', 'Save')}</Button>
                  </div>
                </Field>
              </form>
              <Field
                label={t('Destino Treasury — Circle Gateway', 'Treasury destination — Circle Gateway')}
                hint={t('Contrato oficial Circle Gateway utilizado pela Treasury neste ambiente. O endereço é selecionado automaticamente conforme a rede.', 'Official Circle Gateway contract used by the Treasury in this environment. The address is selected automatically based on the network.')}
              >
                <div className="flex gap-2">
                  <input className={inputCls} value={treasury?.recipient ?? ''} readOnly aria-label="Circle Gateway Treasury" />
                  <Button
                    type="button"
                    onClick={() => {
                      if (!treasury) return
                      void navigator.clipboard.writeText(treasury.recipient)
                      toast.success(t('Endereço copiado.', 'Address copied.'))
                    }}
                  >
                    {t('Copiar', 'Copy')}
                  </Button>
                </div>
              </Field>
              <form
                onSubmit={uiAction(async (e) => {
                  e.preventDefault()
                  await saveRecipient()
                })}
              >
                <Field
                  label={t('Beneficiário convencional (legado)', 'Conventional beneficiary (legacy)')}
                  hint={t('Opcional. Para cobranças legadas por transferência ERC20 simples a uma carteira convencional. O destino Gateway acima é resolvido automaticamente e não deve ser digitado aqui.', 'Optional. For legacy charges via simple ERC20 transfer to a conventional wallet. The Gateway destination above is resolved automatically and should not be entered here.')}
                >
                  <div className="flex gap-2">
                    <input className={inputCls} value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="0x…" />
                    <Button type="submit">{t('Salvar', 'Save')}</Button>
                  </div>
                </Field>
              </form>
            </div>
          </TCard>

          <TCard className="p-4 sm:p-5">
            <PanelTitle icon={<ShieldCheck size={18} />} title={t('Circle Gateway — Configuração institucional', 'Circle Gateway — Institutional configuration')} subtitle={t('Contratos oficiais do ambiente ativo (somente leitura)', 'Official contracts of the active environment (read-only)')} />
            <Field label={t('Política de identificadores de cobrança','Payment tag policy')} hint={t('O padrão mantém o adicional em 2300. Uma política documentada pode destinar as marcas de novas cobranças a valores a devolver (2310).','By default the excess stays in 2300. A documented policy can assign tags on new charges to customer refunds payable (2310).')}>
              <input className={inputCls} value={policyDocument} placeholder={t('Referência documental','Document reference')} onChange={e=>setPolicyDocument(e.target.value)} />
            </Field>
            <Button disabled={policyDocument.trim().length < 3} onClick={()=>void (async()=>{
              const ok = await recoverOperationalItem({kind:'tag_policy',enable:!data.ledger.paymentTagPolicy,document:policyDocument})
              if (ok) { setPolicyDocument(''); toast.success(t('Política registrada','Policy recorded')) }
              else toast.error(t('Confira a autorização e o documento','Check authorization and document'))
            })().catch(()=>toast.error(t('Falha ao registrar a operação','Could not record the operation')))}>{data.ledger.paymentTagPolicy ? t('Desativar política de devolução','Disable refund policy') : t('Autorizar política de devolução','Authorize refund policy')}</Button>
            {gw ? (
              <dl className="mt-4 space-y-2 text-sm">
                {[
                  { k: t('Ambiente', 'Environment'), v: network },
                  { k: t('Chain ID', 'Chain ID'), v: String(gw.chainId) },
                  { k: t('GatewayWallet', 'GatewayWallet'), v: gw.gatewayWallet },
                  { k: t('GatewayMinter', 'GatewayMinter'), v: gw.gatewayMinter },
                  { k: t('USDC ERC-20', 'USDC ERC-20'), v: gw.usdcToken },
                  { k: t('API Circle', 'Circle API'), v: gw.apiBase },
                ].map((row) => (
                  <div key={row.k} className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
                    <dt className="text-muted">{row.k}</dt>
                    <dd className="mono break-all text-right text-xs">{row.v}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="mt-4 text-sm text-bad">{t('Contratos do ambiente indisponíveis.', 'Contracts for this environment are unavailable.')}</p>
            )}
          </TCard>
        </div>

        <div className="space-y-4 sm:space-y-5">
          <JuneSettings />
          <TCard className="p-4 sm:p-5">
            <h2 className="sr-only">{t(`Sobre o ${BRAND_NAME}`, `About ${BRAND_NAME}`)}</h2>
            <Brand className="text-lg" />
            <p className="mt-3 text-sm font-semibold">{BRAND_COPY[getLang()].tagline}</p>
            <p className="mt-1 text-sm text-muted">{BRAND_COPY[getLang()].secondary}</p>
            <p className="mt-3 text-xs text-muted">{BRAND_COPY[getLang()].attribution}</p>
            <a href="https://studio.arc.io/" target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs text-muted underline underline-offset-2">
              {t('Criado com Arc Studio', 'Built with Arc Studio')}
            </a>
          </TCard>
          <TCard className="p-4 sm:p-5">
            <PanelTitle icon={<Archive size={18} />} title={t('Backup', 'Backup')} subtitle={t('Proteja e leve seus dados', 'Protect and move your data')} />
            <p className="mt-4 text-sm text-muted text-pretty">
              {t(
                'Seus dados ficam salvos só neste navegador. Exporte um backup para não perdê-los e para levar para outro computador.',
                'Your data is saved only in this browser. Export a backup so you do not lose it and to move to another computer.',
              )}
            </p>
            <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
              {[
                { label: t('Produtos', 'Products'), value: data.products.length },
                { label: t('Vendas', 'Sales'), value: data.sales.length },
                { label: t('Contas', 'Bills'), value: data.accounts.length },
              ].map((x) => (
                <div key={x.label} className="rounded-xl bg-fill/5 px-2 py-2.5">
                  <dd className="display num text-lg font-semibold">{x.value}</dd>
                  <dt className="text-xs text-subtle">{x.label}</dt>
                </div>
              ))}
            </dl>
            <PreservationPanel data={data} />
            <p className="mt-4 text-xs text-subtle">
              {lastBackup ? `${t('Último backup', 'Last backup')}: ${new Date(lastBackup).toLocaleString(locale())}` : t('Nenhum backup feito ainda.', 'No backup made yet.')}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={uiAction(doExport)}>
                <Download size={16} /> {t('Exportar backup', 'Export backup')}
              </Button>
              <Button variant="ghost" onClick={() => fileRef.current?.click()}>
                <Upload size={16} /> {t('Restaurar backup', 'Restore backup')}
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void doImport(f)
                }}
              />
            </div>
          </TCard>

          <TCard className="border-bad/30 p-4 sm:p-5">
            <PanelTitle icon={<Database size={18} />} title={t('Dados', 'Data')} subtitle={t('Ações que substituem seus dados atuais', 'Actions that replace your current data')} />
            <p className="mt-4 text-sm text-muted text-pretty">
              {t('A exclusão total é definitiva e exige confirmação reforçada. Para dados de demonstração, use as ferramentas Sandbox na Testnet.', 'Full deletion is permanent and requires reinforced confirmation. For demo data, use the Sandbox tools on Testnet.')}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="danger" onClick={uiAction(doResetAll)}>
                <Trash2 size={16} /> {t('Apagar tudo', 'Delete everything')}
              </Button>
            </div>
          </TCard>

          {isSandbox(network) ? (
            <TCard className="border-warn/30 p-4 sm:p-5">
              <PanelTitle icon={<FlaskConical size={18} />} title={t('Sandbox — Ferramentas de teste', 'Sandbox — Test tools')} subtitle={t('Disponíveis apenas na Arc Testnet', 'Available only on Arc Testnet')} />
              <p className="mt-4 text-sm text-muted text-pretty">
                {t('Experimente o ERP com dados fictícios. Os registros da Mainnet e não classificados são preservados.', 'Experiment with the ERP using fictitious data. Mainnet and unclassified records are preserved.')}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  variant="subtle"
                  onClick={uiAction(async () => {
                    if (window.confirm(t('Carregar dados demonstrativos na Testnet? Os dados da Mainnet e não classificados serão preservados.', 'Load demo data into Testnet? Mainnet and unclassified data will be preserved.'))) {
                      (await loadSandboxDemo())
                    }
                  })}
                >
                  <Database size={16} /> {t('Dados demonstrativos', 'Demo data')}
                </Button>
                <Button
                  variant="danger"
                  onClick={uiAction(doClearTestnet)}
                >
                  <Trash2 size={16} /> {t('Limpar dados da Testnet', 'Clear Testnet data')}
                </Button>
              </div>
            </TCard>
          ) : null}
        </div>
      </div>
    </div>
  )
}
