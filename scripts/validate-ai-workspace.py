"""Run against a built Preview using Playwright Chromium. Only same-origin GETs are permitted."""
import argparse
import json
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("origin")
parser.add_argument("output", type=Path)
parser.add_argument("--chromium")
parser.add_argument("--june", action="store_true")
args = parser.parse_args()
origin = args.origin.rstrip("/")
args.output.mkdir(parents=True, exist_ok=True)
cache = {}
errors = []
writes = []

def assets(route):
    req = route.request
    if req.method != "GET":
        writes.append(req.method)
        return route.abort()
    if not req.url.startswith(origin + "/"):
        return route.abort()
    if req.url not in cache:
        request = Request(req.url, headers={"User-Agent":"Mozilla/5.0", "Cache-Control":"no-cache"})
        for attempt in range(3):
            try:
                try:
                    resp = urlopen(request, timeout=25)
                except HTTPError as exc:
                    resp = exc
                with resp:
                    result = (resp.status, resp.headers.get_content_type(), resp.read())
                if result[0] in (502,504) and attempt < 2:
                    continue
                cache[req.url] = result
                break
            except (TimeoutError, URLError):
                if attempt == 2:
                    raise
    status, mime, body = cache[req.url]
    route.fulfill(status=status, content_type=mime, body=body)

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=args.chromium)
    for width,height in [(1440,920),(1024,850),(768,960),(390,844),(320,800)]:
        for lang in ("en","pt"):
            for theme in ("light","dark"):
                ctx = browser.new_context(viewport={"width":width,"height":height}, locale="pt-BR" if lang=="pt" else "en-US", reduced_motion="reduce", service_workers="block")
                ctx.route("**/*", assets)
                ctx.add_init_script(f"localStorage.setItem('gbos:lang','{lang}');localStorage.setItem('gbos:theme','{theme}');")
                page = ctx.new_page()
                page.set_default_timeout(8000)
                page.set_default_navigation_timeout(120000)
                page.on("pageerror",lambda error: errors.append(str(error)))
                page.on("console",lambda msg: errors.append(msg.text) if msg.type=="error" and "Failed to load resource" not in msg.text else None)
                def open_page(path):
                    page.goto(origin+path, wait_until="domcontentloaded")
                def check_view(name):
                    page.evaluate("document.fonts.ready")
                    expect(page.locator("html")).to_have_attribute("data-theme",theme)
                    expect(page.locator("html")).to_have_attribute("lang","pt-BR" if lang=="pt" else "en")
                    assert page.evaluate("Math.max(document.body.scrollWidth,document.documentElement.scrollWidth)") <= width+1, (name,width,lang,theme)
                    if width in (1440,390) and lang==("pt" if width==390 else "en"):
                        page.screenshot(path=str(args.output / f"{name}-{width}-{theme}.png"), animations="disabled")
                open_page("/agents")
                expect(page.get_by_role("heading",name="AI Operations Center" if lang=="en" else "Central de agentes de IA")).to_be_visible()
                check_view("agents")
                page.get_by_role("button",name="Agent catalog" if lang=="en" else "Catálogo",exact=True).click()
                expect(page.locator("main article")).to_have_count(12)
                page.locator("main article").nth(6).get_by_role("button").click()
                dlg=page.get_by_role("dialog")
                expect(dlg.get_by_role("button",name="Run analysis" if lang=="en" else "Executar análise")).to_be_disabled()
                dlg.get_by_role("button",name="Open chat" if lang=="en" else "Abrir conversa").click()
                selector=page.get_by_role("combobox",name="Select agent" if lang=="en" else "Selecionar agente")
                expect(selector).to_have_value("template:payroll")
                page.reload(wait_until="domcontentloaded")
                expect(selector).to_have_value("template:payroll")
                selector.select_option("general")
                expect(page.get_by_role("heading",name="eStockMerge Copilot")).to_be_visible()
                check_view("copilot")
                page.get_by_role("textbox",name="Type your message" if lang=="en" else "Escreva sua mensagem").fill("Synthetic question")
                expect(page.get_by_role("button",name="Send" if lang=="en" else "Enviar",exact=True)).to_be_disabled()
                # Disposable browser context. Exercise the normal ERP snapshot read path with synthetic revenue and captured COGS.
                page.evaluate("""() => {
                    const data=JSON.parse(localStorage.getItem('gbos:v1')), day=new Date().toISOString().slice(0,10);
                    data.settings.currency='USDC';data.settings.accountingTimeZone='UTC';
                    data.sales=[{id:'demo-sale',currency:'USDC',date:day,customerName:'Demo',items:[],total:1.12,cogs:.70,method:'usdc',environment:'mainnet'}];
                    localStorage.setItem('gbos:v1',JSON.stringify(data));
                }""")
                page.reload(wait_until="domcontentloaded")
                page.get_by_role("main").get_by_role("button",name="Reports" if lang=="en" else "Relatórios",exact=True).click()
                page.get_by_label("Report" if lang=="en" else "Relatório",exact=True).select_option("intelligence")
                page.get_by_role("button",name="Run report" if lang=="en" else "Executar relatório").click()
                result=page.get_by_role("region",name="Report result" if lang=="en" else "Resultado do relatório")
                expect(result.get_by_role("table")).to_be_visible()
                expect(result.get_by_text("Browser snapshot" if lang=="en" else "Dados do navegador",exact=False).first).to_be_visible()
                expect(result.get_by_text("0.420000 USDC",exact=True).first).to_be_visible()
                check_view("business-report")
                open_page("/agents")
                page.get_by_role("button",name="Activity" if lang=="en" else "Atividade",exact=True).click()
                expect(page.get_by_text("Deterministic report" if lang=="en" else "Relatório determinístico",exact=False).first).to_be_visible()
                open_page("/agents")
                if width==390 and lang=="en" and theme=="light":
                    page.get_by_role("button",name="Create agent",exact=True).click()
                    dlg=page.get_by_role("dialog")
                    dlg.get_by_label("Name",exact=True).fill("Validation planner")
                    dlg.get_by_label("Enable configuration").check()
                    dlg.get_by_role("button",name="Save agent").click()
                    card=page.locator("main article").filter(has_text="Validation planner")
                    expect(card).to_contain_text("Enabled")
                    card.get_by_role("button").click()
                    page.get_by_role("button",name="Pause",exact=True).click()
                    expect(dlg.get_by_role("button",name="Enable",exact=True)).to_be_visible()
                    dlg.get_by_role("button",name="Edit agent").click()
                    dlg.get_by_label("Name",exact=True).fill("Updated planner")
                    dlg.get_by_role("button",name="Save agent").click()
                    page.locator("main article").get_by_role("button").click()
                    dlg.get_by_role("button",name="Duplicate",exact=True).click()
                    expect(dlg.get_by_role("heading",name="Updated planner (copy)")).to_be_visible()
                    dlg.get_by_role("button",name="Delete",exact=True).click()
                    page.get_by_role("button",name="Confirm deletion").click()
                    page.reload(wait_until="domcontentloaded")
                    page.get_by_role("button",name="My agents",exact=True).click()
                    expect(page.locator("main article")).to_have_count(1)
                    expect(page.locator("main article")).to_contain_text("Updated planner")

                    # Restore a synthetic v1 workspace, then switch to a distinct ledger organization.
                    original = page.evaluate("""() => {
                        const agent={id:'old-agent',name:'Imported planner',specialty:'sales',description:'Fixture',status:'paused',createdAt:'2026-01-01'};
                        const chat={id:'old-chat',title:'Archived question',createdAt:'2026-01-01',messages:[{id:'old-msg',role:'user',at:'2026-01-01',text:'Earlier question'}]};
                        localStorage.setItem('gbos:agents',JSON.stringify([agent]));localStorage.setItem('gbos:chat',JSON.stringify([chat]));
                        return localStorage.getItem('gbos:agents');
                    }""")
                    page.reload(wait_until="domcontentloaded")
                    page.get_by_role("button",name="Settings",exact=True).last.click()
                    page.on("dialog",lambda dialog: dialog.accept())
                    page.get_by_role("button",name="Import previous agents").click()
                    page.get_by_role("button",name="Import previous conversations").click()
                    page.get_by_role("button",name="My agents",exact=True).click()
                    expect(page.get_by_role("heading",name="Imported planner")).to_be_visible()
                    assert page.evaluate("localStorage.getItem('gbos:agents')") == original
                    open_page("/chatbot")
                    page.get_by_role("button",name="Conversation history").click()
                    page.get_by_text("Archived question",exact=True).click()
                    expect(page.get_by_text("Earlier question",exact=True)).to_be_visible()
                    # Same company label and generic ledger ID, two independent profiles.
                    original_profile=page.evaluate("JSON.parse(localStorage.getItem('gbos:v1')).settings.aiWorkspaceId")
                    page.evaluate("""() => {
                        const d=JSON.parse(localStorage.getItem('gbos:v1'));d.settings.aiWorkspaceId=crypto.randomUUID();
                        localStorage.setItem('gbos:v1',JSON.stringify(d));
                    }""")
                    second=ctx.new_page()
                    second.goto(origin+"/agents",wait_until="domcontentloaded")
                    second.get_by_role("button",name="My agents",exact=True).click()
                    expect(second.locator("main article")).to_have_count(0)
                    second.evaluate("""id => {
                        const d=JSON.parse(localStorage.getItem('gbos:v1'));d.settings.aiWorkspaceId=id;
                        localStorage.setItem('gbos:v1',JSON.stringify(d));
                    }""",original_profile)
                    second.reload(wait_until="domcontentloaded")
                    second.get_by_role("button",name="My agents",exact=True).click()
                    expect(second.get_by_role("heading",name="Imported planner")).to_be_visible()
                    second.close()
                    page.evaluate("""() => {
                        const data=JSON.parse(localStorage.getItem('gbos:v1'));data.ledger.orgId='another-workspace';
                        localStorage.setItem('gbos:v1',JSON.stringify(data));
                    }""")
                    open_page("/agents")
                    page.get_by_role("button",name="My agents",exact=True).click()
                    expect(page.locator("main article")).to_have_count(0)
                    open_page("/chatbot")
                    page.get_by_role("button",name="Conversation history").click()
                    expect(page.get_by_text("Archived question",exact=True)).to_have_count(0)
                open_page("/settings")
                if args.june:
                    expect(page.get_by_role("heading",name="AI providers" if lang=="en" else "Provedores de IA")).to_be_visible()
                check_view("settings")
                ctx.close()
                print(f"{width} {lang} {theme} OK",flush=True)
    browser.close()
assert not errors, errors
assert not writes, writes
status_url = origin + "/api/chat/status?workspace=2"
if args.june:
    edge_url = origin + "/api/copilot/status"
    assert edge_url in cache, "Missing deployed Copilot response"
    code,mime,body=cache[edge_url]
    state=json.loads(body)
    assert code==200 and state.get("runtime")=="june-edge" and not state.get("authenticated")
    print("Native Preview",state["state"],flush=True)
    # Check the original Bun endpoint independently when the app selects the native transport.
    if status_url not in cache:
        try:
            res=urlopen(Request(status_url,headers={"User-Agent":"Mozilla/5.0"}), timeout=30)
        except HTTPError as e:
            res=e
        with res:
            cache[status_url]=(res.status,res.headers.get_content_type(),res.read())
if status_url in cache:
    status,mime,body = cache[status_url]
    assert mime=="application/json", (status_url,status,mime)
    state = json.loads(body)
    assert status==200 or (status==503 and state.get("error")=="backend_not_configured"), (status,state)
    print("Runtime HTTP",status,state.get("error"),state.get("release"),flush=True)
else:
    raise AssertionError("Missing real chat status observation")
