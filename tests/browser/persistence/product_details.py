"""Read-only stock drill-down. Only the locally generated fixture may be used."""
import argparse
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

LOCAL = 'http://127.0.0.1:4180'
RC = 'https://rc.estockmerge-erp-staging.pages.dev'
SNAPSHOT = """async () => {
  const db = await new Promise((resolve,reject) => {
    const req = indexedDB.open('gbos:erp:v2')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  try {
    return await new Promise((resolve,reject) => {
      const store = db.transaction('state','readonly').objectStore('state')
      const keys=store.getAllKeys(), values=store.getAll()
      store.transaction.oncomplete=()=>resolve([keys.result, values.result, localStorage.getItem('gbos:v1')])
      store.transaction.onabort=()=>reject(store.transaction.error)
    })
  } finally {db.close()}
}"""

def run(browser, options, width, lang, theme):
    seed = json.loads(options.seed.read_text())
    assert {p['sku'] for p in seed['products']} == {'B-1','LEG-1'}
    assert len(seed['sales']) == len(seed['receipts']) == 1
    ctx = browser.new_context(service_workers='block',viewport={'width':width,'height':880})
    ctx.add_init_script("""const seed = """ + json.dumps({'gbos:v1':json.dumps(seed),'gbos:lang':lang,'gbos:theme':theme}) + """
      if (location.origin === """+json.dumps(options.origin)+""") {
        for (const [k,v] of Object.entries(seed)) if (!localStorage.getItem(k)) localStorage.setItem(k,v)
      }""")
    writes, errors = [], []
    def guard(route):
        req = route.request
        if req.method not in ['GET','HEAD','OPTIONS']:
            writes.append(req.method)
            return route.abort()
        if urlsplit(req.url).netloc != urlsplit(options.origin).netloc:
            return route.abort()
        return route.continue_()
    ctx.route('**/*',guard)
    def tab():
        page=ctx.new_page()
        page.on('pageerror',lambda err: errors.append(str(err)[:160]))
        page.set_default_timeout(9000)
        res=page.goto(options.origin+'/stock',wait_until='domcontentloaded',timeout=45000)
        assert res.status==200
        page.locator('[data-stock-field="overview"]:visible').filter(has_text='Bearing').wait_for(timeout=25000)
        return page
    p,other=tab(),tab()
    before=p.evaluate(SNAPSHOT)
    assert other.evaluate(SNAPSHOT)==before
    title=f'{lang}-{width}-{theme}'
    p.bring_to_front()
    drawer=p.locator('[data-stock-drawer]')
    def field(section):
        card=p.locator('tbody tr:visible, main li:visible').filter(has=p.locator('[data-stock-field="overview"]').filter(has_text='Bearing'))
        return card.locator('[data-stock-field="'+section+'"]:visible')
    def shot(label):
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        assert drawer.evaluate('(d)=>d.scrollWidth<=d.clientWidth+1 && d.querySelector("[role=region]").scrollWidth<=d.clientWidth+1')
        rect=drawer.bounding_box()
        assert abs(rect['x']+rect['width']-width)<=1
        assert (rect['width']==width if width<768 else 400<=rect['width']<width)
        p.screenshot(path=str(options.shots/(title+'-'+label+'.png')),animations='disabled')
    try:
        for section in ('overview','moves','costs','prices','results'):
            f=field(section)
            f.focus()
            if section=='overview': f.press('Enter')
            elif section=='prices': f.press('Space')
            else: f.click()
            expect(drawer).to_be_visible()
            expect(drawer.locator('[data-stock-section="'+section+'"]')).to_have_attribute('aria-pressed','true')
            expect(drawer).to_contain_text('Bearing')
            content=drawer.get_by_role('region')
            shot(section)
            if section=='overview':
                expect(content).to_contain_text('118')
                expect(content).to_contain_text('120')
                expect(content).to_contain_text('70,423729' if lang=='pt' else '70.423729')
                other.locator('[data-stock-field="overview"]:visible').filter(has_text='Legacy').click()
                expect(other.locator('[data-stock-drawer]')).to_contain_text('origem não classificada' if lang=='pt' else 'unclassified origin')
                other.keyboard.press('Escape')
                other.bring_to_front()
                other.reload(wait_until='domcontentloaded')
                other.locator('[data-stock-field="moves"]:visible').first.wait_for()
                assert other.evaluate(SNAPSHOT)==before
                p.bring_to_front()
            elif section=='moves':
                rows=drawer.locator('[data-stock-move]')
                expect(rows).to_have_count(4)
                content.locator('select').select_option('out')
                expect(rows).to_have_count(1)
                expect(rows).to_contain_text('98')
                content.locator('input[type=date]').first.fill('2099-12-31')
                expect(rows).to_have_count(0)
                content.get_by_role('button',name='Limpar' if lang=='pt' else 'Clear',exact=True).click()
                expect(rows).to_have_count(4)
            elif section=='costs':
                for n in ['75','50','700','750']:
                    expect(content).to_contain_text(n+(',00 USDC' if lang=='pt' else '.00 USDC'))
                for kind,collection in [('purchase','purchases'),('receipt','receipts'),('shipment','shipments')]:
                    doc=seed[collection][0]['id']
                    content.get_by_role('button').filter(has_text=doc).first.click()
                    expect(drawer.locator('details[open] summary')).to_contain_text(doc)
                    expect(drawer.locator('details[open] summary')).to_be_focused()
                    shot(kind)
                    drawer.locator('[data-stock-section="costs"]').click()
            elif section=='prices':
                expect(content).to_contain_text('90,00' if lang=='pt' else '90.00')
            else:
                expect(content).to_contain_text('140,00' if lang=='pt' else '140.00')
                expect(content).to_contain_text('40,00' if lang=='pt' else '40.00')
                content.get_by_role('button').filter(has_text=seed['sales'][0]['id']).click()
                for typ in ['sale','event','journal']:
                    doc=content.locator('details[data-document^="'+typ+'/"]').first
                    if not doc.evaluate('(d)=>d.open'): doc.locator('summary').click()
                    expect(doc.locator('div').first).to_be_visible()
            p.keyboard.press('Escape')
            expect(drawer).to_have_count(0)
            expect(f).to_be_focused()
            assert p.evaluate(SNAPSHOT)==before
        # Exercise only the non-destructive opening and dismissal of the existing actions.
        card=p.locator('tbody tr:visible, main li:visible').filter(has=p.locator('[data-stock-field="overview"]').filter(has_text='Bearing'))
        for pt,en in [('Entrada','Stock in'),('Saída','Stock out'),('Histórico','History'),('Editar','Edit')]:
            card.get_by_role('button',name=pt if lang=='pt' else en,exact=True).click()
            expect(drawer).to_have_count(0)
            expect(p.get_by_role('dialog')).to_be_visible()
            p.keyboard.press('Escape')
            expect(p.get_by_role('dialog')).to_have_count(0)
        expect(card.get_by_role('button',name='Remover' if lang=='pt' else 'Remove',exact=True)).to_be_enabled()
        p.reload(wait_until='domcontentloaded')
        field('moves').wait_for()
        assert before==p.evaluate(SNAPSHOT)==other.evaluate(SNAPSHOT)
        assert not writes and not errors,(writes,errors)
        print('PASS',title,'5 fields, evidence links, filters, keyboard, existing actions, full stored state unchanged across two tabs and reload',flush=True)
    finally:
        ctx.close()

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--origin',choices=[LOCAL,RC],default=LOCAL)
    parser.add_argument('--shots',type=Path,required=True)
    parser.add_argument('--seed',type=Path,required=True)
    options=parser.parse_args()
    options.shots.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ['CHROMIUM'])
        try:
            for w,lang,theme in [(1440,'pt','light'),(390,'en','dark'),(390,'pt','light'),(1440,'en','dark')]:
                run(b,options,w,lang,theme)
        finally:
            b.close()
