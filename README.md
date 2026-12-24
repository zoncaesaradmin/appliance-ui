# Appliance UI

This repository builds the internal Zon Appliance UI and its HTTP server. It owns the appliance console, operator workspace, customer and provider workspaces, and shared navigation. Approved mini-apps continue to ship their own screens and backends in their own images.

## Platform dependency

`openapi/PLATFORM_REVISION` identifies the `appliance-code` revision used for the initial copy and the generated contract snapshot. The generated YAML in `openapi/` drives TypeScript generation. The matching public JSON and categorized documentation are in `public/`. To update the dependency, import the generated contract artifacts from a reviewed platform revision, update the revision file and run `npm run openapi:types` followed by `make verify`.

Platform service source is unnecessary for building and testing this checkout. Use the matching Platform API Simulator image to test the UI against synthetic services. Run the simulator workspace with this UI image and a Water Can image to exercise the real launcher, shared screens and app handoffs. Browser test assets under `verification/browser/fixtures/` were copied from the same platform revision for local verification.

## Build and verification

Use Go 1.26, Node 22 with npm, and Podman for OCI images.

```sh
make verify
npm --prefix verification/browser ci
npm --prefix verification/browser exec -- playwright install chromium
make verify-browser

make image TARGET_ARCH=arm64 UI_IMAGE=localhost/appliance-ui:dev
make export-image UI_IMAGE=localhost/appliance-ui:dev OUT_FILE=/tmp/appliance-ui.oci.tar
```

The image preserves the existing runtime interface. Its labels identify the UI source revision, the platform revision and the public contract SHA-256. The release-input builder already accepts the UI OCI archive and its reference. A release candidate must use a reviewed UI revision and the target bundle architecture, then pass certification with the actual platform services before switching the default release source.
