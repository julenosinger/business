#!/usr/bin/env bash
# Linux x86_64 tools for the operator. Run outside the checkout. No credentials.
set -euo pipefail
umask 077
target=${1:?new absolute tools directory}
[[ "$target" = /* && "$(uname -sm)" = 'Linux x86_64' ]]
mkdir -- "$target"
cd "$target"
curl --proto '=https' --proto-redir '=https' -fsSL --max-time 120 https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-linux-amd64.tar.gz -o tools.tar.gz
echo '63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd  tools.tar.gz' | sha256sum -c -
tar -xzf tools.tar.gz --strip-components=1 age/age age/age-keygen age/LICENSE
./age --version
