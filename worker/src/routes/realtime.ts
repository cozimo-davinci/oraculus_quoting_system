import { Hono } from 'hono';
import type { Env, AppVariables } from '../env';
import { logJson } from '../env';
import {
  clearSessionCookies,
  fetchUserProfile,
  ProfileLookupError,
  ProfileNotFoundError,
  requireAuth,
  resolveActor,
} from '../auth/session';
import { getRealtimeHubStub } from '../realtime/client';

export const realtimeRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

function isAllowedWsOrigin(c: { req: { url: string; header: (name: string) => string | undefined }; env: Env }): boolean {
  const origin = c.req.header('Origin');
  if (!origin) return false;
  const requestOrigin = new URL(c.req.url).origin;
  if (origin === requestOrigin) return true;
  const allowed = (c.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return allowed.includes(origin);
}

// POST /api/realtime/ticket — CSRF-protected single-use 30s WebSocket ticket minting with live profile check
realtimeRoutes.post('/ticket', requireAuth, async (c) => {
  const actor = c.get('actor')!;
  const stub = getRealtimeHubStub(c.env);
  if (!stub) {
    return c.json({ enabled: false, ticket: null });
  }

  // Always bypass isolate-local profileCache before minting a WS ticket so deactivated/demoted accounts cannot reconnect
  let liveRole = actor.role;
  try {
    const live = await fetchUserProfile(c.env, actor.userId, { bypassCache: true });
    liveRole = live.role;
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

  const res = await stub.fetch('https://realtime-hub/ticket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId: actor.userId, role: liveRole }),
  });
  if (!res.ok) {
    return c.json({ error: 'Unable to initialize realtime session' }, 503);
  }
  const data = (await res.json()) as { ticket: string; expiresAt: number };
  return c.json({ enabled: true, ...data });
});

// GET /api/realtime/ws — Origin-validated WebSocket upgrade authenticated via HttpOnly cookie + live profile + single-use ticket
realtimeRoutes.get('/ws', async (c) => {
  if (!isAllowedWsOrigin(c)) {
    logJson('warn', {
      requestId: c.get('requestId'),
      event: 'realtime_ws_origin_rejected',
      origin: c.req.header('Origin') || null,
    });
    return c.json({ error: 'Invalid WebSocket origin' }, 403);
  }

  let actor;
  try {
    actor = await resolveActor(c, { allowInlineRefresh: false });
    if (actor) {
      await fetchUserProfile(c.env, actor.userId, { bypassCache: true });
    }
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

  if (!actor) {
    return c.json({ error: 'Authentication required' }, 401);
  }

  const stub = getRealtimeHubStub(c.env);
  if (!stub) {
    return c.json({ error: 'Realtime hub not configured' }, 503);
  }

  const ticket = c.req.query('ticket') || '';
  const tabId = c.req.query('tabId') || crypto.randomUUID();
  const forwardUrl = new URL('https://realtime-hub/ws');
  forwardUrl.searchParams.set('userId', actor.userId);
  forwardUrl.searchParams.set('ticket', ticket);
  forwardUrl.searchParams.set('tabId', tabId);

  return stub.fetch(
    new Request(forwardUrl.toString(), {
      method: 'GET',
      headers: c.req.raw.headers,
    })
  );
});
