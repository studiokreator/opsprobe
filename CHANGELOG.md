# Changelog

All notable changes to this project are documented here. The format follows Keep a Changelog and the project uses Semantic Versioning.

## [Unreleased]

## [1.1.1] - 2026-12-02

### Changed

- `APP_VERSION` is consistently SemVer without a `v` prefix. The release workflow derives it from `package.json`, rejects mismatched git tags, and also tags images with `x.y.z` and `x.y`.
- `.env.example` no longer sets build metadata, so an `env_file` cannot override the values baked into the image.
- README documents the public GHCR image, including anonymous pulls, tag pinning and the difference from a source build.

### Fixed

- Runtime image upgrades Alpine packages at build time (`apk upgrade`) so base-image vulnerabilities are patched without waiting for a rebuilt `node:26-alpine` tag.

## [1.1.0] - 2026-12-02

### Added

- `ALLOW_INSECURE_HTTP` option for plain-HTTP internal deployments. It disables Secure cookies, the `__Host-` cookie prefix, HSTS and the CSP `upgrade-insecure-requests` directive, and defaults to `false`.
- `insecureHttp` field in `GET /health` and `GET /api/info`.
- Version tooling: `version:check` and `version:sync` keep every version reference aligned, `bump:patch|minor|major` prepare a release without committing or tagging, and `release:help` prints the release checklist. CI enforces version consistency.

## [1.0.0] - 2026-11-27

### Added

- Fastify 5 TypeScript backend with strict configuration validation and fail-closed production startup.
- Shared-password authentication, signed session cookies, in-memory session store, idle and absolute expiry, login and session CSRF protection.
- SPA shell with six views: dashboard, HTTP testing, diagnostics, monitoring, application info and login. Responsive layout, accessible controls and light/dark themes.
- Inbound-only HTTP testing endpoints: echo, header inspection, delay and allowlisted status simulation with redaction and relative-only redirects.
- Runtime, memory, CPU, container and reverse-proxy diagnostics endpoints.
- Prometheus metrics protected by session or bearer token, with request, error and duration metrics plus default process metrics.
- Security headers, rate limits, request timeouts, body limits and structured Pino logging with redaction.
- Multi-stage Docker image, non-root runtime, healthcheck and Compose file without published ports.
- GitHub Actions CI and multi-architecture GHCR release workflows.
- Unit, integration and security test suites, smoke script and project documentation.
