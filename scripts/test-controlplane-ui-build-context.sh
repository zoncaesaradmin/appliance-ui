#!/usr/bin/env bash
set -euo pipefail

UI_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONTAINERFILE="${UI_DIR}/Containerfile"

fail() {
  echo "test-controlplane-ui-build-context: $*" >&2
  exit 1
}

for entry in index.html app.html geo.html provider.html; do
  [[ -f "${UI_DIR}/${entry}" ]] || fail "missing Vite entry ${entry}"
done

grep -Eq '^COPY tsconfig\.json index\.html app\.html geo\.html provider\.html \./$' "${CONTAINERFILE}" \
  || fail "web-build stage must copy all Vite HTML entrypoints"

for tls_verify in true false; do
  build_command="$(make -n -C "${UI_DIR}" image TARGET_ARCH=amd64 BUILDPLATFORM=linux/amd64 UI_BUILD_TLS_VERIFY="${tls_verify}")"
  grep -Fq -- "--tls-verify=\"${tls_verify}\"" <<<"${build_command}" \
    || fail "UI image build did not honor TLS verification=${tls_verify}"
done

echo "test-controlplane-ui-build-context: ok"
