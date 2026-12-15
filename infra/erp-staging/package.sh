#!/usr/bin/env bash
# Local, offline packaging only. Keep the destination outside the Git checkout.
set -euo pipefail
out=${1:?Pass a fresh absolute output directory}
[[ "$out" = /* && ! -e "$out" ]]
git diff --exit-code HEAD
test -z "$(git ls-files --others --exclude-standard)"
mkdir -p "$out/functions/api" "$out/infra"
cp infra/erp-staging/{render.yaml,pages.json,003-stage.sql,observe.sql} "$out/infra/"
cp infra/ai-preview/{001-copilot.sql,002-proposals.sql} infra/ai-enterprise/001-realm.sql "$out/infra/"
cp docs/HOSTED-STAGING-2.3E.2.md docs/ENTERPRISE-READINESS-2.3E.2.2.md "$out/infra/"
cp docs/HYBRID-STAGING-2.3E.2.1.md infra/erp-staging/age-tools.sh "$out/infra/"
git rev-parse HEAD^ >"$out/parent"
git rev-parse HEAD >"$out/commit"
git rev-parse HEAD^{tree} >"$out/tree"
bun infra/erp-staging/prepare.ts "$out/infra"
bun install --frozen-lockfile
bun run build
cp -R dist "$out/dist"
node_modules/.bin/esbuild 'functions/api/[[path]].ts' --bundle --format=esm --target=es2022 --outfile="$out/functions/api/[[path]].js"
git archive --format=tar HEAD Dockerfile .dockerignore package.json bun.lock tsconfig.json server src infra public index.html postcss.config.js tailwind.config.js vite.config.ts >"$out/backend-source.tar"
git archive --format=tar HEAD >"$out/source.tar"
(cd "$out" && find dist functions infra parent commit tree backend-source.tar source.tar -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum >SHA256SUMS && sha256sum -c --quiet SHA256SUMS)
