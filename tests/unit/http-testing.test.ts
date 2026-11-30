import { describe, expect, it } from 'vitest';
import {
  ALLOWED_CACHE_CONTROL,
  ALLOWED_CONTENT_TYPES,
  buildBodyPreview,
  isValidTestHeaderValue,
  parseSimulatedStatusCode,
  validateRedirectLocation,
} from '../../src/services/http-testing.js';

describe('parseSimulatedStatusCode', () => {
  it('accepts allowlisted status codes', () => {
    for (const code of [
      '200',
      '201',
      '301',
      '302',
      '400',
      '401',
      '403',
      '404',
      '429',
      '500',
      '502',
      '503',
    ]) {
      expect(parseSimulatedStatusCode(code)).toBe(Number(code));
    }
  });

  it('rejects unsupported and malformed codes', () => {
    expect(parseSimulatedStatusCode('418')).toBeNull();
    expect(parseSimulatedStatusCode('2000')).toBeNull();
    expect(parseSimulatedStatusCode('abc')).toBeNull();
    expect(parseSimulatedStatusCode('')).toBeNull();
    expect(parseSimulatedStatusCode('-200')).toBeNull();
  });
});

describe('validateRedirectLocation', () => {
  it('accepts same-origin relative paths', () => {
    expect(validateRedirectLocation('/api/echo')).toBe('/api/echo');
    expect(validateRedirectLocation('/path?query=1#fragment')).toBe('/path?query=1#fragment');
    expect(validateRedirectLocation('/')).toBe('/');
  });

  it('rejects absolute, protocol-relative and malformed locations', () => {
    expect(validateRedirectLocation('https://example.com')).toBeNull();
    expect(validateRedirectLocation('//example.com')).toBeNull();
    expect(validateRedirectLocation('relative/path')).toBeNull();
    expect(validateRedirectLocation('/path\\with\\backslash')).toBeNull();
    expect(validateRedirectLocation('/path\nSet-Cookie: x')).toBeNull();
    expect(validateRedirectLocation('')).toBeNull();
    expect(validateRedirectLocation(`/${'a'.repeat(513)}`)).toBeNull();
  });
});

describe('isValidTestHeaderValue', () => {
  it('accepts printable ASCII values', () => {
    expect(isValidTestHeaderValue('hello world')).toBe(true);
    expect(isValidTestHeaderValue('abc-123_!')).toBe(true);
  });

  it('rejects empty, oversized and control-character values', () => {
    expect(isValidTestHeaderValue('')).toBe(false);
    expect(isValidTestHeaderValue('a'.repeat(129))).toBe(false);
    expect(isValidTestHeaderValue('bad\nvalue')).toBe(false);
    expect(isValidTestHeaderValue('bad\rvalue')).toBe(false);
    expect(isValidTestHeaderValue('café')).toBe(false);
  });
});

describe('buildBodyPreview', () => {
  it('reports absent bodies', () => {
    expect(buildBodyPreview(undefined)).toEqual({ present: false });
    expect(buildBodyPreview(null)).toEqual({ present: false });
  });

  it('previews text bodies', () => {
    expect(buildBodyPreview('hello')).toEqual({
      present: true,
      type: 'text',
      bytes: 5,
      truncated: false,
      value: 'hello',
    });
  });

  it('truncates oversized text bodies', () => {
    const preview = buildBodyPreview('a'.repeat(9_000));
    expect(preview.present).toBe(true);
    if (preview.present) {
      expect(preview.truncated).toBe(true);
      expect(preview.bytes).toBe(9_000);
      expect(String(preview.value)).toHaveLength(8_192);
    }
  });

  it('redacts sensitive keys in JSON bodies', () => {
    const preview = buildBodyPreview({
      username: 'alice',
      password: 'hunter2',
      nested: { apiKey: 'secret', sessionId: 'abc', value: 1 },
    });
    expect(preview).toEqual({
      present: true,
      type: 'json',
      bytes: expect.any(Number),
      truncated: false,
      value: {
        username: 'alice',
        password: '[REDACTED]',
        nested: { apiKey: '[REDACTED]', sessionId: '[REDACTED]', value: 1 },
      },
    });
  });
});

describe('allowlists', () => {
  it('limits response content types and cache directives', () => {
    expect([...ALLOWED_CONTENT_TYPES]).toEqual(['application/json', 'text/plain']);
    expect([...ALLOWED_CACHE_CONTROL]).toEqual(['no-store', 'no-cache', 'max-age=60']);
  });
});
