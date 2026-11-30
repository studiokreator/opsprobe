import { redactValue } from '../lib/redaction.js';
import { hasControlCharacters } from '../lib/validation.js';

export const SIMULATED_STATUS_CODES = [
  200, 201, 301, 302, 400, 401, 403, 404, 429, 500, 502, 503,
] as const;

export type SimulatedStatusCode = (typeof SIMULATED_STATUS_CODES)[number];

export const ALLOWED_CONTENT_TYPES = ['application/json', 'text/plain'] as const;
export const ALLOWED_CACHE_CONTROL = ['no-store', 'no-cache', 'max-age=60'] as const;

const MAX_TEXT_PREVIEW_BYTES = 8_192;
const MAX_REDIRECT_LENGTH = 512;
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;

export function parseSimulatedStatusCode(value: string): SimulatedStatusCode | null {
  if (!/^\d{3}$/.test(value)) {
    return null;
  }
  const code = Number(value);
  return (SIMULATED_STATUS_CODES as readonly number[]).includes(code)
    ? (code as SimulatedStatusCode)
    : null;
}

export function validateRedirectLocation(value: string): string | null {
  if (value.length === 0 || value.length > MAX_REDIRECT_LENGTH) {
    return null;
  }
  if (!value.startsWith('/') || value.startsWith('//')) {
    return null;
  }
  if (value.includes('\\') || hasControlCharacters(value)) {
    return null;
  }
  return value;
}

export function isValidTestHeaderValue(value: string): boolean {
  return value.length > 0 && value.length <= 128 && PRINTABLE_ASCII.test(value);
}

export type BodyPreview =
  | { present: false }
  | {
      present: true;
      type: 'json' | 'text';
      bytes: number;
      truncated: boolean;
      value: unknown;
    };

export function buildBodyPreview(body: unknown): BodyPreview {
  if (body === undefined || body === null) {
    return { present: false };
  }

  if (typeof body === 'string') {
    const bytes = Buffer.byteLength(body, 'utf8');
    const truncated = bytes > MAX_TEXT_PREVIEW_BYTES;
    return {
      present: true,
      type: 'text',
      bytes,
      truncated,
      value: truncated ? body.slice(0, MAX_TEXT_PREVIEW_BYTES) : body,
    };
  }

  const serialized = JSON.stringify(body);
  return {
    present: true,
    type: 'json',
    bytes: Buffer.byteLength(serialized ?? '', 'utf8'),
    truncated: false,
    value: redactValue(body),
  };
}
