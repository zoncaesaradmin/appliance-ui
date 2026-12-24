# Appliance UI

This repository builds the internal Zon Appliance UI and its HTTP server. It owns the appliance console, operator workspace, customer and provider workspaces, and shared navigation. Approved mini-apps continue to ship their own screens and backends in their own images.

## Platform dependency

The committed `openapi/PLATFORM_REVISION` identifies the platform source used
for this contract snapshot. The YAML in `openapi/` drives TypeScript generation.
The public JSON and categorized downloads in `public/` are served at
`/api-contract-v1.json` and `/api-contracts/v1/`.

Import the generated artifacts from a reviewed `appliance-code` commit:

```sh
npm ci
bash scripts/import-platform-contract.sh ../appliance-code <platform-commit>
make verify
```

The import reads Git's committed files, regenerates TypeScript, and records
the exact platform revision. Commit the snapshot together. Building and
testing this checkout only needs its own files and locked dependencies.
Use the matching Platform API Simulator image to test synthetic platform
workflows and the real app handoffs.

## Build and verification

Use Go 1.26, Node 22 or newer with npm, Python 3 for coverage, and Podman for OCI images.

```sh
make verify
make verify-browser

make image TARGET_ARCH=arm64 UI_IMAGE=localhost/appliance-ui:dev
make export-image UI_IMAGE=localhost/appliance-ui:dev OUT_FILE=/tmp/appliance-ui.oci.tar
```

Go and React coverage have separate measured baselines. The reports are under
`.run/verification`. See [browser verification](verification/README.md) for the
interaction suite.

The image preserves the existing runtime interface. Its labels identify the UI source revision, the platform revision and the public contract SHA-256. The release-input builder already accepts the UI OCI archive and its reference. A release candidate must use a reviewed UI revision and the target bundle architecture, then pass certification with the actual platform services before switching the default release source.
