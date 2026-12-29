SHELL := /bin/bash

CONTAINER_RUNTIME ?= podman
UI_IMAGE ?= localhost/appliance-ui:dev
VERSION ?= dev
COMMIT ?= $(shell git rev-parse HEAD)$(if $(shell git status --porcelain),-dirty)
BUILD_TIME ?= $(shell date -u +%Y-%m-%dT%H:%M:%SZ)
BASE_PLATFORM := $(shell cat openapi/PLATFORM_REVISION)
BUILDPLATFORM ?= $(shell $(CONTAINER_RUNTIME) info --format 'linux/{{.Host.Arch}}')
UI_BASE_ARGS = $(foreach base,UI_NODE_IMAGE UI_GO_IMAGE UI_RUNTIME_IMAGE UI_WEB_DEPS_IMAGE,$(if $(strip $($(base))),--build-arg "$(base)=$($(base))"))
USE_PREBAKED_NPM ?= 0
RUNTIME_PREBAKED ?= 0
UI_BUILD_TLS_VERIFY ?= true
GO_MODULE := appliance-code/services/controlplane-ui
LDFLAGS := -X $(GO_MODULE)/internal/version.Version=$(VERSION) -X $(GO_MODULE)/internal/version.Commit=$(COMMIT) -X $(GO_MODULE)/internal/version.BuildTime=$(BUILD_TIME)

.PHONY: install build verify verify-browser image export-image
install:
	npm ci

build: install
	npm run build
	GOWORK=off go build -mod=vendor -ldflags '$(LDFLAGS)' -o bin/appliance-ui ./cmd/appliance-ui

verify: build
	npm run openapi:check
	node --test scripts/*.node-test.mjs
	bash scripts/test-controlplane-ui-build-context.sh
	GOWORK=off go vet -mod=vendor ./...
	@files="$$(gofmt -l cmd internal)" && { test -z "$$files" || { printf 'Unformatted Go files:\n%s\n' "$$files" >&2; exit 1; }; }
	bash scripts/verify-coverage.sh

verify-browser: install
	npm --prefix verification/browser ci
	npm --prefix verification/browser exec -- playwright install chromium
	npm run test:browser

image:
	@case "$(TARGET_ARCH)" in amd64|arm64) ;; *) echo 'Set TARGET_ARCH=amd64 or arm64.' >&2; exit 2;; esac
	$(CONTAINER_RUNTIME) build --tls-verify="$(UI_BUILD_TLS_VERIFY)" --arch "$(TARGET_ARCH)" --build-arg BUILDPLATFORM="$(BUILDPLATFORM)" \
		--build-arg TARGETARCH="$(TARGET_ARCH)" --build-arg VERSION="$(VERSION)" \
		--build-arg COMMIT="$(COMMIT)" --build-arg BUILD_TIME="$(BUILD_TIME)" \
		$(UI_BASE_ARGS) --build-arg USE_PREBAKED_NPM="$(USE_PREBAKED_NPM)" \
		--build-arg RUNTIME_PREBAKED="$(RUNTIME_PREBAKED)" \
		--label org.opencontainers.image.revision="$(COMMIT)" \
		--label com.zonited.platform.revision="$(BASE_PLATFORM)" \
		--label "com.zonited.platform.contract-sha256=$$(shasum -a 256 public/api-contract-v1.json | cut -d ' ' -f1)" \
		-t "$(UI_IMAGE)" .

export-image:
	@test -n "$(OUT_FILE)" || { echo 'Set OUT_FILE to the OCI archive destination.' >&2; exit 2; }
	$(CONTAINER_RUNTIME) save --format oci-archive -o "$(OUT_FILE)" "$(UI_IMAGE)"
