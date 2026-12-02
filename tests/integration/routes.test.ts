import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type AuthSession,
  buildTestApp,
  signIn,
  TEST_METRICS_TOKEN,
  type TestApp,
} from '../helpers/app.js';

const apps: FastifyInstance[] = [];

async function createApp(overrides: NodeJS.ProcessEnv = {}): Promise<TestApp> {
  const testApp = await buildTestApp(overrides);
  apps.push(testApp.app);
  return testApp;
}

function authHeaders(session: AuthSession): Record<string, string> {
  return { cookie: session.cookie, 'x-csrf-token': session.csrfToken };
}

afterEach(async () => {
  await Promise.all(apps.map((app) => app.close()));
  apps.length = 0;
});

describe('echo and header inspection', () => {
  it('echoes requests while redacting sensitive headers and body fields', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    const response = await app.inject({
      method: 'POST',
      url: '/api/echo?foo=bar&password=hidden',
      headers: {
        ...authHeaders(session),
        authorization: 'Bearer super-secret',
        'x-api-key': 'api-key-value',
        'x-custom': 'visible',
      },
      payload: {
        username: 'alice',
        password: 'hunter2',
        nested: { token: 'abc', value: 1 },
      },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.method).toBe('POST');
    expect(body.path).toBe('/api/echo');
    expect(body.query.foo).toBe('bar');
    expect(body.query.password).toBe('[REDACTED]');
    expect(body.headers.authorization).toBe('[REDACTED]');
    expect(body.headers['x-api-key']).toBe('[REDACTED]');
    expect(body.headers['x-custom']).toBe('visible');
    expect(body.headers.cookie).toBe('[REDACTED]');
    expect(body.body).toMatchObject({ present: true, type: 'json' });
    expect(body.body.value.password).toBe('[REDACTED]');
    expect(body.body.value.nested.token).toBe('[REDACTED]');
    expect(body.body.value.nested.value).toBe(1);
    expect(body.client.ip).toBeDefined();
  });

  it('returns headers without a body', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    const response = await app.inject({
      method: 'GET',
      url: '/api/headers',
      headers: { cookie: session.cookie, 'x-custom': 'value' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().headers['x-custom']).toBe('value');
    expect(response.json().body).toBeUndefined();
  });

  it('requires CSRF for mutating echo requests', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    const response = await app.inject({
      method: 'POST',
      url: '/api/echo',
      headers: { cookie: session.cookie },
      payload: { hello: 'world' },
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('delay and status simulation', () => {
  it('delays responses within configured limits', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    const response = await app.inject({
      method: 'GET',
      url: '/api/delay?ms=10',
      headers: { cookie: session.cookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().requestedMs).toBe(10);
    expect(response.json().elapsedMs).toBeGreaterThanOrEqual(8);
  });

  it('rejects invalid delay values', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    for (const query of ['ms=abc', 'ms=-1', 'ms=6000', 'ms=1.5']) {
      const response = await app.inject({
        method: 'GET',
        url: `/api/delay?${query}`,
        headers: { cookie: session.cookie },
      });
      expect(response.statusCode, query).toBe(400);
    }
  });

  it('returns allowlisted status codes and headers', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    const ok = await app.inject({
      method: 'GET',
      url: '/api/status/200?xTest=hello&cacheControl=no-store',
      headers: { cookie: session.cookie },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['x-opsprobe-test']).toBe('hello');
    expect(ok.headers['x-opsprobe-simulated']).toBe('true');
    expect(ok.headers['cache-control']).toBe('no-store');

    const failure = await app.inject({
      method: 'GET',
      url: '/api/status/503',
      headers: { cookie: session.cookie },
    });
    expect(failure.statusCode).toBe(503);
    expect(failure.json().simulated).toBe(true);

    const text = await app.inject({
      method: 'GET',
      url: '/api/status/200?contentType=text/plain',
      headers: { cookie: session.cookie },
    });
    expect(text.headers['content-type']).toContain('text/plain');
  });

  it('rejects unsupported codes and malformed headers', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    const unsupported = await app.inject({
      method: 'GET',
      url: '/api/status/418',
      headers: { cookie: session.cookie },
    });
    expect(unsupported.statusCode).toBe(400);

    const injected = await app.inject({
      method: 'GET',
      url: '/api/status/200?xTest=bad%0Avalue',
      headers: { cookie: session.cookie },
    });
    expect(injected.statusCode).toBe(400);

    const invalidType = await app.inject({
      method: 'GET',
      url: '/api/status/200?contentType=text/html',
      headers: { cookie: session.cookie },
    });
    expect(invalidType.statusCode).toBe(400);
  });

  it('only allows relative redirect locations', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    const redirect = await app.inject({
      method: 'GET',
      url: '/api/status/301?location=%2Fapi%2Fecho',
      headers: { cookie: session.cookie },
    });
    expect(redirect.statusCode).toBe(301);
    expect(redirect.headers.location).toBe('/api/echo');

    for (const location of ['https://evil.example', '//evil.example', '%2F%2Fevil.example']) {
      const response = await app.inject({
        method: 'GET',
        url: `/api/status/302?location=${location}`,
        headers: { cookie: session.cookie },
      });
      expect(response.statusCode, location).toBe(400);
    }
  });
});

describe('application endpoints', () => {
  it('returns health, info, version and diagnostics for authenticated users', async () => {
    const { app } = await createApp();
    const session = await signIn(app);
    const headers = { cookie: session.cookie };

    const health = await app.inject({ method: 'GET', url: '/health', headers });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({
      status: 'ok',
      authMode: 'password',
      metricsEnabled: true,
      insecureHttp: false,
      checks: { configuration: 'ok', readiness: 'ready' },
    });

    const info = await app.inject({ method: 'GET', url: '/api/info', headers });
    expect(info.statusCode).toBe(200);
    expect(info.json()).toMatchObject({
      name: 'OpsProbe',
      environment: 'test',
      insecureHttp: false,
    });
    expect(typeof info.json().instanceId).toBe('string');

    const version = await app.inject({ method: 'GET', url: '/api/version', headers });
    expect(version.statusCode).toBe(200);
    expect(version.json()).toHaveProperty('buildId');

    const diagnostics = await app.inject({ method: 'GET', url: '/api/diagnostics', headers });
    expect(diagnostics.statusCode).toBe(200);
    const body = diagnostics.json();
    expect(body.runtime.nodeVersion).toBe(process.version);
    expect(body.memory.rssBytes).toBeGreaterThan(0);
    expect(body.cpu.count).toBeGreaterThan(0);
    expect(body.container).toHaveProperty('containerized');
    expect(body.proxy).toHaveProperty('ip');
    expect(body.build).toHaveProperty('id');
  });

  it('reports insecure HTTP mode in health and info', async () => {
    const { app } = await createApp({ ALLOW_INSECURE_HTTP: 'true' });
    const session = await signIn(app);
    const headers = { cookie: session.cookie };

    const health = await app.inject({ method: 'GET', url: '/health', headers });
    expect(health.json().insecureHttp).toBe(true);

    const info = await app.inject({ method: 'GET', url: '/api/info', headers });
    expect(info.json().insecureHttp).toBe(true);
  });

  it('returns a structured 404 for authenticated unknown routes', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    const response = await app.inject({
      method: 'GET',
      url: '/api/does-not-exist',
      headers: { cookie: session.cookie },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe('not_found');
  });

  it('serves the SPA shell on /login', async () => {
    const { app } = await createApp();
    const response = await app.inject({ method: 'GET', url: '/login' });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('<title>OpsProbe</title>');
  });
});

describe('metrics', () => {
  it('allows authenticated sessions and valid bearer tokens', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    const withSession = await app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { cookie: session.cookie },
    });
    expect(withSession.statusCode).toBe(200);
    expect(withSession.headers['content-type']).toContain('text/plain');
    expect(withSession.body).toContain('opsprobe_http_requests_total');

    const withToken = await app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: `Bearer ${TEST_METRICS_TOKEN}` },
    });
    expect(withToken.statusCode).toBe(200);

    const invalidToken = await app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: 'Bearer wrong-token' },
    });
    expect(invalidToken.statusCode).toBe(401);
  });

  it('returns 404 when metrics are disabled', async () => {
    const { app } = await createApp({ ENABLE_METRICS: 'false' });
    const session = await signIn(app);

    const response = await app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { cookie: session.cookie },
    });
    expect(response.statusCode).toBe(404);
  });
});
