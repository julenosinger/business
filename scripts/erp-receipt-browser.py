"""Exercise both watchers in an isolated browser. Only static GETs and allowlisted Arc reads leave the browser."""
import asyncio
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import sys
from threading import Thread
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from playwright.async_api import async_playwright

class AppHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if not Path(urlsplit(self.path).path).suffix:
            self.path = '/index.html'
        return super().do_GET()
    def log_message(self, *args):
        pass

async def validate(origin, backup_path):
    data = json.loads(Path(backup_path).read_text())['data']
    methods = set()
    async with async_playwright() as runner:
        browser = await runner.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        page = await browser.new_page(locale='en-US', timezone_id='America/Sao_Paulo')
        async def relay(route):
            req = route.request
            if req.url.startswith(origin + '/') and req.method == 'GET':
                if urlsplit(origin).hostname == '127.0.0.1':
                    return await route.continue_()
                def asset():
                    with urlopen(Request(req.url, headers={'User-Agent':'Mozilla/5.0','Accept':'*/*'}),timeout=20) as res:
                        return res.status,res.headers.get('Content-Type','application/octet-stream'),res.read()
                status,mime,body=await asyncio.to_thread(asset)
                return await route.fulfill(status=status,content_type=mime,body=body)
            if urlsplit(req.url).hostname != 'rpc.mainnet.arc.io' or req.method != 'POST':
                return await route.abort()
            body = req.post_data_json
            names = {m['method'] for m in (body if isinstance(body,list) else [body])}
            if not names <= {'eth_getBlockByNumber','eth_chainId','eth_getTransactionReceipt','eth_blockNumber'}:
                return await route.abort()
            def read():
                with urlopen(Request('https://rpc.mainnet.arc.io',data=json.dumps(body).encode(),headers={
                    'Accept':'application/json','Content-Type':'application/json','User-Agent':'Mozilla/5.0'}),timeout=15) as response:
                    return response.read()
            try:
                response = await asyncio.to_thread(read)
                methods.update(names)
                await route.fulfill(status=200,content_type='application/json',headers={'access-control-allow-origin':'*'},body=response)
            except Exception as error:
                print('RPC read unavailable',names,type(error).__name__,flush=True)
                await route.abort()
        await page.route('**/*',relay)
        page.on('dialog',lambda dialog: dialog.accept())
        await page.goto(origin)
        await page.locator('[data-nav-item]:visible').filter(has_text=re.compile('^Settings')).first.click()
        await page.locator('input[type=file]').set_input_files(str(Path(backup_path).resolve()))
        await page.wait_for_function("JSON.parse(localStorage.getItem('gbos:v1')).shipments[0]?.id === 'SHP-0001'")
        try:
            await page.wait_for_function("""() => {
                const d=JSON.parse(localStorage.getItem('gbos:v1'));
                return d.requests[0]?.depositEvidence?.receivedMinor === '400274' && d.treasuryOps[0]?.receiptEvidence?.gatewayProof?.kind === 'spend';
            }""",timeout=150000)
        except Exception:
            print('Observed methods',sorted(methods),await page.evaluate("""() => {
                const d=JSON.parse(localStorage.getItem('gbos:v1'));
                return [d.requests[0]?.depositEvidence?.receivedMinor,d.treasuryOps[0]?.reviewReason,d.treasuryOps[0]?.receiptEvidence?.gatewayProof?.kind];
            }"""),flush=True)
            raise
        after = await page.evaluate("JSON.parse(localStorage.getItem('gbos:v1'))")
        for key in ['entries','accounts','moves','products','receipts']:
            assert after[key] == data[key], key
        for key in ['settledAt','status','accountingStatus','settlementId','allocatedAmount','txHash']:
            assert after['treasuryOps'][0][key] == data['treasuryOps'][0][key], key
        journal = after['ledger']['journal']
        assert journal[:-1] == data['ledger']['journal']
        assert {(l['accountCode'],l['side'],l['amountMinor']) for l in journal[-1]['lines']} == {('1020','debit','274'),('2300','credit','274')}
        await page.reload()
        await page.get_by_role('button',name='Connect wallet').first.wait_for()
        assert await page.evaluate("JSON.parse(localStorage.getItem('gbos:v1')).ledger.journal") == journal
        print('Verified both Gateway receipts, 4 original entries plus one 274-micro-USDC entry, stable after reload.',sorted(methods),flush=True)
        await browser.close()

if __name__ == '__main__':
    if len(sys.argv)>2:
        asyncio.run(validate(sys.argv[2].rstrip('/'),sys.argv[1]))
    else:
        with ThreadingHTTPServer(('127.0.0.1',0),partial(AppHandler,directory=Path('dist'))) as server:
            Thread(target=server.serve_forever,daemon=True).start()
            asyncio.run(validate('http://127.0.0.1:'+str(server.server_port),sys.argv[1]))
            server.shutdown()
