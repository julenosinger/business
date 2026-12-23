"""Local application journey. Real Chromium and workerd/D1. Fixture model only, no external egress."""
import argparse
import re
import json
import mimetypes
import os
import subprocess
import tempfile
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from playwright.sync_api import sync_playwright, expect
from copilot import HEAD, fixtures

def run(args):
    process=subprocess.Popen(['node','--experimental-strip-types','scripts/preview-copilot-fixture.ts'],
        stdout=subprocess.PIPE,text=True,env={**os.environ,'PILOT_TEST':'1','PILOT_TEST_LIFECYCLE':args.lifecycle or ''})
    try:
        cfg=json.loads(process.stdout.readline())
        assert set(cfg)=={'origin','port'}
        origin=cfg['origin']
        with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
            fixtures(Path(tmp))
            browser=pw.chromium.launch(executable_path=args.chromium)
            ctx=browser.new_context(service_workers='block')
            requests=[]
            errors=[]
            def serve(route):
                r=route.request
                url=urlsplit(r.url)
                if url.scheme+'://'+url.netloc!=origin:
                    if not args.lifecycle or url.netloc not in ['work-qa.estockmerge-ai-preview.pages.dev','1234abcd.estockmerge-ai-preview.pages.dev'] or url.path.startswith('/api/'):
                        return route.abort()
                if url.path.startswith('/api/'):
                    hdr={k:v for k,v in r.all_headers().items() if k in ['origin','content-type','cookie','x-gbos-csrf']}
                    q=Request('http://127.0.0.1:'+str(cfg['port'])+url.path,method=r.method,headers=hdr,data=r.post_data_buffer)
                    try:result=urlopen(q,timeout=10)
                    except HTTPError as e: result=e
                    with result:
                        payload=result.read()
                        if '/copilot/' in url.path:
                            requests.append([r.method,url.path,result.status])
                            if url.path.endswith('/chat'):
                                assert r.post_data_json['context']['data']=={} and 'report' not in r.post_data_json
                        return route.fulfill(status=result.status,headers=dict(result.headers),body=payload)
                f=args.dist/url.path.lstrip('/')
                if not f.is_file():f=args.dist/'index.html'
                return route.fulfill(body=f.read_bytes(),content_type=mimetypes.guess_type(f.name)[0] or 'application/octet-stream')
            ctx.route('**/*',serve)
            assert not ctx.cookies()
            page=ctx.new_page()
            page.set_default_timeout(10000)
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.goto(origin)
            page.get_by_role('button',name='Chatbot',exact=True).click()
            expect(page.locator('input[type=password]')).to_have_count(0)
            expect(page.get_by_role('button',name='Connect',exact=True)).to_have_count(0)
            def send(text):
                page.get_by_label('Type your message').fill(text)
                go=page.get_by_role('button',name='Send',exact=True)
                expect(go).to_be_enabled()
                go.click()
            def shoot(name):
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                if args.shots:
                    args.shots.mkdir(parents=True,exist_ok=True)
                    page.screenshot(path=args.shots/(name+'.png'),animations='disabled')
            if args.lifecycle:
                # Local interception only. Neither HTTPS host is contacted.
                for label in ('work-qa', '1234abcd'):
                    suffix='/chatbot?agent=template%3Ainventory#compare'
                    page.goto('https://'+label+'.estockmerge-ai-preview.pages.dev'+suffix,wait_until='commit')
                    page.wait_for_url(origin+suffix)
                    expect(page.get_by_label('Type your message')).to_be_visible()
                page.goto(origin+'/chatbot')
                if args.lifecycle=='expired':
                    send('Draft after expiry')
                    expect(page.get_by_role('alert').filter(has_text='Pilot window expired')).to_be_visible()
                    expect(page.get_by_label('Type your message')).to_have_value('Draft after expiry')
                    assert all(m=='GET' for m,_,_ in requests)
                    assert not errors,errors
                    shoot('fixture-closed')
                    print('Expired pilot: explicit status, draft retained, zero session or chat POSTs.')
                    browser.close()
                    return
                send('First question')
                page.get_by_text('Synthetic excerpt received.',exact=True).wait_for()
                page.reload()
                send('Follow up')
                page.get_by_text('Synthetic follow-up received.',exact=True).wait_for()
                assert sum(p.endswith('/session') for _,p,_ in requests)==2,requests
                assert sum(p.endswith('/chat') for _,p,_ in requests)==2
                assert all(s==200 for _,_,s in requests)
                assert not errors,errors
                print('Recovered aliases and automatic same-session renewal, two messages, synthetic D1 memory retained.')
                browser.close()
                return
            send('First question')
            page.get_by_text('Synthetic excerpt received.',exact=True).wait_for()
            expect(page.get_by_label('AI model')).to_be_enabled()
            page.get_by_label('AI model').select_option('openai/gpt-6-luna')
            send('Follow up')
            page.get_by_text('Synthetic follow-up received.',exact=True).wait_for()
            page.reload()
            page.get_by_text('Synthetic follow-up received.',exact=True).wait_for()
            shoot('fixture-desktop-en-light')
            # Capture layout during resize, before React processes matchMedia.
            # Waiting for the history panel to unmount would miss a transient overlap.
            page.evaluate('''() => {
                window.addEventListener('resize', () => {
                    if (innerWidth !== 390) return
                    const send = document.querySelector('main button[aria-label="Send"]').getBoundingClientRect()
                    const nav = document.querySelector('nav[aria-label="Bottom navigation"]').getBoundingClientRect()
                    const history = document.querySelector('main aside')
                    window.copilotResize = { bottom: send.bottom, top: nav.top, historyWidth: history?.offsetWidth ?? 0 }
                }, { capture: true, once: true })
            }''')
            page.set_viewport_size({'width':390,'height':844})
            page.wait_for_function('window.copilotResize !== undefined')
            resize = page.evaluate('window.copilotResize')
            assert resize['historyWidth'] == 0 and 0 < resize['bottom'] <= resize['top'], resize
            print('Mobile first frame', resize)
            shoot('fixture-mobile-en-light')
            def check_send():
                go=page.get_by_role('button',name='Send',exact=True)
                nav=page.get_by_role('navigation',name='Bottom navigation')
                expect(nav).to_be_visible()
                box=go.bounding_box()
                assert box['y']+box['height']<=nav.bounding_box()['y'], (box,nav.bounding_box())
            check_send()
            agents=page.get_by_label('Select agent')
            expect(agents.locator('optgroup option')).to_have_count(12)
            agents.select_option('template:inventory')
            expect(page.get_by_role("button",name="Documents and operations",exact=True)).to_be_visible()
            send('How should I replenish inventory?')
            page.get_by_text('Synthetic excerpt received.',exact=True).wait_for()
            check_send()
            page.set_viewport_size({'width':1440,'height':900})
            page.get_by_role('main').get_by_role('button',name='Reports',exact=True).click()
            page.get_by_role('button',name='Run report',exact=True).click()
            expect(page.get_by_label('Report result')).to_be_visible()
            shoot('fixture-stock-evidence')
            page.get_by_role('button',name='Conversation',exact=True).click()
            agents.select_option('general')
            page.get_by_label('Allow a proposal for review in this message').check()
            before=page.evaluate(HEAD)
            send('Prepare a customer named Synthetic merchant')
            page.get_by_role('button',name='Review proposal').click()
            page.get_by_role('button',name='Confirm ERP entry').wait_for()
            expect(page.locator("[data-review-effects]")).to_contain_text("Ledger lines")
            assert before==page.evaluate(HEAD)
            shoot('fixture-review')
            page.get_by_role('button',name='Confirm ERP entry').click()
            page.get_by_role('status').filter(has_text='Committed · june-').wait_for()
            page.reload()
            after=page.evaluate(HEAD)
            assert len(after['contacts'])==len(after['enterpriseReceipts'])==1
            assert before['ledger']==after['ledger']
            page.get_by_role('button',name='Documents and operations',exact=True).click()
            with page.expect_file_chooser() as fc:
                page.get_by_role('dialog').locator('input[type=file]').click()
            fc.value.set_files(Path(tmp)/'note.txt')
            expect(page.locator('[data-attachment-state]')).to_have_attribute('data-attachment-state','ready')
            assert len([r for r in requests if r[1].endswith('/chat')])==4
            page.get_by_label('Excerpt for external analysis by June').fill('Synthetic text evidence.')
            page.get_by_role('button',name='Authorize excerpt and review message').click()
            page.get_by_role('button',name='Send',exact=True).click()
            page.get_by_text('Synthetic excerpt received.',exact=True).wait_for()
            page.get_by_text('Budget exhausted',exact=True).first.wait_for()
            assert page.evaluate(HEAD)==after
            page.locator('button').filter(has_text=re.compile('^pt$',re.I)).click()
            page.get_by_role('button',name='Usar tema escuro').click()
            page.set_viewport_size({'width':390,'height':844})
            page.get_by_label('Escreva sua mensagem').fill('Pergunta preservada')
            page.get_by_role('button',name='Enviar',exact=True).click()
            expect(page.get_by_label('Escreva sua mensagem')).to_have_value('Pergunta preservada')
            expect(page.get_by_role('alert').filter(has_text='Orçamento esgotado')).to_be_visible()
            shoot('fixture-mobile-pt-dark')
            assert sum(p.endswith('/session') for _,p,_ in requests)==1
            assert sum(p.endswith('/chat') for _,p,_ in requests)==5
            assert not any(p.endswith('/login') for _,p,_ in requests)
            assert not errors,errors
            print('Local synthetic provider only. Browser, automatic D1 session, five turns, memory, agent, explicit action, document consent, budget and refresh verified.')
            browser.close()
    finally:
        if 'requests' in locals():print(json.dumps(requests))
        process.terminate()
        process.wait(timeout=15)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',type=Path,default=Path('dist'))
    parser.add_argument('--lifecycle',choices=['renew','expired'])
    parser.add_argument('--shots',type=Path)
    parser.add_argument('--chromium',default=os.environ.get('CHROMIUM','/usr/bin/chromium'))
    run(parser.parse_args())
