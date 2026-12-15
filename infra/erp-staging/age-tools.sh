#!/usr/bin/env bash
# Trusted, connected preparation station only. No vault access, owner identities or uploads.
set -euo pipefail
umask 077
target=${1:?new absolute tools directory}
[[ "$#" = 1 && "$target" = /* && "$(uname -sm)" = 'Linux x86_64' && -z "${RENDER-}${RENDER_GIT_COMMIT-}" ]]
mkdir -- "$target"
cd "$target"
# Upstream v1.4.0 SIGSUM.md. Use a fresh cache and the signed Go module database.
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
export GOENV=off GOWORK=off GOPATH="$work/go" GOBIN="$work/bin" GOFLAGS='' GOTOOLCHAIN=local
export GOPROXY=https://proxy.golang.org GOSUMDB=sum.golang.org GONOSUMDB='' GOPRIVATE='' GONOPROXY=''
export GOMODCACHE="$work/mod" GOCACHE="$work/cache"
go install -modcacherw sigsum.org/sigsum-go/cmd/sigsum-verify@v0.13.1
cat >age-sigsum-key.pub <<'KEY'
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM1WpnEswJLPzvXJDiswowy48U+G+G1kmgwUE2eaRHZG
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAz2WM5CyPLqiNjk7CLl4roDXwKhQ0QExXLebukZEZFS
KEY
base=https://github.com/FiloSottile/age/releases/download/v1.4.0
for file in age-v1.4.0-linux-amd64.tar.gz age-v1.4.0-windows-amd64.zip; do
  for suffix in '' .proof; do
    curl -q --proto '=https' --proto-redir '=https' -fsSL --retry 2 --max-time 120 "$base/$file$suffix" -o "$file$suffix"
  done
done
sha256sum -c - <<'SUMS'
63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd  age-v1.4.0-linux-amd64.tar.gz
ceca6514c1e74e3e17de97e17736b0b1cfc59deab9a11bb9ac12ef4b2477f865  age-v1.4.0-linux-amd64.tar.gz.proof
127128b0b996b289f83515cf623665c720260cbfbb3546fbf5954e5f50b7b45f  age-v1.4.0-windows-amd64.zip
b126e9c46afc129590843203abe6774d81a4e973fc4d46bc835a1b00f6a68737  age-v1.4.0-windows-amd64.zip.proof
SUMS
for file in age-v1.4.0-linux-amd64.tar.gz age-v1.4.0-windows-amd64.zip; do
  "$GOBIN/sigsum-verify" -k age-sigsum-key.pub -P sigsum-generic-2025-1 "$file.proof" <"$file"
  echo "Verified Sigsum: $file"
done
tar -xzf age-v1.4.0-linux-amd64.tar.gz --strip-components=1 age/age age/age-keygen age/age-inspect age/LICENSE
sha256sum -c - <<'SUMS'
6626cb0c408c915ed7a0142e07a372407b7026acc851ae9850bdfed17f5707af  age
bcc001aa922dd062ebc8a83385abac101737e3cab7e7efc316097c374fabb7e3  age-keygen
8335bc01e1aafbcb18d58d6e83ba0ba261fa2aad891736e5a07627fb694c486f  age-inspect
SUMS
./age --version
