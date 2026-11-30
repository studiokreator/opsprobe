import type { IncomingHttpHeaders } from 'node:http';

const SENSITIVE_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-csrf-token',
  'x-xsrf-token',
  'x-session-id',
]);

const SENSITIVE_NAME_PATTERN =
  /(password|passwd|secret|token|api[-_]?key|csrf|session|cookie|authorization)/i;

const MAX_DEPTH = 6;
const MAX_STRING_LENGTH = 4_096;

export function isSensitiveName(name: string): boolean {
  return SENSITIVE_HEADER_NAMES.has(name.toLowerCase()) || SENSITIVE_NAME_PATTERN.test(name);
}

export function redactHeaders(headers: IncomingHttpHeaders): Record<string, string> {
  const output: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) {
      continue;
    }
    if (isSensitiveName(name)) {
      output[name] = '[REDACTED]';
      continue;
    }
    output[name] = Array.isArray(value) ? value.join(', ') : value;
  }
  return output;
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) {
    return '[MAX_DEPTH]';
  }
  if (typeof value === 'string') {
    return value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…` : value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item) => redactValue(item, depth + 1));
  }
  if (typeof value === 'object' && value !== null) {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      output[key] = isSensitiveName(key) ? '[REDACTED]' : redactValue(item, depth + 1);
    }
    return output;
  }
  return value;
}
