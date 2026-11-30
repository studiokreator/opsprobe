import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

export function safeEqualString(left: string, right: string): boolean {
  return timingSafeEqual(sha256(left), sha256(right));
}

export function hmac(secret: string, value: string): string {
  return createHmac('sha256', secret).update(value, 'utf8').digest('base64url');
}

export function signSessionId(secret: string, sessionId: string): string {
  return hmac(secret, `session:${sessionId}`);
}

export function createSessionCookie(secret: string, sessionId: string): string {
  return `${sessionId}.${signSessionId(secret, sessionId)}`;
}

export function verifySessionCookie(secret: string, cookieValue: string): { sid: string } | null {
  const separator = cookieValue.lastIndexOf('.');
  if (separator <= 0 || separator === cookieValue.length - 1) {
    return null;
  }
  const sid = cookieValue.slice(0, separator);
  const signature = cookieValue.slice(separator + 1);
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(sid) || !/^[A-Za-z0-9_-]{20,64}$/.test(signature)) {
    return null;
  }
  const expected = signSessionId(secret, sid);
  return safeEqualString(signature, expected) ? { sid } : null;
}

export function sessionStoreKey(sessionId: string): string {
  return createHash('sha256').update(`store:${sessionId}`, 'utf8').digest('hex');
}

export function deriveSessionCsrfToken(secret: string, sessionId: string): string {
  return hmac(secret, `csrf:${sessionId}`);
}

export interface LoginCsrfToken {
  cookieValue: string;
  token: string;
}

export function createLoginCsrfToken(secret: string): LoginCsrfToken {
  const token = randomToken(24);
  const signature = hmac(secret, `login:${token}`);
  return { cookieValue: `${token}.${signature}`, token };
}

export function verifyLoginCsrfToken(
  secret: string,
  cookieValue: string,
  headerToken: string,
): boolean {
  const separator = cookieValue.lastIndexOf('.');
  if (separator <= 0 || separator === cookieValue.length - 1) {
    return false;
  }
  const token = cookieValue.slice(0, separator);
  const signature = cookieValue.slice(separator + 1);
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token) || !/^[A-Za-z0-9_-]{20,64}$/.test(signature)) {
    return false;
  }
  if (!safeEqualString(signature, hmac(secret, `login:${token}`))) {
    return false;
  }
  return safeEqualString(token, headerToken);
}
