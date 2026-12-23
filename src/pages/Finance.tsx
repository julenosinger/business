import {BillFreight} from '@/components/FreightTrace'
import { feeLabel } from '@/components/ServiceFee'
import { effectiveFee } from '@/lib/service-fees'
import { ExpenseHistory, PaymentMethod } from '@/components/ExpensePayment'
import { activeCosts, linkedCost } from '@/lib/service-costs'
import { accountOutstandingMinor } from '@/lib/account-balances'
import { parseMinor, toDisplayNumber } from '@/lib/accounting/money'
import type { AdminMethod } from '@/lib/types'
import { AccountHistory, ReceiptDialog } from '@/components/ServiceBilling'
import { uiAction } from '@/lib/ui-action'
import { originalMoney } from '@/lib/format'
import { FxNotice } from '@/components/accounting/FxNotice'
import { payrollNeedsProof,gatewaySalary } from '@/lib/payroll-payment'
import { useEffect, useState } from 'react'
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Banknote, Check, ClipboardList, Clock, Coins, FileText, HandCoins, Pencil, Plus, Receipt, Repeat, Search, Tag, Trash2, UserRound, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge, Button, Empty, Field, Modal, TableWrap, inputCls, td, th } from '@/components/ui'
import { DateField } from '@/components/DateField'
import { DraftPrompt, EnvironmentBadge, FormAccordion, FormFieldError, FormFooter, FormSection } from '@/components/form'
import { isValidIso } from '@/lib/dates'
import { KpiTile } from '@/components/ds/KpiTile'
import { PageTop } from '@/components/ds/PageTop'
import { PanelTitle, TCard } from '@/components/ds/Panel'
import { PillTabs } from '@/components/ds/PillTabs'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { useNav, type ProfileIntent } from '@/lib/nav'
import { useNetwork } from '@/lib/network'
import { accountDisplayAmount, accountIsPartial, accountOutstanding, accountPaidAmount, accountTotalsForEnvironment, contactsForEnvironment } from '@/lib/selectors'
import { useDraft } from '@/lib/draft'
import { AccountEnvironmentReview } from '@/components/AccountEnvironmentReview'
import { addDays, fmtDate, daysUntil, money, parseNum, today } from '@/lib/format'
import { cat, t } from '@/lib/i18n'
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, type Account } from '@/lib/types'
import { accountNote, openNote } from '@/lib/note'
import { useUrlParam } from '@/lib/router'

function AccountModal({ target, preset, onClose }: { target: Account | 'new' | null; preset?: { kind: Account['kind']; contactId: string } | null; onClose: () => void }) {
  const { data, addAccount, updateAccount } = useStore()
  const network = useNetwork()
  const editing = target && target !== 'new' ? target : null
  const [loaded, setLoaded] = useState<string | null>(null)
  const [kind, setKind] = useState<Account['kind']>('payable')
  const [description, setDescription] = useState('')
  const [contactId, setContactId] = useState('')
  const [amount, setAmount] = useState('')
  const [dueDate, setDueDate] = useState(addDays(today(), 15))
  const [category, setCategory] = useState<string>(EXPENSE_CATEGORIES[2])
  const [documentNumber, setDocumentNumber] = useState('')
  const [issuedAt, setIssuedAt] = useState('')
  const [competence, setCompetence] = useState('')
  const [notes, setNotes] = useState('')
  const [externalRef, setExternalRef] = useState('')
  const [recurring, setRecurring] = useState(false)
  const [contactQuery, setContactQuery] = useState('')
  const value = parseNum(amount)
  const contacts = contactsForEnvironment(data, network).filter((c) => c.kind === (kind === 'payable' ? 'supplier' : 'customer'))
  const q = contactQuery.trim().toLowerCase()
  const filteredContacts = q ? contacts.filter((c) => c.name.toLowerCase().includes(q) || c.doc.toLowerCase().includes(q) || (c.internalCode ?? '').toLowerCase().includes(q)) : contacts
  const cats: readonly string[] = kind === 'payable' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES

  // Rascunho seguro (objeto combinado dos estados individuais).
  const accountForm = { kind, description, contactId, amount, dueDate, category, documentNumber, issuedAt, competence, notes, externalRef, recurring }
  const accountInitial = {
    kind: editing?.kind ?? ('payable'),
    description: editing?.description ?? '',
    contactId: editing?.contactId ?? '',
    amount: editing ? String(editing.amount) : '',
    dueDate: editing?.dueDate ?? addDays(today(), 15),
    category: editing?.category ?? EXPENSE_CATEGORIES[2],
    documentNumber: editing?.documentNumber ?? '',
    issuedAt: editing?.issuedAt ?? '',
    competence: editing?.competence ?? '',
    notes: editing?.notes ?? '',
    externalRef: editing?.externalRef ?? '',
    recurring: editing?.recurring ?? false,
  }
  const draft = useDraft('account', editing?.id ?? null, accountForm, accountInitial)

  const key = target === null ? null : editing ? editing.id : preset ? `new:${preset.kind}:${preset.contactId}` : 'new'
  if (key !== loaded) {
    setLoaded(key)
    setKind(editing?.kind ?? preset?.kind ?? 'payable')
    setDescription(editing?.description ?? '')
    setContactId(editing?.contactId ?? preset?.contactId ?? '')
    setAmount(editing ? String(editing.amount) : '')
    setDueDate(editing?.dueDate ?? addDays(today(), 15))
    setCategory(editing?.category ?? EXPENSE_CATEGORIES[2])
    setDocumentNumber(editing?.documentNumber ?? '')
    setIssuedAt(editing?.issuedAt ?? '')
    setCompetence(editing?.competence ?? '')
    setNotes(editing?.notes ?? '')
    setExternalRef(editing?.externalRef ?? '')
    setRecurring(editing?.recurring ?? false)
  }

  const pick = (k: Account['kind']) => {
    setKind(k)
    setContactId('')
    setCategory((k === 'payable' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES)[0])
  }

  return (
    <Modal
      open={target !== null}
      onClose={onClose}
      icon={<Receipt size={22} />}
      title={editing ? t('Editar conta', 'Edit bill') : t('Nova conta', 'New bill')}
      subtitle={editing ? t('Ajuste os dados desta obrigação.', 'Adjust this obligation.') : t('Registre uma obrigação a pagar ou a receber.', 'Record a payable or a receivable.')}
      size="form"
    >
      <div className="space-y-5">
        <DraftPrompt
          active={target !== null}
          hasDraft={draft.hasDraft}
          onRestore={() => {
            const s = draft.restore()
            if (!s) return
            setKind(s.kind)
            setDescription(s.description)
            setContactId(s.contactId)
            setAmount(s.amount)
            setDueDate(s.dueDate)
            setCategory(s.category)
            setDocumentNumber(s.documentNumber)
            setIssuedAt(s.issuedAt)
            setCompetence(s.competence)
            setNotes(s.notes)
            setExternalRef(s.externalRef)
            setRecurring(s.recurring)
          }}
          onDiscard={draft.discard}
        />

        {!editing ? (
          <FormSection title={t('Tipo de conta', 'Account type')} icon={<Repeat size={14} />}>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => pick('payable')}
                aria-pressed={kind === 'payable'}
                className={`flex min-h-12 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60 ${
                  kind === 'payable' ? 'bg-bad/20 text-bad ring-1 ring-bad/40' : 'border border-line text-muted hover:bg-fill/10 hover:text-ink'
                }`}
              >
                <ArrowUpRight size={16} /> {t('A pagar', 'Payable')}
              </button>
              <button
                type="button"
                onClick={() => pick('receivable')}
                aria-pressed={kind === 'receivable'}
                className={`flex min-h-12 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60 ${
                  kind === 'receivable' ? 'bg-ok/20 text-ok ring-1 ring-ok/40' : 'border border-line text-muted hover:bg-fill/10 hover:text-ink'
                }`}
              >
                <ArrowDownLeft size={16} /> {t('A receber', 'Receivable')}
              </button>
            </div>
          </FormSection>
        ) : null}

        <FormSection title={t('Identificação', 'Identification')} icon={<UserRound size={14} />}>
          <Field label={t('Descrição', 'Description')} required>
            <input className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('Ex.: Aluguel do mês', 'E.g. monthly rent')} />
          </Field>
          <Field label={kind === 'payable' ? t('Fornecedor / credor', 'Supplier / creditor') : t('Cliente', 'Customer')}>
            <div className="flex items-center gap-2 rounded-xl border border-line bg-fill/5 px-3 focus-within:ring-2 focus-within:ring-violet/50">
              <Search size={15} className="text-subtle" />
              <input
                value={contactQuery}
                onChange={(e) => setContactQuery(e.target.value)}
                placeholder={t('Buscar por nome, documento ou código', 'Search by name, document or code')}
                aria-label={t('Buscar contato', 'Search contact')}
                className="min-h-11 flex-1 bg-transparent text-sm outline-none placeholder:text-subtle"
              />
            </div>
            <select className={`${inputCls} mt-2`} value={contactId} onChange={(e) => setContactId(e.target.value)}>
              <option value="">{t('Não informado', 'Not specified')}</option>
              {filteredContacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            {contacts.length === 0 ? <FormFieldError>{t('Nenhum contato deste tipo neste ambiente.', 'No contact of this type in this environment.')}</FormFieldError> : null}
          </Field>
        </FormSection>

        <FormSection title={t('Classificação', 'Classification')} icon={<Tag size={14} />}>
          <Field label={t('Categoria', 'Category')}>
            <select className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)}>
              {cats.map((c) => (
                <option key={c} value={c}>
                  {cat(c)}
                </option>
              ))}
            </select>
          </Field>
        </FormSection>

        <FormSection title={t('Condições financeiras', 'Financial terms')} icon={<Banknote size={14} />}>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('Valor', 'Amount')} required>
              <input className={`${inputCls} num`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" />
            </Field>
            <Field label={t('Vencimento', 'Due date')} required>
              <DateField value={dueDate} onChange={setDueDate} />
            </Field>
          </div>
        </FormSection>

        <FormAccordion title={t('Informações adicionais', 'Additional information')} icon={<ClipboardList size={14} />}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('Número do documento', 'Document number')}>
              <input className={inputCls} value={documentNumber} onChange={(e) => setDocumentNumber(e.target.value)} placeholder={t('Nº da nota ou referência', 'Invoice or reference number')} />
            </Field>
            <Field label={t('Referência externa', 'External reference')}>
              <input className={inputCls} value={externalRef} onChange={(e) => setExternalRef(e.target.value)} placeholder={t('Ex.: código no sistema de origem', 'E.g. code in the source system')} />
            </Field>
            <Field label={t('Data de emissão', 'Issue date')}>
              <DateField value={issuedAt} onChange={setIssuedAt} />
            </Field>
            <Field label={t('Competência', 'Competence')}>
              <input className={inputCls} value={competence} onChange={(e) => setCompetence(e.target.value)} placeholder={t('Mês/ano (ex.: 2026-11)', 'Month/year (e.g. 2026-11)')} />
            </Field>
            <div className="sm:col-span-2">
              <Field label={t('Observações internas', 'Internal notes')}>
                <textarea className={`${inputCls} min-h-20 resize-y py-2.5`} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </Field>
            </div>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line px-3 py-2.5 sm:col-span-2">
              <input type="checkbox" className="mt-0.5 size-4 accent-violet" checked={recurring} onChange={(e) => setRecurring(e.target.checked)} />
              <span className="text-sm">
                <span className="font-medium">{t('Obrigação recorrente', 'Recurring obligation')}</span>
                <span className="block text-xs text-muted text-pretty">{t('Apenas um indicador informativo — nenhum agendamento automático é criado.', 'Informational only — no automatic scheduling is created.')}</span>
              </span>
            </label>
          </div>
        </FormAccordion>

        <FormFooter
          left={<EnvironmentBadge />}
          onCancel={onClose}
          submitDisabled={!(value > 0) || !description.trim() || !isValidIso(dueDate)}
          onSubmit={uiAction(async () => {
            const c = data.contacts.find((x) => x.id === contactId)
            const payload = {
              description: description.trim(),
              contactId: c?.id,
              contactName: c?.name ?? t('Não informado', 'Not specified'),
              amount: value,
              dueDate,
              category,
              documentNumber: documentNumber.trim() || undefined,
              issuedAt: issuedAt || undefined,
              competence: competence.trim() || undefined,
              notes: notes.trim() || undefined,
              externalRef: externalRef.trim() || undefined,
              recurring: recurring || undefined,
            }
            if (editing) {
              if (!(await updateAccount(editing.id, payload))) return
            } else if ((await addAccount({ kind, ...payload })) === '') {
              return
            }
            draft.clear()
            onClose()
          })}
        />
      </div>
    </Modal>
  )
}

function PartialPaymentModal({ account, onClose }: { account: Account | null; onClose: () => void }) {
  const { data, settleAccountPartial, recordPurchaseCash } = useStore()
  const [operationId] = useState(() => account && linkedCost(data,account.id) ? crypto.randomUUID() : '')
  const [method,choose] = useState<AdminMethod>()
  const [paidOn,setDate] = useState(today)
  const [reference,setReference] = useState('')
  const [busy,lock] = useState(false)
  const [amount, setAmount] = useState('')
  const [loaded, setLoaded] = useState<string | null>(null)
  const currency = operationId && account?.currency
  const minor = currency && amount.length<=25 ? parseMinor(amount.replace(',','.'),currency) : null
  const value = currency ? (minor===null ? 0 : toDisplayNumber(minor,currency)) : parseNum(amount)
  const outstanding = account ? accountOutstanding(account) : 0
  if (loaded !== (account?.id ?? null)) {
    setLoaded(account?.id ?? null)
    setAmount('')
  }
  const over = value > outstanding
  const submit = async () => {
    if (!account || !(value > 0) || over || busy) return
    if (operationId) {
      const expected = accountOutstandingMinor(account)
      if (!method || !paidOn || expected===null || !currency || !minor) return
      lock(true)
      try {
        if ((await settleAccountPartial(account.id,value,undefined,{operationId,method,date:paidOn,expectedOpen:String(expected),reference}))===false) return
        toast.success(t('Baixa administrativa registrada.', 'Administrative payment recorded.'))
        onClose()
      } finally { lock(false) }
      return
    }
    if (account.source === 'purchase') {
      if (!await recordPurchaseCash(account.id,value)) { toast.info(t('Baixa em Caixa não aplicada. Confira a Tesouraria.', 'Cash settlement was not applied. Check Treasury.')); return }
    } else if ((await settleAccountPartial(account.id, value)) === false) return
    toast.success(account.kind === 'payable' ? t('Pagamento parcial registrado.', 'Partial payment recorded.') : t('Recebimento parcial registrado.', 'Partial receipt recorded.'))
    onClose()
  }
  return (
    <Modal open={account !== null} onClose={onClose} title={account?.kind === 'payable' ? t('Pagar parcialmente', 'Partial payment') : t('Receber parcialmente', 'Partial receipt')}>
      {account ? (
        <div className="space-y-3">
          <div className="rounded-xl border border-line bg-fill/5 p-3 text-sm">
            <div className="font-semibold">{account.description}</div>
            <div className="num mt-1 text-xs text-subtle">
              {t('Saldo em aberto', 'Outstanding')}: {originalMoney(outstanding, account.currency)} {accountIsPartial(account) ? `· ${t('já pago', 'already paid')} ${originalMoney(accountPaidAmount(account), account.currency)}` : ''}
            </div>
          </div>
          <Field label={t('Valor', 'Amount')} hint={over ? t('Valor acima do saldo em aberto.', 'Amount exceeds the outstanding balance.') : undefined}>
            <input className={inputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" />
          </Field>
          {operationId && <>
            {!!amount && (!minor || minor<0n) && <p role="alert" className="text-sm text-bad">{t('Confira o valor e as casas decimais.', 'Check the amount and decimal places.')}</p>}
            <PaymentMethod method={method} change={choose} />
            <Field label={t('Data do pagamento','Payment date')} required>
              <DateField value={paidOn} max={today()} onChange={setDate} />
            </Field>
            <Field label={t('Referência opcional','Optional reference')}>
              <input name="paymentRef" className={inputCls} maxLength={160} value={reference} onChange={e=>setReference(e.target.value)} />
            </Field>
            <p className="text-xs text-muted">{t('Baixa administrativa. Nenhuma transferência será feita.', 'Administrative payment record only. No funds will move.')}</p>
          </>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>{t('Cancelar', 'Cancel')}</Button>
            <Button disabled={busy || !(value > 0) || over || !!operationId&&(!method||!paidOn)} onClick={uiAction(submit)}>{t('Registrar', 'Record')}</Button>
          </div>
        </div>
      ) : null}
    </Modal>
  )
}

type Tab = 'open' | 'payable' | 'receivable' | 'paid'

type Rejection = 'not_found' | 'wrong_kind'

export function Finance() {
  const [receipt,openReceipt]=useState<{account:Account;full:boolean}>()
  const administrative=(a:Account)=>a.kind==='receivable' && a.source==='sale' && !!a.currency && !!a.sourceId
  const { data, settleAccount, recordPurchaseCash, cancelAccount } = useStore()
  const { requestPay, requestIntent, profileIntent, clearProfileIntent } = useNav()
  const network = useNetwork()
  const [tab, setTab] = useUrlParam<Tab>('tab', 'open')
  const [target, setTarget] = useState<Account | 'new' | null>(null)
  const [partial, setPartial] = useState<Account | null>(null)
  const [limit, setLimit] = useState(30)
  const totals = accountTotalsForEnvironment(data, network)

  const [accountPreset, setAccountPreset] = useState<{ kind: Account['kind']; contactId: string } | null>(null)
  const [accountFilter, setAccountFilter] = useState<{ contactId?: string; employeeId?: string; label: string } | null>(null)
  const [rejection, setRejection] = useState<Rejection | null>(null)

  // Consome a intenção de navegação vinda de um perfil (uma única vez por navegação).
  const [seenIntent, setSeenIntent] = useState<ProfileIntent | null>(null)
  if (profileIntent && profileIntent !== seenIntent) {
    setSeenIntent(profileIntent)
    if (profileIntent.kind === 'account') {
      // Valida o contato antes de abrir o formulário: existência, ambiente e tipo (cliente × fornecedor).
      const contact = contactsForEnvironment(data, network).find((c) => c.id === profileIntent.contactId)
      const expectedKind = profileIntent.accountKind === 'receivable' ? 'customer' : 'supplier'
      if (!contact || contact.kind !== expectedKind) {
        setRejection(contact ? 'wrong_kind' : 'not_found')
      } else {
        setAccountPreset({ kind: profileIntent.accountKind, contactId: profileIntent.contactId })
        setTarget('new')
      }
    } else if (profileIntent.kind === 'accounts') {
      setAccountFilter({ contactId: profileIntent.contactId, employeeId: profileIntent.employeeId, label: profileIntent.label })
    }
  } else if (!profileIntent && seenIntent) {
    setSeenIntent(null)
    setRejection(null)
  }
  useEffect(() => {
    if (profileIntent) clearProfileIntent()
  }, [profileIntent, clearProfileIntent])
  useEffect(() => {
    if (!rejection) return
    toast.error(
      rejection === 'not_found'
        ? t('Cadastro não encontrado neste ambiente. A conta não foi aberta.', 'Record not found in this environment. The bill was not opened.')
        : t('O contato não corresponde ao tipo de conta (cliente para receber, fornecedor para pagar).', 'The contact does not match the account type (customer to receive, supplier to pay).'),
    )
  }, [rejection])

  const costAccounts = new Set(data.workOrders.filter(o => o.environment === network && o.costing?.orgId === data.ledger.orgId)
    .flatMap(activeCosts).map(c => c.accountId).filter(Boolean))
  const feeLabels = new Map(data.workOrders.filter(o => o.environment === network && o.costing?.orgId === data.ledger.orgId)
    .flatMap(o=>activeCosts(o).filter(c=>c.category==='fee'&&c.accountId).map(c=>[c.accountId,feeLabel(effectiveFee(o,c))] as const)))
  const scoped = data.accounts.filter((a) => a.environment === network)
  const openAll = scoped.filter((a) => a.status === 'open' && !a.canceledAt)
  const openReceivable = openAll.filter((a) => a.kind === 'receivable')
  const openPayable = openAll.filter((a) => a.kind === 'payable')
  const overdue = (kind: Account['kind']) => openAll.filter((a) => a.kind === kind && daysUntil(a.dueDate) < 0).length
  const plural = (n: number) => (n === 1 ? t('conta', 'bill') : t('contas', 'bills'))

  const list = scoped
    .filter((a) => (accountFilter ? (accountFilter.employeeId ? a.employeeId === accountFilter.employeeId : a.contactId === accountFilter.contactId) : true))
    .filter((a) => (tab === 'open' ? a.status === 'open' && !a.canceledAt : tab === 'paid' ? a.status === 'paid' : a.kind === tab && a.status === 'open' && !a.canceledAt))
    .sort((a, b) => (tab === 'paid' ? (b.paidAt ?? '').localeCompare(a.paidAt ?? '') : a.dueDate.localeCompare(b.dueDate)))
  const shown = list.slice(0, limit)

  const pickTab = (v: Tab) => {
    setTab(v)
    setLimit(30)
  }

  const statusBadge = (a: Account) => {
    if(payrollNeedsProof(data,a)) return <Badge tone="warn">{t('Baixa em revisão','Settlement under review')}</Badge>
    const d = daysUntil(a.dueDate)
    if (a.status === 'paid') {
      return (
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone="ok">{a.kind === 'payable' ? t('Paga', 'Paid') : t('Recebida', 'Received')}</Badge>
          {a.treasuryTx ? (
            <a className="text-xs text-accent hover:underline" href={a.treasuryTx} target="_blank" rel="noopener noreferrer">
              {t('tx USDC', 'USDC tx')}
            </a>
          ) : null}
        </span>
      )
    }
    if (accountIsPartial(a)) {
      return (
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone="warn">{t('Parcial', 'Partial')}</Badge>
          <span className="num text-xs text-subtle">{originalMoney(accountPaidAmount(a), a.currency)} / {originalMoney(a.amount, a.currency)}</span>
        </span>
      )
    }
    if (d < 0) return <Badge tone="bad">{t(`${-d} dia(s) em atraso`, `${-d} day(s) overdue`)}</Badge>
    if (d <= 7) return <Badge tone="warn">{d === 0 ? t('Vence hoje', 'Due today') : t(`Vence em ${d} dia(s)`, `Due in ${d} day(s)`)}</Badge>
    return <Badge>{t('Em dia', 'On time')}</Badge>
  }

  const rowActions = (a: Account) => (
    <div className="flex flex-wrap items-center justify-end gap-1">
      {a.status === 'open' && a.kind === 'receivable' ? (
        <Button small variant="subtle" onClick={() => requestIntent({ kind: 'charge', accountId: a.id })}>
          <HandCoins size={14} /> {t('Cobrar em USDC', 'Charge in USDC')}
        </Button>
      ) : null}
      {a.status === 'open' && a.kind === 'payable' ? (
        <Button small variant="subtle" onClick={() => requestPay(a.id)}>
          <Coins size={14} /> {t('Pagar em USDC', 'Pay in USDC')}
        </Button>
      ) : null}
      {a.status === 'open' && !gatewaySalary(data,a) ? (
        <Button
          small
          variant="ghost"
          onClick={() => void (async () => {
            if(administrative(a)){openReceipt({account:a,full:true});return}
            if (a.source === 'purchase') {
              if (!await recordPurchaseCash(a.id)) { toast.info(t('Baixa em Caixa não aplicada. Confira a Tesouraria.', 'Cash settlement was not applied. Check Treasury.')); return }
            } else if ((await settleAccount(a.id)) === false) return
            toast.success(a.kind === 'payable' ? t('Pagamento registrado no caixa.', 'Payment recorded in cash.') : t('Recebimento registrado no caixa.', 'Receipt recorded in cash.'))
          })()}
        >
          <Check size={14} /> {a.source === 'purchase' ? t('Registrar em Caixa', 'Record cash payment') : a.kind === 'payable' ? t('Paguei', 'Mark paid') : t('Recebi', 'Mark received')}
        </Button>
      ) : null}
      {a.status === 'open' && !gatewaySalary(data,a) ? (
        <Button small variant="ghost" onClick={() => administrative(a)?openReceipt({account:a,full:false}):setPartial(a)}>
          {t('Parcial', 'Partial')}
        </Button>
      ) : null}
      <button
        aria-label={t('Nota / PDF', 'Note / PDF')}
        onClick={() => openNote(accountNote(a, data.settings))}
        className="flex size-9 items-center justify-center rounded-lg text-subtle hover:bg-fill/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60"
      >
        <FileText size={15} />
      </button>
      {a.status === 'open' ? (
        <button
          aria-label={t('Editar conta', 'Edit bill')}
          onClick={() => setTarget(a)}
          className="flex size-9 items-center justify-center rounded-lg text-subtle hover:bg-fill/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60"
        >
          <Pencil size={15} />
        </button>
      ) : null}
      <button
        aria-label={t('Cancelar conta', 'Cancel bill')}
        onClick={uiAction(async () => (await cancelAccount(a.id)))}
        className="flex size-9 items-center justify-center rounded-lg text-subtle hover:bg-fill/10 hover:text-bad focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60"
      >
        <Trash2 size={15} />
      </button>
    </div>
  )

  const countOf = (v: Tab) =>
    v === 'open' ? openAll.length : v === 'paid' ? scoped.filter((a) => a.status === 'paid').length : v === 'payable' ? openPayable.length : openReceivable.length

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageTop
        title={t('Contas a pagar e receber', 'Payables and receivables')}
        subtitle={t('Direitos de recebimento e obrigações de pagamento. Pague fornecedores e salários em USDC pela tesouraria.', 'Money owed to you and obligations to pay. Pay suppliers and salaries in USDC through the treasury.')}
        actions={
          <Button onClick={() => setTarget('new')}>
            <Plus size={16} /> {t('Nova conta', 'New bill')}
          </Button>
        }
      />

      <FxNotice lines={totals.pending} currency={data.settings.currency} />
      <AccountEnvironmentReview />

      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
        <KpiTile tone="ok" icon={<ArrowDownLeft size={20} />} label={t('A receber', 'Receivable')} value={money(totals.receivable)} sub={`${openReceivable.length} ${plural(openReceivable.length)} ${t('em aberto', 'open')}`} />
        <KpiTile tone="bad" icon={<ArrowUpRight size={20} />} label={t('A pagar', 'Payable')} value={money(totals.payable)} sub={`${openPayable.length} ${plural(openPayable.length)} ${t('em aberto', 'open')}`} />
        <KpiTile
          tone="warn"
          icon={<Clock size={20} />}
          label={t('Recebimentos em atraso', 'Overdue receivables')}
          value={money(totals.overdueReceivable)}
          valueTone={totals.overdueReceivable ? 'bad' : undefined}
          sub={overdue('receivable') ? `${overdue('receivable')} ${plural(overdue('receivable'))}` : t('Nenhum em atraso', 'None overdue')}
        />
        <KpiTile
          tone="violet"
          icon={<AlertTriangle size={20} />}
          label={t('Pagamentos em atraso', 'Overdue payables')}
          value={money(totals.overduePayable)}
          valueTone={totals.overduePayable ? 'bad' : undefined}
          sub={overdue('payable') ? `${overdue('payable')} ${plural(overdue('payable'))}` : t('Nenhum em atraso', 'None overdue')}
        />
      </div>

      <TCard className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4 sm:px-5">
          <PanelTitle
            icon={<Receipt size={18} />}
            title={t('Contas', 'Bills')}
            subtitle={`${list.length} ${plural(list.length)}`}
          />
          <PillTabs
            label={t('Situação', 'Status')}
            value={tab}
            onChange={pickTab}
            items={[
              { id: 'open', label: `${t('Em aberto', 'Open')} (${countOf('open')})` },
              { id: 'payable', label: `${t('A pagar', 'Payable')} (${countOf('payable')})` },
              { id: 'receivable', label: `${t('A receber', 'Receivable')} (${countOf('receivable')})` },
              { id: 'paid', label: `${t('Liquidadas', 'Settled')} (${countOf('paid')})` },
            ]}
          />
        </div>

        {accountFilter ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2 sm:px-5">
            <Badge tone="accent">{accountFilter.label}</Badge>
            <Button small variant="ghost" onClick={() => setAccountFilter(null)}>
              <X size={14} /> {t('Limpar filtro', 'Clear filter')}
            </Button>
          </div>
        ) : null}

        {list.length === 0 ? (
          accountFilter ? (
            <Empty
              icon={<Receipt size={22} />}
              title={t('Nenhuma conta nesta situação', 'No bills in this status')}
              text={t('Nada em aberto para este filtro. Veja a aba "Liquidadas" ou limpe o filtro para consultar todo o histórico.', 'Nothing open for this filter. Check the "Settled" tab or clear the filter to see the full history.')}
              action={
                <Button variant="ghost" small onClick={() => setAccountFilter(null)}>
                  <X size={14} /> {t('Limpar filtro', 'Clear filter')}
                </Button>
              }
            />
          ) : (
            <Empty icon={<Receipt size={22} />} title={t('Nenhuma conta aqui', 'No bills here')} text={t('Compras a prazo, vendas a prazo e folha de pagamento geram contas automaticamente.', 'Credit purchases, credit sales and payroll create bills automatically.')} />
          )
        ) : (
          <>
            <div className="hidden md:block">
              <TableWrap>
                <thead>
                  <tr>
                    <th className={th}>{t('Vencimento', 'Due date')}</th>
                    <th className={th}>{t('Descrição', 'Description')}</th>
                    <th className={th}>{t('Situação', 'Status')}</th>
                    <th className={`${th} text-right`}>{t('Valor', 'Amount')}</th>
                    <th className={th} />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((a) => (
                    <tr key={a.id} className="transition hover:bg-fill/5">
                      <td className={td}>{fmtDate(a.dueDate)}</td>
                      <td className={`${td} max-w-[260px]`}>
                        <div className="truncate">{a.description}</div>
                        <div className="truncate text-xs text-subtle">{a.contactName}</div>
                        {feeLabels.has(a.id)&&<p className="mt-1 text-xs font-medium text-muted">{feeLabels.get(a.id)}</p>}
                  <BillFreight account={a}/>{a.kind==='receivable'?<AccountHistory a={a}/>:costAccounts.has(a.id)&&<ExpenseHistory account={a}/>}
                      </td>
                      <td className={td}>{statusBadge(a)}</td>
                      <td className={`${td} num text-right font-semibold ${a.kind === 'payable' ? 'text-bad' : 'text-ok'}`}>
                        {originalMoney(accountDisplayAmount(a), a.currency)}
                        {accountIsPartial(a) ? <div className="text-[11px] font-normal text-subtle">{t('de', 'of')} {originalMoney(a.amount, a.currency)}</div> : null}
                      </td>
                      <td className={`${td} text-right`}>{rowActions(a)}</td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            </div>

            <ul className="divide-y divide-line md:hidden">
              {shown.map((a) => (
                <li key={a.id} className="space-y-2.5 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{a.description}</p>
                      <p className="truncate text-xs text-subtle">
                        {a.contactName} · {fmtDate(a.dueDate)}
                      </p>
                    </div>
                    <div className={`num shrink-0 whitespace-nowrap text-sm font-semibold ${a.kind === 'payable' ? 'text-bad' : 'text-ok'}`}>
                      {originalMoney(accountDisplayAmount(a), a.currency)}
                      {accountIsPartial(a) ? <div className="text-[11px] font-normal text-subtle">{t('de', 'of')} {originalMoney(a.amount, a.currency)}</div> : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {statusBadge(a)}
                    {rowActions(a)}
                  </div>
                  {feeLabels.has(a.id)&&<p className="mt-1 text-xs font-medium text-muted">{feeLabels.get(a.id)}</p>}
                  <BillFreight account={a}/>{a.kind==='receivable'?<AccountHistory a={a}/>:costAccounts.has(a.id)&&<ExpenseHistory account={a}/>}
                </li>
              ))}
            </ul>

            {list.length > shown.length ? (
              <div className="border-t border-line p-3 text-center">
                <Button variant="ghost" small onClick={() => setLimit((l) => l + 30)}>
                  {t('Ver mais', 'View more')} ({list.length - shown.length})
                </Button>
              </div>
            ) : null}
          </>
        )}
      </TCard>

      <AccountModal target={target} preset={target === 'new' ? accountPreset : null} onClose={() => { setTarget(null); setAccountPreset(null) }} />
      {receipt&&<ReceiptDialog account={receipt.account} full={receipt.full} onClose={()=>openReceipt(undefined)}/>}
      <PartialPaymentModal key={partial?.id} account={partial} onClose={() => setPartial(null)} />
    </div>
  )
}
