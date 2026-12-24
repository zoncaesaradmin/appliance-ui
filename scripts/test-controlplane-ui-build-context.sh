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

echo "test-controlplane-ui-build-context: ok"
