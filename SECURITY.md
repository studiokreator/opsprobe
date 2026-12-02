# Security policy

## Scope

OpsProbe is a diagnostic tool intended for infrastructure owners. It is not a public service. Deploy it behind authentication and a trusted reverse proxy, and expose only the paths you intend to expose.

## Supported versions

Security fixes are provided for the latest released version. Upgrade to the newest image or tag before reporting an issue against an older version.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private vulnerability reporting for this repository, or contact Kreator directly at [contact@studiokreator.com](mailto:contact@studiokreator.com). Include:

- affected version or image digest,
- deployment topology and relevant configuration (never include secrets),
- reproduction steps and observed impact,
- suggested mitigation, if any.

You should receive an acknowledgement within a few days. Please allow time for a fix and coordinated disclosure before publishing details.

## Security design

- **Fail-closed configuration.** Production startup aborts without `APP_PASSWORD`, `SESSION_SECRET` and, when metrics are enabled, `METRICS_TOKEN`. Secrets must be different and meet minimum lengths.
- **Authentication by default.** Only `/health/live`, `/health/ready`, the SPA shell and static assets are reachable without a session. `/metrics` requires a session or a bearer token.
- **Session handling.** Opaque random session IDs, HMAC-signed cookies, `HttpOnly`, `SameSite=Lax`, `Secure` and the `__Host-` prefix in production. The HTTPS-only hardening (including HSTS and CSP `upgrade-insecure-requests`) is disabled only when `ALLOW_INSECURE_HTTP=true` is set explicitly for plain-HTTP internal deployments. Store keys are SHA-256 hashes; comparisons are constant-time. Sessions expire after 30 minutes idle or 12 hours absolute and are held only in memory.
- **CSRF.** Login uses a signed double-submit cookie; authenticated mutations require a session-derived HMAC token plus an `Origin`/`Sec-Fetch-Site` check.
- **Headers and transport.** Helmet-provided CSP, HSTS in production, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, COOP/CORP, Permissions-Policy and no `X-Powered-By`.
- **Input limits.** 32 KiB body limit (4 KiB for login), strict JSON schemas, request timeouts, allowlisted simulated status codes, content types and cache directives, and relative-only redirect locations.
- **Rate limiting.** Global limit of 300 requests per minute per client; login is limited to 5 attempts per 5 minutes; metrics and delay routes have tighter limits.
- **Redaction.** Authorization, cookie, token, key, secret and session-related headers and body fields are redacted in responses and logs.
- **Minimal attack surface.** No outbound HTTP requests, no shell commands, no arbitrary file reads, no dynamic code evaluation and no persistent storage.

## Operator checklist

- Use HTTPS at the reverse proxy and forward `Host` and `X-Forwarded-Proto` correctly.
- Set `TRUST_PROXY` to a hop count or a list of trusted proxy CIDRs, never `true` on a public edge.
- Keep secrets out of images, Compose files and logs; inject them from a secret manager or a protected `.env`.
- Run the container as the provided unprivileged user with a read-only root filesystem.
- Do not expose `/metrics` publicly. Scrape it from an internal network with `METRICS_TOKEN`.
- Remember that sessions do not survive restarts and are not shared between replicas.
