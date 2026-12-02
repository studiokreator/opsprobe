# <img src="public/favicon.svg" alt="" width="32" align="top" /> OpsProbe

[![CI](https://github.com/studiokreator/opsprobe/actions/workflows/ci.yml/badge.svg)](https://github.com/studiokreator/opsprobe/actions/workflows/ci.yml)
[![Latest tag](https://img.shields.io/github/v/tag/studiokreator/opsprobe?sort=semver)](https://github.com/studiokreator/opsprobe/tags)
[![License](https://img.shields.io/github/license/studiokreator/opsprobe)](LICENSE)
[![GHCR](https://img.shields.io/badge/ghcr.io-opsprobe-2496ED?logo=github&logoColor=white)](https://github.com/studiokreator/opsprobe/pkgs/container/opsprobe)

OpsProbe is a lightweight, self-hosted tool for testing and diagnosing inbound HTTP infrastructure. It answers questions such as: what headers did my proxy forward, how does my load balancer handle a delayed response, is my container healthy, and what does the runtime look like right now?

It is deliberately **stateless**: no database, no filesystem application data, no Redis, no persistent volumes. All state is process-local and disappears on restart.

## Features

- Shared-password authentication, enabled by default, with short-lived in-memory sessions.
- Six browser views: dashboard, HTTP testing, diagnostics, monitoring, application info and login.
- HTTP testing against **this instance only**: echo, header inspection, delay and status-code simulation.
- Runtime, memory, CPU, container and reverse-proxy diagnostics.
- Prometheus metrics protected by a session or a dedicated bearer token.
- Strict security headers, CSRF protection, rate limits, request timeouts and input validation.
- Multi-stage Docker image running as an unprivileged user with a read-only-friendly filesystem.
- CI with formatting, linting, typechecking, tests, build, Docker build and vulnerability scanning.
- Public multi-architecture GHCR image published on version tags.
- Full TypeScript coverage: backend, tests and browser frontend; the frontend compiles from `web/` to plain ES modules without a framework or bundler.

## UI preview

The screenshots below show a local demo instance. Click a thumbnail to open the full-size image.

<table>
  <tr>
    <td><a href="docs/screenshots/dashboard.webp"><img src="docs/screenshots/dashboard-thumb.webp" alt="OpsProbe dashboard" width="260"></a><br><em>Dashboard</em></td>
    <td><a href="docs/screenshots/http-testing.webp"><img src="docs/screenshots/http-testing-thumb.webp" alt="OpsProbe HTTP testing" width="260"></a><br><em>HTTP testing</em></td>
    <td><a href="docs/screenshots/diagnostics.webp"><img src="docs/screenshots/diagnostics-thumb.webp" alt="OpsProbe diagnostics" width="260"></a><br><em>Diagnostics</em></td>
  </tr>
</table>

## What OpsProbe does not do

- It does not fetch arbitrary URLs or act as a proxy.
- It does not run operating-system commands.
- It does not read arbitrary files.
- It does not evaluate user-supplied code.
- It does not probe other hosts. All HTTP testing is inbound: your client calls OpsProbe, and OpsProbe reports what it received.

## Quick start

### Requirements

- Node.js 24 or 26 (see `.nvmrc`), or Docker with Compose.
- A strong shared password and session secret for any non-development deployment.

### Local development

```bash
npm ci
cp .env.example .env
# Fill in APP_PASSWORD and SESSION_SECRET in .env
npm run dev
```

Open <http://localhost:3000>. Development defaults are fail-closed for password mode, so you must provide `APP_PASSWORD` and `SESSION_SECRET` even locally. To run without authentication for local experimentation only, set `APP_ENV=development` and `AUTH_MODE=disabled`.

### Published image

Multi-architecture images for `linux/amd64` and `linux/arm64` are published to the public GitHub Container Registry on every version tag:

```bash
docker pull ghcr.io/studiokreator/opsprobe:latest
docker run --rm -p 127.0.0.1:3000:3000 \
  -e APP_PASSWORD=<password> \
  -e SESSION_SECRET=<secret> \
  -e METRICS_TOKEN=<token> \
  ghcr.io/studiokreator/opsprobe:latest
```

The package is public, so pulling needs no registry login. Tags follow SemVer: `X.Y.Z` for each release, `X.Y` for the latest patch of a minor line, and the matching `vX.Y.Z` git tag. Pin one of those instead of `latest` for reproducible deployments. Published images are production builds and report the release version and commit from `GET /api/version`. The development-only `APP_ENV=development` and `AUTH_MODE=disabled` paths do not work there because dev dependencies are pruned.

To build from source instead, use Docker Compose below.

### Docker Compose

```bash
cp .env.example .env
# Fill in the secrets in .env
docker compose up -d --build
```

The Compose file intentionally publishes **no host ports**. Put OpsProbe behind a reverse proxy on the `opsprobe` network, or add your own port mapping for local testing. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

To bake the git commit and build time into the image, run [`./build.sh`](build.sh) instead of a plain `docker compose build`; see [Build metadata](docs/DEPLOYMENT.md#build-metadata).

## Authentication

- `AUTH_MODE=password` (default) uses one shared password with a 12-character minimum.
- Sessions are opaque random IDs stored only in the process memory; the cookie is HMAC-signed.
- Idle timeout: 30 minutes. Absolute timeout: 12 hours.
- Login uses a signed double-submit CSRF cookie. State-changing authenticated requests use a session-derived CSRF token plus an origin check.
- `AUTH_MODE=disabled` is accepted **only** when `APP_ENV=development`.
- In production, startup fails if `APP_PASSWORD` or `SESSION_SECRET` is missing or too weak.

Sessions are instance-local and ephemeral. With more than one replica, clients must stay on the same instance (sticky sessions) or reauthenticate after a restart.

## Configuration

All configuration comes from environment variables. See [.env.example](.env.example) for the full annotated list.

| Variable                                      | Default                         | Purpose                                                                 |
| --------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------- |
| `APP_ENV`                                     | `production`                    | `production`, `development` or `test`. Controls fail-closed rules.      |
| `HOST` / `PORT`                               | `0.0.0.0` / `3000`              | Listen address.                                                         |
| `AUTH_MODE`                                   | `password`                      | `password` or development-only `disabled`.                              |
| `APP_PASSWORD`                                | -                               | Shared password, minimum 12 characters. Required in password mode.      |
| `SESSION_SECRET`                              | -                               | Cookie HMAC secret, minimum 32 characters. Required in password mode.   |
| `SESSION_IDLE_TIMEOUT_MINUTES`                | `30`                            | Idle session expiry.                                                    |
| `SESSION_ABSOLUTE_TIMEOUT_HOURS`              | `12`                            | Hard session lifetime.                                                  |
| `ENABLE_METRICS`                              | `true`                          | Enables `/metrics`.                                                     |
| `METRICS_TOKEN`                               | -                               | Required in production when metrics are enabled; minimum 32 characters. |
| `TRUST_PROXY`                                 | `false`                         | Hop count, trusted IP/CIDR list, `true`, or `false`.                    |
| `ALLOW_INSECURE_HTTP`                         | `false`                         | Disable HTTPS-only hardening for plain-HTTP internal deployments.       |
| `REQUEST_TIMEOUT_MS`                          | `15000`                         | Maximum time for a complete request.                                    |
| `MAX_DELAY_MS`                                | `5000`                          | Hard cap for `/api/delay?ms=`, never above 10000.                       |
| `LOG_LEVEL`                                   | `info`                          | Pino log level. Secrets and auth headers are redacted.                  |
| `BUILD_ID` / `GIT_COMMIT` / `BUILD_TIMESTAMP` | `local` / `unknown` / `unknown` | Build-time metadata baked into the image; shown in the UI and metrics.  |
| `INSTANCE_ID`                                 | random UUID                     | Per-process instance identifier.                                        |

Generate secrets with:

```bash
openssl rand -base64 36   # APP_PASSWORD
openssl rand -hex 32      # SESSION_SECRET and METRICS_TOKEN
```

## HTTP endpoints

Public (no authentication):

- `GET /health/live` - process liveness.
- `GET /health/ready` - readiness; returns 503 during graceful shutdown.
- `GET /` and `/login` - the single-page application shell.
- `GET /assets/*` - static frontend assets.

Authenticated:

- `GET /health` - detailed health and configuration summary.
- `GET /api/session` - current authentication state and CSRF token.
- `GET /api/info`, `GET /api/version` - application and build metadata.
- `GET /api/diagnostics` - runtime, memory, CPU, container and proxy details.
- `GET|POST|PUT|PATCH|DELETE|OPTIONS /api/echo` - echo the request, with sensitive values redacted.
- `GET|POST|PUT|PATCH|DELETE|OPTIONS /api/headers` - inspect received headers, redacted.
- `GET /api/delay?ms=...` - delayed response, capped by `MAX_DELAY_MS`.
- `GET /api/status/:code` - allowlisted status simulation (200, 201, 301, 302, 400, 401, 403, 404, 429, 500, 502, 503).
- `GET|POST /api/auth/csrf`, `POST /api/auth/login`, `POST /api/auth/logout` - session lifecycle.
- `GET /metrics` - Prometheus exposition; accepts a valid session or `Authorization: Bearer <METRICS_TOKEN>`.

`/metrics` is never public. In production, enabling metrics without `METRICS_TOKEN` fails startup.

## Development

```bash
npm run dev            # backend watch mode via tsx
npm run dev:web        # frontend TypeScript watch mode
npm run format:check   # Biome formatting
npm run lint           # Biome linting
npm run typecheck      # strict TypeScript: backend, tests and web
npm run test           # builds web assets first, then runs all tests
npm run build          # backend -> dist/, frontend -> public/assets/
npm run smoke          # smoke-test a running instance (SMOKE_URL, optional APP_PASSWORD)
npm run release:help   # print the release checklist
```

Toolchain: TypeScript 7 with strict settings, Biome 2 for formatting and linting, Vitest 5 for tests, Vite 8 for test tooling, Pino for structured logs. No ESLint, Prettier or frontend bundler.

Frontend sources live in `web/` and compile to `public/assets/*.js`. Generated JavaScript is not committed; `npm test` builds it automatically through `pretest`, or run `npm run build:web` directly.

### Conventions

- Repository content is in English.
- Keep TypeScript strict; do not weaken `tsconfig.json`, `tsconfig.test.json` or `tsconfig.web.json` to silence errors.
- Use existing helpers and avoid speculative abstractions.
- Do not add persistent storage, outbound probing, OS command execution or dynamic code evaluation.
- Explain only non-obvious logic in comments.
- Keep frontend code dependency-free: plain HTML, CSS and TypeScript compiled to ES modules.
- Run the checks above before pushing changes. If you change server behaviour, add or update tests under `tests/`. If you change configuration, update `.env.example` and the configuration table above.

### Commits

Use Conventional Commits, for example:

```text
feat(api): add relative redirect validation
fix(auth): reject expired sessions on mutation
docs(readme): clarify proxy configuration
```

### Security issues

Do not file public issues for vulnerabilities. Follow [SECURITY.md](SECURITY.md).

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Deployment](docs/DEPLOYMENT.md)
- [Security policy](SECURITY.md)
- [Changelog](CHANGELOG.md)

## Maintained by

OpsProbe is developed and maintained by [Kreator](https://studiokreator.com/)
([@studiokreator](https://github.com/studiokreator) on GitHub).
For deployment, hardening or custom infrastructure diagnostics, contact
[contact@studiokreator.com](mailto:contact@studiokreator.com).

## License

MIT. See [LICENSE](LICENSE).
