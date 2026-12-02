import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildTestApp,
  getSetCookie,
  signIn,
  TEST_METRICS_TOKEN,
  TEST_PASSWORD,
  type TestApp,
} from '../helpers/app.js';

const apps: FastifyInstance[] = [];

async function createApp(overrides: NodeJS.ProcessEnv = {}): Promise<TestApp> {
  const testApp = await buildTestApp(overrides);
  apps.push(testApp.app);
  return testApp;
}

afterEach(async () => {
  await Promise.all(apps.map((app) => app.close()));
  apps.length = 0;
});

describe('security headers', () => {
  it('sets a strict baseline on public and authenticated responses', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    for (const response of [
      await app.inject({ method: 'GET', url: '/login' }),
      await app.inject({ method: 'GET', url: '/api/info', headers: { cookie: session.cookie } }),
    ]) {
      const headers = response.headers;
      expect(headers['content-security-policy']).toContain("default-src 'self'");
      expect(headers['content-security-policy']).toContain("script-src 'self'");
      expect(headers['content-security-policy']).toContain("object-src 'none'");
      expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(headers['x-frame-options']).toBe('DENY');
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['referrer-policy']).toBe('no-referrer');
      expect(headers['cross-origin-opener-policy']).toBe('same-origin');
      expect(headers['cross-origin-resource-policy']).toBe('same-origin');
      expect(headers['permissions-policy']).toContain('camera=()');
      expect(headers['x-powered-by']).toBeUndefined();
      expect(headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
      expect(headers['cache-control']).toBe('no-store');
    }
  });

  it('disables HTTPS-only hardening when ALLOW_INSECURE_HTTP=true', async () => {
    const { app } = await createApp({ APP_ENV: 'production', ALLOW_INSECURE_HTTP: 'true' });

    const response = await app.inject({ method: 'GET', url: '/login' });
    expect(response.headers['strict-transport-security']).toBeUndefined();
    expect(response.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');

    const csrf = await app.inject({ method: 'GET', url: '/api/auth/csrf' });
    const csrfCookie = getSetCookie(csrf.headers['set-cookie'], 'opsprobe_login_csrf');
    expect(csrfCookie).toBeDefined();

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: {
        cookie: `opsprobe_login_csrf=${csrfCookie}`,
        'x-csrf-token': csrf.json().csrfToken,
      },
      payload: { password: TEST_PASSWORD },
    });
    expect(login.statusCode).toBe(200);

    const setCookie = login.headers['set-cookie'];
    const entries = Array.isArray(setCookie) ? setCookie : [setCookie ?? ''];
    const sessionCookie = entries.find((entry) => entry.startsWith('opsprobe_session='));
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie).not.toContain('Secure');
  });

  it('enables HSTS and upgrade-insecure-requests in production only', async () => {
    const production = await createApp({ APP_ENV: 'production' });
    const productionResponse = await production.app.inject({ method: 'GET', url: '/login' });
    expect(productionResponse.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(productionResponse.headers['content-security-policy']).toContain(
      'upgrade-insecure-requests',
    );

    const test = await createApp();
    const testResponse = await test.app.inject({ method: 'GET', url: '/login' });
    expect(testResponse.headers['strict-transport-security']).toBeUndefined();
    expect(testResponse.headers['content-security-policy']).not.toContain(
      'upgrade-insecure-requests',
    );
  });
});

describe('session cookies', () => {
  it('uses hardened cookie attributes in production', async () => {
    const { app } = await createApp({ APP_ENV: 'production' });
    const csrf = await app.inject({ method: 'GET', url: '/api/auth/csrf' });
    const csrfCookie = getSetCookie(csrf.headers['set-cookie'], '__Host-opsprobe_login_csrf');
    expect(csrfCookie).toBeDefined();

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: {
        cookie: `__Host-opsprobe_login_csrf=${csrfCookie}`,
        'x-csrf-token': csrf.json().csrfToken,
      },
      payload: { password: TEST_PASSWORD },
    });
    expect(login.statusCode).toBe(200);

    const setCookie = login.headers['set-cookie'];
    const entries = Array.isArray(setCookie) ? setCookie : [setCookie ?? ''];
    const sessionCookie = entries.find((entry) => entry.startsWith('__Host-opsprobe_session='));
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie).toContain('Path=/');
    expect(sessionCookie).toContain('HttpOnly');
    expect(sessionCookie).toContain('Secure');
    expect(sessionCookie).toContain('SameSite=Lax');
    expect(sessionCookie).not.toContain('Domain=');
  });

  it('rejects tampered session cookies', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    const tampered = await app.inject({
      method: 'GET',
      url: '/api/info',
      headers: { cookie: `${session.cookie}x` },
    });
    expect(tampered.statusCode).toBe(401);
  });

  it('rotates the session id on every login', async () => {
    const { app } = await createApp();
    const first = await signIn(app);
    const second = await signIn(app);
    expect(first.cookie).not.toBe(second.cookie);
  });
});

describe('CSRF and origin checks', () => {
  it('rejects login with a mismatched double-submit token', async () => {
    const { app } = await createApp();
    const csrf = await app.inject({ method: 'GET', url: '/api/auth/csrf' });
    const loginCsrf = getSetCookie(csrf.headers['set-cookie'], 'opsprobe_login_csrf');

    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: {
        cookie: `opsprobe_login_csrf=${loginCsrf}`,
        'x-csrf-token': 'mismatched-token',
      },
      payload: { password: TEST_PASSWORD },
    });
    expect(response.statusCode).toBe(403);
  });

  it('rejects cross-origin login attempts', async () => {
    const { app } = await createApp();
    const csrf = await app.inject({ method: 'GET', url: '/api/auth/csrf' });
    const loginCsrf = getSetCookie(csrf.headers['set-cookie'], 'opsprobe_login_csrf');
    const baseHeaders = {
      cookie: `opsprobe_login_csrf=${loginCsrf}`,
      'x-csrf-token': csrf.json().csrfToken,
    };

    const foreignOrigin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { ...baseHeaders, origin: 'https://evil.example' },
      payload: { password: TEST_PASSWORD },
    });
    expect(foreignOrigin.statusCode).toBe(403);

    const crossSite = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { ...baseHeaders, 'sec-fetch-site': 'cross-site' },
      payload: { password: TEST_PASSWORD },
    });
    expect(crossSite.statusCode).toBe(403);
  });

  it('requires the session CSRF token for authenticated mutations', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    const missing = await app.inject({
      method: 'POST',
      url: '/api/echo',
      headers: { cookie: session.cookie },
      payload: { hello: 'world' },
    });
    expect(missing.statusCode).toBe(403);

    const wrong = await app.inject({
      method: 'POST',
      url: '/api/echo',
      headers: { cookie: session.cookie, 'x-csrf-token': 'wrong' },
      payload: { hello: 'world' },
    });
    expect(wrong.statusCode).toBe(403);

    const valid = await app.inject({
      method: 'POST',
      url: '/api/echo',
      headers: { cookie: session.cookie, 'x-csrf-token': session.csrfToken },
      payload: { hello: 'world' },
    });
    expect(valid.statusCode).toBe(200);
  });
});

describe('input handling', () => {
  it('rejects oversized request bodies', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    const response = await app.inject({
      method: 'POST',
      url: '/api/echo',
      headers: { cookie: session.cookie, 'x-csrf-token': session.csrfToken },
      payload: { value: 'a'.repeat(40_000) },
    });
    expect(response.statusCode).toBe(413);
    expect(response.json().error.code).toBe('payload_too_large');
  });

  it('rejects unsupported content types and malformed JSON', async () => {
    const { app } = await createApp();
    const session = await signIn(app);
    const headers = { cookie: session.cookie, 'x-csrf-token': session.csrfToken };

    const wrongType = await app.inject({
      method: 'POST',
      url: '/api/echo',
      headers: { ...headers, 'content-type': 'application/xml' },
      payload: '<value />',
    });
    expect(wrongType.statusCode).toBe(415);

    const malformed = await app.inject({
      method: 'POST',
      url: '/api/echo',
      headers: { ...headers, 'content-type': 'application/json' },
      payload: '{not json',
    });
    expect(malformed.statusCode).toBe(400);
  });

  it('does not allow open redirects through the status simulator', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    for (const location of [
      'https://evil.example',
      '//evil.example',
      'http://localhost/api/echo',
      '%2F%2Fevil.example',
    ]) {
      const response = await app.inject({
        method: 'GET',
        url: `/api/status/302?location=${location}`,
        headers: { cookie: session.cookie },
      });
      expect(response.statusCode, location).toBe(400);
    }
  });
});

describe('metrics hardening', () => {
  it('rejects an invalid bearer token even when a valid session exists', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    const response = await app.inject({
      method: 'GET',
      url: '/metrics',
      headers: {
        cookie: session.cookie,
        authorization: `Bearer ${TEST_METRICS_TOKEN}-wrong`,
      },
    });
    expect(response.statusCode).toBe(401);
  });
});

describe('readiness', () => {
  it('reports not ready during shutdown while liveness stays green', async () => {
    const { app } = await createApp();
    app.readiness.shuttingDown = true;

    const ready = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(ready.statusCode).toBe(503);
    expect(ready.json()).toEqual({ status: 'not_ready' });

    const live = await app.inject({ method: 'GET', url: '/health/live' });
    expect(live.statusCode).toBe(200);
  });
});
