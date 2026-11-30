import { describe, expect, it } from 'vitest';
import {
  createLoginCsrfToken,
  createSessionCookie,
  deriveSessionCsrfToken,
  hmac,
  randomToken,
  safeEqualString,
  sessionStoreKey,
  verifyLoginCsrfToken,
  verifySessionCookie,
} from '../../src/lib/crypto.js';

const SECRET = 'test-secret-value-that-is-long-enough';

describe('crypto helpers', () => {
  it('compares strings without leaking length through timingSafeEqual', () => {
    expect(safeEqualString('abc', 'abc')).toBe(true);
    expect(safeEqualString('abc', 'abd')).toBe(false);
    expect(safeEqualString('abc', 'abcdef')).toBe(false);
    expect(safeEqualString('', '')).toBe(true);
  });

  it('generates URL-safe random tokens', () => {
    const first = randomToken(32);
    const second = randomToken(32);
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first).not.toBe(second);
  });

  it('derives stable, purpose-bound HMAC values', () => {
    expect(hmac(SECRET, 'a')).toBe(hmac(SECRET, 'a'));
    expect(hmac(SECRET, 'a')).not.toBe(hmac(SECRET, 'b'));
    expect(deriveSessionCsrfToken(SECRET, 'sid')).toBe(deriveSessionCsrfToken(SECRET, 'sid'));
    expect(deriveSessionCsrfToken(SECRET, 'sid')).not.toBe(deriveSessionCsrfToken(SECRET, 'other'));
  });

  it('signs and verifies session cookies', () => {
    const sid = randomToken(32);
    const cookie = createSessionCookie(SECRET, sid);
    expect(verifySessionCookie(SECRET, cookie)).toEqual({ sid });
    expect(verifySessionCookie(SECRET, `${cookie}x`)).toBeNull();
    expect(verifySessionCookie('other-secret', cookie)).toBeNull();
    expect(verifySessionCookie(SECRET, 'not-a-cookie')).toBeNull();
    expect(verifySessionCookie(SECRET, `${sid}.`)).toBeNull();
    expect(verifySessionCookie(SECRET, `.${'a'.repeat(43)}`)).toBeNull();
  });

  it('hashes session ids for the in-memory store', () => {
    const sid = randomToken(32);
    const key = sessionStoreKey(sid);
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(key).not.toContain(sid);
    expect(sessionStoreKey(sid)).toBe(key);
  });

  it('creates and verifies signed login CSRF tokens', () => {
    const token = createLoginCsrfToken(SECRET);
    expect(verifyLoginCsrfToken(SECRET, token.cookieValue, token.token)).toBe(true);
    expect(verifyLoginCsrfToken(SECRET, token.cookieValue, `${token.token}x`)).toBe(false);
    expect(verifyLoginCsrfToken('other-secret', token.cookieValue, token.token)).toBe(false);
    expect(verifyLoginCsrfToken(SECRET, 'malformed', token.token)).toBe(false);
    expect(verifyLoginCsrfToken(SECRET, token.cookieValue, '')).toBe(false);
  });
});
