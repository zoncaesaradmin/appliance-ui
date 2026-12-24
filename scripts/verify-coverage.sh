#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
mkdir -p .run/verification
report="$(mktemp -d "$PWD/.run/verification/coverage-XXXXXX")"
echo "UI coverage reports: $report"
git rev-parse HEAD > "$report/revision.txt"
node --version > "$report/toolchain.txt"
export GOWORK=off
toolchain_root="$(go env GOROOT)"
export PATH="$toolchain_root/bin:$PATH"
go version >> "$report/toolchain.txt"
go list -mod=vendor -json ./... > "$report/go-packages.json"
if ! go test -mod=vendor -race -count=1 -timeout=5m -json -covermode=atomic -coverpkg=./... \
        -coverprofile="$report/go-coverage.out" ./... > "$report/go-tests.jsonl"; then
    tail -n 35 "$report/go-tests.jsonl" >&2
    exit 1
fi
UI_COVERAGE_DIR="$report" npm run coverage:ui -- --reporter=default --reporter=json --outputFile="$report/react-tests.json"
python3 scripts/check-coverage.py "$report"
