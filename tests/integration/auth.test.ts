import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildTestApp, getSetCookie, signIn, TEST_PASSWORD, type TestApp } from '../helpers/app.js';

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

describe('public routes', () => {
  it('exposes only minimal liveness and readiness probes without authentication', async () => {
    const { app } = await createApp();

    const live = await app.inject({ method: 'GET', url: '/health/live' });
    expect(live.statusCode).toBe(200);
    expect(live.json()).toEqual({ status: 'ok' });

    const ready = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: 'ready' });

    const shell = await app.inject({ method: 'GET', url: '/' });
    expect(shell.statusCode).toBe(200);
    expect(shell.headers['content-type']).toContain('text/html');

    const asset = await app.inject({ method: 'GET', url: '/assets/app.js' });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['content-type']).toContain('javascript');

    const robots = await app.inject({ method: 'GET', url: '/robots.txt' });
    expect(robots.statusCode).toBe(200);
    expect(robots.body).toContain('Disallow: /');
  });

  it('protects everything else by default', async () => {
    const { app } = await createApp();

    for (const url of ['/health', '/api/info', '/api/diagnostics', '/api/echo', '/metrics']) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode, url).toBe(401);
      expect(response.json().error.code).toBe('unauthorized');
      expect(typeof response.json().error.requestId).toBe('string');
    }

    const unknown = await app.inject({ method: 'GET', url: '/does-not-exist' });
    expect(unknown.statusCode).toBe(401);
  });
});

describe('login and logout', () => {
  it('rejects login without a matching CSRF token', async () => {
    const { app } = await createApp();

    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: TEST_PASSWORD },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('forbidden');
  });

  it('rejects a wrong password and accepts the configured password', async () => {
    const { app } = await createApp();
    const csrf = await app.inject({ method: 'GET', url: '/api/auth/csrf' });
    const loginCsrf = getSetCookie(csrf.headers['set-cookie'], 'opsprobe_login_csrf');
    const headers = {
      cookie: `opsprobe_login_csrf=${loginCsrf}`,
      'x-csrf-token': csrf.json().csrfToken,
    };

    const wrong = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers,
      payload: { password: 'wrong password' },
    });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().error.code).toBe('unauthorized');

    const correct = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers,
      payload: { password: TEST_PASSWORD },
    });
    expect(correct.statusCode).toBe(200);
    expect(typeof correct.json().csrfToken).toBe('string');
    const session = getSetCookie(correct.headers['set-cookie'], 'opsprobe_session');
    expect(session).toBeDefined();

    const sessionResponse = await app.inject({
      method: 'GET',
      url: '/api/session',
      headers: { cookie: `opsprobe_session=${session}` },
    });
    expect(sessionResponse.json()).toMatchObject({
      authenticated: true,
      authMode: 'password',
    });
  });

  it('requires CSRF for logout and destroys the session', async () => {
    const { app } = await createApp();
    const session = await signIn(app);

    const withoutCsrf = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: session.cookie },
    });
    expect(withoutCsrf.statusCode).toBe(403);

    const logout = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: session.cookie, 'x-csrf-token': session.csrfToken },
    });
    expect(logout.statusCode).toBe(204);

    const after = await app.inject({
      method: 'GET',
      url: '/api/info',
      headers: { cookie: session.cookie },
    });
    expect(after.statusCode).toBe(401);
  });

  it('expires idle sessions', async () => {
    const { app, clock } = await createApp();
    const session = await signIn(app);

    const before = await app.inject({
      method: 'GET',
      url: '/api/info',
      headers: { cookie: session.cookie },
    });
    expect(before.statusCode).toBe(200);

    clock.advance(31 * 60_000);

    const after = await app.inject({
      method: 'GET',
      url: '/api/info',
      headers: { cookie: session.cookie },
    });
    expect(after.statusCode).toBe(401);
  });

  it('rate limits repeated login attempts', async () => {
    const { app } = await createApp();
    const csrf = await app.inject({ method: 'GET', url: '/api/auth/csrf' });
    const loginCsrf = getSetCookie(csrf.headers['set-cookie'], 'opsprobe_login_csrf');
    const headers = {
      cookie: `opsprobe_login_csrf=${loginCsrf}`,
      'x-csrf-token': csrf.json().csrfToken,
    };

    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers,
        payload: { password: `wrong-${attempt}` },
      });
      statuses.push(response.statusCode);
    }

    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses[5]).toBe(429);
  });

  it('supports explicitly disabled authentication in development', async () => {
    const { app } = await createApp({ APP_ENV: 'development', AUTH_MODE: 'disabled' });

    const info = await app.inject({ method: 'GET', url: '/api/info' });
    expect(info.statusCode).toBe(200);

    const session = await app.inject({ method: 'GET', url: '/api/session' });
    expect(session.json()).toEqual({
      authenticated: true,
      authMode: 'disabled',
      csrfToken: null,
      expiresAt: null,
    });

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: 'anything' },
    });
    expect(login.statusCode).toBe(404);
  });
});
