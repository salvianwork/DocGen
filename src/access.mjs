import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const COOKIE = 'docgen_session';
const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_FAILURES = 5;
const PAUSE_MS = 60 * 1000;

export class AccessError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = 'AccessError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

// Hashing first gives both sides the same length, which the safe comparison needs.
const digest = (text) => createHash('sha256').update(text).digest();
const same = (a, b) => timingSafeEqual(digest(a), digest(b));

function sessionToken(request) {
  const pairs = (request.headers.cookie ?? '').split(';').map((pair) => pair.trim().split('='));
  return pairs.find(([name]) => name === COOKIE)?.[1];
}

/**
 * One password for the website and an optional key for other systems.
 * Without a password, everyone who can reach the API can use it.
 * Sessions are kept in memory, so a restart logs everyone out.
 */
export function createAccess({ password, apiKey, now = Date.now } = {}) {
  if (apiKey && !password) throw new Error('DOCGEN_API_KEY needs DOCGEN_PASSWORD to be set as well');

  const sessions = new Map();
  let failures = 0;
  let pausedUntil = 0;

  function hasSession(request) {
    const token = sessionToken(request);
    if (!token) return false;
    if (sessions.get(token) > now()) return true;
    sessions.delete(token);
    return false;
  }

  function hasKey(request) {
    const [, key] = /^Bearer (.+)$/.exec(request.headers.authorization ?? '') ?? [];
    return Boolean(apiKey && key && same(key, apiKey));
  }

  return {
    required: Boolean(password),

    allows: (request) => !password || hasSession(request) || hasKey(request),

    /** Returns the cookie for a new session. */
    logIn(attempt) {
      if (!password) throw new AccessError(400, 'login_not_needed', 'No password has been set.');
      if (now() < pausedUntil) {
        throw new AccessError(429, 'too_many_attempts', 'Too many wrong passwords. Wait a minute and try again.');
      }
      if (!same(attempt, password)) {
        failures += 1;
        if (failures >= MAX_FAILURES) {
          failures = 0;
          pausedUntil = now() + PAUSE_MS;
        }
        throw new AccessError(401, 'wrong_password', 'The password is wrong.');
      }
      failures = 0;
      for (const [token, expires] of sessions) if (expires <= now()) sessions.delete(token);
      const token = randomBytes(32).toString('base64url');
      sessions.set(token, now() + SESSION_MS);
      return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}`;
    },

    /** Ends the session and returns the cookie that removes it from the browser. */
    logOut(request) {
      sessions.delete(sessionToken(request));
      return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
    },
  };
}
