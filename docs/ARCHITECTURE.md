# Architecture

## Goal

OpsProbe is a stateless, self-hosted diagnostic service. Everything the application needs at runtime is held in process memory or derived from incoming requests. Restarting the process loses sessions and metrics; nothing else is persisted.

## Components

```text
browser (SPA) ──HTTP──> Fastify app
                         │
                         ├── config.ts        validated environment, fail-closed rules
                         ├── app.ts           plugin wiring, hooks, error and 404 handlers
                         ├── routes/          auth, health, info, diagnostics, testing, metrics, static
                         ├── services/        sessions, auth, metrics, diagnostics, HTTP testing rules
                         ├── lib/             crypto, errors, logging, redaction, validation
                         └── types/           Fastify decorations and dependency contracts
```

The frontend is plain HTML and CSS plus TypeScript sources in `web/`, compiled by `tsc` to browser ES modules in `public/assets/`. There is no framework or bundler. `index.html` is served at `/` and `/login`, and assets are served from `/assets/*`. The build pipeline is `web/ (TS) → public/assets/*.js → browser`.

## Request flow

1. Fastify generates a request ID and records a start time.
2. `@fastify/helmet`, cookies and the global rate limiter run first.
3. An `onRequest` hook resolves the session from the signed cookie, enforces authentication for every non-public route, and enforces origin plus CSRF checks on authenticated mutations.
4. The route handler validates input with JSON schemas and explicit allowlists, then returns a JSON response (or Prometheus text for `/metrics`).
5. An `onSend` hook adds the request ID, Permissions-Policy and no-store caching for dynamic responses.
6. An `onResponse` hook records method, route pattern, status class and duration in Prometheus metrics.
7. Errors go through a single handler that maps known conditions to stable JSON error codes without leaking internals.

## State

- **Sessions:** `Map` keyed by SHA-256 of the session ID, created with a 32-byte random token. Idle and absolute expirations are stored per record; a 60-second sweep timer removes stale records.
- **Metrics:** in-memory `prom-client` registry. Counters reset on restart.
- **CSRF:** login tokens are HMAC-derived from `SESSION_SECRET`; session tokens are derived from the session ID. No CSRF token is stored.
- **Readiness:** a boolean decoration flipped during graceful shutdown; `/health/ready` reports 503 while it is set.

## Trust boundaries

- The reverse proxy may set `X-Forwarded-For` and `X-Forwarded-Proto` only when `TRUST_PROXY` says so.
- Redirect locations and header values are allowlisted; absolute URLs and control characters are rejected.
- Response bodies redact fields whose names suggest passwords, tokens, secrets, sessions or cookies.
- Logs redact the same categories plus all authorization and cookie headers.
- Diagnostics expose runtime information but never environment variables or arbitrary files.

## Build and runtime

The Docker build stage uses `node:26-bookworm-slim` because the TypeScript and Biome native binaries require glibc. The final stage uses `node:26-alpine`, contains only production dependencies, compiled JavaScript and static assets, and runs as the `node` user.
