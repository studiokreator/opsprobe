import { randomBytes, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { hasControlCharacters } from './lib/validation.js';

export type AppEnv = 'production' | 'development' | 'test';
export type AuthMode = 'password' | 'disabled';
export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
export type TrustProxyConfig = boolean | number | string[];

export interface BuildInfo {
  id: string;
  commit: string;
  timestamp: string;
}

export interface CookieNames {
  session: string;
  loginCsrf: string;
}

export interface AppConfig {
  appName: string;
  appVersion: string;
  appEnv: AppEnv;
  isProduction: boolean;
  host: string;
  port: number;
  authMode: AuthMode;
  appPassword: string | null;
  sessionSecret: string;
  sessionSecretIsEphemeral: boolean;
  sessionIdleTimeoutMs: number;
  sessionAbsoluteTimeoutMs: number;
  metricsEnabled: boolean;
  metricsToken: string | null;
  allowInsecureHttp: boolean;
  secureCookies: boolean;
  trustProxy: TrustProxyConfig;
  requestTimeoutMs: number;
  maxDelayMs: number;
  logLevel: LogLevel;
  build: BuildInfo;
  instanceId: string;
  cookieNames: CookieNames;
  warnings: string[];
}

export class ConfigError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid configuration:\n- ${issues.join('\n- ')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

const SAFE_IDENTIFIER = /^[A-Za-z0-9._:-]+$/;
const SAFE_INSTANCE_ID = /^[A-Za-z0-9._-]+$/;
const SAFE_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+_-]*$/;
const APP_ENVS: readonly AppEnv[] = ['production', 'development', 'test'];
const AUTH_MODES: readonly AuthMode[] = ['password', 'disabled'];
const LOG_LEVELS: readonly LogLevel[] = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
];

function raw(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const value = env[key];
  if (value === undefined || value === '') {
    return undefined;
  }
  return value;
}

function parseEnum<T extends string>(
  env: NodeJS.ProcessEnv,
  key: string,
  allowed: readonly T[],
  fallback: T,
  issues: string[],
): T {
  const value = env[key]?.trim().toLowerCase();
  if (value === undefined || value === '') {
    return fallback;
  }
  if (!allowed.includes(value as T)) {
    issues.push(`${key} must be one of: ${allowed.join(', ')}.`);
    return fallback;
  }
  return value as T;
}

function parseText(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: string,
  options: {
    min?: number;
    max?: number;
    pattern?: RegExp;
    patternMessage?: string;
    allowControlCharacters?: boolean;
  },
  issues: string[],
): string {
  const value = env[key]?.trim();
  const resolved = value === undefined || value === '' ? fallback : value;
  const min = options.min ?? 1;
  const max = options.max ?? 256;
  if (resolved.length < min || resolved.length > max) {
    issues.push(`${key} must be between ${min} and ${max} characters.`);
  }
  if (!options.allowControlCharacters && hasControlCharacters(resolved)) {
    issues.push(`${key} must not contain control characters.`);
  }
  if (options.pattern && !options.pattern.test(resolved)) {
    issues.push(options.patternMessage ?? `${key} has an invalid format.`);
  }
  return resolved;
}

function parseInteger(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  min: number,
  max: number,
  issues: string[],
): number {
  const value = env[key]?.trim();
  if (value === undefined || value === '') {
    return fallback;
  }
  if (!/^\d+$/.test(value)) {
    issues.push(`${key} must be an integer between ${min} and ${max}.`);
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    issues.push(`${key} must be an integer between ${min} and ${max}.`);
    return fallback;
  }
  return parsed;
}

function parseBoolean(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: boolean,
  issues: string[],
): boolean {
  const value = env[key]?.trim().toLowerCase();
  if (value === undefined || value === '') {
    return fallback;
  }
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  issues.push(`${key} must be either true or false.`);
  return fallback;
}

function parseSecret(
  env: NodeJS.ProcessEnv,
  key: string,
  minLength: number,
  issues: string[],
  required: boolean,
): string | null {
  const value = raw(env, key);
  if (value === undefined) {
    if (required) {
      issues.push(`${key} is required.`);
    }
    return null;
  }
  if (value.length < minLength || value.length > 1024) {
    issues.push(`${key} must be between ${minLength} and 1024 characters.`);
  }
  if (hasControlCharacters(value)) {
    issues.push(`${key} must not contain control characters.`);
  }
  return value;
}

function parseTrustProxy(value: string | undefined, issues: string[]): TrustProxyConfig {
  const input = value?.trim();
  if (input === undefined || input === '' || input.toLowerCase() === 'false') {
    return false;
  }
  if (input.toLowerCase() === 'true') {
    return true;
  }
  if (/^\d+$/.test(input)) {
    const hops = Number(input);
    if (hops >= 1 && hops <= 10) {
      return hops;
    }
    issues.push('TRUST_PROXY hop count must be between 1 and 10.');
    return false;
  }

  const entries = input
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');

  if (entries.length === 0 || entries.length > 16) {
    issues.push('TRUST_PROXY must contain between 1 and 16 IP addresses or CIDR ranges.');
    return false;
  }

  for (const entry of entries) {
    const parts = entry.split('/');
    if (parts.length > 2) {
      issues.push('TRUST_PROXY entries must be IP addresses or CIDR ranges.');
      return false;
    }
    const address = parts[0] ?? '';
    const family = isIP(address);
    if (family === 0) {
      issues.push('TRUST_PROXY entries must be valid IP addresses or CIDR ranges.');
      return false;
    }
    const prefix = parts[1];
    if (prefix !== undefined) {
      const maxPrefix = family === 4 ? 32 : 128;
      if (!/^\d+$/.test(prefix) || Number(prefix) < 0 || Number(prefix) > maxPrefix) {
        issues.push('TRUST_PROXY CIDR prefix is out of range.');
        return false;
      }
    }
  }

  return entries;
}

export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const issues: string[] = [];
  const warnings: string[] = [];

  const appEnv = parseEnum(env, 'APP_ENV', APP_ENVS, 'production', issues);
  const isProduction = appEnv === 'production';
  const authMode = parseEnum(env, 'AUTH_MODE', AUTH_MODES, 'password', issues);

  if (authMode === 'disabled' && appEnv !== 'development') {
    issues.push('AUTH_MODE=disabled is allowed only when APP_ENV=development.');
  }

  const appPassword = parseSecret(
    env,
    'APP_PASSWORD',
    authMode === 'password' ? 12 : 1,
    issues,
    authMode === 'password',
  );

  let sessionSecret = parseSecret(env, 'SESSION_SECRET', 32, issues, authMode === 'password');
  let sessionSecretIsEphemeral = false;
  if (sessionSecret === null) {
    sessionSecret = randomBytes(32).toString('base64url');
    sessionSecretIsEphemeral = true;
    warnings.push('SESSION_SECRET is not set; using an ephemeral development secret.');
  }

  const metricsEnabled = parseBoolean(env, 'ENABLE_METRICS', true, issues);
  const metricsToken = parseSecret(
    env,
    'METRICS_TOKEN',
    32,
    issues,
    metricsEnabled && isProduction,
  );

  if (metricsEnabled && isProduction && metricsToken === null) {
    issues.push('METRICS_TOKEN is required in production when ENABLE_METRICS=true.');
  }
  if (metricsEnabled && !isProduction && metricsToken === null) {
    warnings.push(
      'METRICS_TOKEN is not set; /metrics is available only to authenticated sessions.',
    );
  }

  if (appPassword !== null && sessionSecret !== null && appPassword === sessionSecret) {
    issues.push('APP_PASSWORD and SESSION_SECRET must be different.');
  }
  if (appPassword !== null && metricsToken !== null && appPassword === metricsToken) {
    issues.push('APP_PASSWORD and METRICS_TOKEN must be different.');
  }
  if (sessionSecret !== null && metricsToken !== null && sessionSecret === metricsToken) {
    issues.push('SESSION_SECRET and METRICS_TOKEN must be different.');
  }

  const host = parseText(env, 'HOST', '0.0.0.0', { max: 255 }, issues);
  const port = parseInteger(env, 'PORT', 3000, 1, 65535, issues);
  const requestTimeoutMs = parseInteger(env, 'REQUEST_TIMEOUT_MS', 15_000, 1_000, 60_000, issues);
  const maxDelayMs = parseInteger(env, 'MAX_DELAY_MS', 5_000, 0, 10_000, issues);
  const sessionIdleTimeoutMinutes = parseInteger(
    env,
    'SESSION_IDLE_TIMEOUT_MINUTES',
    30,
    1,
    1_440,
    issues,
  );
  const sessionAbsoluteTimeoutHours = parseInteger(
    env,
    'SESSION_ABSOLUTE_TIMEOUT_HOURS',
    12,
    1,
    168,
    issues,
  );
  const sessionIdleTimeoutMs = sessionIdleTimeoutMinutes * 60_000;
  const sessionAbsoluteTimeoutMs = sessionAbsoluteTimeoutHours * 3_600_000;
  if (sessionIdleTimeoutMs >= sessionAbsoluteTimeoutMs) {
    issues.push(
      'SESSION_IDLE_TIMEOUT_MINUTES must be shorter than SESSION_ABSOLUTE_TIMEOUT_HOURS.',
    );
  }

  const allowInsecureHttp = parseBoolean(env, 'ALLOW_INSECURE_HTTP', false, issues);
  if (allowInsecureHttp) {
    warnings.push(
      'ALLOW_INSECURE_HTTP=true disables Secure cookies, the __Host- prefix, HSTS and upgrade-insecure-requests. Serve over plain HTTP only on a trusted network.',
    );
  }
  const secureCookies = isProduction && !allowInsecureHttp;

  const trustProxy = parseTrustProxy(env.TRUST_PROXY, issues);
  if (trustProxy === true) {
    warnings.push(
      'TRUST_PROXY=true trusts every proxy; use a hop count or CIDR list when possible.',
    );
  }

  const logLevel = parseEnum(env, 'LOG_LEVEL', LOG_LEVELS, 'info', issues);
  const appName = parseText(env, 'APP_NAME', 'OpsProbe', { max: 64 }, issues);
  const appVersion = parseText(
    env,
    'APP_VERSION',
    '1.1.0',
    {
      max: 64,
      pattern: SAFE_VERSION,
      patternMessage: 'APP_VERSION has an invalid format.',
    },
    issues,
  );
  const buildId = parseText(
    env,
    'BUILD_ID',
    'local',
    {
      max: 128,
      pattern: SAFE_IDENTIFIER,
      patternMessage: 'BUILD_ID has an invalid format.',
    },
    issues,
  );
  const gitCommit = parseText(
    env,
    'GIT_COMMIT',
    'unknown',
    {
      max: 64,
      pattern: SAFE_IDENTIFIER,
      patternMessage: 'GIT_COMMIT has an invalid format.',
    },
    issues,
  );
  const buildTimestamp = parseText(env, 'BUILD_TIMESTAMP', 'unknown', { max: 64 }, issues);
  if (buildTimestamp !== 'unknown' && Number.isNaN(Date.parse(buildTimestamp))) {
    issues.push('BUILD_TIMESTAMP must be an ISO 8601 timestamp or "unknown".');
  }

  const instanceId = parseText(
    env,
    'INSTANCE_ID',
    randomUUID(),
    {
      max: 64,
      pattern: SAFE_INSTANCE_ID,
      patternMessage: 'INSTANCE_ID has an invalid format.',
    },
    issues,
  );

  if (authMode === 'disabled') {
    warnings.push('Authentication is disabled. This is allowed only in development.');
  }

  if (issues.length > 0) {
    throw new ConfigError(issues);
  }

  return {
    appName,
    appVersion,
    appEnv,
    isProduction,
    host,
    port,
    authMode,
    appPassword,
    sessionSecret,
    sessionSecretIsEphemeral,
    sessionIdleTimeoutMs,
    sessionAbsoluteTimeoutMs,
    metricsEnabled,
    metricsToken,
    allowInsecureHttp,
    secureCookies,
    trustProxy,
    requestTimeoutMs,
    maxDelayMs,
    logLevel,
    build: {
      id: buildId,
      commit: gitCommit,
      timestamp: buildTimestamp,
    },
    instanceId,
    cookieNames: {
      session: secureCookies ? '__Host-opsprobe_session' : 'opsprobe_session',
      loginCsrf: secureCookies ? '__Host-opsprobe_login_csrf' : 'opsprobe_login_csrf',
    },
    warnings,
  };
}
