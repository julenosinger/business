"""Offline CMS profile for browser preservation and detached schema-9 Staging snapshots.
Only local files and local pinned programs. No cloud client, key generation, DB writer or import.
An independently held receipt digest is mandatory: any holder of a public cert can encrypt.
"""
from contextlib import ExitStack
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import resource
import shutil
import sqlite3
import stat
import subprocess
import sys

MAX = 100_000_000
RECOVERED = {'browser': 'verification.json', 'staging': 'quarantine.sqlite',
             'legacy-browser': 'legacy-partial.json'}
OPENSSL = Path('/usr/bin/openssl')
FORMAT = 'eStockMerge-CMS-v1'
PROFILE = 'DER/AuthEnvelopedData/AES-256-GCM-128/RSA-OAEP-SHA256-MGF1-SHA256'
TEST_SPKI = 'bdd33d9960914ef116f9b71719f9eccf23ab03c524e918a9cb3c5b999bfd5997'
ORG = 'estockmerge-staging'
# Sorted sqlite_schema(type,name,sql) from the reviewed #31 schema, unchanged through #34.
DDL9 = '7b031f2f8a45dcc5cde308b797d5b1ca2cf3767a750e8d8160f7a8b995330447'
ENV = {'OPENSSL_CONF': '/dev/null', 'LC_ALL': 'C'}
SCOPES = {
    'org_id': ('orgs', 'events', 'settlements', 'audit', 'web_sessions', 'checkout_monitor_status'),
    'organization_id': ('payment_intents', 'payment_attempts', 'payment_reservations',
                        'automation_jobs', 'automation_effects', 'payment_obligations'),
    'org': ('ai_tool_receipts', 'staging_identity')
}


def require(ok):
    if not ok:
        raise ValueError('stop')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def pack(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def pinned(raw, pin):
    require(0 < len(raw) <= MAX and re.fullmatch('[0-9a-f]{64}', pin) and sha(raw) == pin)


def local(path):
    require(path.is_absolute() and path.resolve(strict=True) == path and not str(path).startswith('//'))
    return path


def read(path, limit=MAX, private=True):
    local(path)
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and 0 < before.st_size <= limit)
    if private:
        require(before.st_uid == os.geteuid() and not before.st_mode & 0o077)
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as stream:
        require(os.path.samestat(before, os.fstat(stream.fileno())))
        raw = stream.read(limit + 1)
        after = os.fstat(stream.fileno())
    require(os.path.samestat(path.lstat(), after) and before.st_size == len(raw) == after.st_size
            and before.st_mtime_ns == after.st_mtime_ns and before.st_ctime_ns == after.st_ctime_ns)
    return raw


def publish(dest, files):
    # Last file is the receipt. Any partial directory is quarantined, never reused.
    parent = local(dest.parent)
    require(parent.stat().st_uid == os.geteuid() and not parent.stat().st_mode & 0o077)
    require(re.fullmatch('[A-Za-z0-9_-]{1,72}', dest.name))
    dest.mkdir(mode=0o700, parents=False, exist_ok=False)
    # Never expose an unfinished plaintext file under any name. The selected
    # private filesystem must support anonymous files and no-replace links.
    with ExitStack() as stack:
        def directory(path):
            fd = os.open(path, os.O_DIRECTORY | os.O_RDONLY | os.O_NOFOLLOW)
            stack.callback(os.close, fd)
            return fd

        dfd, pfd = directory(dest), directory(parent)
        ready = []
        for name, raw in files:
            require(name in ('archive.der', 'private-manifest.json', 'recovery-receipt.json')
                    or name in RECOVERED.values())
            fd = os.open('.', os.O_TMPFILE | os.O_RDWR, 0o600, dir_fd=dfd)
            out = stack.enter_context(os.fdopen(fd, 'w+b'))
            require(out.write(raw) == len(raw))
            out.flush()
            os.fsync(fd)
            out.seek(0)
            require(out.read(len(raw) + 1) == raw)
            ready.append((fd, name, raw))
        require(not os.listdir(dfd))
        published = []
        try:
            for fd, name, raw in ready:
                os.link(f'/proc/self/fd/{fd}', name, dst_dir_fd=dfd, follow_symlinks=True)
                published.append((fd, name))
                require(read(dest / name) == raw)
            os.fsync(dfd)
            os.fsync(pfd)
        except BaseException:
            # Never touch pre-existing files or a substituted directory entry.
            for fd, name in reversed(published):
                current = os.stat(name, dir_fd=dfd, follow_symlinks=False)
                if os.path.samestat(current, os.fstat(fd)):
                    os.unlink(name, dir_fd=dfd)
            os.fsync(dfd)
            raise


def run(args, data=b'', fds=()):
    result = subprocess.run(args, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            timeout=120, env=ENV, pass_fds=fds, check=False)
    # OpenSSL may stream plaintext BEFORE the AEAD tag is verified. Never release it on failure.
    require(result.returncode == 0)
    return result.stdout


def openssl(args, data=b'', fds=()):
    return run([OPENSSL, *args], data, fds)


def evidence(mode, raw):
    node = local(Path(shutil.which('node')).resolve())
    script = Path(__file__).resolve().with_name('profile.mjs')
    require(run([node, '--version']).startswith(b'v24.'))
    return json.loads(run([node, script, mode, sha(raw)], raw))


def single(keys):
    obj = dict(keys)
    require(len(obj) == len(keys))
    return obj


def snapshot(raw):
    # No live file, sidecar or writable database is opened. VACUUM INTO must have finished.
    require(raw[:16] == b'SQLite format 3\x00' and raw[18:20] == b'\x01\x01')
    db = sqlite3.connect(':memory:')
    try:
        db.deserialize(raw)
        db.executescript('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY;')
        sql = db.execute
        require(sql('PRAGMA query_only').fetchone() == (1,) and sql('PRAGMA trusted_schema').fetchone() == (0,))
        objects = sql("SELECT type,name,sql FROM sqlite_schema WHERE substr(name,1,7)<>'sqlite_' ORDER BY type,name").fetchall()
        require(sha(pack(objects)) == DDL9)
        tables = {name for kind, name, _ in objects if kind == 'table'}
        require(tables == {'schema_migrations', 'checkout_tokens'}.union(*SCOPES.values()))
        require(sql('PRAGMA integrity_check').fetchall() == [('ok',)] and not sql('PRAGMA foreign_key_check').fetchone())
        require([v for v, in sql('SELECT version FROM schema_migrations ORDER BY version')] == list(range(1, 10)))
        require(sql('SELECT id,org FROM staging_identity').fetchall() == [(1, ORG)])
        for scope, names in SCOPES.items():
            for name in names:
                require(not sql(f'SELECT 1 FROM {name} WHERE {scope} IS NOT ? LIMIT 1', (ORG,)).fetchone())
        counts = {name: sql(f'SELECT COUNT(*) FROM {name}').fetchone()[0] for name in sorted(tables)}
        require(not sql('SELECT 1 FROM settlements GROUP BY chain_id,lower(tx_hash),lower(transfer_to),amount_minor HAVING COUNT(*)>1').fetchone())
        require(not sql('SELECT 1 FROM events GROUP BY event_id HAVING COUNT(*)>1').fetchone())
        row = sql('SELECT ledger_json FROM orgs').fetchone()
        ledger = None
        if row is not None:
            raw_ledger = row[0].encode('utf-8')
            ledger = evidence('ledger', raw_ledger)
            events = {e['id']: e for e in json.loads(raw_ledger, object_pairs_hook=single)['events']}
            require(len(events) == counts['events'])
            for event_id, key, payload, status in sql('SELECT event_id,idempotency_key,payload_json,status FROM events'):
                event = events[event_id]
                require(event['idempotencyKey'] == key and event['status'] == status
                        and pack(json.loads(payload, object_pairs_hook=single)) == pack(event))
        else:
            require(not counts['events'] and not counts['settlements'])
        return {'schema': 9, 'ddlSHA256': sha(pack(objects)), 'counts': counts, 'ledger': ledger,
                'scopeSHA256': sha(ORG.encode()), 'foreignKeys': 'ok', 'integrity': 'ok',
                'review': ledger is None or ledger['pendingEvents'] != 0 or ledger['unassigned'] != 0}
    finally:
        db.close()


def prove(kind, raw):
    require(kind in RECOVERED)
    proof = snapshot(raw) if kind == 'staging' else evidence(kind, raw)
    if kind == 'legacy-browser':
        require(proof['status'] == 'LEGACY_PARTIAL' and proof['review'] is True
                and proof['counts']['pending'] is None and len(proof['counts']) == 36)
    return proof


def check_tool(pin):
    pinned(read(OPENSSL, private=False), pin)
    line = openssl(['version'])
    require(line.startswith(b'OpenSSL 3.5.10 ') and b'Library: OpenSSL 3.5.10 ' in line)


def recipient(pem, pin, encrypt):
    require(re.fullmatch(rb'-----BEGIN CERTIFICATE-----\s+[a-zA-Z0-9+/\s=]+-----END CERTIFICATE-----\s*', pem))
    der = openssl(['x509', '-outform', 'DER'], pem)
    pinned(der, pin)
    pub = openssl(['x509', '-pubkey', '-noout'], pem)
    key = openssl(['pkey', '-pubin', '-text_pub', '-noout'], pub)
    bits = re.match(rb'Public-Key: \((\d+) bit\)', key)
    require(bits and 3072 <= int(bits[1]) <= 16384 and b'Exponent: 65537 ' in key and b'Modulus:' in key)
    if encrypt:
        dates = openssl(['x509', '-noout', '-dates', '-dateopt', 'iso_8601'], pem).decode().splitlines()
        start, end = [dt.datetime.fromisoformat(d.split('=', 1)[1]) for d in dates]
        require(start <= dt.datetime.now(dt.timezone.utc) < end)
    return sha(openssl(['pkey', '-pubin', '-outform', 'DER'], pub))


def check_cms(blob, length):
    # Ask OpenSSL to parse, limiting hex output. Exactly one key transport recipient.
    require(0 < length < len(blob) <= MAX)
    result = openssl(['asn1parse', '-inform', 'DER', '-dlimit', '1'], blob)
    items = []
    for line in result.splitlines():
        found = re.fullmatch(rb'\s*(\d+):d=(\d+)\s+hl=(\d+)\s+l=\s*(\d+)\s+(prim|cons):\s*(.*?)\s*', line)
        if found:
            offset, depth, header, size = map(int, found.groups()[:4])
            items.append((depth, found[6], size, offset + header + size))
    require(items[0][:2] == (0, b'SEQUENCE') and items[0][3] == len(blob))
    require([i[0] for i in items].count(0) == 1 and sum(i[0] == 4 and i[1] == b'SEQUENCE'
            and i[3] <= items[5][3] for i in items) == 1 and items[5][:2] == (3, b'SET'))
    i_issuer = 8
    i_algorithm = next(idx for idx, v in enumerate(items) if idx > 8 and v[0] == 5 and v[1] == b"SEQUENCE")
    algorithms = [(d, name.split(b':', 1)[1]) for idx, (d, name, _, _) in enumerate(items)
                  if name.startswith(b'OBJECT ') and not (i_issuer < idx < i_algorithm)]
    require(algorithms == [(1, b'id-smime-ct-authEnvelopedData'), (6, b'rsaesOaep'),
                           (9, b'sha256'), (9, b'mgf1'), (10, b'sha256'), (4, b'pkcs7-data'),
                           (5, b'aes-256-gcm')])
    require(items[-4][:3] == (6, b'OCTET STRING', 12) and items[-3][1].endswith(b':10')
            and items[-2][:3] == (4, b'cont [ 0 ]', length) and items[-1][:3] == (3, b'OCTET STRING', 16))


def crypt(raw, pem, private_fd=None):
    cert = os.memfd_create('public-certificate')
    try:
        require(os.write(cert, pem) == len(pem))
        os.lseek(cert, 0, os.SEEK_SET)
        target = ['-recip', f'/proc/self/fd/{cert}']
        if private_fd is None:
            return openssl(['cms', '-encrypt', '-binary', '-aes-256-gcm', '-outform', 'DER', *target,
                            '-keyopt', 'rsa_padding_mode:oaep', '-keyopt', 'rsa_oaep_md:sha256',
                            '-keyopt', 'rsa_mgf1_md:sha256'], raw, (cert,))
        return openssl(['cms', '-decrypt', '-binary', '-inform', 'DER', *target,
                        '-inkey', f'/proc/self/fd/{private_fd}'], raw, (cert, private_fd))
    finally:
        os.close(cert)


def seal(kind, path, pin, pem, destination):
    raw = read(path)
    pinned(raw, pin)
    if kind == 'staging':
        require(path.name == 'staging.sqlite' and list(path.parent.iterdir()) == [path]
                and not path.is_relative_to('/data'))
    proof = prove(kind, raw)
    blob = crypt(raw, pem)
    check_cms(blob, len(raw))
    require(read(path) == raw)
    if kind == 'staging':
        require(list(path.parent.iterdir()) == [path])
    manifest = pack({'format': FORMAT, 'profile': PROFILE, 'kind': kind, 'sourceSHA256': pin,
                     'sourceBytes': len(raw), 'cipherSHA256': sha(blob), 'cipherBytes': len(blob),
                     'recipientDER': sha(openssl(['x509', '-outform', 'DER'], pem)),
                     'sealedUTC': dt.datetime.now(dt.timezone.utc).isoformat(), 'evidence': proof})
    publish(destination, [('archive.der', blob), ('private-manifest.json', manifest)])
    return sha(manifest), proof['review']


def observation(timestamp):
    value = dt.datetime.fromisoformat(timestamp)
    require(value.utcoffset() == dt.timedelta(0) and value.isoformat() == timestamp
            and value <= dt.datetime.now(dt.timezone.utc))
    return value


def recover(kind, path, manifest_pin, source_pin, pem, private_fd, destination):
    require(kind in RECOVERED)
    only(path, {'archive.der', 'private-manifest.json'})
    manifest = read(path / 'private-manifest.json', 65536)
    pinned(manifest, manifest_pin)
    m = json.loads(manifest, object_pairs_hook=single)
    require(manifest == pack(m) and m['format'] == FORMAT and m['profile'] == PROFILE and m['kind'] == kind
            and m['sourceSHA256'] == source_pin and 0 < m['sourceBytes'] <= MAX)
    sealed_at = observation(m['sealedUTC'])
    pinned(openssl(['x509', '-outform', 'DER'], pem), m['recipientDER'])
    blob = read(path / 'archive.der')
    pinned(blob, m['cipherSHA256'])
    require(len(blob) == m['cipherBytes'])
    check_cms(blob, m['sourceBytes'])
    raw = crypt(blob, pem, private_fd)
    pinned(raw, source_pin)
    proof = prove(kind, raw)
    require(len(raw) == m['sourceBytes'] and pack(proof) == pack(m['evidence']))
    # Never import a DB, activate recovered sessions, or replay a pending transaction.
    name = RECOVERED[kind]
    verified_at = dt.datetime.now(dt.timezone.utc)
    require(sealed_at <= verified_at)
    receipt = pack({'format': 'eStockMerge-recovery-v1', 'kind': kind, 'manifestSHA256': manifest_pin,
                    'sourceSHA256': source_pin, 'cipherSHA256': m['cipherSHA256'], 'restoredSHA256': sha(raw),
                    'evidenceSHA256': sha(pack(proof)), 'verifiedUTC': verified_at.isoformat(),
                    'review': proof['review'], 'imported': False, 'sessionRestoreAllowed': False,
                    'replayAllowed': False})
    only(path, {'archive.der', 'private-manifest.json'})
    require(read(path / 'private-manifest.json', 65536) == manifest and read(path / 'archive.der') == blob)
    publish(destination, [(name, raw), ('recovery-receipt.json', receipt)])
    return sha(receipt), proof['review']


def only(folder, names):
    mode = local(folder).stat()
    require(stat.S_ISDIR(mode.st_mode) and mode.st_uid == os.geteuid() and not mode.st_mode & 0o077)
    require(not folder.is_relative_to('/data') and {p.name for p in folder.iterdir()} == names)


def audit(kind, sealed, isolated, source_pin, manifest_pin, receipt_pin, scope_pin, cert_pin):
    """Re-open a completed rehearsal without a private key, import or write.
    Compare with separate, owner-verified pins. A local digest is not a signature.
    """
    require(kind in RECOVERED and re.fullmatch('[a-f0-9]{64}', scope_pin))
    name = RECOVERED[kind]
    only(sealed, {'archive.der', 'private-manifest.json'})
    only(isolated, {name, 'recovery-receipt.json'})

    def pinned_record(path, pin):
        raw = read(path, 65536)
        pinned(raw, pin)
        item = json.loads(raw, object_pairs_hook=single)
        require(raw == pack(item))
        return item

    m = pinned_record(sealed / 'private-manifest.json', manifest_pin)
    receipt = pinned_record(isolated / 'recovery-receipt.json', receipt_pin)
    require(m['format'] == FORMAT and m['profile'] == PROFILE and m['kind'] == kind
            and m['sourceSHA256'] == source_pin and m['evidence']['scopeSHA256'] == scope_pin
            and m['recipientDER'] == cert_pin)
    blob = read(sealed / 'archive.der')
    pinned(blob, m['cipherSHA256'])
    require(len(blob) == m['cipherBytes'])
    check_cms(blob, m['sourceBytes'])
    raw = read(isolated / name)
    pinned(raw, source_pin)
    proof = prove(kind, raw)
    require(len(raw) == m['sourceBytes'] and pack(proof) == pack(m['evidence']))
    require(pack(receipt) == pack({
        'format': 'eStockMerge-recovery-v1', 'kind': kind, 'manifestSHA256': manifest_pin,
        'sourceSHA256': source_pin, 'cipherSHA256': m['cipherSHA256'], 'restoredSHA256': sha(raw),
        'evidenceSHA256': sha(pack(proof)), 'verifiedUTC': receipt['verifiedUTC'],
        'review': proof['review'], 'imported': False, 'sessionRestoreAllowed': False, 'replayAllowed': False}))
    require(observation(receipt['verifiedUTC']) >= observation(m['sealedUTC']))
    only(sealed, {'archive.der', 'private-manifest.json'})
    only(isolated, {name, 'recovery-receipt.json'})
    require(read(isolated / name) == raw and read(sealed / 'archive.der') == blob)
    require(pinned_record(sealed / 'private-manifest.json', manifest_pin) == m
            and pinned_record(isolated / 'recovery-receipt.json', receipt_pin) == receipt)
    return proof['review']


def bind_staging_version(sealed, isolated, manifest_pin, receipt_pin, record, record_pin):
    """Only after audit(). Compare an independent, pinned B2 observation.
    This neither contacts the provider nor proves authorization or retention.
    """
    def load(path, pin):
        raw = read(path, 65536)
        pinned(raw, pin)
        return json.loads(raw, object_pairs_hook=single)

    data = load(record, record_pin)
    require(set(data) == {'bucket', 'file', 'expected', 'observedUTC'})
    b, f, expected = data['bucket'], data['file'], data['expected']
    require(set(expected) == {'accountId', 'bucketId', 'fileId', 'release', 'slot'})
    for key in ('accountId', 'bucketId', 'fileId'):
        value = expected[key]
        require(isinstance(value, str) and value.strip() and f[key] == value)
        if key != 'fileId':
            require(b[key] == value)
    require(b['bucketName'] == 'estockmerge-erp-staging-vault-8fb5301' and b['bucketType'] == 'allPrivate'
            and b['lifecycleRules'] == [] and b['corsRules'] == [])
    lock = b['fileLockConfiguration']
    retention = f['fileRetention']
    require(lock['isClientAuthorizedToRead'] is True and lock['value']['isFileLockEnabled'] is False
            and lock['value']['defaultRetention'] == {'mode': None, 'period': None}
            and retention['isClientAuthorizedToRead'] is True
            and retention['value'] == {'mode': None, 'retainUntilTimestamp': None})
    m = load(sealed / 'private-manifest.json', manifest_pin)
    r = load(isolated / 'recovery-receipt.json', receipt_pin)
    require(m['kind'] == r['kind'] == 'staging' and r['manifestSHA256'] == manifest_pin)
    release, slot = expected['release'], expected['slot']
    require(release in ('fbb420bbd57fa9430c7734ce05f4c56e0ca10fa3', 'e8b8b8c4c09af05e50b3aed28fa4756bc3879a70')
            and slot in ('daily', 'weekly'))
    digest = m['cipherSHA256']
    require(f['action'] == 'upload' and f['fileName'] == f'staging/sqlite-cms-v1/{release}/{slot}/{digest}.der')
    require(type(f['contentLength']) is int and f['contentLength'] == m['cipherBytes'] and f['contentLength'] <= MAX)
    require(type(f['uploadTimestamp']) is int and f['uploadTimestamp'] > 0)
    uploaded = dt.datetime(1970, 1, 1, tzinfo=dt.timezone.utc) + dt.timedelta(milliseconds=f['uploadTimestamp'])
    # B2 timestamps have millisecond precision. A recovery predating upload
    # cannot be evidence of a downloaded backup.
    sealed_at = observation(m['sealedUTC'])
    require(sealed_at.replace(microsecond=sealed_at.microsecond // 1000 * 1000) <= uploaded
            <= observation(data['observedUTC']) <= observation(r['verifiedUTC']))
    blob = read(sealed / 'archive.der')
    pinned(blob, digest)
    require(len(blob) == f['contentLength'] and r['cipherSHA256'] == digest)


def offline():
    # Additional interlock only. The owner must also verify physical and storage isolation.
    ports = list(Path('/sys/class/net').iterdir())
    require(any(p.name == 'lo' and int((p/'type').read_text()) == 772 for p in ports))
    for port in ports:
        if port.name != 'lo':
            require(int((port/'flags').read_text(), 16) & 1 == 0)
    require(not os.getenv('SSH_CONNECTION') and not os.getenv('SSH_CLIENT'))


def main(args):
    require(sys.flags.isolated and sys.flags.no_site and sys.flags.dont_write_bytecode and sys.version_info >= (3, 11))
    require(sys.platform == 'linux' and not os.getenv('RENDER') and not os.getenv('GBOS_DB_PATH'))
    require(len(args) in (8, 10, 12, 14) and args[0] == '--offline-reviewed')
    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    if args[1] in ('audit', 'audit-b2'):
        # Bind the reviewed binary and the certificate as for recovery. No identity is needed.
        _, action, kind, binary_pin, cert_file, cert_pin, sealed, isolated, source_pin, manifest_pin, receipt_pin, scope_pin, *extra = args
        require((action == 'audit' and not extra) or (action == 'audit-b2' and kind == 'staging' and len(extra) == 2))
        check_tool(binary_pin)
        pem = read(Path(cert_file), 65536, private=False)
        require(recipient(pem, cert_pin, False) != TEST_SPKI)
        offline()
        review = audit(kind, Path(sealed), Path(isolated), source_pin, manifest_pin, receipt_pin, scope_pin, cert_pin)
        if action == 'audit-b2':
            bind_staging_version(Path(sealed), Path(isolated), manifest_pin, receipt_pin, Path(extra[0]), extra[1])
            print('B2_METADATA_MATCH_OFFLINE_ONLY')
        print('AUDIT', 'REVIEW_REQUIRED' if review else 'MATCHED_OFFLINE_ONLY')
        return 2 if review else 0
    _, action, kind, binary_pin, cert_file, cert_pin, source, source_pin, *extra = args
    require((action == 'seal' and not extra) or (action == 'recover' and len(extra) == 2))
    check_tool(binary_pin)
    pem = read(Path(cert_file), 65536, private=False)
    require(recipient(pem, cert_pin, action == 'seal') != TEST_SPKI)
    dest = Path.cwd()
    offline()
    require(dest.is_absolute() and not dest.is_relative_to('/data') and not dest.is_relative_to(Path(__file__).resolve().parents[2]))
    require(not any(dest.iterdir()) and not dest.stat().st_mode & 0o077 and dest.stat().st_uid == os.geteuid())
    if action == 'seal':
        digest, review = seal(kind, Path(source), source_pin, pem, dest / 'sealed')
    else:
        manifest_pin, identity = extra
        key = local(Path(identity))
        meta = key.lstat()
        require(0 < meta.st_size <= 65536 and stat.S_ISREG(meta.st_mode) and meta.st_nlink == 1 and not meta.st_mode & 0o077
                and meta.st_uid == os.geteuid() and sys.stdin.isatty() and sys.stderr.isatty())
        fd = os.open(key, os.O_RDONLY | os.O_NOFOLLOW)
        try:
            require(os.path.samestat(meta, os.fstat(fd))
                    and os.pread(fd, 40, 0).startswith(b'-----BEGIN ENCRYPTED PRIVATE KEY-----'))
            digest, review = recover(kind, Path(source), manifest_pin, source_pin, pem, fd, dest / 'isolated')
        finally:
            os.close(fd)
    print(action.upper(), 'SHA256', digest, 'REVIEW_REQUIRED' if review else 'CHECKED_BYTES_ONLY')
    return 2 if review else 0


if __name__ == '__main__':
    try:
        rc = main(sys.argv[1:])
    except (Exception, KeyboardInterrupt):
        print('PARE. Não use saída parcial. Confira ambiente, hashes, formato, identidade e destino offline.', file=sys.stderr)
        rc = 1
    sys.exit(rc)
