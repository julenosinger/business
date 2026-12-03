"""Exercise the release bundle in disposable Chromium storage. All HTTP traffic is read-only.
Usage: python scripts/validate-international-registration.py DIST ORIGIN [--chromium PATH]
Remote mode compares the bundle bytes against DIST before serving them to Chromium.
"""
import argparse
import json
import mimetypes
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('dist', type=Path)
parser.add_argument('origin')
parser.add_argument('--chromium')
opt = parser.parse_args()
origin = opt.origin.rstrip('/')
cache = {}
routes = {'/customers', '/suppliers', '/employees', '/settings'}
remote = origin.startswith('https://')


def route_request(route):
    request = route.request
    path = urlsplit(request.url).path
    if request.method != 'GET' or not request.url.startswith(origin + '/'):
        return route.abort()
    if path not in routes and not path.startswith('/assets/') and path != '/estockmerge.svg':
        return route.abort()
    file = opt.dist / ('index.html' if path in routes else path[1:])
    if not file.is_file():
        return route.abort()
    if path not in cache:
        body = file.read_bytes()
        if remote:
            req = Request(origin + path, headers={'User-Agent': 'Mozilla/5.0'})
            with urlopen(req, timeout=40) as response:
                published = response.read()
                assert response.status == 200
            if path in routes:
                import re
                assert re.findall(rb'(?:src|href)="(/assets/[^"]+)"', published) == re.findall(rb'(?:src|href)="(/assets/[^"]+)"', body)
            else:
                assert published == body, path
            body = published
        cache[path] = body
    return route.fulfill(body=cache[path], content_type=mimetypes.guess_type(file.name)[0] or 'application/octet-stream')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=opt.chromium)
    ctx = browser.new_context(locale='en-US', service_workers='block', reduced_motion='reduce')
    ctx.route('**/*', route_request)
    page = ctx.new_page()
    page.set_default_timeout(8000)
    # Hosted navigation includes the independent HTTPS reads used to verify the deployed bundle.
    page.set_default_navigation_timeout(180000 if remote else 8000)
    page.on('dialog', lambda dialog: dialog.accept())
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))

    def go(path):
        page.goto(origin + path, wait_until='domcontentloaded')
        expect(page.locator('main h1').first).to_be_visible()

    def data():
        return page.evaluate("JSON.parse(localStorage.getItem('gbos:v1'))")

    def dialog():
        return page.get_by_role('dialog')

    def action(label):
        return page.get_by_role('button', name=label, exact=True).first

    def select(scope, country):
        scope.get_by_label('Jurisdiction', exact=True).select_option(country)

    go('/settings')
    # Start from a hydrated ERP, including the existing purchaseOrders normalization on first reload.
    go('/settings')
    before = data()
    select(page, 'GB')
    page.locator('[data-registration-id]').fill('SC000001')
    page.get_by_text('Company contact and address',exact=True).click()
    page.get_by_label('Company phone',exact=True).fill('020 7946 0958')
    page.get_by_label('Address line 1', exact=True).fill('Fixture office')
    page.get_by_label('Postal code', exact=True).fill('SW1A 1AA')
    action('Save registration').click()
    page.reload()
    expect(page.locator('[data-registration-id]')).to_have_value('SC000001')
    company=data()['settings']['businessRegistration']
    assert (company['phoneE164'],company['address']['cep'],company['address']['street'])==('+442079460958','SW1A 1AA','Fixture office')
    assert {k:v for k,v in data()['settings'].items() if k != 'businessRegistration'} == before['settings']

    for kind, path, country, ident in [('customer', '/customers', 'GB', 'SC000012'), ('supplier', '/suppliers', 'BR', '12.ABC.345/01DE-35')]:
        go(path)
        action('New ' + kind).click()
        d = dialog()
        expect(d.get_by_label('Jurisdiction', exact=True)).to_have_value('GB')
        d.get_by_role('button', name='Company', exact=True).click()
        select(d, country)
        d.get_by_placeholder('Trade / display name').fill('Fixture ' + kind)
        field = d.locator('[data-registration-id]').first
        if kind == 'supplier':
            field.fill('11.222.333/0001-81')
            d.get_by_role('button', name='Look up CNPJ').click()
            expect(page.get_by_text('Could not look up the CNPJ. Continue manually.')).to_be_visible()
        field.fill(ident)
        expect(d.get_by_role('button', name='Look up CNPJ')).to_have_count(0)
        d.get_by_label('Main phone', exact=False).fill('+44 20 7946 0958')
        if kind == 'customer':
            d.get_by_role('button', name='Add identifier').click()
            d.locator('[data-id-type]').nth(1).select_option('VAT')
            d.locator('[data-registration-id]').nth(1).fill('GB 000123456')
            d.get_by_role('button', name='Address', exact=True).click()
            d.get_by_label('Postal code', exact=False).fill('SW1A 1AA')
            d.get_by_label('Address line 1', exact=True).fill('Fixture street')
        d.get_by_role('button', name='Save', exact=True).click()
        expect(d).to_have_count(0)
        record = next(x for x in data()['contacts'] if x['kind'] == kind)
        assert record['doc'] == ident and record['phoneE164'] == '+442079460958'
        assert record['registration']['countryCode'] == country and record['phone'] == '+44 20 7946 0958'
        if kind == 'customer':
            assert record['address']['cep'] == 'SW1A 1AA'
            assert record['registration']['identifiers'][1]['value'] == 'GB 000123456'
        page.reload()
        action('Edit').click()
        expect(dialog().locator('[data-registration-id]').first).to_have_value(ident)
        dialog().get_by_role('button', name='Save', exact=True).click()
        expect(dialog()).to_have_count(0)
        assert next(x for x in data()['contacts'] if x['kind'] == kind)['id'] == record['id']

    go('/employees')
    action('New employee').click()
    d = dialog()
    d.get_by_placeholder('Full name').fill('Fixture employee')
    d.get_by_label('Monthly salary', exact=False).fill('0.005')
    d.get_by_role('button', name='Additional information').click()
    expect(d.get_by_label('Jurisdiction', exact=True)).to_have_value('GB')
    select(d, 'CA')
    d.get_by_label('Phone', exact=True).fill('+1 416 555 0115')
    d.get_by_role('button', name='Save', exact=True).click()
    expect(d).to_have_count(0)
    employee = data()['employees'][0]
    assert (employee['salary'], employee['countryCode'], employee['phoneE164']) == (0.005, 'CA', '+14165550115')
    for key in ('ledger', 'accounts', 'sales', 'purchases', 'treasuryOps', 'products', 'entries'):
        assert data()[key] == before[key], key
    go('/settings')
    with page.expect_download() as download:
        page.get_by_role('button', name='Export backup', exact=True).click()
    exported = json.loads(download.value.path().read_bytes())
    assert exported['app'] == 'global-business-os'
    saved = data()
    page.get_by_label('Company name',exact=True).fill('Temporary restore sentinel')
    page.wait_for_function("JSON.parse(localStorage.getItem('gbos:v1')).settings.company === 'Temporary restore sentinel'")
    page.locator('input[type=file]').set_input_files({'name':'fixture.json', 'mimeType':'application/json','buffer':json.dumps(exported).encode()})
    page.wait_for_function("name => JSON.parse(localStorage.getItem('gbos:v1')).settings.company === name",arg=saved['settings']['company'])
    page.reload()
    assert data() == saved
    assert not errors, errors
    print('Company, customer, supplier, employee, CNPJ failure fallback, edit, reload and backup round trip passed.')
    browser.close()
