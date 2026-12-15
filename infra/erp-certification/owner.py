"""Owner-only, offline Windows x64 ceremony. No network, no package installs."""
import hashlib
import io
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ZIP_HASH = "127128b0b996b289f83515cf623665c720260cbfbb3546fbf5954e5f50b7b45f"


def check(ok):
    if not ok:
        raise ValueError("unverified")


def trusted_tools(archive):
    check(len(archive) <= 30_000_000 and hashlib.sha256(archive).hexdigest() == ZIP_HASH)
    with ZipFile(io.BytesIO(archive)) as z:
        return {name: z.read("age/" + name) for name in ("age-keygen.exe", "age.exe")}


def local(path):
    import ctypes
    p = Path(path)
    check(p.is_absolute() and re.fullmatch(r"[A-Za-z]:", p.drive))
    check(ctypes.windll.kernel32.GetDriveTypeW(ctypes.c_wchar_p(p.anchor)) in (2, 3))
    check(p.resolve(strict=True) == p)
    for part in (p, *p.parents):
        check(not part.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT)
    return p


def main():
    check(os.name == "nt" and len(sys.argv) == 4 and sys.argv[1] in ("create", "verify"))
    check(not any(os.environ.get(n) for n in ("CI", "RENDER", "GITHUB_ACTIONS", "CF_PAGES")))
    package, root = map(local, sys.argv[2:])
    check(root.is_dir() and package.is_file() and package.stat().st_size <= 30_000_000)
    tools = trusted_tools(package.read_bytes())
    vault = root / "eStockMerge-staging-X25519"
    create = sys.argv[1] == "create"
    identity, public = vault / "identity.txt", vault / "recipient.txt"
    if create:
        check(not os.path.lexists(vault))
    else:
        check(local(identity).is_file() and local(public).is_file())
    print("Confirme o computador offline e a unidade local privada, cifrada e sem sincronização.")
    check(input("Digite OFFLINE para continuar: ") == "OFFLINE")
    if create:
        vault.mkdir(exist_ok=False)
    with TemporaryDirectory(dir=vault) as folder:
        tmp = Path(folder)
        for name, data in tools.items():
            with (tmp / name).open("xb") as exe:
                exe.write(data)

        def run(name, *args):
            env = {"SystemRoot": os.environ["SystemRoot"], "TEMP": folder, "TMP": folder}
            subprocess.run([str(tmp / name), *map(str, args)], cwd=folder, env=env,
                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL, check=True, timeout=60)

        if create:
            run("age-keygen.exe", "-pq=false", "-o", identity)
        derived = public if create else tmp / "check.txt"
        run("age-keygen.exe", "-y", "-o", derived, identity)
        recipient = derived.read_bytes().strip()
        check(re.fullmatch(rb"age1[0-9a-z]{58}", recipient) and recipient == public.read_bytes().strip())
        challenge = os.urandom(64)
        (tmp / "test.bin").write_bytes(challenge)
        run("age.exe", "-R", public, "-o", "probe.age", "test.bin")
        run("age.exe", "-d", "-i", identity, "-o", "result.bin", "probe.age")
        check((tmp / "result.bin").read_bytes() == challenge)
        print("X25519_OK SHA256 público", hashlib.sha256(recipient).hexdigest())


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, Exception):
        sys.exit("PARE. Mantenha os arquivos existentes. Não publique nem substitua a identidade.")
