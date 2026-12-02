# Deployment

## Compose deployment

```bash
cp .env.example .env
# Set APP_PASSWORD, SESSION_SECRET and METRICS_TOKEN
docker compose up -d --build
```

The Compose file does not publish ports. Create a Docker network and place both OpsProbe and your reverse proxy on it, or add a `ports` mapping for a private test environment only.

The container runs as the unprivileged `node` user, with `read_only: true`, `cap_drop: ALL`, `no-new-privileges` and a small `tmpfs` for `/tmp`. A healthcheck probes `/health/live` from inside the container.

## Build metadata

The image can carry build metadata - `APP_VERSION`, `BUILD_ID`, `GIT_COMMIT` and `BUILD_TIMESTAMP` - exposed at `GET /api/version` and in the Application info view. These values are baked into the image at build time; they are not runtime secrets. `APP_VERSION` is a SemVer version without the `v` prefix; the release workflow derives it from `package.json` and refuses a git tag that does not match.

`build.sh` computes them from the source tree:

- `APP_VERSION` from `package.json` (no Node.js required at build time),
- `GIT_COMMIT` from local `.git` metadata (no `git` binary required),
- `BUILD_ID` defaults to `GIT_COMMIT`,
- `BUILD_TIMESTAMP` as a fresh ISO 8601 UTC timestamp.

```bash
./build.sh
```

The script runs `docker compose build --build-arg ...` for each value. The Dockerfile declares these as global `ARG`s and redeclares them in the final stage so they survive the multi-stage build.

Building directly without the script requires passing the arguments explicitly:

```bash
docker compose build \
  --build-arg APP_VERSION=1.1.1 \
  --build-arg BUILD_ID=<sha> \
  --build-arg GIT_COMMIT=<sha> \
  --build-arg BUILD_TIMESTAMP=$(date -u +%Y-%m-%dT%H:%M:%SZ)
```

`BUILD_TIMESTAMP` must be an ISO 8601 timestamp or the literal `unknown`; other formats fail startup validation. Setting `APP_VERSION`, `BUILD_ID`, `GIT_COMMIT` or `BUILD_TIMESTAMP` in `.env` or an `env_file` overrides the values baked into the image at runtime; the example environment leaves them unset for that reason.

## Releasing

The version is duplicated across `package.json`, `package-lock.json`, `Dockerfile`, `src/config.ts` and this document. `npm run version:check` verifies that all references match; CI runs it on every push and pull request. If you edit `package.json` by hand, run `npm run version:sync` to propagate the version.

To cut a release:

1. Bump the version: `npm run bump:minor` (or `bump:patch`, `bump:major`). This updates `package.json` and `package-lock.json` through `npm version` and synchronizes the other references. It never commits or tags.
2. Update `CHANGELOG.md`: replace `## [Unreleased]` with `## [<version>] - <YYYY-MM-DD>` and add a new empty `## [Unreleased]` section.
3. Review the diff and commit with `chore(release): <version>`.
4. Tag and push: `git tag v<version> && git push origin v<version>`. The tag must be exactly `v<version>` from `package.json`; the release workflow rejects a mismatch.
5. The pushed tag publishes the multi-architecture image to GHCR through `.github/workflows/release.yml`.

If you forget the steps, run `npm run release:help`.

## Reverse proxy

Terminate TLS at the proxy and pass the original host and protocol. Example Caddy route:

```caddyfile
opsprobe.example.com {
  reverse_proxy opsprobe:3000
}
```

Example Nginx location:

```nginx
location / {
  proxy_pass http://opsprobe:3000;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
}
```

Set `TRUST_PROXY` to the number of trusted hops or a comma-separated list of proxy IPs/CIDRs. Do not use `TRUST_PROXY=true` on an edge service: it trusts client-supplied forwarding headers.

Production cookies are `Secure`, `HttpOnly`, `SameSite=Lax` and use the `__Host-` prefix, so HTTPS is required for browser sessions.

## Plain HTTP / internal deployments

OpsProbe never terminates TLS itself; TLS is always provided by a proxy or ingress. If the browser-facing endpoint has no HTTPS at all - for example a service exposed only inside a Kubernetes cluster, a private network or a service mesh without TLS termination - set:

```dotenv
ALLOW_INSECURE_HTTP=true
```

This disables `Secure` cookies, the `__Host-` cookie prefix, HSTS and the CSP `upgrade-insecure-requests` directive. Without it, login over `http://` fails because browsers reject `Secure` and `__Host-` cookies on insecure origins.

The flag defaults to `false` and should stay off whenever HTTPS is available: with it enabled, the password and session cookie travel in plaintext and can be read by anyone on the network path. Use it only on a trusted network, and prefer a service mesh or mTLS sidecar for anything wider.

Notes:

- Keep `TRUST_PROXY` configured when a proxy forwards requests; the flag only changes browser-facing hardening.
- Browsers that already received an HSTS policy for the host keep forcing HTTPS until its `max-age` expires, even after the flag is enabled. Use a host that was never served with HSTS, or wait for the policy to expire.
- `GET /health` and `GET /api/info` report `insecureHttp: true` so operators can detect the setting.

## Secrets

Provide secrets through your orchestrator's secret mechanism or a protected `.env` file. Never bake them into an image or commit them.

- `APP_PASSWORD`: at least 12 characters, different from the other secrets.
- `SESSION_SECRET`: at least 32 characters.
- `METRICS_TOKEN`: at least 32 characters, required when `ENABLE_METRICS=true` in production.

## Metrics scraping

Scrape from an internal network only:

```yaml
scrape_configs:
  - job_name: opsprobe
    metrics_path: /metrics
    authorization:
      credentials_file: /run/secrets/opsprobe_metrics_token
    static_configs:
      - targets: ["opsprobe:3000"]
```

An authenticated browser session can also read `/metrics`, which is how the Monitoring view works.

## Health checks and shutdown

- `GET /health/live`: 200 while the process is running. Safe for container liveness probes.
- `GET /health/ready`: 200 normally, 503 once graceful shutdown starts. Safe for readiness probes and load-balancer draining.
- `GET /health`: authenticated detailed status.

On `SIGTERM` or `SIGINT`, the app marks itself not ready, stops accepting new traffic, closes connections and exits. The hard shutdown timeout is 10 seconds.

## Scaling

Sessions and metrics are process-local. If you run multiple replicas, use sticky sessions or accept reauthentication after a restart, and scrape each replica separately. There is no shared state to configure.

## Upgrading

Pull the new image, recreate the container and verify `/health/ready`. No migrations or volume backups are needed because there is no persistent data.
