/**
 * Lightweight security helpers for Next.js App Router API routes.
 *
 * This is a self-hosted, no-Supabase variant of the secure-nextjs-api-routes
 * skill. We intentionally keep the surface small:
 *   - securityHeaders() applies the standard headers on every response
 *   - methodAllowlist() returns 405 for anything not in the list
 *   - distributedRateLimit() uses Redis in production and an in-process store
 *     in tests/development.
 *
 * CSRF protection and audit logging are added in focused route layers; this
 * wrapper keeps method, header, and coarse rate-limit concerns central.
 */
import { NextResponse } from 'next/server';
import { GUEST_COOKIE_NAME, clearCookieHeader } from '@lobbyforge/core';
import { maintenanceResponseForRequest } from '@/lib/maintenance-guard';
import { noteClientAddress } from '@/lib/client-address-sample';
import { withRefreshedSession } from '@/lib/session-refresh';

const SECURITY_HEADER_NAMES = [
  'X-Content-Type-Options',
  'X-Frame-Options',
  'Referrer-Policy',
  'Permissions-Policy',
] as const;

/**
 * Apply the standard security headers to an outgoing response.
 * Mutates and returns the same NextResponse.
 */
export function applySecurityHeaders(response: NextResponse): NextResponse {
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  return response;
}

/**
 * Build a 405 Method Not Allowed response if the request method is not in the list.
 * Returns null when the method is allowed, in which case the handler should continue.
 */
export function methodAllowlist(req: Request, allowed: string[]): NextResponse | null {
  if (allowed.includes(req.method)) return null;
  return NextResponse.json(
    { error: 'Method not allowed', allowed },
    {
      status: 405,
      headers: { Allow: allowed.join(', ') },
    }
  );
}

export function originGuard(req: Request): NextResponse | null {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return null;
  if (req.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json({ error: 'Cross-site request rejected' }, { status: 403 });
  }
  const origin = req.headers.get('origin');
  if (!origin) {
    return process.env.NODE_ENV === 'production'
      ? NextResponse.json({ error: 'Missing request origin' }, { status: 403 })
      : null;
  }
  const normalizedOrigin = normalizeOrigin(origin);
  const expectedOrigins = new Set(
    [new URL(req.url).origin, process.env.LOBBYFORGE_APP_ORIGIN, process.env.NEXT_PUBLIC_BASE_URL]
      .map((value) => normalizeOrigin(value))
      .filter((value): value is string => Boolean(value))
  );
  if (!normalizedOrigin || !expectedOrigins.has(normalizedOrigin)) {
    return NextResponse.json({ error: 'Invalid request origin' }, { status: 403 });
  }
  return null;
}

function normalizeOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

export function requestSizeGuard(req: Request, maxBodyBytes = DEFAULT_MAX_BODY_BYTES): NextResponse | null {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return null;
  const value = req.headers.get('content-length');
  if (!value) return null;
  const length = Number(value);
  if (!Number.isSafeInteger(length) || length < 0) {
    return NextResponse.json({ error: 'Invalid Content-Length' }, { status: 400 });
  }
  if (length > maxBodyBytes) {
    return NextResponse.json({ error: 'Request body too large', code: 'payload_too_large' }, { status: 413 });
  }
  return null;
}

/**
 * LF-SEC-014: enforce the per-route byte limit on the REAL body, not
 * just the Content-Length header. Chunked/HTTP2 requests reach the app
 * without a trustworthy length — for those the stream is read with a
 * byte counter and truncated requests get a genuine 413 (the nginx edge
 * stays the hard cap; this closes the direct-exposure/custom-proxy
 * gap). Returns a REPLACEMENT Request carrying the (already buffered,
 * size-checked) body so the handler's req.json() consumes bounded data.
 */
export async function enforceBodyLimit(
  req: Request,
  maxBodyBytes = DEFAULT_MAX_BODY_BYTES
): Promise<Request | NextResponse> {
  const headerReject = requestSizeGuard(req, maxBodyBytes);
  if (headerReject) return headerReject;
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return req;
  if (!req.body) return req;

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    total += chunk.byteLength;
    if (total > maxBodyBytes) {
      await reader.cancel().catch(() => undefined);
      return NextResponse.json({ error: 'Request body too large', code: 'payload_too_large' }, { status: 413 });
    }
    chunks.push(chunk);
  }
  const buffered = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffered.set(chunk, offset);
    offset += chunk.byteLength;
  }
  // Buffered (fully-read) body — no duplex requirement. The cast works
  // around TS's lib dom RequestInit lacking the undici duplex field.
  return new Request(req, { body: buffered } as RequestInit);
}

/** How many cookies in a Cookie header carry exactly this name. */
export function countCookies(cookieHeader: string | null, name: string): number {
  if (!cookieHeader) return 0;
  let count = 0;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq > 0 && trimmed.slice(0, eq) === name) count += 1;
  }
  return count;
}

/**
 * security-review AUTH-002: the app never sets more than one session
 * cookie (host-only, Path=/), but a request can carry two — and readers
 * disagree on which one counts: `readCookie` (this wrapper's revocation
 * check, `requireMaterializedSession`) takes the FIRST, Next's
 * `cookies()` the LAST. `lf_guest=<valid>; lf_guest=<revoked>` passed the
 * revocation check with one session and was authorized with the other.
 * There is no honest reason to send two, so the request is refused.
 */
function duplicateSessionCookieResponse(req: Request): NextResponse | null {
  if (countCookies(req.headers.get('cookie'), GUEST_COOKIE_NAME) <= 1) return null;
  return NextResponse.json({ error: 'Duplicate session cookie' }, { status: 400 });
}

async function revokedSessionResponse(req: Request): Promise<NextResponse | null> {
  const cookie = req.headers.get('cookie');
  if (!cookie?.includes('lf_guest=')) return null;

  const secret = process.env.LOBBYFORGE_SESSION_SECRET;
  if (!secret || secret.length < 32) return null;
  // The app's readGuestSession also reads a session past its absolute
  // lifetime as absent, so the handler sees no session (signed out).
  const { readGuestSession } = await import('@/lib/guest-session');
  const session = readGuestSession(cookie, secret);
  if (!session?.uid) return null;

  try {
    const { isSessionRevoked } = await import('@/lib/session-tracker');
    if (!(await isSessionRevoked(session.uid, session.gid))) return null;
  } catch (error) {
    console.error('[session] revocation check unavailable', error);
    return process.env.NODE_ENV === 'production'
      ? NextResponse.json({ error: 'Session verification unavailable' }, { status: 503 })
      : null;
  }

  return NextResponse.json(
    { error: 'Session has been revoked' },
    { status: 401, headers: { 'Set-Cookie': clearCookieHeader('lf_guest') } }
  );
}

export interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
}

/**
 * Minimal in-process token bucket. The store is keyed by the supplied identifier
 * (e.g. "doctor:1.2.3.4"). Buckets are GC'd lazily when touched.
 *
 * This is NOT a distributed limiter — for a multi-instance deployment we need
 * a Redis-backed implementation (see infra/docker/docker-compose.dev.yml).
 */
class InMemoryRateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  hit(key: string, config: RateLimitConfig): RateLimitResult {
    const now = Date.now();
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      const resetAt = now + config.windowMs;
      this.buckets.set(key, { count: 1, resetAt });
      return { allowed: true, remaining: config.maxRequests - 1, resetAt };
    }
    if (existing.count >= config.maxRequests) {
      return { allowed: false, remaining: 0, resetAt: existing.resetAt };
    }
    existing.count += 1;
    return {
      allowed: true,
      remaining: config.maxRequests - existing.count,
      resetAt: existing.resetAt,
    };
  }

  /** Test-only — wipes the bucket store. */
  reset(): void {
    this.buckets.clear();
  }
}

const limiter = new InMemoryRateLimiter();

export function inMemoryRateLimit(
  identifier: string,
  config: RateLimitConfig
): RateLimitResult {
  return limiter.hit(identifier, config);
}

export type TrustedProxyMode = 'none' | 'x-forwarded-for' | 'cloudflare';

/** The untrusted-proxy warning is logged once per process, not per request. */
let warnedUntrustedProxy = false;

/**
 * Resolve the caller address only from a proxy header the operator explicitly
 * trusts. Public clients can set these headers themselves when no trusted
 * reverse proxy strips/replaces them, so trusting them implicitly defeats the
 * limiter.
 */
export function resolveClientAddress(
  req: Request,
  mode: TrustedProxyMode = (process.env.LOBBYFORGE_TRUSTED_PROXY as TrustedProxyMode) || 'none'
): string {
  return resolveClientAddressFromHeaders(req.headers, mode);
}

/**
 * `resolveClientAddress` for callers holding only the headers (a server
 * component's `headers()`, e.g. Admin → Health). Addresses read from a
 * trusted proxy header are sampled for Doctor's `client_address` check
 * (security-review INFRA-V-01, lib/client-address-sample.ts).
 */
export function resolveClientAddressFromHeaders(
  headers: Pick<Headers, 'get'>,
  mode: TrustedProxyMode = (process.env.LOBBYFORGE_TRUSTED_PROXY as TrustedProxyMode) || 'none'
): string {
  if (mode === 'cloudflare') {
    const address = headers.get('cf-connecting-ip')?.trim() || 'unknown';
    noteClientAddress(address);
    return address;
  }
  if (mode === 'x-forwarded-for') {
    // SEC-004: nginx is configured to send ONLY $remote_addr, but if a
    // chain ever leaks through, the LAST entry is the hop the trusted
    // proxy observed — the FIRST is attacker-controllable.
    const chain = headers.get('x-forwarded-for')?.split(',').map((x) => x.trim()).filter(Boolean);
    const address = chain?.[chain.length - 1] ?? 'unknown';
    noteClientAddress(address);
    return address;
  }
  // In production behind a reverse proxy (Nginx), warn loudly if the trusted
  // proxy is not configured — without it, ALL clients share one rate-limit
  // bucket. Once per process: this runs on every rate-limited request, and
  // Admin → Health (Doctor) keeps reporting it as a warning
  // (`trusted_proxy` check). Existing installs are not refused.
  if (process.env.NODE_ENV === 'production' && !warnedUntrustedProxy) {
    warnedUntrustedProxy = true;
    console.warn('[security] LOBBYFORGE_TRUSTED_PROXY is not set — rate limiting is ineffective (all clients share one bucket). Set to "x-forwarded-for" behind Nginx.');
  }
  return 'unknown';
}

export function rateLimitKey(req: Request, identifier: string): string {
  return `${identifier}:${resolveClientAddress(req)}`;
}

/**
 * Whose allowance a request uses up.
 *  - `person`: the signed-in account, so friends behind one home connection
 *    (or an install whose proxy header is not set) do not share one limit.
 *    The address keeps a ceiling of its own, `ADDRESS_CEILING` times as high:
 *    many accounts are no way around the limit.
 *  - `address`: where the caller is what is being guarded against — guessing
 *    codes, signing in.
 * Reads count per person unless they say otherwise; writes opt in.
 */
export type RateLimitPer = 'person' | 'address';
export const ADDRESS_CEILING = 10;

interface RouteRateLimit {
  identifier: string;
  config: RateLimitConfig;
  per?: RateLimitPer;
}

/** The account of a validly signed session, or null. */
async function signedInUser(req: Request): Promise<string | null> {
  const cookie = req.headers.get('cookie');
  const secret = process.env.LOBBYFORGE_SESSION_SECRET;
  if (!cookie?.includes(`${GUEST_COOKIE_NAME}=`) || !secret || secret.length < 32) return null;
  const { readGuestSession } = await import('@/lib/guest-session');
  return readGuestSession(cookie, secret)?.uid ?? null;
}

async function routeRateLimit(req: Request, limit: RouteRateLimit): Promise<RateLimitResult> {
  const per = limit.per ?? (req.method === 'GET' || req.method === 'HEAD' ? 'person' : 'address');
  const addressKey = rateLimitKey(req, limit.identifier);
  const userId = per === 'person' ? await signedInUser(req) : null;
  if (!userId) return distributedRateLimit(addressKey, limit.config);
  const own = await distributedRateLimit(`${limit.identifier}:person:${userId}`, limit.config);
  if (!own.allowed) return own;
  // Its own key: signed-out callers must not eat into it, nor it into theirs.
  const ceiling = await distributedRateLimit(`${addressKey}:ceiling`, {
    ...limit.config,
    maxRequests: limit.config.maxRequests * ADDRESS_CEILING,
  });
  return ceiling.allowed ? own : ceiling;
}

const REDIS_RATE_LIMIT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
return { count, ttl }
`;

function shouldUseRedisRateLimit(): boolean {
  const configured = process.env.LOBBYFORGE_RATE_LIMIT_STORE;
  if (configured) return configured === 'redis';
  return process.env.NODE_ENV === 'production';
}

export async function distributedRateLimit(
  identifier: string,
  config: RateLimitConfig
): Promise<RateLimitResult> {
  if (!shouldUseRedisRateLimit()) return inMemoryRateLimit(identifier, config);

  try {
    const { redis } = await import('@/lib/redis');
    const result = (await redis.eval(
      REDIS_RATE_LIMIT_SCRIPT,
      1,
      `lf:${process.env.NODE_ENV || 'dev'}:rate-limit:${identifier}`,
      String(config.windowMs)
    )) as [number, number];
    const count = Number(result[0]);
    const ttl = Math.max(1, Number(result[1]));
    return {
      allowed: count <= config.maxRequests,
      remaining: Math.max(0, config.maxRequests - count),
      resetAt: Date.now() + ttl,
    };
  } catch (error) {
    console.error('[rate-limit] Redis limiter unavailable', error);
    // Production fails closed: silently dropping protection during a Redis
    // outage would expose public auth and invite endpoints to brute force.
    return { allowed: false, remaining: 0, resetAt: Date.now() + 5_000 };
  }
}

/**
 * Build a NextResponse from a RateLimitResult, including 429 + Retry-After when blocked.
 * Returns null when the request is allowed, leaving the handler free to continue.
 */
export function rateLimitResponse(result: RateLimitResult, identifier?: string): NextResponse | null {
  if (result.allowed) return null;
  console.warn(`[security] rate limit hit: ${identifier ?? 'unknown'}`);
  const retryAfter = Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000));
  return NextResponse.json(
    // `code`: the machine reason clients translate (activity + slash refusals).
    { error: 'Rate limit exceeded', code: 'rate_limited', retryAfter, resetAt: new Date(result.resetAt).toISOString() },
    {
      status: 429,
      headers: {
        'Retry-After': retryAfter.toString(),
        'X-RateLimit-Reset': new Date(result.resetAt).toISOString(),
      },
    }
  );
}

/**
 * Wrap a handler in the standard security middleware.
 * The handler returns a NextResponse; this wrapper adds headers and method checks.
 *
 * Accepts handlers with one or two parameters. The two-arg form is used by
 * dynamic route segments (e.g. `[id]`) where Next.js 15 requires a second
 * `ctx` argument that resolves to `{ params: Promise<{ id: string }> }`.
 */
export function withApiSecurity<TContext = unknown>(
  handler: (req: Request, ctx: TContext) => Promise<NextResponse> | NextResponse,
  options: {
    allowedMethods: string[];
    rateLimit?: RouteRateLimit;
    maintenanceMode?: 'enforce' | 'bypass';
    sessionRevocation?: 'enforce' | 'bypass';
    maxBodyBytes?: number;
  }
) {
  return async (req: Request, ctx: TContext): Promise<NextResponse> => {
    const notAllowed = methodAllowlist(req, options.allowedMethods);
    if (notAllowed) return applySecurityHeaders(notAllowed);
    const badOrigin = originGuard(req);
    if (badOrigin) return applySecurityHeaders(badOrigin);
    // LF-SEC-014: bounded-reader enforcement (header + streamed bytes).
    const guarded = await enforceBodyLimit(req, options.maxBodyBytes);
    if (guarded instanceof NextResponse) return applySecurityHeaders(guarded);
    const boundedReq = guarded;
    // security-review AUTH-002: before (and regardless of) the revocation
    // bypass — sign-in routes read the cookie too.
    const duplicateCookie = duplicateSessionCookieResponse(req);
    if (duplicateCookie) return applySecurityHeaders(duplicateCookie);
    if (options.sessionRevocation !== 'bypass') {
      const revoked = await revokedSessionResponse(req);
      if (revoked) return applySecurityHeaders(revoked);
    }
    if (options.maintenanceMode !== 'bypass') {
      const maintenance = await maintenanceResponseForRequest(req);
      if (maintenance) return applySecurityHeaders(maintenance);
    }

    if (options.rateLimit) {
      // The sign-in routes skip the revocation check: no account to count by.
      const result = await routeRateLimit(
        req,
        options.sessionRevocation === 'bypass' ? { ...options.rateLimit, per: 'address' } : options.rateLimit
      );
      const blocked = rateLimitResponse(result, options.rateLimit.identifier);
      if (blocked) return applySecurityHeaders(blocked);
    }

    const response = await handler(boundedReq, ctx);
    // The sliding session (lib/session-refresh.ts): a valid cookie past half
    // its lifetime is re-signed. Not on the sign-in routes that bypass the
    // revocation check — they set or clear the cookie themselves.
    return applySecurityHeaders(
      options.sessionRevocation === 'bypass' ? response : withRefreshedSession(req, response)
    );
  };
}

// Re-export the header-name tuple so tests can assert against it.
export const SECURITY_HEADERS = SECURITY_HEADER_NAMES;

/**
 * 9th-audit: machine-to-machine API wrapper. The browser origin guard
 * is a CSRF defence for cookie-authenticated callers — but signed
 * machine callers (the lfctl Ed25519 heartbeat, the plugin-worker's
 * storage capability proxy) legitimately send NO Origin header, and in
 * production withApiSecurity 403'd them before their own strong
 * authentication ever ran.
 *
 * Machine APIs keep EVERYTHING else (method allowlist, bounded body
 * limits, rate limiting, security headers, maintenance mode) and MUST
 * provide their own cryptographic authentication inside the handler —
 * that is the explicit contract of using this wrapper.
 */
export function withMachineApiSecurity<TContext = unknown>(
  handler: (req: Request, ctx: TContext) => Promise<NextResponse> | NextResponse,
  options: {
    allowedMethods: string[];
    rateLimit?: { identifier: string; config: RateLimitConfig };
    /**
     * 11th-audit: machine callers have no trustworthy client IP (the
     * plugin-worker reaches web directly — no XFF), so IP-keyed limits
     * put every caller in ONE bucket. When provided, this extracts the
     * rate-limit scope from the AUTHENTICATED identity instead (e.g.
     * the capability's (serverId, pluginId)). Runs AFTER the body
     * guard so it can read the (bounded) cloned request's parsed form.
     */
    rateScope?: (req: Request) => Promise<string | null>;
    maintenanceMode?: 'enforce' | 'bypass';
    maxBodyBytes?: number;
  }
) {
  return async (req: Request, ctx: TContext): Promise<NextResponse> => {
    const notAllowed = methodAllowlist(req, options.allowedMethods);
    if (notAllowed) return applySecurityHeaders(notAllowed);
    // No originGuard by design — machine authentication happens in the
    // handler (Ed25519 signature / capability token).
    const guarded = await enforceBodyLimit(req, options.maxBodyBytes);
    if (guarded instanceof NextResponse) return applySecurityHeaders(guarded);
    const boundedReq = guarded;
    if (options.maintenanceMode !== 'bypass') {
      const maintenance = await maintenanceResponseForRequest(req);
      if (maintenance) return applySecurityHeaders(maintenance);
    }
    if (options.rateLimit) {
      const scope = options.rateScope
        ? await options.rateScope(boundedReq)
        : null;
      // A null scope (unauthenticated caller) keeps the IP-keyed
      // bucket — the handler will reject them anyway, and this keeps
      // garbage floods off the authenticated buckets.
      const key = scope
        ? `${options.rateLimit.identifier}:${scope}`
        : rateLimitKey(req, options.rateLimit.identifier);
      const result = await distributedRateLimit(key, options.rateLimit.config);
      const blocked = rateLimitResponse(result, options.rateLimit.identifier);
      if (blocked) return applySecurityHeaders(blocked);
    }
    const response = await handler(boundedReq, ctx);
    return applySecurityHeaders(response);
  };
}
