"""Linux rehearsal of the Windows verifier with a public upstream test input only."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

spec = importlib.util.spec_from_file_location("owner", Path(__file__).with_name("owner.py"))
owner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(owner)


def rejects(check, *args):
    try:
        check(*args)
    except ValueError:
        return
    raise AssertionError("unexpected acceptance")


def verify(tools, fixture):
    assert owner.digest(fixture.read_bytes()) == "3be145d0f05fc239b40f72ea23ee43fccd8b0face627195ab99aefd3061a7ba5"
    package = tools / "age-v1.4.0-windows-amd64.zip"
    data = package.read_bytes()
    assert len(owner.trusted_tools(data)) == 3
    rejects(owner.trusted_tools, data[:-1])
    assert owner.digest(Path(str(package) + ".proof").read_bytes()) == owner.PROOF_HASH
    assert (tools / "age-sigsum-key.pub").read_bytes() == owner.SIGNERS
    with TemporaryDirectory() as folder:
        tmp = Path(folder)

        def run(name, *args, capture=False):
            if name == "age-keygen.exe":
                assert args[0] == "-y"
            return subprocess.run([str(tools / name.removesuffix(".exe")), *map(str, args)], cwd=folder,
                                  env={}, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
                                  stderr=subprocess.DEVNULL, check=True, timeout=60).stdout

        public = tmp / "recipient.txt"
        run("age-keygen.exe", "-y", "-o", public, fixture)
        assert owner.ceremony(tmp, run, fixture, public, False) == owner.PUBLIC_TEST_PIN
        meta = json.loads(run("age-inspect.exe", "--json", "probe.age", capture=True))
        for bad in ({"stanza_types": ["X25519"]}, {"postquantum": "unknown"},
                    {"stanza_types": [owner.SCHEME, owner.SCHEME]}, {"armor": True}):
            rejects(owner.post_quantum, {**meta, **bad})
        rejects(owner.recipient, public.read_bytes() * 2)
        rejects(owner.recipient, public.read_bytes()[:-4])
        rejects(owner.ceremony, tmp, run, fixture, public, True)
    print("Owner verification logic OK on Linux, authentic Windows archive, public vector only.")


if __name__ == "__main__":
    verify(Path(sys.argv[1]), Path(sys.argv[2]))
