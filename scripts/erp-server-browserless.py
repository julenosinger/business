"""Exercise two real Bun processes on an isolated database and a historical read-only Arc receipt."""
import hashlib
import json
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

source = Path(sys.argv[1]).read_bytes()
assert hashlib.sha256(source).hexdigest() == "43990700eec5987d739d3844f9d6f29536253ca7bd0aecde8b3988cecaf11ad8"
req = json.loads(source)["data"]["requests"][0]
token = secrets.token_hex(32)
login_secret = secrets.token_hex(32)
processes = []

def http(port, path, body=None, headers=None):
    request = Request(f"http://127.0.0.1:{port}"+path, headers={"Content-Type":"application/json", **(headers or {})},
                      data=json.dumps(body).encode() if body is not None else None)
    try:
        response = urlopen(request, timeout=4)
    except HTTPError as error:
        response = error
    return response.status, json.loads(response.read())

def login(port):
    request = Request(f"http://127.0.0.1:{port}/api/auth/login", headers={"Content-Type":"application/json"},
                      data=json.dumps({"secret":login_secret}).encode())
    with urlopen(request, timeout=5) as response:
        assert response.status == 200
        cookie = response.headers["Set-Cookie"]
        assert "HttpOnly" in cookie and "Secure" in cookie
        return cookie.split(";")[0]


def start(path):
    with socket.socket() as s:
        s.bind(("127.0.0.1",0))
        port=s.getsockname()[1]
    p=subprocess.Popen(["bun","server/index.ts"], env={**os.environ,"GBOS_API_TOKEN":token,"GBOS_DB_PATH":str(path),
        "GBOS_LOGIN_SECRET":login_secret,"GBOS_DEPLOYMENT":"preview","GBOS_ORG_ID":"validation","GBOS_DEPOSITOR_MAINNET":req["depositor"],"GBOS_ACCOUNTING_TIME_ZONE":"America/Sao_Paulo",
        "PORT":str(port)},stdout=subprocess.DEVNULL)
    processes.append(p)
    for _ in range(120):
        if p.poll() is not None: raise RuntimeError("Bun exited during startup")
        try:
            code,health=http(port,"/api/health")
            if code==200 and health["database"]=="file":return p,port
        except OSError: pass
        time.sleep(.05)
    raise RuntimeError("Bun health timeout")

with tempfile.TemporaryDirectory() as temp:
    try:
        path=Path(temp)/"disposable.sqlite"
        original,port=start(path)
        assert http(port,"/api/chat/status")[0]==200
        assert http(port,"/api/ledger")[0]==401
        cookie = login(port)
        status,charge=http(port,"/api/payment-intents",{"description":"Historical receipt validation","currency":"USDC","environment":"mainnet",
            "amountDecimal":req["amount"],"idempotencyKey":"monitor-validation"},{"Authorization":"Bearer "+token})
        assert status==200,charge
        prefix="/api/checkout/"+charge["checkoutToken"]+"/attempts"
        payer=req["payer"]
        status,attempt=http(port,prefix,{"payer":payer})
        assert status==200,attempt
        base=prefix+"/"+attempt["attemptId"]
        assert http(port,base+"/begin",{"payer":payer})[0]==200
        assert http(port,base+"/submission",{"txHash":req["txHash"]})[0]==200
        original.terminate();original.wait(timeout=5)
        with sqlite3.connect(path) as db:
            # Restore the historical submission window only in our disposable replay.
            db.execute("update payment_attempts set submission_started_at=?,created_at=?",(req["createdAt"],req["createdAt"]))
            db.execute("update payment_intents set created_at=?",(req["createdAt"],))
        p1,port1=start(path)
        p2,port2=start(path)
        with sqlite3.connect(path) as db:
            for _ in range(105):
                if db.execute("select count(*) from settlements").fetchone()[0]: break
                time.sleep(1)
            jobs=db.execute("select operation,status,attempts,last_error_code from automation_jobs order by operation").fetchall()
            print("Jobs",jobs,flush=True)
            assert all(row[1]=="completed" for row in jobs) and len(jobs)==2
            assert db.execute("select count(*) from settlements").fetchone()[0]==1
            assert db.execute("select count(*) from automation_effects").fetchone()[0]==2
            assert db.execute("select state from payment_reservations").fetchone()[0]=="CONSUMED"
        for p in [p1,p2]:p.terminate();p.wait(timeout=5)
        _,port=start(path)
        assert http(port,"/api/chat/status",headers={"Cookie":cookie})[1]["authenticated"] is True
        status,ops=http(port,"/api/operations/status",headers={"Authorization":"Bearer "+token})
        assert status==200 and ops["monitor"]["outcome"]=="ok"
        assert sum(j["count"] for j in ops["jobs"] if j["status"]=="completed")==2
        assert http(port,"/api/auth/logout",{},headers={"Cookie":cookie,"x-gbos-csrf":"1"})[0]==200
        assert http(port,"/api/chat/status",headers={"Cookie":cookie})[1]["authenticated"] is False
        status,ledger=http(port,"/api/ledger",headers={"Authorization":"Bearer "+token})
        assert status==200 and len(ledger["journal"])==2
        print("Real HTTP JSON, auth, on-disk SQLite, independent finalized deposit, two workers, session across restart, logout and job diagnostics passed.")
    finally:
        for proc in processes:
            if proc.poll() is None:proc.terminate();proc.wait(timeout=5)
