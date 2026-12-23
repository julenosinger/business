#!/usr/bin/env bash
# Public CI only. No registry push, deployment, secret access, or attached host volume.
set -euo pipefail
candidate=8fb5301100a651fb42c7adc6683ae6d8d8d17a3b
baseline=fbb420bbd57fa9430c7734ce05f4c56e0ca10fa3
test "$(git rev-parse "$candidate^")" = "$baseline"
test "$(git rev-parse "$candidate^{tree}")" = 75cd6e1aef2d3ae9862205d244b2ee1328dd5d28
git merge-base --is-ancestor "$candidate" HEAD
if [[ "${1-}" = --recovery ]]; then
  shift
  # PR 34 contains the export UI. The two later steps only add operator and CI files.
  candidate=e8b8b8c4c09af05e50b3aed28fa4756bc3879a70
  test "$(git rev-parse "$candidate^{tree}")" = a71396729329dc6db0b0e8034795cfa246a222f9
  test "$(git rev-parse "$candidate~2")" = f2ed5b6b27a4a90d1df604098005d1ba2f2dafee
  git merge-base --is-ancestor "$candidate" HEAD
fi
# Operator-only PQ tools are audited separately. Keep the two ERP release trees
# immutable, reject any other runtime diff and pin the three exact exceptions.
git diff --exit-code "$candidate" HEAD -- Dockerfile .dockerignore tsconfig.json postcss.config.js tailwind.config.js functions src server scripts infra/erp-staging infra/ai-enterprise infra/ai-preview package.json bun.lock public index.html vite.config.ts \
  ':(exclude)infra/erp-staging/age-tools.sh' ':(exclude)infra/erp-staging/check-archive.ts' ':(exclude)server/staging-archive.ts'
while read -r digest path; do
  test "$(git ls-tree HEAD -- "$path" | cut -d' ' -f1)" = 100644
  test "$(git show "HEAD:$path" | sha256sum | cut -d' ' -f1)" = "$digest"
done <<'APPROVED'
5a0174cdc0af400acb8dd18105f4f4a53fac9906a4796103b2b59401977f1379  infra/erp-staging/age-tools.sh
e122411e483469b4e12225fe59da4e44a1f5485417f05192e6b5c0b18d115e50  infra/erp-staging/check-archive.ts
5a6f0fe65aeb0dd950ed5382276aa0f14a703ba062920cff4258eaf49d6f6b0f  server/staging-archive.ts
APPROVED
git diff --exit-code "$baseline" "$candidate" -- Dockerfile bun.lock server/db.ts server/session.ts server/staging.ts 'infra/**/*.sql'
out=$(mktemp -d)
trap 'rm -rf -- "$out"' EXIT
git archive "$candidate" | tar -x -C "$out"
test "$(grep -c '^FROM oven/bun:1.4.5 AS ' "$out/Dockerfile")" = 2
test -z "$(find "$out" -name '*.sqlite*' -o -name '.env')"
if [[ "${1-}" = --source-only ]]; then echo "Source verified $candidate. Docker not evaluated."; exit; fi
index=sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18
amd64=sha256:7c8e62d7fb0b0b5178cc4396ed24f026591ddbff6ce654ff1022acf195bb581b
# Resolve the approved tag before either build. Pin the two FROMs in the temporary context.
docker pull --platform linux/amd64 oven/bun:1.4.5
docker image inspect oven/bun:1.4.5 --format '{{json .RepoDigests}}' | grep -E "@($index|$amd64)\""
sed -i "s|^FROM oven/bun:1.4.5 AS |FROM oven/bun:1.4.5@$amd64 AS |" "$out/Dockerfile"
for round in first second; do
  tag="erp-certification-$round:${candidate:0:7}"
  docker build --platform linux/amd64 --no-cache --provenance=false \
    --build-arg SOURCE_DATE_EPOCH="$(git show -s --format=%ct "$candidate")" -t "$tag" "$out"
  test "$(docker run --rm --network none --entrypoint bun "$tag" --version)" = 1.4.5
  docker run --rm --network none --entrypoint bun "$tag" -e \
    'await import("./server/staging.ts"); await import("./server/staging-archive.ts"); await import("./server/handler.ts")'
  docker run --rm --network none --entrypoint sh "$tag" -ec \
    'find dist server src node_modules package.json bun.lock tsconfig.json -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum
     find node_modules -type l -printf "%p %l\n" | LC_ALL=C sort' >"$out/$round.log"
  grep -q '  dist/index.html$' "$out/$round.log"
  grep -q '  server/staging-host.ts$' "$out/$round.log"
  grep -q '  node_modules/' "$out/$round.log"
  docker image inspect "$tag" --format 'image={{.Id}}'
done
cmp "$out/first.log" "$out/second.log"
echo "Verified runtime files from $candidate. Inventory SHA-256 follows."
sha256sum "$out/first.log"
