import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { z } from 'zod';
import { LoginSchema, UpdateOwnProfileSchema } from '@sliding-doors/shared';
import type { Env, AppVariables } from '../env';
import { logJson } from '../env';
import {
  ACCESS_COOKIE,
  createAdminSupabase,
  createPublicSupabase,
  fetchUserProfile,
  invalidateProfileCache,
  peekVerifiedJwt,
  setSessionCookies,
  clearSessionCookies,
  resolveActor,
  refreshActorFromCookie,
  ProfileLookupError,
  ProfileNotFoundError,
} from '../auth/session';
import { forceDisconnectUserSockets } from '../realtime/client';

export const authRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

// POST /api/auth/login — signs in with publishable key and sets HttpOnly session cookies
authRoutes.post('/login', async (c) => {
  const requestId = c.get('requestId');
  try {
    const body = await c.req.json();
    const { email, password } = LoginSchema.parse(body);

    // Per-email login throttling alongside IP limiter (N2: protects against credential stuffing & shared-NAT gaps)
    if (c.env.AUTH_RATE_LIMITER) {
      const emailKey = `auth:email:${email.trim().toLowerCase()}`;
      const { success } = await c.env.AUTH_RATE_LIMITER.limit({ key: emailKey });
      if (!success) {
        c.header('Retry-After', '60');
        return c.json({ error: 'Too many login attempts for this account. Please wait a minute.' }, 429);
      }
    }

    const authClient = createPublicSupabase(c.env);
    const { data, error } = await authClient.auth.signInWithPassword({ email, password });

    if (error || !data.session || !data.user) {
      logJson('warn', { requestId, event: 'auth_login_failed', email });
      return c.json({ error: error?.message || 'Invalid email or password' }, 401);
    }

    const profile = await fetchUserProfile(c.env, data.user.id, { bypassCache: true });
    setSessionCookies(c, data.session.access_token, data.session.refresh_token);

    logJson('info', {
      requestId,
      event: 'auth_login_success',
      actorUserId: data.user.id,
      actorRole: profile.role,
    });

    return c.json({
      user: {
        id: data.user.id,
        email: data.user.email,
        fullName: profile.fullName,
        preferredLanguage: profile.preferredLanguage,
        role: profile.role,
        allowedSeries: profile.allowedSeries,
      },
    });
  } catch (err) {
    if (err instanceof ProfileNotFoundError) {
      clearSessionCookies(c);
      return c.json({ error: 'Account is disabled or no longer exists.' }, 401);
    }
    if (err instanceof ProfileLookupError) {
      return c.json({ error: err.message }, 503);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid login payload', issues: err.issues }, 400);
    }
    logJson('error', { requestId, event: 'auth_login_error', message: (err as Error).message });
    return c.json({ error: 'Internal Server Error' }, 500);
  }
});

// GET /api/auth/me — validates cookie session (inline refresh disabled; client coalesces via POST /api/auth/refresh)
authRoutes.get('/me', async (c) => {
  try {
    const actor = await resolveActor(c, { allowInlineRefresh: false });
    if (!actor) {
      return c.json({ authenticated: false, user: null }, 401);
    }
    return c.json({
      authenticated: true,
      user: {
        id: actor.userId,
        email: actor.email,
        fullName: actor.fullName ?? null,
        preferredLanguage: actor.preferredLanguage ?? null,
        role: actor.role,
        allowedSeries: actor.allowedSeries,
      },
    });
  } catch (err) {
    if (err instanceof ProfileNotFoundError) {
      clearSessionCookies(c);
      return c.json({ error: 'Account is disabled or no longer exists.' }, 401);
    }
    if (err instanceof ProfileLookupError) {
      return c.json({ error: err.message }, 503);
    }
    throw err;
  }
});

// POST /api/auth/refresh — explicit session refresh (skips getUser on expired token)
authRoutes.post('/refresh', async (c) => {
  try {
    const actor = await refreshActorFromCookie(c);
    if (!actor) {
      return c.json({ error: 'Session expired' }, 401);
    }
    return c.json({
      authenticated: true,
      user: {
        id: actor.userId,
        email: actor.email,
        fullName: actor.fullName ?? null,
        preferredLanguage: actor.preferredLanguage ?? null,
        role: actor.role,
        allowedSeries: actor.allowedSeries,
      },
    });
  } catch (err) {
    if (err instanceof ProfileNotFoundError) {
      clearSessionCookies(c);
      return c.json({ error: 'Account is disabled or no longer exists.' }, 401);
    }
    if (err instanceof ProfileLookupError) {
      return c.json({ error: err.message }, 503);
    }
    throw err;
  }
});

// PATCH /api/auth/me — allowlist update of caller's own full_name and/or preferred_language
authRoutes.patch('/me', async (c) => {
  try {
    const actor = await resolveActor(c, { allowInlineRefresh: false });
    if (!actor) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const body = await c.req.json();
    const parsed = UpdateOwnProfileSchema.parse(body);

    const patchFields: Record<string, string | null> = {};
    let nextFullName = actor.fullName ?? null;
    let nextPreferredLang = actor.preferredLanguage ?? null;

    if (parsed.fullName !== undefined) {
      nextFullName = parsed.fullName && parsed.fullName.trim().length > 0 ? parsed.fullName.trim() : null;
      patchFields.full_name = nextFullName;
    }
    if (parsed.preferredLanguage !== undefined) {
      nextPreferredLang = parsed.preferredLanguage ?? null;
      patchFields.preferred_language = nextPreferredLang;
    }

    const adminDb = createAdminSupabase(c.env);
    const { error } = await adminDb
      .from('profiles')
      .update(patchFields)
      .eq('id', actor.userId);
    if (error) {
      throw error;
    }

    invalidateProfileCache(actor.userId);
    return c.json({
      success: true,
      user: {
        id: actor.userId,
        email: actor.email,
        fullName: nextFullName,
        preferredLanguage: nextPreferredLang,
        role: actor.role,
        allowedSeries: actor.allowedSeries,
      },
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid profile update', issues: err.issues }, 400);
    }
    logJson('error', { requestId: c.get('requestId'), event: 'profile_update_error', message: (err as Error).message });
    return c.json({ error: 'Failed to update profile' }, 500);
  }
});

// POST /api/auth/logout — revokes Supabase session server-side, disconnects WS sockets & clears HttpOnly cookies
authRoutes.post('/logout', async (c) => {
  const verified = await peekVerifiedJwt(c);
  const accessToken = getCookie(c, ACCESS_COOKIE);
  clearSessionCookies(c);
  if (verified?.userId) {
    await forceDisconnectUserSockets(c.env, verified.userId, 'Signed out');
  }
  if (accessToken && c.env.SUPABASE_URL && c.env.SUPABASE_SECRET_KEY) {
    try {
      const adminDb = createAdminSupabase(c.env);
      await adminDb.auth.admin.signOut(accessToken, 'local');
    } catch {
      // Best-effort revocation; cookies are already cleared
    }
  }
  return c.json({ success: true });
});
