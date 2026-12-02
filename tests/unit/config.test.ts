import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config.js';
import { TEST_METRICS_TOKEN, TEST_PASSWORD, TEST_SESSION_SECRET } from '../helpers/app.js';

const PRODUCTION_ENV: NodeJS.ProcessEnv = {
  APP_ENV: 'production',
  AUTH_MODE: 'password',
  APP_PASSWORD: TEST_PASSWORD,
  SESSION_SECRET: TEST_SESSION_SECRET,
  METRICS_TOKEN: TEST_METRICS_TOKEN,
  ENABLE_METRICS: 'true',
};

function expectConfigError(env: NodeJS.ProcessEnv, fragment: string): void {
  try {
    loadConfig(env);
    throw new Error('Expected loadConfig to throw.');
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    if (error instanceof ConfigError) {
      expect(error.issues.join(' ')).toContain(fragment);
    }
  }
}

describe('loadConfig', () => {
  it('applies documented defaults', () => {
    const config = loadConfig({
      APP_ENV: 'test',
      APP_PASSWORD: TEST_PASSWORD,
      SESSION_SECRET: TEST_SESSION_SECRET,
    });

    expect(config.appName).toBe('OpsProbe');
    expect(config.port).toBe(3000);
    expect(config.host).toBe('0.0.0.0');
    expect(config.authMode).toBe('password');
    expect(config.sessionIdleTimeoutMs).toBe(30 * 60_000);
    expect(config.sessionAbsoluteTimeoutMs).toBe(12 * 60 * 60_000);
    expect(config.metricsEnabled).toBe(true);
    expect(config.cookieNames.session).toBe('opsprobe_session');
    expect(config.isProduction).toBe(false);
  });

  it('requires APP_PASSWORD in production', () => {
    expectConfigError(
      {
        APP_ENV: 'production',
        SESSION_SECRET: TEST_SESSION_SECRET,
        METRICS_TOKEN: TEST_METRICS_TOKEN,
      },
      'APP_PASSWORD is required',
    );
  });

  it('requires SESSION_SECRET in production password mode', () => {
    expectConfigError(
      { APP_ENV: 'production', APP_PASSWORD: TEST_PASSWORD, METRICS_TOKEN: TEST_METRICS_TOKEN },
      'SESSION_SECRET is required',
    );
  });

  it('requires METRICS_TOKEN in production when metrics are enabled', () => {
    expectConfigError(
      {
        APP_ENV: 'production',
        APP_PASSWORD: TEST_PASSWORD,
        SESSION_SECRET: TEST_SESSION_SECRET,
      },
      'METRICS_TOKEN is required',
    );
  });

  it('allows metrics without a token in production when metrics are disabled', () => {
    const config = loadConfig({
      ...PRODUCTION_ENV,
      ENABLE_METRICS: 'false',
      METRICS_TOKEN: undefined,
    });
    expect(config.metricsEnabled).toBe(false);
    expect(config.metricsToken).toBeNull();
  });

  it('rejects disabled authentication outside development', () => {
    expectConfigError(
      { APP_ENV: 'test', AUTH_MODE: 'disabled' },
      'AUTH_MODE=disabled is allowed only when APP_ENV=development',
    );
  });

  it('allows disabled authentication in development with an ephemeral secret', () => {
    const config = loadConfig({ APP_ENV: 'development', AUTH_MODE: 'disabled' });
    expect(config.authMode).toBe('disabled');
    expect(config.appPassword).toBeNull();
    expect(config.sessionSecretIsEphemeral).toBe(true);
    expect(config.warnings.join(' ')).toContain('ephemeral development secret');
  });

  it('rejects short secrets and reused secrets', () => {
    expectConfigError(
      { APP_ENV: 'test', APP_PASSWORD: 'short', SESSION_SECRET: TEST_SESSION_SECRET },
      'APP_PASSWORD must be between',
    );
    expectConfigError(
      {
        APP_ENV: 'test',
        APP_PASSWORD: TEST_PASSWORD,
        SESSION_SECRET: TEST_PASSWORD,
      },
      'APP_PASSWORD and SESSION_SECRET must be different',
    );
    expectConfigError(
      {
        APP_ENV: 'test',
        APP_PASSWORD: TEST_PASSWORD,
        SESSION_SECRET: TEST_SESSION_SECRET,
        METRICS_TOKEN: TEST_PASSWORD,
      },
      'APP_PASSWORD and METRICS_TOKEN must be different',
    );
  });

  it('rejects invalid numeric and boolean values', () => {
    const base = {
      APP_ENV: 'test',
      APP_PASSWORD: TEST_PASSWORD,
      SESSION_SECRET: TEST_SESSION_SECRET,
    };
    expectConfigError({ ...base, PORT: '70000' }, 'PORT must be an integer');
    expectConfigError({ ...base, PORT: 'abc' }, 'PORT must be an integer');
    expectConfigError(
      { ...base, ENABLE_METRICS: 'yes' },
      'ENABLE_METRICS must be either true or false',
    );
    expectConfigError(
      { ...base, REQUEST_TIMEOUT_MS: '10' },
      'REQUEST_TIMEOUT_MS must be an integer',
    );
  });

  it('rejects an idle timeout that is not shorter than the absolute timeout', () => {
    expectConfigError(
      {
        APP_ENV: 'test',
        APP_PASSWORD: TEST_PASSWORD,
        SESSION_SECRET: TEST_SESSION_SECRET,
        SESSION_IDLE_TIMEOUT_MINUTES: '720',
        SESSION_ABSOLUTE_TIMEOUT_HOURS: '12',
      },
      'SESSION_IDLE_TIMEOUT_MINUTES must be shorter',
    );
  });

  it('validates trust proxy values', () => {
    const base = {
      APP_ENV: 'test',
      APP_PASSWORD: TEST_PASSWORD,
      SESSION_SECRET: TEST_SESSION_SECRET,
    };
    expect(loadConfig({ ...base, TRUST_PROXY: '2' }).trustProxy).toBe(2);
    expect(loadConfig({ ...base, TRUST_PROXY: '10.0.0.0/8,192.168.1.1' }).trustProxy).toEqual([
      '10.0.0.0/8',
      '192.168.1.1',
    ]);
    expectConfigError({ ...base, TRUST_PROXY: '999.0.0.1' }, 'valid IP addresses');
    expectConfigError({ ...base, TRUST_PROXY: '10.0.0.0/99' }, 'CIDR prefix');
    expectConfigError({ ...base, TRUST_PROXY: '11' }, 'hop count');
  });

  it('uses secure cookie names in production', () => {
    const config = loadConfig(PRODUCTION_ENV);
    expect(config.cookieNames.session).toBe('__Host-opsprobe_session');
    expect(config.cookieNames.loginCsrf).toBe('__Host-opsprobe_login_csrf');
    expect(config.isProduction).toBe(true);
    expect(config.allowInsecureHttp).toBe(false);
    expect(config.secureCookies).toBe(true);
  });

  it('disables HTTPS-only hardening when ALLOW_INSECURE_HTTP is enabled', () => {
    const config = loadConfig({ ...PRODUCTION_ENV, ALLOW_INSECURE_HTTP: 'true' });
    expect(config.allowInsecureHttp).toBe(true);
    expect(config.secureCookies).toBe(false);
    expect(config.cookieNames.session).toBe('opsprobe_session');
    expect(config.cookieNames.loginCsrf).toBe('opsprobe_login_csrf');
    expect(config.warnings.join(' ')).toContain('ALLOW_INSECURE_HTTP');
  });

  it('validates ALLOW_INSECURE_HTTP', () => {
    expectConfigError({ ...PRODUCTION_ENV, ALLOW_INSECURE_HTTP: 'yes' }, 'ALLOW_INSECURE_HTTP');
  });

  it('validates build metadata', () => {
    const base = {
      APP_ENV: 'test',
      APP_PASSWORD: TEST_PASSWORD,
      SESSION_SECRET: TEST_SESSION_SECRET,
    };
    expectConfigError({ ...base, BUILD_TIMESTAMP: 'not-a-date' }, 'BUILD_TIMESTAMP');
    expectConfigError({ ...base, INSTANCE_ID: 'has spaces' }, 'INSTANCE_ID');
    expectConfigError({ ...base, GIT_COMMIT: 'abc$def' }, 'GIT_COMMIT');
  });
});
