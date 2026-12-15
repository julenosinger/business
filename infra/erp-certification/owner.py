"""Windows x64 offline owner procedure. No network, credential input or upload."""
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ZIP_HASH = "127128b0b996b289f83515cf623665c720260cbfbb3546fbf5954e5f50b7b45f"
PROOF_HASH = "b126e9c46afc129590843203abe6774d81a4e973fc4d46bc835a1b00f6a68737"
# Official sigsum-verify v0.13.1, reproducible build documented in the owner guide.
VERIFY_HASH = "b6b7ad757dcb03e83e32fc4250acf6012b38bfe6ae202e16bd078697c471d4f2"
SIGNERS = b"""ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM1WpnEswJLPzvXJDiswowy48U+G+G1kmgwUE2eaRHZG
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAz2WM5CyPLqiNjk7CLl4roDXwKhQ0QExXLebukZEZFS
"""
SCHEME = "mlkem768x25519"
VAULT = "eStockMerge-staging-PQ-v1"
PUBLIC_TEST_PIN = "d41cb81cf6b9a2c10a03a72ac63893a57667341760b8ecf00ccb3f0b0ca81853"
PUBLIC_EXAMPLES = {PUBLIC_TEST_PIN,
                   "ec4f25e8c1c6bed2da27a5a8ba7d7f57d9fba4277957a30d73a4f8d3e37f2c9d",
                   "564771996f98c86d4938e20c04616f13ad51ec87705ed9e9f1e891812b78d57a"}


def check(ok):
    if not ok:
        raise ValueError("unverified")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def trusted_tools(archive):
    check(len(archive) <= 30_000_000 and digest(archive) == ZIP_HASH)
    with ZipFile(io.BytesIO(archive)) as z:
        return {name: z.read("age/" + name) for name in ("age-keygen.exe", "age.exe", "age-inspect.exe")}


def local(path):
    import ctypes
    p = Path(path)
    check(p.is_absolute() and re.fullmatch(r"[A-Za-z]:", p.drive))
    check(ctypes.windll.kernel32.GetDriveTypeW(ctypes.c_wchar_p(p.anchor)) in (2, 3))
    check(p.resolve(strict=True) == p)
    for part in (p, *p.parents):
        check(not part.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT)
    return p


def read_local(path, limit):
    p = local(path)
    check(p.is_file() and 0 < p.stat().st_size <= limit)
    return p.read_bytes()


def recipient(data):
    check(re.fullmatch(rb"age1pq1[023456789acdefghjklmnpqrstuvwxyz]{1952}(?:\r?\n)?", data))
    value = data.rstrip(b"\r\n")
    return value


def post_quantum(meta):
    check(meta["version"] == "age-encryption.org/v1" and meta["armor"] is False and
          meta["postquantum"] == "yes" and meta["stanza_types"] == [SCHEME])


def ceremony(tmp, run, identity, public, create):
    if create:
        check(not os.path.lexists(identity) and not os.path.lexists(public))
        run("age-keygen.exe", "-pq", "-o", identity)
    derived = tmp / "derived.txt"
    run("age-keygen.exe", "-y", "-o", derived, identity)
    value = recipient(derived.read_bytes())
    if not create:
        check(value == recipient(public.read_bytes()))
    challenge = os.urandom(64)
    (tmp / "test.bin").write_bytes(challenge)
    run("age.exe", "-R", derived, "-o", "probe.age", "test.bin")
    post_quantum(json.loads(run("age-inspect.exe", "--json", "probe.age", capture=True)))
    run("age.exe", "-d", "-i", identity, "-o", "result.bin", "probe.age")
    check((tmp / "result.bin").read_bytes() == challenge)
    if create:
        check(digest(value) not in PUBLIC_EXAMPLES)
        with public.open("xb") as out:
            out.write(value + b"\n")
            out.flush()
            os.fsync(out.fileno())
    return digest(value)


def main():
    check(os.name == "nt" and sys.version_info >= (3, 11))
    check(len(sys.argv) == 4 and sys.argv[1] in ("create", "verify"))
    check(not any(os.environ.get(n) for n in ("CI", "RENDER", "GITHUB_ACTIONS", "CF_PAGES")))
    package, root = map(local, sys.argv[2:])
    check(root.is_dir() and package.name == "age-v1.4.0-windows-amd64.zip")
    archive = read_local(package, 30_000_000)
    proof = read_local(str(package) + ".proof", 65_536)
    verifier = read_local(package.with_name("sigsum-verify.exe"), 8_000_000)
    check(digest(archive) == ZIP_HASH and digest(proof) == PROOF_HASH and digest(verifier) == VERIFY_HASH)
    vault = root / VAULT
    create = sys.argv[1] == "create"
    identity, public = vault / "identity.txt", vault / "recipient.txt"
    if create:
        check(not os.path.lexists(vault))
    else:
        check(local(identity).is_file() and local(public).is_file())
        check(identity.stat().st_size <= 8192 and public.stat().st_size <= 2050)
    print("Confirme o computador offline e a unidade local privada, cifrada e sem sincronização.")
    check(input("Digite OFFLINE para continuar: ") == "OFFLINE")
    with TemporaryDirectory(dir=root) as folder:
        tmp = local(folder)

        def run(name, *args, capture=False, feed=None):
            env = {"SystemRoot": os.environ["SystemRoot"], "TEMP": folder, "TMP": folder}
            return subprocess.run([str(tmp / name), *map(str, args)], cwd=folder, env=env,
                                  input=feed, stdin=None if feed is not None else subprocess.DEVNULL,
                                  stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
                                  stderr=subprocess.DEVNULL, check=True, timeout=90).stdout

        (tmp / "sigsum-verify.exe").write_bytes(verifier)
        (tmp / "signers.pub").write_bytes(SIGNERS)
        (tmp / "age.proof").write_bytes(proof)
        run("sigsum-verify.exe", "-k", "signers.pub", "-P", "sigsum-generic-2025-1",
            "age.proof", feed=archive)
        for name, data in trusted_tools(archive).items():
            with (tmp / name).open("xb") as exe:
                exe.write(data)
        if create:
            vault.mkdir(exist_ok=False)
        public_pin = ceremony(tmp, run, identity, public, create)
    check(public_pin not in PUBLIC_EXAMPLES)
    print("PQ_OK mlkem768x25519 SHA256 público", public_pin)


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, Exception):
        sys.exit("PARE. Preserve os arquivos existentes. Não publique nem substitua a identidade.")
