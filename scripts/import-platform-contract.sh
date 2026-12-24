#!/usr/bin/env bash
set -euo pipefail

platform=${1:?Usage: bash scripts/import-platform-contract.sh PLATFORM_REPO REVISION}
ref=${2:?A platform revision is required}
revision="$(git -C "$platform" rev-parse --verify "$ref^{commit}")"
stage="$(mktemp -d "${TMPDIR:-/tmp}/appliance-ui-contract.XXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
git -C "$platform" archive "$revision" docs/openapi/control-plane-v1.yaml \
    docs/openapi/public docs/openapi/provider-settings-schema.generated.mjs | tar -xf - -C "$stage"

cd "$(dirname "$0")/.."
contract="$stage/docs/openapi"
cp "$contract/control-plane-v1.yaml" openapi/
cp "$contract/public/api-contract-v1.json" public/
# The categorized files are generated as a unit. Remove files dropped by the export.
rm -rf public/api-contracts/v1
cp -R "$contract/public/api-contracts/v1" public/api-contracts/
cp "$contract/provider-settings-schema.generated.mjs" src/workspaces/provider/api/
npm run openapi:types
printf '%s\n' "$revision" > openapi/PLATFORM_REVISION
