import type { FastifyInstance } from 'fastify';
import { expect } from 'vitest';
import { buildApp } from '../../src/app.js';
import { type AppConfig, loadConfig } from '../../src/config.js';

export const TEST_PASSWORD = 'correct horse battery staple';
export const TEST_SESSION_SECRET = 'session-secret-'.repeat(4);
export const TEST_METRICS_TOKEN = 'metrics-token-'.repeat(4);

export interface TestApp {
  app: FastifyInstance;
  config: AppConfig;
  clock: {
    now: () => number;
    advance: (milliseconds: number) => void;
  };
}

export function testConfig(overrides: NodeJS.ProcessEnv = {}): AppConfig {
  return loadConfig({
    APP_ENV: 'test',
    AUTH_MODE: 'password',
    APP_PASSWORD: TEST_PASSWORD,
    SESSION_SECRET: TEST_SESSION_SECRET,
    ENABLE_METRICS: 'true',
    METRICS_TOKEN: TEST_METRICS_TOKEN,
    LOG_LEVEL: 'silent',
    ...overrides,
  });
}

export async function buildTestApp(overrides: NodeJS.ProcessEnv = {}): Promise<TestApp> {
  const config = testConfig(overrides);
  let current = Date.now();
  const clock = {
    now: () => current,
    advance: (milliseconds: number) => {
      current += milliseconds;
    },
  };

  const app = await buildApp({ config, logger: false, now: clock.now });
  await app.ready();
  return { app, config, clock };
}

export function getSetCookie(
  header: string | string[] | undefined,
  name: string,
): string | undefined {
  if (header === undefined) {
    return undefined;
  }
  const entries = Array.isArray(header) ? header : [header];
  for (const entry of entries) {
    const [pair] = entry.split(';');
    if (pair === undefined) {
      continue;
    }
    const separator = pair.indexOf('=');
    if (separator === -1) {
      continue;
    }
    const key = pair.slice(0, separator).trim();
    if (key === name) {
      return decodeURIComponent(pair.slice(separator + 1));
    }
  }
  return undefined;
}

export interface AuthSession {
  cookie: string;
  csrfToken: string;
}

export async function signIn(
  app: FastifyInstance,
  password = TEST_PASSWORD,
  cookieName = 'opsprobe_session',
  loginCsrfCookieName = 'opsprobe_login_csrf',
): Promise<AuthSession> {
  const csrfResponse = await app.inject({ method: 'GET', url: '/api/auth/csrf' });
  expect(csrfResponse.statusCode).toBe(200);
  const loginCsrf = getSetCookie(csrfResponse.headers['set-cookie'], loginCsrfCookieName);
  expect(loginCsrf).toBeDefined();

  const loginResponse = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: {
      cookie: `${loginCsrfCookieName}=${loginCsrf}`,
      'x-csrf-token': csrfResponse.json().csrfToken,
    },
    payload: { password },
  });
  expect(loginResponse.statusCode).toBe(200);

  const session = getSetCookie(loginResponse.headers['set-cookie'], cookieName);
  expect(session).toBeDefined();
  return {
    cookie: `${cookieName}=${session}`,
    csrfToken: loginResponse.json().csrfToken,
  };
}
