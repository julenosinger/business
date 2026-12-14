import { catalog, total, type Cart } from './catalog'

const el = (id:string) => document.getElementById(id)!
const button = (id:string) => el(id) as HTMLButtonElement
const link = el('open') as HTMLAnchorElement
const money = (cents:number) => (cents/100).toLocaleString('pt-BR',{style:'currency',currency:'USD'})
const labels = new Map(Object.entries({ pending:'Aguardando resposta', open:'Aguardando pagamento',
  processing:'Em processamento', paid:'Pagamento de teste confirmado', expired:'Link expirado',
  failed:'Pagamento recusado', refunded:'Pagamento reembolsado' }))
const cart:Cart = {mode:'retail',quantities:catalog.map(()=>0)}
let origin = '', id = '', busy = false, poll = 0
const key = 'checkoutarc:4d'
const message = (text:string) => { el('message').textContent = text }
const controls = catalog.map((item,i)=>{
  const row = document.createElement('div')
  row.className = 'item'
  row.innerHTML = '<div><b></b><small></small></div><nav><button>−</button><output></output><button>+</button></nav>'
  row.querySelector('b')!.textContent = item.name
  const [minus,plus] = row.querySelectorAll('button')
  for (const [btn,step] of [[minus,-1],[plus,1]] as const) {
    btn.setAttribute('aria-label',(step === 1 ? 'Adicionar ' : 'Remover ')+item.name)
    btn.onclick = () => { cart.quantities[i] += step; render() }
  }
  el('items').append(row)
  return {row,minus,plus}
})
function render() {
  const cents = total(cart)
  for (const mode of ['retail','wholesale'] as const) {
    button(mode).disabled = !!id
    button(mode).setAttribute('aria-pressed',String(cart.mode === mode))
    button(mode).onclick = () => { cart.mode = mode; render() }
  }
  const lines:string[] = []
  controls.forEach(({row,minus,plus},i)=>{
    const qty = cart.quantities[i], item = catalog[i], price = item[cart.mode]
    row.querySelector('small')!.textContent = item.kind+' · '+money(price)
    row.querySelector('output')!.textContent = String(qty)
    minus.disabled = !!id || qty === 0
    plus.disabled = !!id || qty >= 99
    if (qty) lines.push(qty+' × '+item.name+' · '+money(qty*price))
  })
  el('summary').innerText = lines.join('\n') || 'Selecione um produto ou serviço.'
  el('amount').textContent = money(cents ?? 0)
  button('submit').disabled = !origin || !cents || busy
  button('reset').hidden = !id
  button('reset').disabled = busy
}

async function sync(readOnly = false) {
  if (busy || !origin || !total(cart)) return
  clearTimeout(poll)
  if (!id) {
    const next = crypto.randomUUID().replaceAll('-','')
    try { sessionStorage.setItem(key,JSON.stringify({cart,id:next})) }
    catch { message('Habilite o armazenamento da aba para preservar a venda.'); return }
    id = next
  }
  busy = true
  render()
  if (!readOnly) message('Consultando o CheckoutArc…')
  try {
    const res = await fetch('/api/checkoutarc/sales'+(readOnly?'/status':''),{
      method:'POST',headers:{'content-type':'application/json'},credentials:'omit',redirect:'error',
      body:JSON.stringify({id,cart}),signal:AbortSignal.timeout(16000)
    })
    if (!res.ok) throw new Error()
    const data = await res.json()
    const label = labels.get(data.status)
    if (!label || !Array.isArray(data.history)) throw new Error()
    const open = data.status === 'open'
    if (open && (typeof data.checkout_url !== 'string' || !data.checkout_url.startsWith(origin+'/checkout?session=cs_') ||
        !/^[a-f0-9]{32}$/.test(data.checkout_url.slice((origin+'/checkout?session=cs_').length)))) throw new Error()
    if (open) link.href = data.checkout_url
    else link.removeAttribute('href')
    link.hidden = button('copy').hidden = !open
    el('history').replaceChildren()
    for (const entry of data.history) {
      const li = document.createElement('li')
      li.textContent = new Date(entry.at).toLocaleTimeString('pt-BR')+' · '+(labels.get(entry.state) ?? 'Desconhecido')
      el('history').append(li)
    }
    message(label)
    button('submit').textContent = 'Atualizar situação'
    if (['pending','open','processing','paid'].includes(data.status))
      poll = window.setTimeout(()=>void sync(true),15000)
  } catch {
    link.hidden = button('copy').hidden = true
    link.removeAttribute('href')
    message('Não foi possível verificar a venda. Tente novamente com o mesmo pedido.')
    button('submit').textContent = 'Tentar novamente'
  } finally { busy = false; render() }
}
button('submit').onclick = ()=>void sync()
button('copy').onclick = async ()=>{
  try { await navigator.clipboard.writeText(link.href); message('Link copiado.') }
  catch { message('Use o menu de “Abrir link” para copiar o endereço.') }
}
button('reset').onclick = ()=>{
  if (!confirm('Iniciar nova venda? Isso não cancela o link anterior.')) return
  sessionStorage.removeItem(key)
  location.reload()
}
render()
async function init() {
  if (location.origin !== 'http://127.0.0.1:3215') return
  const res = await fetch('/api/checkoutarc/health',{credentials:'omit',redirect:'error'})
  const h = await res.json()
  if (h.environment !== 'sandbox' || h.network !== 'arc_testnet' || h.token !== 'USDB' ||
      h.liveLedger !== false || h.chainId !== 5042002 || !/^https:\/\/[a-z0-9.-]+$/.test(h.salesOrigin)) return
  const saved = JSON.parse(sessionStorage.getItem(key) || 'null')
  if (saved) {
    if (!total(saved.cart) || typeof saved.id !== 'string' || !/^[a-f0-9]{32}$/.test(saved.id)) throw new Error()
    cart.mode = saved.cart.mode
    cart.quantities = saved.cart.quantities
    id = saved.id
  }
  origin = h.salesOrigin
  message('Use somente dados de teste.')
  render()
  if (id) await sync(true)
}
void init().catch(()=>message('Servidor de teste indisponível ou venda local inválida.'))
