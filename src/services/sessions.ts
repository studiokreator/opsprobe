import type { AppConfig } from '../config.js';
import {
  deriveSessionCsrfToken,
  randomToken,
  sessionStoreKey,
  verifySessionCookie,
} from '../lib/crypto.js';

export interface SessionRecord {
  createdAt: number;
  lastSeenAt: number;
  idleExpiresAt: number;
  absoluteExpiresAt: number;
}

export interface SessionView {
  sid: string;
  csrfToken: string;
  expiresAt: string;
}

export interface CreatedSession extends SessionView {}

const DEFAULT_MAX_SESSIONS = 1_000;

export class SessionStore {
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly config: AppConfig;
  private readonly now: () => number;
  private readonly maxSessions: number;

  constructor(config: AppConfig, now: () => number = Date.now, maxSessions = DEFAULT_MAX_SESSIONS) {
    this.config = config;
    this.now = now;
    this.maxSessions = maxSessions;
  }

  create(): CreatedSession {
    const sid = randomToken(32);
    const key = sessionStoreKey(sid);
    const now = this.now();
    const absoluteExpiresAt = now + this.config.sessionAbsoluteTimeoutMs;
    const idleExpiresAt = Math.min(now + this.config.sessionIdleTimeoutMs, absoluteExpiresAt);

    this.sessions.set(key, {
      createdAt: now,
      lastSeenAt: now,
      idleExpiresAt,
      absoluteExpiresAt,
    });
    this.enforceLimit();

    return {
      sid,
      csrfToken: deriveSessionCsrfToken(this.config.sessionSecret, sid),
      expiresAt: new Date(absoluteExpiresAt).toISOString(),
    };
  }

  get(cookieValue: string): SessionView | null {
    const parsed = verifySessionCookie(this.config.sessionSecret, cookieValue);
    if (parsed === null) {
      return null;
    }

    const key = sessionStoreKey(parsed.sid);
    const record = this.sessions.get(key);
    if (record === undefined) {
      return null;
    }

    const now = this.now();
    if (now >= record.idleExpiresAt || now >= record.absoluteExpiresAt) {
      this.sessions.delete(key);
      return null;
    }

    record.lastSeenAt = now;
    record.idleExpiresAt = Math.min(
      now + this.config.sessionIdleTimeoutMs,
      record.absoluteExpiresAt,
    );

    return {
      sid: parsed.sid,
      csrfToken: deriveSessionCsrfToken(this.config.sessionSecret, parsed.sid),
      expiresAt: new Date(record.absoluteExpiresAt).toISOString(),
    };
  }

  destroy(cookieValue: string): void {
    const parsed = verifySessionCookie(this.config.sessionSecret, cookieValue);
    if (parsed === null) {
      return;
    }
    this.sessions.delete(sessionStoreKey(parsed.sid));
  }

  sweep(): void {
    const now = this.now();
    for (const [key, record] of this.sessions) {
      if (now >= record.idleExpiresAt || now >= record.absoluteExpiresAt) {
        this.sessions.delete(key);
      }
    }
  }

  clear(): void {
    this.sessions.clear();
  }

  get size(): number {
    return this.sessions.size;
  }

  private enforceLimit(): void {
    if (this.sessions.size <= this.maxSessions) {
      return;
    }

    this.sweep();
    while (this.sessions.size > this.maxSessions) {
      let oldestKey: string | null = null;
      let oldestSeen = Number.POSITIVE_INFINITY;
      for (const [key, record] of this.sessions) {
        if (record.lastSeenAt < oldestSeen) {
          oldestSeen = record.lastSeenAt;
          oldestKey = key;
        }
      }
      if (oldestKey === null) {
        return;
      }
      this.sessions.delete(oldestKey);
    }
  }
}
