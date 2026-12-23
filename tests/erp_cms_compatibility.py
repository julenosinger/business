"""Offline interoperability probe. Use only the published OpenSSL 3.5.0 regression fixtures.
Inputs from https://github.com/openssl/openssl/tree/openssl-3.5.0/test/certs
This probe has no production mode. It cannot encrypt a database or accept an owner identity.
"""
import hashlib
import os
from pathlib import Path
import subprocess
import sys

pins = {
    'cert': '88ae70e2689a20dd5284dd40593c7070e1c7873296c7e5b4fd34630375f92820',
    'key': 'bc049863dc0e8cb3dc48181d87143dba2372ce2ecfba841869793f46d23280b5',
}


def check(ok):
    if not ok:
        raise ValueError('inconclusive')


def fixture(directory, kind):
    file = directory / ('ee-' + kind + '-3072.pem')
    check(file.is_file() and not file.is_symlink() and file.stat().st_size < 4096)
    raw = file.read_bytes()
    check(hashlib.sha256(raw).hexdigest() == pins[kind])
    fd = os.memfd_create('openssl-public-test')
    check(os.write(fd, raw) == len(raw))
    return fd


def run(directory):
    cert, sample = (fixture(directory, k) for k in ('cert', 'key'))

    def openssl(args, content=b'', ok=True):
        for fd in (cert, sample):
            os.lseek(fd, 0, os.SEEK_SET)
        r = subprocess.run(['/usr/bin/openssl', *args.split()], input=content,
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15,
                           env={'OPENSSL_CONF': os.devnull}, pass_fds=(cert, sample))
        check((r.returncode == 0) if ok else (r.returncode > 0))
        return r.stdout

    version = openssl('version').split()[1]
    check(version == b'3.5.10')
    payload = b'Synthetic audit 1\x00\x01\xff' * 3000
    enc = 'cms -encrypt -binary -aes-256-gcm -outform DER -recip /proc/self/fd/' + str(cert)
    enc += ' -keyopt rsa_padding_mode:oaep -keyopt rsa_oaep_md:sha256 -keyopt rsa_mgf1_md:sha256'
    ct = openssl(enc, payload)
    info = openssl('cms -cmsout -inform DER -print', ct).lower()
    for algo in (b'id-smime-ct-authenvelopeddata', b'aes-256-gcm', b'rsaesoaep', b'sha256', b'mgf1'):
        check(algo in info)
    dec = 'cms -decrypt -binary -inform DER -recip /proc/self/fd/' + str(cert) + ' -inkey /proc/self/fd/' + str(sample)
    check(openssl(dec, ct) == payload)
    check(openssl(enc, payload) != ct)
    for pos in (len(ct) - 1, len(ct) // 2):
        openssl(dec, ct[:pos] + bytes([ct[pos] ^ 1]) + ct[pos+1:], ok=False)
    openssl(dec, ct[:-13], ok=False)
    print('CMS public-vector test only. 60000 bytes, round-trip OK, altered tag, altered content and truncation rejected.')


if __name__ == '__main__':
    try:
        check(len(sys.argv) == 2)
        run(Path(sys.argv[1]))
    except Exception:
        raise SystemExit('PARE. Public OpenSSL test fixtures, version or CMS checks unavailable.')
