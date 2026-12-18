"""Run in an empty, disposable local environment. No operator identity is accepted.
Uses only public OpenSSL interoperability fixtures from the existing offline test.
"""
from pathlib import Path
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
from unittest.mock import patch

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE / 'infra/real-recovery'))
sys.path.insert(0, str(BASE / 'tests'))
import custodia as cms
from erp_cms_compatibility import fixture, pins

checks = 0


def check(ok):
    global checks
    if not ok:
        raise AssertionError('failure')
    checks += 1


def refused(fn):
    try:
        fn()
    except (ValueError, FileExistsError, sqlite3.DatabaseError, StopIteration, KeyError):
        check(True)
        return
    raise AssertionError('unexpected acceptance')


def alter(raw, at):
    b = bytearray(raw)
    b[at] ^= 1
    return bytes(b)


def test(directory, work):
    check(directory.is_dir() and not list(work.iterdir()))
    cms.check_tool(cms.sha(cms.read(cms.OPENSSL, private=False)))
    refused(lambda: cms.check_tool('0' * 64))
    cert = fixture(directory, 'cert')
    key = fixture(directory, 'key')
    pem = os.pread(cert, 4096, 0)
    pin = '538c065a792ad06b085d00289bf61958ca7c5a8203b8f8fc0545709c4a1d2b4e'
    check(cms.sha(pem) == pins['cert'] and cms.recipient(pem, pin, True) == cms.TEST_SPKI)
    refused(lambda: cms.recipient(pem + pem, pin, True))
    refused(lambda: cms.recipient(pem, 'f' * 64, True))
    original_dir = Path.cwd()
    try:
        # The operator CLI must reject even this valid public test certificate.
        os.chdir(work)
        refused(lambda: cms.main(['--offline-reviewed', 'seal', 'browser',
                                  cms.sha(cms.OPENSSL.read_bytes()), str(directory/'ee-cert-3072.pem'),
                                  pin, str(work/'never'), '0'*64]))
        check(not list(work.iterdir()))
    finally:
        os.chdir(original_dir)

    def bun(task):
        subprocess.run(['bun', '--no-install', 'tests/erp-cms-fixture.ts', task, work],
                       cwd=BASE, env={'PATH': os.environ['PATH']}, check=True, timeout=30,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    bun('fixture')
    # Failure after data but before receipt, and a competitor claiming the name.
    # Only anonymous file descriptors exist until all data has synced.
    outputs = [('verification.json', b'fixture'), ('recovery-receipt.json', b'proof')]
    full_disk = work/'disk-full'
    with patch.object(cms.os, 'fsync', side_effect=[None, ValueError('disk')]):
        refused(lambda: cms.publish(full_disk, outputs))
    check(not list(full_disk.iterdir()))
    stopped = work/'interrupt'
    real_link = os.link

    def interrupt(src, target, **kwargs):
        if target == outputs[1][0]:
            raise KeyboardInterrupt()
        return real_link(src, target, **kwargs)

    with patch.object(cms.os, 'link', side_effect=interrupt):
        try:
            cms.publish(stopped, outputs)
            raise AssertionError('interrupted')
        except KeyboardInterrupt:
            check(not list(stopped.iterdir()))
    collision = work/'collision'

    def race(src, target, **kwargs):
        if target == outputs[1][0]:
            (collision/target).write_bytes(b'other')
        return real_link(src, target, **kwargs)

    with patch.object(cms.os, 'link', side_effect=race):
        refused(lambda: cms.publish(collision, outputs))
    check((collision/outputs[1][0]).read_bytes() == b'other' and not (collision/outputs[0][0]).exists())

    snap = work / 'snapshot/staging.sqlite'
    for kind, source in [('browser', work / 'browser.json'), ('staging', snap),
                         ('legacy-browser', work / 'legacy.json')]:
        raw = cms.read(source)
        plain_pin = cms.sha(raw)
        sealed, dst = work / (kind + '-sealed'), work / (kind + '-new')
        if kind == 'staging':
            refused(lambda: cms.seal(kind, work/'staging.sqlite', cms.sha(cms.read(work/'staging.sqlite')), pem, sealed))
            side = Path(str(snap) + '-wal')
            side.touch()
            refused(lambda: cms.seal(kind, snap, plain_pin, pem, sealed))
            side.unlink()
            db = sqlite3.connect(':memory:')
            try:
                for stmt in ('DROP INDEX settlements_evidence', "UPDATE audit SET org_id='other'", 'DELETE FROM schema_migrations WHERE version=9',
                             'DELETE FROM events', "UPDATE events SET idempotency_key='other'"):
                    db.deserialize(raw)
                    db.execute(stmt)
                    db.commit()
                    refused(lambda: cms.snapshot(db.serialize()))
            finally:
                db.close()
        refused(lambda: cms.seal(kind, source, '0' * 64, pem, sealed))
        check(not sealed.exists())
        manifest_pin, review = cms.seal(kind, source, plain_pin, pem, sealed)
        if kind == 'legacy-browser':
            check(review is True)
            refused(lambda: cms.prove('browser', raw))
        else:
            check(review is (kind == 'staging'))
        original_manifest = cms.read(sealed/'private-manifest.json')
        check(cms.sha(original_manifest) == manifest_pin)
        m = json.loads(original_manifest)
        if kind == 'browser':
            check(len(m['evidence']['counts']) == 36 and m['evidence']['stock']['unknown'] == 0)
            refused(lambda: cms.prove('legacy-browser', raw))
        elif kind == 'legacy-browser':
            check(m['evidence']['status'] == 'LEGACY_PARTIAL')
            check(m['evidence']['revision'] is None and m['evidence']['origin'] is None)
            check(len(m['evidence']['counts']) == 36 and m['evidence']['counts']['pending'] is None)
            check(m['evidence']['counts']['enterpriseReceipts'] is None)
        else:
            check(m['evidence']['schema'] == 9 and m['evidence']['ledger']['unassigned'] == 1
                  and m['evidence']['ledger']['entries'] == 1 and m['evidence']['counts']['events'] == 1)
        refused(lambda: cms.seal(kind, source, plain_pin, pem, sealed))
        blob = cms.read(sealed/'archive.der')
        check(cms.sha(blob) == m['cipherSHA256'] and blob != raw)
        check(b'Synthetic disposable operator' not in blob and b'cashbook.income' not in blob)
        refused(lambda: cms.crypt(blob, pem, cert))
        for bad in [alter(blob, -1), alter(blob, len(blob)//2), blob[:-8]]:
            refused(lambda: cms.crypt(bad, pem, key))
        refused(lambda: cms.check_cms(blob + b'x', len(raw)))
        wrong = cms.openssl(['cms', '-encrypt', '-binary', '-aes-256-cbc', '-outform', 'DER',
                             '-recip', f'/proc/self/fd/{cert}'], raw, (cert,))
        refused(lambda: cms.check_cms(wrong, len(raw)))
        wrong = cms.openssl(['cms', '-encrypt', '-binary', '-aes-256-gcm', '-outform', 'DER',
                             '-recip', f'/proc/self/fd/{cert}', '-keyopt', 'rsa_padding_mode:oaep'], raw, (cert,))
        refused(lambda: cms.check_cms(wrong, len(raw)))
        substituted = cms.crypt(raw, pem)
        check(substituted != blob and cms.crypt(substituted, pem, key) == raw)
        def recover(mp=manifest_pin, sp=plain_pin):
            return cms.recover(kind, sealed, mp, sp, pem, key, dst)
        refused(lambda: recover(sp='0'*64))
        refused(lambda: recover(mp='1'*64))
        extra_path = sealed/'archive.der-wal'
        extra_path.touch()
        refused(recover)
        extra_path.unlink()
        for when in ['2999-01-01T00:00:00+00:00', '2020-01-01T00:00:00']:
            changed = cms.pack({**m, 'sealedUTC': when})
            (sealed/'private-manifest.json').write_bytes(changed)
            refused(lambda: recover(mp=cms.sha(changed)))
            check(not dst.exists())
        (sealed/'private-manifest.json').write_bytes(original_manifest)
        (sealed/'archive.der').write_bytes(substituted)
        refused(recover)
        (sealed/'private-manifest.json').write_bytes(cms.pack({**m, 'cipherSHA256': cms.sha(substituted)}))
        refused(recover)
        (sealed/'private-manifest.json').write_bytes(original_manifest)
        (sealed/'archive.der').write_bytes(blob)
        check(not dst.exists())
        # Independent process, no source bytes given. Simulate a new station receiving just the
        # encrypted archive, separate manifest and the trusted pins, using the published vector.
        child = """
import os,sys
os.environ["PATH"] = sys.argv.pop()
sys.path.insert(0,sys.argv[1])
import custodia as c
_,_,kind,path,mp,sp,pemfd,keyfd,dst=sys.argv
print(*c.recover(kind,c.Path(path),mp,sp,os.pread(int(pemfd),4096,0),int(keyfd),c.Path(dst)))
"""
        result = cms.run([sys.executable, '-IBS', '-c', child, BASE/'infra/real-recovery', kind, sealed,
                          manifest_pin, plain_pin, str(cert), str(key), dst, Path(cms.shutil.which('node')).resolve().parent], fds=(cert,key))
        check(result.split()[0].decode() == cms.sha(cms.read(dst/'recovery-receipt.json')))
        receipt = json.loads(cms.read(dst/'recovery-receipt.json'))
        check(not receipt['replayAllowed'] and not receipt['imported'] and not receipt['sessionRestoreAllowed'])
        check(receipt['sourceSHA256'] == receipt['restoredSHA256'] == plain_pin)
        file = dst / {'browser': 'verification.json', 'staging': 'quarantine.sqlite',
                      'legacy-browser': 'legacy-partial.json'}[kind]
        check(cms.read(file) == raw == cms.read(source))
        refused(recover)
        check(cms.read(file) == raw)
        receipt_file = dst/'recovery-receipt.json'
        receipt_raw = cms.read(receipt_file)

        def audit(**overrides):
            options = dict(source_pin=plain_pin, manifest_pin=manifest_pin, receipt_pin=cms.sha(receipt_raw),
                           scope_pin=m['evidence']['scopeSHA256'], cert_pin=pin)
            options.update(overrides)
            return cms.audit(kind, sealed, dst, **options)

        check(audit() is review)
        # Public fixture metadata only. No network request or claim about a real provider account.
        if kind == 'staging':
            when = cms.observation(m['sealedUTC'])
            epoch = cms.dt.datetime(1970, 1, 1, tzinfo=cms.dt.timezone.utc)
            ms = (when - epoch) // cms.dt.timedelta(milliseconds=1)
            release = 'fbb420bbd57fa9430c7734ce05f4c56e0ca10fa3'
            ids = dict(accountId='example', bucketId='example-bucket')
            expected = dict(**ids, fileId='example-version', release=release, slot='daily')
            bucket = dict(**ids, bucketName='estockmerge-erp-staging-vault-8fb5301', bucketType='allPrivate',
                          lifecycleRules=[], corsRules=[], fileLockConfiguration=dict(isClientAuthorizedToRead=True,
                              value=dict(isFileLockEnabled=False, defaultRetention=dict(mode=None, period=None))))
            meta = dict(**ids, fileId='example-version', action='upload', uploadTimestamp=ms, contentLength=len(blob),
                        fileName=f"staging/sqlite-cms-v1/{release}/daily/{m['cipherSHA256']}.der",
                        fileRetention=dict(isClientAuthorizedToRead=True, value=dict(mode=None, retainUntilTimestamp=None)))
            path = work/'b2-version.json'

            def version(bucket_patch=None, file_patch=None, bad_pin=False):
                content = cms.pack(dict(expected=expected, bucket={**bucket, **(bucket_patch or {})},
                                        file={**meta, **(file_patch or {})}, observedUTC=m['sealedUTC']))
                path.write_bytes(content)
                path.chmod(0o600)
                cms.bind_staging_version(sealed, dst, manifest_pin, cms.sha(receipt_raw), path,
                                         '0' * 64 if bad_pin else cms.sha(content))

            check(version() is None)
            refused(lambda: version(bad_pin=True))
            for patch_b in [dict(bucketType='allPublic'), dict(bucketName='other'), dict(bucketId='different'),
                            dict(lifecycleRules=[{}]), dict(corsRules=[{}]),
                            dict(fileLockConfiguration=dict(isClientAuthorizedToRead=False))]:
                refused(lambda: version(bucket_patch=patch_b))
            for patch_f in [dict(contentLength=len(blob)-1), dict(uploadTimestamp=ms-1), dict(uploadTimestamp=ms+1),
                            dict(accountId='other'), dict(fileId='other'), dict(fileName='staging/staging.sqlite'),
                            dict(action='hide'), dict(fileRetention=dict(isClientAuthorizedToRead=False))]:
                refused(lambda: version(file_patch=patch_f))
        else:
            # Never accept an owner browser export as a Staging database.
            check(m['kind'] != 'staging')
        early = cms.pack({**receipt, 'verifiedUTC': '2000-01-01T00:00:00+00:00'})
        receipt_file.write_bytes(early)
        refused(lambda: audit(receipt_pin=cms.sha(early)))
        future = cms.pack({**receipt, 'verifiedUTC': '2999-01-01T00:00:00+00:00'})
        receipt_file.write_bytes(future)
        refused(lambda: audit(receipt_pin=cms.sha(future)))
        receipt_file.write_bytes(receipt_raw)
        extra = sealed/'unexpected'
        extra.touch()
        refused(audit)
        extra.unlink()
        for field in ('scope_pin', 'source_pin', 'manifest_pin', 'receipt_pin', 'cert_pin'):
            refused(lambda: audit(**{field: '0' * 64}))
        forged = cms.pack({**receipt, 'replayAllowed': True})
        receipt_file.write_bytes(forged)
        refused(lambda: audit(receipt_pin=cms.sha(forged)))
        receipt_file.write_bytes(receipt_raw)
        file.write_bytes(raw[:-1])
        refused(audit)
        file.write_bytes(raw)
        sidecar = dst/(file.name + '-wal')
        sidecar.touch()
        refused(audit)
        sidecar.unlink()
        (sealed/'archive.der').write_bytes(substituted)
        refused(audit)
        (sealed/'archive.der').write_bytes(blob)
        check(audit() is review and cms.read(source) == raw and cms.read(file) == raw)
        if kind == 'browser':
            cms.run([Path(cms.shutil.which('node')).resolve(), BASE/'infra/real-recovery/conferir.mjs',
                     'drill', file, plain_pin, work/'review'])
            check(json.loads(cms.read(work/'review/records.json'))['data'] ==
                  json.loads(json.loads(raw)['body'])['data'])
    bun('check')
    check(True)
    os.close(cert)
    os.close(key)


if __name__ == '__main__':
    check(len(sys.argv) == 2)
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix='erp-cms-test-') as temp:
        test(Path(sys.argv[1]).resolve(), Path(temp))
print(f'{checks} checks. Public vectors only. Browser, mandatory legacy quarantine, WAL, independent process, fresh SQLite, synthetic B2 metadata, tamper and mismatch OK.')
