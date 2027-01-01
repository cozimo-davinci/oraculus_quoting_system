import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import {
  ALL_ACTIVE_DOOR_SERIES,
  hasRoleAtLeast,
  normalizeAllowedSeries,
  normalizeUserRole,
  type ActiveDoorSeries,
  type ActorContext,
  type UserRole,
} from '@sliding-doors/shared';
import type { Env, AppVariables, VerifiedJwtClaims } from '../env';
import { logJson } from '../env';

export const ACCESS_COOKIE = 'sd_access_token';
export const REFRESH_COOKIE = 'sd_refresh_token';

const ACCESS_MAX_AGE = 60 * 60; // 1 hour
const REFRESH_MAX_AGE = 60 * 60 * 24 * 14; // 14 days

// Isolate-local JWKS cache (10-min TTL, single-flight dedup, 10s cooldown on unknown kid refetch)
const JWKS_TTL_MS = 10 * 60_000;
const JWKS_REFETCH_COOLDOWN_MS = 10_000;
interface CachedJwkEntry {
  alg: string;
  key: CryptoKey;
}
interface JwksCacheEntry {
  url: string;
  keys: Map<string, CachedJwkEntry>;
  firstKey: CachedJwkEntry | null;
  fetchedAt: number;
}
let jwksCache: JwksCacheEntry | null = null;
let inFlightJwksPromise: Promise<JwksCacheEntry | null> | null = null;

// Isolate-local profile cache (45-s TTL, max 2,000 entries, invalidated immediately on admin mutation)
const PROFILE_CACHE_TTL_MS = 45_000;
const PROFILE_CACHE_MAX_ENTRIES = 2_000;
const profileCache = new Map<
  string,
  {
    role: UserRole;
    allowedSeries: ActiveDoorSeries[];
    fullName: string | null;
    preferredLanguage: string | null;
    fetchedAt: number;
  }
>();

export function invalidateProfileCache(userId?: string): void {
  if (userId) {
    profileCache.delete(userId);
  } else {
    profileCache.clear();
  }
}

export function clearJwksCache(): void {
  jwksCache = null;
  inFlightJwksPromise = null;
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function decodeBase64UrlJson(input: string): Record<string, unknown> | null {
  try {
    const text = new TextDecoder().decode(base64UrlToBytes(input));
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function importJwkKey(jwk: JsonWebKey & { alg?: string; kid?: string }): Promise<CachedJwkEntry | null> {
  try {
    if (jwk.kty === 'EC' && jwk.crv === 'P-256') {
      const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      return { alg: jwk.alg || 'ES256', key };
    }
    if (jwk.kty === 'RSA') {
      const key = await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
      );
      return { alg: jwk.alg || 'RS256', key };
    }
  } catch {
    // Ignore malformed or unsupported keys in JWKS set
  }
  return null;
}

async function loadJwks(supabaseUrl: string, forceRefresh = false): Promise<JwksCacheEntry | null> {
  const url = `${supabaseUrl.replace(/\/+$/, '')}/auth/v1/.well-known/jwks.json`;
  const now = Date.now();
  if (!forceRefresh && jwksCache && jwksCache.url === url && now - jwksCache.fetchedAt < JWKS_TTL_MS) {
    return jwksCache;
  }
  if (inFlightJwksPromise) {
    return inFlightJwksPromise;
  }
  let p: Promise<JwksCacheEntry | null> | null = null;
  p = (async () => {
    try {
      const res = await fetch(url, { method: 'GET', headers: { Accept: 'application/json' } });
      if (!res.ok) return jwksCache;
      const body = (await res.json()) as { keys?: Array<JsonWebKey & { alg?: string; kid?: string }> };
      const keys = new Map<string, CachedJwkEntry>();
      let firstKey: CachedJwkEntry | null = null;
      for (const raw of body.keys || []) {
        const imported = await importJwkKey(raw);
        if (!imported) continue;
        if (!firstKey) firstKey = imported;
        if (raw.kid) keys.set(raw.kid, imported);
      }
      jwksCache = { url, keys, firstKey, fetchedAt: Date.now() };
      return jwksCache;
    } catch {
      return jwksCache;
    } finally {
      if (inFlightJwksPromise === p) inFlightJwksPromise = null;
    }
  })();
  inFlightJwksPromise = p;
  return await p;
}

/**
 * Verifies a Supabase asymmetric access JWT (ES256 / RS256) locally using cached JWKS via Web Crypto.
 * Returns VerifiedJwtClaims on success, 'fallback' for legacy HS256 tokens, or null on invalid/expired tokens.
 */
export async function verifyAccessTokenLocal(
  env: Env,
  token: string
): Promise<VerifiedJwtClaims | 'fallback' | null> {
  if (!env.SUPABASE_URL || !token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);
  if (!header || !payload) return null;

  const alg = typeof header.alg === 'string' ? header.alg : '';
  if (alg === 'HS256') return 'fallback';
  if (alg !== 'ES256' && alg !== 'RS256') return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIss = `${env.SUPABASE_URL.replace(/\/+$/, '')}/auth/v1`;
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  const exp = typeof payload.exp === 'number' ? payload.exp : 0;
  const nbf = typeof payload.nbf === 'number' ? payload.nbf : undefined;
  const aud = payload.aud;
  const hasAuthenticatedAud =
    aud === 'authenticated' || (Array.isArray(aud) && aud.includes('authenticated'));

  if (!sub || !exp || exp <= nowSec - 5 || (nbf !== undefined && nbf > nowSec + 5)) return null;
  if (payload.iss !== expectedIss || !hasAuthenticatedAud) return null;

  const kid = typeof header.kid === 'string' ? header.kid : '';
  let set = await loadJwks(env.SUPABASE_URL, false);
  let entry = kid ? set?.keys.get(kid) : set?.firstKey;

  if (!entry && kid && (!set || Date.now() - set.fetchedAt >= JWKS_REFETCH_COOLDOWN_MS)) {
    set = await loadJwks(env.SUPABASE_URL, true);
    entry = set?.keys.get(kid);
  }
  if (!entry || entry.alg !== alg) return null;

  try {
    const sigBytes = base64UrlToBytes(sigB64);
    const dataBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const algorithm =
      alg === 'ES256' ? { name: 'ECDSA', hash: 'SHA-256' } : { name: 'RSASSA-PKCS1-v1_5' };
    const valid = await crypto.subtle.verify(algorithm, entry.key, sigBytes, dataBytes);
    if (!valid) return null;
  } catch {
    return null;
  }

  return {
    userId: sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
  };
}

/**
 * Verifies and caches the request's JWT claims on Hono context so rate-limiting middleware
 * and `requireAuth` share a single local signature check per request.
 */
export async function peekVerifiedJwt(
  c: Context<{ Bindings: Env; Variables: AppVariables }>
): Promise<VerifiedJwtClaims | null> {
  const existing = c.get('verifiedJwt');
  if (existing) {
    return existing === 'invalid' || existing === 'fallback' ? null : existing;
  }
  const authHeader = c.req.header('Authorization');
  const hasAuthHeader = Boolean(authHeader && authHeader.trim().length > 0);
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  const accessToken = hasAuthHeader ? bearerToken : getCookie(c, ACCESS_COOKIE);
  if (!accessToken) return null;

  const result = await verifyAccessTokenLocal(c.env, accessToken);
  c.set('verifiedJwt', result ?? 'invalid');
  return result && result !== 'fallback' ? result : null;
}

export function createPublicSupabase(env: Env): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Per-request user-scoped Supabase client. Enforces Postgres RLS policies (`quotes_user_manage_own`, `quotes_admin_manage`).
 */
export function createUserSupabase(env: Env, accessToken: string): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

/**
 * Service-role Supabase client — restricted strictly to `/api/admin/users/*` and profile role lookups.
 */
export function createAdminSupabase(env: Env): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export function setSessionCookies(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  accessToken: string,
  refreshToken?: string
): void {
  const isSecure = new URL(c.req.url).protocol === 'https:';
  setCookie(c, ACCESS_COOKIE, accessToken, {
    httpOnly: true,
    secure: isSecure,
    sameSite: 'Lax',
    path: '/',
    maxAge: ACCESS_MAX_AGE,
  });
  if (refreshToken) {
    setCookie(c, REFRESH_COOKIE, refreshToken, {
      httpOnly: true,
      secure: isSecure,
      sameSite: 'Lax',
      path: '/',
      maxAge: REFRESH_MAX_AGE,
    });
  }
}

export function clearSessionCookies(c: Context<{ Bindings: Env; Variables: AppVariables }>): void {
  const isSecure = new URL(c.req.url).protocol === 'https:';
  deleteCookie(c, ACCESS_COOKIE, { path: '/', httpOnly: true, secure: isSecure, sameSite: 'Lax' });
  deleteCookie(c, REFRESH_COOKIE, { path: '/', httpOnly: true, secure: isSecure, sameSite: 'Lax' });
}

export class ProfileLookupError extends Error {
  status = 503;
  constructor(message = 'Unable to verify account permissions. Please retry.') {
    super(message);
    this.name = 'ProfileLookupError';
  }
}

export class ProfileNotFoundError extends Error {
  status = 401;
  constructor(message = 'Account no longer exists.') {
    super(message);
    this.name = 'ProfileNotFoundError';
  }
}

export async function fetchUserProfile(
  env: Env,
  userId: string,
  opts: { bypassCache?: boolean } = {}
): Promise<{
  role: UserRole;
  allowedSeries: ActiveDoorSeries[];
  fullName: string | null;
  preferredLanguage: string | null;
}> {
  const now = Date.now();
  if (!opts.bypassCache) {
    const cached = profileCache.get(userId);
    if (cached && now - cached.fetchedAt < PROFILE_CACHE_TTL_MS) {
      return {
        role: cached.role,
        allowedSeries: [...cached.allowedSeries],
        fullName: cached.fullName,
        preferredLanguage: cached.preferredLanguage,
      };
    }
  }

  const adminClient = createAdminSupabase(env);
  const { data, error } = await adminClient
    .from('profiles')
    .select('role, allowed_series, full_name, preferred_language, disabled_at')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    throw new ProfileLookupError(`Profile lookup failed: ${error.message}`);
  }
  if (!data || data.disabled_at) {
    profileCache.delete(userId);
    throw new ProfileNotFoundError(data?.disabled_at ? 'Account has been deactivated.' : 'Account no longer exists.');
  }

  const role = normalizeUserRole(data.role);
  const allowedSeries =
    role === 'sysadmin' ? [...ALL_ACTIVE_DOOR_SERIES] : normalizeAllowedSeries(data.allowed_series);
  const fullName =
    typeof data.full_name === 'string' && data.full_name.trim().length > 0 ? data.full_name.trim() : null;
  const preferredLanguage =
    typeof data.preferred_language === 'string' && data.preferred_language.trim().length > 0
      ? data.preferred_language.trim()
      : null;

  if (profileCache.size >= PROFILE_CACHE_MAX_ENTRIES) {
    const firstKey = profileCache.keys().next().value;
    if (firstKey) profileCache.delete(firstKey);
  }
  profileCache.set(userId, {
    role,
    allowedSeries: [...allowedSeries],
    fullName,
    preferredLanguage,
    fetchedAt: Date.now(),
  });

  return { role, allowedSeries, fullName, preferredLanguage };
}

function isRefreshTokenAlreadyUsed(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '').toLowerCase();
  const msg = String(err.message || '').toLowerCase();
  return code === 'refresh_token_already_used' || msg.includes('already used');
}

/**
 * Refreshes the session directly from the HttpOnly refresh cookie without calling `getUser` first.
 * Does not clear cookies on `refresh_token_already_used` so a lost race does not wipe a freshly rotated token.
 */
export async function refreshActorFromCookie(
  c: Context<{ Bindings: Env; Variables: AppVariables }>
): Promise<ActorContext | null> {
  const refreshToken = getCookie(c, REFRESH_COOKIE);
  if (!refreshToken) return null;

  const pubClient = createPublicSupabase(c.env);
  const { data: refreshed, error: refreshErr } = await pubClient.auth.refreshSession({
    refresh_token: refreshToken,
  });

  if (!refreshErr && refreshed.session && refreshed.user) {
    const accessToken = refreshed.session.access_token;
    try {
      const profile = await fetchUserProfile(c.env, refreshed.user.id, { bypassCache: true });
      setSessionCookies(c, accessToken, refreshed.session.refresh_token);
      return {
        userId: refreshed.user.id,
        email: refreshed.user.email,
        fullName: profile.fullName,
        preferredLanguage: profile.preferredLanguage,
        role: profile.role,
        allowedSeries: profile.allowedSeries,
        accessToken,
      };
    } catch (err) {
      if (err instanceof ProfileNotFoundError) {
        clearSessionCookies(c);
        return null;
      }
      throw err;
    }
  }

  if (!isRefreshTokenAlreadyUsed(refreshErr)) {
    clearSessionCookies(c);
  }
  return null;
}

/**
 * Resolves caller identity from HttpOnly cookies or Bearer header fallback.
 * Inline refresh is disabled by default on normal API routes so concurrent expired-token requests
 * return 401 and coalesce through the frontend's cross-tab single-flight `/api/auth/refresh` lock.
 */
export async function resolveActor(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  opts: { allowInlineRefresh?: boolean } = {}
): Promise<ActorContext | null> {
  const authHeader = c.req.header('Authorization');
  const hasAuthHeader = Boolean(authHeader && authHeader.trim().length > 0);
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  const accessToken = hasAuthHeader ? bearerToken : getCookie(c, ACCESS_COOKIE);

  if (accessToken) {
    let cachedVerify = c.get('verifiedJwt');
    if (cachedVerify === undefined) {
      const verified = await verifyAccessTokenLocal(c.env, accessToken);
      cachedVerify = verified ?? 'invalid';
      c.set('verifiedJwt', cachedVerify);
    }

    if (cachedVerify && cachedVerify !== 'invalid' && cachedVerify !== 'fallback') {
      try {
        const profile = await fetchUserProfile(c.env, cachedVerify.userId);
        return {
          userId: cachedVerify.userId,
          email: cachedVerify.email,
          fullName: profile.fullName,
          preferredLanguage: profile.preferredLanguage,
          role: profile.role,
          allowedSeries: profile.allowedSeries,
          accessToken,
        };
      } catch (err) {
        if (err instanceof ProfileNotFoundError) {
          clearSessionCookies(c);
          return null;
        }
        throw err;
      }
    }

    // Legacy HS256 fallback only
    if (cachedVerify === 'fallback') {
      const pubClient = createPublicSupabase(c.env);
      const { data, error } = await pubClient.auth.getUser(accessToken);
      if (!error && data.user) {
        try {
          const profile = await fetchUserProfile(c.env, data.user.id);
          return {
            userId: data.user.id,
            email: data.user.email,
            fullName: profile.fullName,
            preferredLanguage: profile.preferredLanguage,
            role: profile.role,
            allowedSeries: profile.allowedSeries,
            accessToken,
          };
        } catch (err) {
          if (err instanceof ProfileNotFoundError) {
            clearSessionCookies(c);
            return null;
          }
          throw err;
        }
      }
    }
  }

  if (opts.allowInlineRefresh && !bearerToken) {
    return refreshActorFromCookie(c);
  }

  return null;
}

/**
 * CSRF protection for cookie-authenticated mutating requests (Origin / Sec-Fetch-Site verification).
 */
export const csrfGuard: MiddlewareHandler<{ Bindings: Env; Variables: AppVariables }> = async (c, next) => {
  const method = c.req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return next();
  }

  // If authenticated purely via non-empty Bearer header (non-cookie client), CSRF does not apply
  const authHeader = c.req.header('Authorization');
  if (authHeader?.startsWith('Bearer ') && authHeader.slice(7).trim().length > 0) {
    return next();
  }

  const origin = c.req.header('Origin');
  const fetchSite = c.req.header('Sec-Fetch-Site');
  const requestOrigin = new URL(c.req.url).origin;
  const allowed = (c.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  // Reject cookie-authenticated mutations when neither Origin nor Sec-Fetch-Site is supplied
  if (!origin && !fetchSite) {
    logJson('warn', {
      requestId: c.get('requestId'),
      event: 'csrf_headers_missing',
      path: c.req.path,
    });
    return c.json({ error: 'Missing Origin or Sec-Fetch-Site header' }, 403);
  }

  if (origin && origin !== requestOrigin && !allowed.includes(origin)) {
    logJson('warn', {
      requestId: c.get('requestId'),
      event: 'csrf_origin_blocked',
      origin,
      requestOrigin,
    });
    return c.json({ error: 'Invalid request origin' }, 403);
  }

  if (!origin && fetchSite !== 'same-origin') {
    return c.json({ error: 'Cross-site state mutation rejected' }, 403);
  }

  if (fetchSite && fetchSite === 'cross-site' && (!origin || !allowed.includes(origin))) {
    return c.json({ error: 'Cross-site state mutation rejected' }, 403);
  }

  return next();
};

export const requireAuth: MiddlewareHandler<{ Bindings: Env; Variables: AppVariables }> = async (c, next) => {
  try {
    const actor = await resolveActor(c, { allowInlineRefresh: false });
    if (!actor) {
      return c.json({ error: 'Authentication required' }, 401);
    }
    c.set('actor', actor);
    return next();
  } catch (err) {
    if (err instanceof ProfileLookupError) {
      logJson('error', {
        requestId: c.get('requestId'),
        event: 'auth_profile_lookup_error',
        message: err.message,
      });
      return c.json({ error: err.message }, 503);
    }
    throw err;
  }
};

export const requireAdminOrSysAdmin: MiddlewareHandler<{ Bindings: Env; Variables: AppVariables }> = async (
  c,
  next
) => {
  const actor = c.get('actor');
  if (!actor) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  // Always bypass isolate-local profile cache on privileged admin routes (B3)
  try {
    const live = await fetchUserProfile(c.env, actor.userId, { bypassCache: true });
    actor.role = live.role;
    actor.allowedSeries = live.allowedSeries;
    actor.fullName = live.fullName;
  } catch (err) {
    if (err instanceof ProfileNotFoundError) {
      clearSessionCookies(c);
      return c.json({ error: 'Authentication required' }, 401);
    }
    if (err instanceof ProfileLookupError) {
      return c.json({ error: err.message }, 503);
    }
    throw err;
  }
  if (!hasRoleAtLeast(actor.role, 'admin')) {
    logJson('warn', {
      requestId: c.get('requestId'),
      event: 'rbac_admin_denied',
      actorUserId: actor.userId,
      actorRole: actor.role,
      path: c.req.path,
    });
    return c.json({ error: 'Access forbidden: Admins only' }, 403);
  }
  return next();
};

export const requireSysAdmin: MiddlewareHandler<{ Bindings: Env; Variables: AppVariables }> = async (
  c,
  next
) => {
  const actor = c.get('actor');
  if (!actor) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  try {
    const live = await fetchUserProfile(c.env, actor.userId, { bypassCache: true });
    actor.role = live.role;
    actor.allowedSeries = live.allowedSeries;
    actor.fullName = live.fullName;
  } catch (err) {
    if (err instanceof ProfileNotFoundError) {
      clearSessionCookies(c);
      return c.json({ error: 'Authentication required' }, 401);
    }
    if (err instanceof ProfileLookupError) {
      return c.json({ error: err.message }, 503);
    }
    throw err;
  }
  if (!hasRoleAtLeast(actor.role, 'sysadmin')) {
    logJson('warn', {
      requestId: c.get('requestId'),
      event: 'rbac_sysadmin_denied',
      actorUserId: actor.userId,
      actorRole: actor.role,
      path: c.req.path,
    });
    return c.json({ error: 'Access forbidden: SysAdmin only' }, 403);
  }
  return next();
};
