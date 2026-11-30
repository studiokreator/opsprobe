import { describe, expect, it } from 'vitest';
import { createSessionCookie } from '../../src/lib/crypto.js';
import { SessionStore } from '../../src/services/sessions.js';
import { testConfig } from '../helpers/app.js';

const config = testConfig({
  SESSION_IDLE_TIMEOUT_MINUTES: '30',
  SESSION_ABSOLUTE_TIMEOUT_HOURS: '12',
});

function createStore(maxSessions = 100) {
  let current = 1_000_000;
  const store = new SessionStore(config, () => current, maxSessions);
  return {
    store,
    advance: (milliseconds: number) => {
      current += milliseconds;
    },
  };
}

function cookieFor(sid: string): string {
  return createSessionCookie(config.sessionSecret, sid);
}

describe('SessionStore', () => {
  it('creates sessions that can be looked up by a signed cookie', () => {
    const { store } = createStore();
    const session = store.create();
    expect(session.sid).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(session.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(store.size).toBe(1);

    const found = store.get(cookieFor(session.sid));
    expect(found).toEqual({
      sid: session.sid,
      csrfToken: session.csrfToken,
      expiresAt: session.expiresAt,
    });
    expect(store.get('not-a-valid-cookie')).toBeNull();
  });

  it('expires sessions after the idle timeout', () => {
    const { store, advance } = createStore();
    const session = store.create();
    const cookie = cookieFor(session.sid);

    advance(29 * 60_000);
    expect(store.get(cookie)).not.toBeNull();

    advance(29 * 60_000);
    expect(store.get(cookie)).not.toBeNull();

    advance(31 * 60_000);
    expect(store.get(cookie)).toBeNull();
    expect(store.size).toBe(0);
  });

  it('enforces the absolute timeout even with activity', () => {
    const { store, advance } = createStore();
    const session = store.create();
    const cookie = cookieFor(session.sid);

    for (let index = 0; index < 24; index += 1) {
      advance(29 * 60_000);
      expect(store.get(cookie)).not.toBeNull();
    }

    advance(30 * 60_000);
    expect(store.get(cookie)).toBeNull();
  });

  it('destroys sessions and sweeps expired entries', () => {
    const { store, advance } = createStore();
    const first = store.create();
    const second = store.create();
    store.destroy(cookieFor(first.sid));
    expect(store.size).toBe(1);

    advance(13 * 60 * 60_000);
    store.sweep();
    expect(store.size).toBe(0);
    expect(store.get(cookieFor(second.sid))).toBeNull();
  });

  it('evicts the least recently used session when the limit is reached', () => {
    const { store, advance } = createStore(2);
    const first = store.create();
    advance(1_000);
    const second = store.create();
    advance(1_000);
    const firstCookie = cookieFor(first.sid);
    expect(store.get(firstCookie)).not.toBeNull();
    advance(1_000);
    store.create();

    expect(store.size).toBe(2);
    expect(store.get(cookieFor(second.sid))).toBeNull();
    expect(store.get(firstCookie)).not.toBeNull();
  });
});
