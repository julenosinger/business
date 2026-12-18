"""Offline verification of the two exact source packages. This tool cannot deploy."""
import hashlib
import json
import os
from pathlib import Path
import sys

PAIRS = [
    ('e8b8b8c4c09af05e50b3aed28fa4756bc3879a70', 'a71396729329dc6db0b0e8034795cfa246a222f9',
     'b9abd0c06245b6087bd33fc5c118ff3e84fa5c4e763950147ac47fdcda785cd5'),
    ('fbb420bbd57fa9430c7734ce05f4c56e0ca10fa3', 'd256a7385f342ab1519dfefa3d30ba0aa6386982',
     '4d7aa9ea0de8483f7e5c214a989d43d7a7e49ad37db77681a6bb09498e3145dc'),
]
SQL = ['001-copilot.sql', '002-proposals.sql', '001-realm.sql', '003-stage.sql']


def require(value):
    if not value:
        raise ValueError('package mismatch')


def verify(folder, target):
    base = Path(os.path.abspath(folder))
    require(base.is_dir() and base.resolve() == base)
    release, tree, pin = target
    checksum_file = base/'SHA256SUMS'
    require(not checksum_file.is_symlink() and checksum_file.stat().st_size < 65536)
    raw = checksum_file.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == pin)
    files = {name: sha for sha, name in [row.split('  ', 1) for row in raw.decode().splitlines()]}
    paths = list(base.rglob('*'))
    require(all(not p.is_symlink() and (p.is_file() or p.is_dir()) for p in paths))
    require({p.relative_to(base).as_posix() for p in paths if p.is_file()} == set(files) | {'SHA256SUMS'})
    for name, expected in files.items():
        with (base/name).open('rb') as file:
            require(hashlib.file_digest(file, 'sha256').hexdigest() == expected)
    require((base/'commit').read_text().strip() == release and (base/'tree').read_text().strip() == tree)
    plan = json.loads((base/'infra/plan.json').read_text())
    require(plan['release'] == release and plan['branch'] == 'rc' and plan['pages'] == 'estockmerge-erp-staging'
            and plan['backend'] == 'https://estockmerge-bun-staging.onrender.com'
            and plan['origin'] == 'https://rc.estockmerge-erp-staging.pages.dev'
            and plan['database'] == 'estockmerge-erp-staging-metering' and plan['binding'] == 'AI_ENTERPRISE_DB'
            and plan['authorizedMicroUSD'] == 0 and plan['approvedForProvisioning'] is False and plan['sql'] == SQL)
    return files


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 3)
        a, b = [verify(folder, target) for folder, target in zip(sys.argv[1:], PAIRS)]
        require(all(a['infra/'+file] == b['infra/'+file] for file in SQL))
        print(json.dumps({'candidateFiles': len(a), 'fallbackFiles': len(b), 'matchingDDLs': len(SQL),
                          'hosted': False, 'activationAuthorized': False}))
    except (Exception, KeyboardInterrupt):
        sys.exit('PARE. O par de pacotes não foi confirmado.')
