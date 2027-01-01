import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextResponse } from 'next/server';
import { buildGuestSessionCookie } from '@/lib/guest-session';
import {
  ADDRESS_CEILING,
  applySecurityHeaders,
  inMemoryRateLimit,
  methodAllowlist,
  originGuard,
  rateLimitResponse,
  requestSizeGuard,
  enforceBodyLimit,
  resolveClientAddress,
  withApiSecurity,
} from '../security-headers.js';

// The revocation check asks Redis, which unit tests do not have.
vi.mock('@/lib/session-tracker', () => ({ isSessionRevoked: vi.fn(async () => false) }));

const envSnapshot = { ...process.env };

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in envSnapshot)) delete (process.env as Record<string, string | undefined>)[key];
  }
  for (const key of Object.keys(envSnapshot)) {
    (process.env as Record<string, string | undefined>)[key] = envSnapshot[key];
  }
});

describe('applySecurityHeaders', () => {
  it('sets the standard security headers on the response', () => {
    const res = NextResponse.json({ ok: true });
    applySecurityHeaders(res);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('Permissions-Policy')).toContain('camera=()');
  });
});

describe('resolveClientAddress', () => {
  const request = new Request('https://example.test/', {
    headers: {
      'x-forwarded-for': '203.0.113.10, 10.0.0.2',
      'cf-connecting-ip': '198.51.100.20',
    },
  });

  it('ignores spoofable proxy headers by default', () => {
    expect(resolveClientAddress(request, 'none')).toBe('unknown');
  });

  it('uses the LAST proxy-chain entry — the trusted-proxy-observed hop (SEC-004)', () => {
    // '203.0.113.10' is the attacker-controllable FIRST entry; the
    // trusted proxy appends the real address '10.0.0.2' LAST.
    expect(resolveClientAddress(request, 'x-forwarded-for')).toBe('10.0.0.2');
    expect(resolveClientAddress(request, 'cloudflare')).toBe('198.51.100.20');
  });
});

describe('methodAllowlist', () => {
  it('returns null when the method is allowed', () => {
    const req = new Request('https://example.test/', { method: 'GET' });
    expect(methodAllowlist(req, ['GET'])).toBeNull();
  });

  it('returns 405 with an Allow header when the method is not allowed', () => {
    const req = new Request('https://example.test/', { method: 'POST' });
    const res = methodAllowlist(req, ['GET']);
    expect(res?.status).toBe(405);
    expect(res?.headers.get('Allow')).toBe('GET');
  });
});

describe('inMemoryRateLimit', () => {
  beforeEach(() => {
    // We don't have a handle to the limiter from the test, so use a unique key per test.
  });

  it('allows up to maxRequests inside the window, then blocks', () => {
    const cfg = { windowMs: 60_000, maxRequests: 3 };
    const results = [
      inMemoryRateLimit('k1', cfg),
      inMemoryRateLimit('k1', cfg),
      inMemoryRateLimit('k1', cfg),
      inMemoryRateLimit('k1', cfg),
    ];
    expect(results.slice(0, 3).every((r) => r.allowed)).toBe(true);
    expect(results[3].allowed).toBe(false);
  });

  it('uses independent buckets per key', () => {
    const cfg = { windowMs: 60_000, maxRequests: 1 };
    inMemoryRateLimit('k2', cfg);
    const other = inMemoryRateLimit('k3', cfg);
    expect(other.allowed).toBe(true);
  });
});

describe('request boundary guards', () => {
  it('rejects cross-site mutation requests even without Origin', () => {
    const req = new Request('https://example.test/api/settings', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(originGuard(req)?.status).toBe(403);
  });

  it('requires an Origin on production mutation requests', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const req = new Request('https://example.test/api/settings', { method: 'POST' });
    expect(originGuard(req)?.status).toBe(403);
  });

  it('accepts configured same-site origins for mutation requests', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('LOBBYFORGE_APP_ORIGIN', 'https://hub.example');
    const req = new Request('https://internal.example/api/settings', {
      method: 'POST',
      headers: { origin: 'https://hub.example/lobby' },
    });
    expect(originGuard(req)).toBeNull();
  });

  it('rejects oversized and malformed Content-Length values', () => {
    const oversized = new Request('https://example.test/api/settings', {
      method: 'POST',
      headers: { 'content-length': '2048' },
    });
    const malformed = new Request('https://example.test/api/settings', {
      method: 'POST',
      headers: { 'content-length': '-1' },
    });
    expect(requestSizeGuard(oversized, 1024)?.status).toBe(413);
    expect(requestSizeGuard(malformed, 1024)?.status).toBe(400);
  });

describe('enforceBodyLimit — LF-SEC-014 streamed bodies', () => {
  function streamedRequest(body: string, headers: Record<string, string> = {}): Request {
    return new Request('https://example.test/api/x', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    });
  }

  it('rejects an oversized Content-Length immediately (413)', async () => {
    const res = await enforceBodyLimit(
      streamedRequest('x'.repeat(2048), { 'content-length': '2048' }),
      1024
    );
    expect((res as Response).status).toBe(413);
  });

  it('rejects an oversized STREAMED body without Content-Length (413)', async () => {
    const res = await enforceBodyLimit(streamedRequest('y'.repeat(2048)), 1024);
    expect((res as Response).status).toBe(413);
  });

  it('passes a normal streamed body through as a readable Request', async () => {
    const res = await enforceBodyLimit(streamedRequest('{"ok":true}'), 1024);
    expect(res).toBeInstanceOf(Request);
    const parsed = (await (res as Request).json()) as { ok: boolean };
    expect(parsed.ok).toBe(true);
  });

  it('rejects a malformed Content-Length (400)', async () => {
    const res = await enforceBodyLimit(
      streamedRequest('abc', { 'content-length': 'not-a-number' }),
      1024
    );
    expect((res as Response).status).toBe(400);
  });

  it('leaves GET requests untouched', async () => {
    const get = new Request('https://example.test/api/x');
    const res = await enforceBodyLimit(get, 1024);
    expect(res).toBe(get);
  });
});
});

describe('rateLimitResponse', () => {
  it('returns null when the request is allowed', () => {
    expect(rateLimitResponse({ allowed: true, remaining: 5, resetAt: Date.now() + 1000 })).toBeNull();
  });

  it('returns 429 with Retry-After when blocked', () => {
    const resetAt = Date.now() + 5000;
    const res = rateLimitResponse({ allowed: false, remaining: 0, resetAt });
    expect(res?.status).toBe(429);
    expect(res?.headers.get('Retry-After')).toBe('5');
  });
});

describe('withApiSecurity', () => {
  it('adds security headers to the handler response', async () => {
    const handler = withApiSecurity(async () => NextResponse.json({ hello: 'world' }), {
      allowedMethods: ['GET'],
    });
    const res = await handler(new Request('https://example.test/', { method: 'GET' }), undefined);
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('short-circuits with 405 for disallowed methods', async () => {
    const handler = withApiSecurity(async () => NextResponse.json({}), {
      allowedMethods: ['GET'],
    });
    const res = await handler(new Request('https://example.test/', { method: 'POST' }), undefined);
    expect(res.status).toBe(405);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('applies the rate limit when configured', async () => {
    const handler = withApiSecurity(async () => NextResponse.json({ ok: true }), {
      allowedMethods: ['GET'],
      rateLimit: { identifier: 'withApiSecurity:1', config: { windowMs: 60_000, maxRequests: 1 } },
    });
    const first = await handler(new Request('https://example.test/', { method: 'GET' }), undefined);
    const second = await handler(new Request('https://example.test/', { method: 'GET' }), undefined);
    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
  });

  describe('counts a signed-in person on their own', () => {
    const SECRET = 'rate-limit-test-secret-0123456789abcdef';
    const cookieOf = (uid: string) =>
      `lf_guest=${buildGuestSessionCookie({ gid: 'g_'.padEnd(34, 'a'), uid, name: 'X' }, SECRET).raw}`;
    const call = (handler: (req: Request, ctx: undefined) => Promise<Response>, uid?: string, method = 'GET') =>
      handler(
        new Request('https://example.test/', {
          method,
          headers: { origin: 'https://example.test', ...(uid ? { cookie: cookieOf(uid) } : {}) },
        }),
        undefined
      ).then((res) => res.status);
    const route = (identifier: string, maxRequests: number, per?: 'person' | 'address') =>
      withApiSecurity(async () => NextResponse.json({ ok: true }), {
        allowedMethods: ['GET', 'POST'],
        rateLimit: { identifier, config: { windowMs: 60_000, maxRequests }, per },
      });
    const A = '11111111-1111-4111-8111-111111111111';
    const B = '22222222-2222-4222-8222-222222222222';
    beforeEach(() => {
      process.env.LOBBYFORGE_SESSION_SECRET = SECRET;
    });

    it('two people at one address do not share a read limit', async () => {
      const handler = route('person:1', 1);
      expect([await call(handler, A), await call(handler, B), await call(handler, A)]).toEqual([200, 200, 429]);
    });

    it('many accounts at one address still meet a ceiling', async () => {
      const handler = route('person:2', 1);
      const person = (i: number) => `33333333-3333-4333-8333-${String(i).padStart(12, '0')}`;
      for (let i = 0; i < ADDRESS_CEILING; i += 1) expect(await call(handler, person(i))).toBe(200);
      expect(await call(handler, person(99))).toBe(429);
    });

    it('writes, and reads that say so, stay per address; a forged cookie is nobody', async () => {
      const write = route('person:3', 1);
      expect([await call(write, A, 'POST'), await call(write, B, 'POST')]).toEqual([200, 429]);
      const guarded = route('person:4', 1, 'address');
      expect([await call(guarded, A), await call(guarded, B)]).toEqual([200, 429]);
      const read = route('person:5', 1);
      const forged = new Request('https://example.test/', { headers: { cookie: 'lf_guest=forged.value' } });
      expect((await read(forged, undefined)).status).toBe(200);
      expect(await call(read)).toBe(429);
    });
  });
});
