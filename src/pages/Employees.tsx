import { uiAction } from '@/lib/ui-action'
import { displayProjection, outstandingProjection } from '@/lib/reporting-fx'
import { payrollNeedsProof } from '@/lib/payroll-payment'
import { useState } from 'react'
import { Briefcase, CalendarCheck, ClipboardList, Coins, Copy, Eye, Pencil, Plus, Receipt, Trash2, UserRound, Users, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { Badge, Button, Empty, Field, Modal, TableWrap, inputCls, td, th } from '@/components/ui'
import { DateField } from '@/components/DateField'
import { DraftPrompt, EnvironmentBadge, FormAccordion, FormFieldError, FormFooter, FormSection } from '@/components/form'
import { EmployeeProfile } from '@/components/profiles/EmployeeProfile'
import { isValidIso } from '@/lib/dates'
import { isEmailValid } from '@/lib/documents'
import { findEmployeeDuplicates } from '@/lib/duplicates'
import { useDraft } from '@/lib/draft'
import { Bar, C } from '@/components/charts'
import { KpiTile } from '@/components/ds/KpiTile'
import { PageTop } from '@/components/ds/PageTop'
import { PanelTitle, TCard } from '@/components/ds/Panel'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { useNav } from '@/lib/nav'
import { useNetwork } from '@/lib/network'
import { accountsForEnvironment, employeesForEnvironment } from '@/lib/selectors'
import { CountryField, PhoneField } from '@/components/RegistrationFields'
import { phoneDetails } from '@/lib/registration'
import { isValidAddress } from '@/lib/gateway'
import { addDays, fmtDate, money, monthTitle, parseNum, shortAddr, today } from '@/lib/format'
import { t } from '@/lib/i18n'
import type { Employee } from '@/lib/types'

const blank = { countryCode: '', name: '', role: '', salary: '', wallet: '', admission: today(), registration: '', department: '', email: '', phone: '', contractType: '', costCenter: '', notes: '' }

function employeeToForm(e?: Employee, countryCode = ''): typeof blank {
  if (!e) return { ...blank, countryCode }
  return {
    countryCode: e.countryCode ?? '',
    name: e.name,
    role: e.role,
    salary: String(e.salary),
    wallet: e.wallet,
    admission: e.admission,
    registration: e.registration ?? '',
    department: e.department ?? '',
    email: e.email ?? '',
    phone: e.phone ?? '',
    contractType: e.contractType ?? '',
    costCenter: e.costCenter ?? '',
    notes: e.notes ?? '',
  }
}

function EmployeeModal({ target, onClose }: { target: Employee | 'new' | null; onClose: () => void }) {
  const { data, addEmployee, updateEmployee } = useStore()
  const network = useNetwork()
  const editing = target && target !== 'new' ? target : null
  const [form, setForm] = useState(blank)
  const [loaded, setLoaded] = useState<string | null>(null)
  const key = target === null ? null : editing ? editing.id : 'new'
  if (key !== loaded) {
    setLoaded(key)
    setForm(employeeToForm(editing ?? undefined, data.settings.businessRegistration?.countryCode))
  }
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const salary = parseNum(form.salary)
  const walletOk = form.wallet.trim() === '' || isValidAddress(form.wallet.trim())
  const unchangedPhone = !!editing && form.phone === (editing.phone ?? '') && form.countryCode === (editing.countryCode ?? '')
  const phone = phoneDetails(form.phone,form.countryCode)
  const emailInvalid = !isEmailValid(form.email)

  const dup = findEmployeeDuplicates(employeesForEnvironment(data, network), { registration: form.registration, email: form.email, name: form.name }, editing?.id)
  const draft = useDraft('employee', editing?.id ?? null, form, employeeToForm(editing ?? undefined, data.settings.businessRegistration?.countryCode))

  return (
    <Modal
      open={target !== null}
      onClose={onClose}
      icon={<UserRound size={22} />}
      title={editing ? t('Editar funcionário', 'Edit employee') : t('Novo funcionário', 'New employee')}
      subtitle={editing ? t('Atualize os dados deste funcionário.', 'Update this employee.') : t('Cadastre um membro da equipe.', 'Add a team member.')}
      size="form"
    >
      <div className="space-y-5">
        <DraftPrompt
          active={target !== null}
          hasDraft={draft.hasDraft}
          onRestore={() => {
            const saved = draft.restore()
            if (saved) setForm({ ...blank, ...saved })
          }}
          onDiscard={draft.discard}
        />

        <FormSection title={t('Identificação', 'Identification')} icon={<UserRound size={14} />}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('Nome', 'Name')} required>
              <input className={inputCls} value={form.name} onChange={set('name')} placeholder={t('Nome completo', 'Full name')} />
            </Field>
            <Field label={t('Matrícula interna', 'Employee ID')}>
              <input className={inputCls} value={form.registration} onChange={set('registration')} placeholder={t('Ex.: MAT-001', 'E.g. EMP-001')} />
            </Field>
          </div>
        </FormSection>

        <FormSection title={t('Dados profissionais', 'Professional details')} icon={<Briefcase size={14} />}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('Cargo', 'Role')}>
              <input className={inputCls} value={form.role} onChange={set('role')} placeholder={t('Ex.: Vendedor', 'E.g. Salesperson')} />
            </Field>
            <Field label={t('Departamento', 'Department')}>
              <input className={inputCls} value={form.department} onChange={set('department')} placeholder={t('Ex.: Comercial', 'E.g. Sales')} />
            </Field>
            <Field label={t('Admissão', 'Hire date')} required>
              <DateField value={form.admission} onChange={(v) => setForm((f) => ({ ...f, admission: v }))} />
            </Field>
          </div>
        </FormSection>

        <FormSection title={t('Remuneração', 'Compensation')} icon={<Coins size={14} />}>
          <Field label={t('Salário mensal', 'Monthly salary')} required>
            <input className={`${inputCls} num`} inputMode="decimal" value={form.salary} onChange={set('salary')} placeholder={t('0,00', '0.00')} />
          </Field>
        </FormSection>

        <FormSection title={t('Pagamento digital', 'Digital payment')} icon={<Wallet size={14} />}>
          <Field label={t('Carteira para receber em USDC (opcional)', 'Wallet to receive USDC (optional)')} hint={walletOk ? t('Usada para pagar o salário em USDC pela tesouraria.', 'Used to pay the salary in USDC through the treasury.') : t('Endereço inválido.', 'Invalid address.')}>
            <input className={`${inputCls} mono`} value={form.wallet} onChange={set('wallet')} placeholder="0x..." />
          </Field>
        </FormSection>

        <FormAccordion title={t('Informações adicionais', 'Additional information')} icon={<ClipboardList size={14} />}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('Email profissional', 'Work email')}>
              <input className={`${inputCls} ${emailInvalid ? 'border-bad/60' : ''}`} type="email" value={form.email} onChange={set('email')} placeholder="name@example.com" />
              {emailInvalid ? <FormFieldError>{t('Email inválido.', 'Invalid email.')}</FormFieldError> : null}
            </Field>
            <div className="sm:col-span-2"><CountryField value={form.countryCode} onChange={countryCode=>setForm(f=>({...f,countryCode}))} /></div>
            <PhoneField country={form.countryCode} value={form.phone} unchanged={unchangedPhone} label={t('Telefone','Phone')} onChange={phone=>setForm(f=>({...f,phone}))} />
            <Field label={t('Tipo de vínculo', 'Contract type')}>
              <input className={inputCls} value={form.contractType} onChange={set('contractType')} placeholder={t('Ex.: efetivo, contratado, estágio', 'E.g. employee, contractor, intern')} />
            </Field>
            <Field label={t('Centro de custo', 'Cost center')}>
              <input className={inputCls} value={form.costCenter} onChange={set('costCenter')} placeholder={t('Referência informativa', 'Informational reference')} />
            </Field>
            <div className="sm:col-span-2">
              <Field label={t('Observações administrativas', 'Administrative notes')}>
                <textarea className={`${inputCls} min-h-20 resize-y py-2.5`} value={form.notes} onChange={set('notes')} />
              </Field>
            </div>
          </div>
        </FormAccordion>

        {dup.exact.length > 0 ? (
          <div className="rounded-xl border border-bad/40 bg-bad/10 p-3 text-sm text-bad" role="alert">
            {t('Já existe um funcionário com esta matrícula neste ambiente.', 'An employee with this ID already exists in this environment.')}
          </div>
        ) : dup.possible.length > 0 ? (
          <div className="rounded-xl border border-warn/40 bg-warn/10 p-3 text-sm text-warn" role="status">
            {t('Possível duplicidade por nome ou email. Revise antes de salvar.', 'Possible duplicate by name or email. Review before saving.')}
          </div>
        ) : null}

        <FormFooter
          left={<EnvironmentBadge />}
          onCancel={onClose}
          submitDisabled={!form.name.trim() || !(salary > 0) || !walletOk || !isValidIso(form.admission) || emailInvalid || (!phone.valid && !unchangedPhone)}
          onSubmit={uiAction(async () => {
            const payload = { ...form, phoneE164: phone.e164, name: form.name.trim(), salary, wallet: form.wallet.trim(), email: form.email.trim() }
            const res = editing ? (await updateEmployee(editing.id, payload)) : (await addEmployee({ ...payload, active: true }))
            if (res.ok) {
              draft.clear()
              onClose()
              toast.success(editing ? t('Funcionário atualizado.', 'Employee updated.') : t('Funcionário criado.', 'Employee created.'))
            } else {
              toast.error(res.message)
            }
          })}
        />
      </div>
    </Modal>
  )
}

export function Employees() {
  const { data, updateEmployee, removeEmployee, runPayroll } = useStore()
  const { requestPay, requestIntent } = useNav()
  const network = useNetwork()
  const employees = employeesForEnvironment(data, network)
  const [target, setTarget] = useState<Employee | 'new' | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const month = today().slice(0, 7)
  const active = employees.filter((e) => e.active)
  const payroll = active.reduce((s, e) => s + e.salary, 0)
  const payrollAccounts = accountsForEnvironment(data.accounts, network).filter((a) => a.source === 'payroll' && a.description.endsWith(month))
  const openPayroll = accountsForEnvironment(data.accounts, network).filter((a) => a.source === 'payroll' && a.status === 'open')
  const openTotal = displayProjection(outstandingProjection(data,openPayroll))
  const paidThisMonth = payrollAccounts.filter((a) => a.status === 'paid' && !payrollNeedsProof(data,a)).length
  const complete = active.length > 0 && payrollAccounts.length >= active.length

  const generate = async () => {
    const n = (await runPayroll(month, addDays(`${month}-01`, 34).slice(0, 8) + '05'))
    toast[n ? 'success' : 'info'](
      n
        ? t(`Folha de ${monthTitle(month)} gerada: ${n} pagamento(s).`, `${monthTitle(month)} payroll created: ${n} payment(s).`)
        : t('A folha deste mês já foi gerada.', 'This month payroll was already created.'),
    )
  }

  const copyWallet = (w: string) => {
    void navigator.clipboard.writeText(w).then(
      () => toast.success(t('Endereço copiado.', 'Address copied.')),
      () => toast.error(t('Não foi possível copiar.', 'Could not copy.')),
    )
  }
  const iconBtn = 'flex size-9 items-center justify-center rounded-lg hover:bg-fill/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60'

  const walletCell = (e: Employee) =>
    e.wallet ? (
      <span className="inline-flex items-center gap-1.5">
        <Wallet size={12} className="text-subtle" />
        <span className="mono text-xs">{shortAddr(e.wallet)}</span>
        <button aria-label={t('Copiar endereço', 'Copy address')} title={t('Copiar endereço', 'Copy address')} onClick={() => copyWallet(e.wallet)} className="flex size-7 items-center justify-center rounded-md text-subtle hover:bg-fill/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60">
          <Copy size={13} />
        </button>
      </span>
    ) : (
      <span className="text-xs text-subtle">{t('não informada', 'not provided')}</span>
    )

  const activeBadge = (e: Employee) => (
    <button onClick={uiAction(async () => (await updateEmployee(e.id, { active: !e.active })))} aria-label={e.active ? t('Desativar', 'Deactivate') : t('Ativar', 'Activate')} className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60">
      <Badge tone={e.active ? 'ok' : 'neutral'}>{e.active ? t('Ativo', 'Active') : t('Inativo', 'Inactive')}</Badge>
    </button>
  )

  const payrollBadge = (e: Employee) => {
    if (!e.active) return <span className="text-xs text-subtle">—</span>
    const acc = payrollAccounts.find((a) => a.employeeId === e.id)
    if (!acc) return <Badge>{t('Não gerada', 'Not created')}</Badge>
    if (payrollNeedsProof(data,acc)) return <Badge tone="warn">{t('Baixa em revisão','Settlement under review')}</Badge>
    return acc.status === 'paid' ? <Badge tone="ok">{t('Paga', 'Paid')}</Badge> : <Badge tone="warn">{t('Pendente', 'Pending')}</Badge>
  }

  const actions = (e: Employee) => {
    const acc = openPayroll.find((a) => a.employeeId === e.id)
    return (
      <div className="flex flex-wrap items-center justify-end gap-1">
        {acc ? (
          <Button small variant="subtle" onClick={() => requestPay(acc.id)}>
            <Coins size={14} /> {t('Pagar em USDC', 'Pay in USDC')}
          </Button>
        ) : null}
        <button aria-label={t('Ver perfil', 'View profile')} title={t('Ver perfil', 'View profile')} onClick={() => setSelected(e.id)} className={`${iconBtn} text-sky`}>
          <Eye size={15} />
        </button>
        <button aria-label={t('Editar', 'Edit')} onClick={() => setTarget(e)} className={`${iconBtn} text-muted`}>
          <Pencil size={15} />
        </button>
        <button aria-label={t('Remover', 'Remove')} onClick={uiAction(async () => (await removeEmployee(e.id)))} className={`${iconBtn} text-bad hover:!bg-bad/10`}>
          <Trash2 size={15} />
        </button>
      </div>
    )
  }

  const avatar = (e: Employee) => (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-sky/15 text-sm font-semibold text-sky" aria-hidden>
      {e.name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  )

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageTop
        title={t('Funcionários', 'Employees')}
        subtitle={t('Cadastro, folha de pagamento mensal e pagamento de salários em USDC pela tesouraria.', 'Records, monthly payroll and salary payments in USDC through the treasury.')}
        actions={
          <>
            {openPayroll.length > 0 ? (
              <Button variant="subtle" onClick={() => requestIntent({ kind: 'batch', ids: openPayroll.map((a) => a.id) })}>
                <Coins size={16} /> {t(`Pagar folha em USDC (${openPayroll.length})`, `Pay payroll in USDC (${openPayroll.length})`)}
              </Button>
            ) : null}
            <Button variant="ghost" onClick={uiAction(generate)} disabled={active.length === 0}>
              <Receipt size={16} /> {t('Gerar folha de', 'Create payroll for')} {monthTitle(month)}
            </Button>
            <Button onClick={() => setTarget('new')}>
              <Plus size={16} /> {t('Novo funcionário', 'New employee')}
            </Button>
          </>
        }
      />

      {selected ? (
        <EmployeeProfile employeeId={selected} onBack={() => setSelected(null)} onEdit={(e) => setTarget(e)} />
      ) : (
        <>
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
        <KpiTile tone="sky" icon={<Users size={20} />} label={t('Funcionários ativos', 'Active employees')} value={String(active.length)} sub={`${employees.length - active.length} ${t('inativo(s)', 'inactive')}`} />
        <KpiTile tone="violet" icon={<Wallet size={20} />} label={t('Folha mensal', 'Monthly payroll')} value={money(payroll)} sub={t('soma dos salários ativos', 'sum of active salaries')} />
        <KpiTile
          tone="ok"
          icon={<CalendarCheck size={20} />}
          label={t('Folha do mês gerada', 'Payroll created this month')}
          value={`${payrollAccounts.length}/${active.length}`}
          sub={active.length === 0 ? '—' : complete ? t('Folha completa', 'Payroll complete') : t('Falta gerar a folha', 'Payroll still to create')}
        />
        <KpiTile
          tone="warn"
          icon={<Coins size={20} />}
          label={t('Salários a pagar', 'Salaries due')}
          value={money(openTotal)}
          valueTone={openPayroll.length ? 'bad' : undefined}
          sub={openPayroll.length ? `${openPayroll.length} ${t('pagamento(s) em aberto', 'open payment(s)')}` : t('Nada pendente', 'Nothing pending')}
        />
      </div>

      {openPayroll.length > 0 ? (
        <TCard tint="warn" className="p-4 sm:p-5">
          <PanelTitle
            icon={<Coins size={18} />}
            title={t('Salários pendentes', 'Pending salaries')}
            subtitle={t(`${openPayroll.length} pagamento(s) em aberto. Pagamentos pela Gateway são baixados após verificação.`, `${openPayroll.length} payment(s) open. Gateway payments settle after verification.`)}
          />
          {payrollAccounts.length > 0 ? (
            <div className="mt-4">
              <div className="mb-1.5 flex items-center justify-between text-xs text-muted">
                <span>{t('Folha de', 'Payroll for')} {monthTitle(month)}</span>
                <span className="num">
                  {paidThisMonth}/{payrollAccounts.length} {t('pagas', 'paid')}
                </span>
              </div>
              <Bar value={paidThisMonth} max={payrollAccounts.length} color={C.ok} />
            </div>
          ) : null}
        </TCard>
      ) : null}

      <TCard className="overflow-hidden">
        <div className="border-b border-line p-4 sm:px-5">
          <PanelTitle icon={<UserRound size={18} />} title={t('Equipe', 'Team')} subtitle={`${employees.length} ${employees.length === 1 ? t('funcionário', 'employee') : t('funcionários', 'employees')}`} />
        </div>
        {employees.length === 0 ? (
          <Empty
            icon={<UserRound size={22} />}
            title={t('Nenhum funcionário cadastrado', 'No employees yet')}
            action={
              <Button onClick={() => setTarget('new')}>
                <Plus size={16} /> {t('Cadastrar', 'Add')}
              </Button>
            }
          />
        ) : (
          <>
            <div className="hidden md:block">
              <TableWrap>
                <thead>
                  <tr>
                    <th className={th}>{t('Nome', 'Name')}</th>
                    <th className={th}>{t('Admissão', 'Hired')}</th>
                    <th className={th}>{t('Carteira USDC', 'USDC wallet')}</th>
                    <th className={th}>{t('Situação', 'Status')}</th>
                    <th className={th}>{t('Folha do mês', 'This month')}</th>
                    <th className={`${th} text-right`}>{t('Salário', 'Salary')}</th>
                    <th className={th} />
                  </tr>
                </thead>
                <tbody>
                  {employees.map((e) => (
                    <tr key={e.id} className="transition hover:bg-fill/5">
                      <td className={td}>
                        <div className="flex items-center gap-3">
                          {avatar(e)}
                          <div className="min-w-0">
                            <button type="button" onClick={() => setSelected(e.id)} className="block max-w-full truncate text-left font-semibold hover:text-sky focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60">
                              {e.name}
                            </button>
                            <div className="text-xs text-subtle">{e.role}</div>
                          </div>
                        </div>
                      </td>
                      <td className={td}>{fmtDate(e.admission)}</td>
                      <td className={td}>{walletCell(e)}</td>
                      <td className={td}>{activeBadge(e)}</td>
                      <td className={td}>{payrollBadge(e)}</td>
                      <td className={`${td} num text-right font-semibold`}>{money(e.salary)}</td>
                      <td className={`${td} text-right`}>{actions(e)}</td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            </div>

            <ul className="divide-y divide-line md:hidden">
              {employees.map((e) => (
                <li key={e.id} className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      {avatar(e)}
                      <div className="min-w-0">
                        <button type="button" onClick={() => setSelected(e.id)} className="block max-w-full truncate text-left text-sm font-semibold hover:text-sky focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60">
                          {e.name}
                        </button>
                        <p className="truncate text-xs text-subtle">
                          {e.role} · {fmtDate(e.admission)}
                        </p>
                      </div>
                    </div>
                    <div className="num shrink-0 whitespace-nowrap text-sm font-semibold">{money(e.salary)}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {activeBadge(e)}
                    {payrollBadge(e)}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {walletCell(e)}
                    {actions(e)}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </TCard>
        </>
      )}

      {target && <EmployeeModal key={target === 'new' ? 'new' : target.id} target={target} onClose={() => setTarget(null)} />}
    </div>
  )
}
