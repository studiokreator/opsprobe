import type { AppConfig } from '../config.js';
import { createLoginCsrfToken, safeEqualString, verifyLoginCsrfToken } from '../lib/crypto.js';
import type { CreatedSession, SessionStore } from './sessions.js';

export interface AuthContext {
  authenticated: boolean;
  authMode: AppConfig['authMode'];
  csrfToken: string | null;
  expiresAt: string | null;
}

interface CookieOptions {
  path: string;
  httpOnly: boolean;
  sameSite: 'lax';
  secure: boolean;
  maxAge?: number;
}

const LOGIN_CSRF_MAX_AGE_SECONDS = 600;

export class AuthService {
  private readonly config: AppConfig;
  private readonly sessions: SessionStore;

  constructor(config: AppConfig, sessions: SessionStore) {
    this.config = config;
    this.sessions = sessions;
  }

  login(password: string): CreatedSession | null {
    if (this.config.authMode !== 'password' || this.config.appPassword === null) {
      return null;
    }
    if (!safeEqualString(password, this.config.appPassword)) {
      return null;
    }
    return this.sessions.create();
  }

  authenticate(cookieValue: string | undefined): AuthContext | null {
    if (cookieValue === undefined || cookieValue === '') {
      return null;
    }
    const session = this.sessions.get(cookieValue);
    if (session === null) {
      return null;
    }
    return {
      authenticated: true,
      authMode: 'password',
      csrfToken: session.csrfToken,
      expiresAt: session.expiresAt,
    };
  }

  disabledContext(): AuthContext {
    return {
      authenticated: true,
      authMode: 'disabled',
      csrfToken: null,
      expiresAt: null,
    };
  }

  validateCsrf(context: AuthContext, headerToken: string | undefined): boolean {
    if (context.authMode === 'disabled') {
      return true;
    }
    if (context.csrfToken === null || headerToken === undefined || headerToken === '') {
      return false;
    }
    return safeEqualString(context.csrfToken, headerToken);
  }

  verifyOrigin(
    origin: string | undefined,
    host: string | undefined,
    secFetchSite: string | undefined,
  ): boolean {
    if (secFetchSite !== undefined && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
      return false;
    }
    if (origin === undefined || origin === '') {
      return true;
    }
    if (origin === 'null' || host === undefined || host === '') {
      return false;
    }
    try {
      const parsed = new URL(origin);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return false;
      }
      return parsed.host === host;
    } catch {
      return false;
    }
  }

  createLoginCsrf(): { cookieValue: string; token: string } {
    return createLoginCsrfToken(this.config.sessionSecret);
  }

  verifyLoginCsrf(cookieValue: string | undefined, headerToken: string | undefined): boolean {
    if (cookieValue === undefined || headerToken === undefined) {
      return false;
    }
    return verifyLoginCsrfToken(this.config.sessionSecret, cookieValue, headerToken);
  }

  sessionCookieOptions(): CookieOptions {
    return {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.secureCookies,
      maxAge: Math.floor(this.config.sessionAbsoluteTimeoutMs / 1_000),
    };
  }

  loginCsrfCookieOptions(): CookieOptions {
    return {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.secureCookies,
      maxAge: LOGIN_CSRF_MAX_AGE_SECONDS,
    };
  }

  clearCookieOptions(): CookieOptions {
    return {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.secureCookies,
    };
  }

  get loginCsrfMaxAgeSeconds(): number {
    return LOGIN_CSRF_MAX_AGE_SECONDS;
  }
}
