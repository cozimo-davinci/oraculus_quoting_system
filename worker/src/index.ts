import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import type { Env, AppVariables, RateLimitBinding } from './env';
import { logJson } from './env';
import { csrfGuard, peekVerifiedJwt } from './auth/session';
import { authRoutes } from './routes/auth';
import { quoteRoutes } from './routes/quotes';
import { addressRoutes } from './routes/address';
import { adminUserRoutes } from './routes/adminUsers';
import { supportRoutes } from './routes/support';
import { chatRoutes } from './routes/chat';
import { inboxRoutes } from './routes/inbox';
import { realtimeRoutes } from './routes/realtime';
import { catalogPublicRoutes, adminVaultRoutes } from './routes/vault';
import { whisperRoutes } from './ai/whisper';
import { agentRoutes } from './ai/agent';
import { runSupabaseKeepalive } from './services/keepalive';
import { processOfflineEmailDigests } from './services/notificationService';
import { getActiveCatalog, getCachedCatalogVersion } from './services/vaultService';

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

// Lightweight isolate-local sliding-window limiter used when Workers Rate Limiting binding is absent
const localRateBuckets = new Map<string, { count: number; resetAt: number }>();
function checkLocalRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = localRateBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    if (localRateBuckets.size > 5000) localRateBuckets.clear();
    localRateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= maxRequests) return false;
  bucket.count += 1;
  return true;
}

// Request correlation ID & structured latency logging (skip header mutation on immutable 101 WebSocket upgrades)
app.use('/api/*', async (c, next) => {
  const requestId = c.req.header('cf-ray') || crypto.randomUUID();
  c.set('requestId', requestId);
  const isWsUpgrade = c.req.path === '/api/realtime/ws';
  if (!isWsUpgrade) {
    c.header('X-Request-Id', requestId);
  }

  const startedAt = Date.now();
  await next();

  if (!isWsUpgrade && c.res.status !== 101) {
    if (c.req.method !== 'OPTIONS' && c.res.status >= 200 && c.res.status < 300 && !c.res.headers.get('X-Catalog-Version')) {
      const cachedVer = getCachedCatalogVersion();
      if (cachedVer) {
        c.header('X-Catalog-Version', cachedVer);
      }
    }
  }

  logJson('info', {
    requestId,
    event: 'http_request',
    method: c.req.method,
    path: c.req.path,
    status: c.res.status,
    durationMs: Date.now() - startedAt,
    actorUserId: c.get('actor')?.userId,
    actorRole: c.get('actor')?.role,
  });
});

app.use('/api/*', async (c, next) => {
  if (c.req.path === '/api/realtime/ws') return next();
  return secureHeaders()(c, next);
});

// Strict CORS — same-origin in production; explicit allowlist only via ALLOWED_ORIGINS (never default to localhost in prod)
app.use('/api/*', async (c, next) => {
  if (c.req.path === '/api/realtime/ws') return next();
  const allowed = (c.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const requestOrigin = new URL(c.req.url).origin;

  const middleware = cors({
    origin: (origin) => {
      if (!origin) return requestOrigin;
      if (origin === requestOrigin || allowed.includes(origin)) return origin;
      return '';
    },
    credentials: true,
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Quote-Session-Id', 'X-Quote-Lock-Epoch', 'Range'],
    exposeHeaders: ['X-Catalog-Version', 'X-Request-Id', 'X-Idempotent-Replay', 'Content-Range', 'Accept-Ranges'],
  });
  return middleware(c, next);
});

async function enforceRateLimit(
  binding: RateLimitBinding | undefined,
  key: string,
  fallbackMax: number
): Promise<boolean> {
  if (binding) {
    return (await binding.limit({ key })).success;
  }
  return checkLocalRateLimit(key, fallbackMax, 60_000);
}

// Native per-PoP Workers Rate Limiting on all /api/* routes (keyed by verified userId when authenticated, IP otherwise)
app.use('/api/*', async (c, next) => {
  if (c.req.method === 'OPTIONS') return next();
  const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const path = c.req.path;
  const method = c.req.method.toUpperCase();
  const isRead = method === 'GET' || method === 'HEAD';
  const isAuthAttempt = (path === '/api/auth/login' || path === '/api/auth/refresh') && method === 'POST';

  if (isAuthAttempt) {
    const ok = await enforceRateLimit(c.env.AUTH_RATE_LIMITER, `auth:ip:${ip}`, 15);
    if (!ok) {
      c.header('Retry-After', '60');
      c.header('X-RateLimit-Limit', '15');
      return c.json({ error: 'Too many authentication attempts. Please wait a minute.' }, 429);
    }
    return next();
  }

  const verified = await peekVerifiedJwt(c);
  const subject = verified ? `u:${verified.userId}` : `ip:${ip}`;

  const isPresenceRoute =
    (path.startsWith('/api/quotes/') &&
      (path.endsWith('/presence') || path.endsWith('/lock') || path.endsWith('/leave'))) ||
    path === '/api/inbox/heartbeat' ||
    path.startsWith('/api/realtime/');

  if (isPresenceRoute) {
    const ok = await enforceRateLimit(c.env.PRESENCE_RATE_LIMITER, `pres:${subject}`, 120);
    if (!ok) {
      c.header('Retry-After', '10');
      c.header('X-RateLimit-Limit', '120');
      return c.json({ error: 'Presence rate limit exceeded. Slowing down.' }, 429);
    }
  } else if (path.endsWith('/pdf') || path === '/api/quotes/preview-pdf') {
    const ok = await enforceRateLimit(c.env.PDF_RATE_LIMITER, `pdf:${subject}`, 20);
    if (!ok) {
      c.header('Retry-After', '30');
      c.header('X-RateLimit-Limit', '20');
      return c.json({ error: 'Too many PDF requests. Please slow down.' }, 429);
    }
  } else if (
    (path.startsWith('/api/ai/') && !isRead) ||
    ((path.startsWith('/api/support/') || path.startsWith('/api/chat/')) && path.endsWith('/translate') && !isRead)
  ) {
    const ok = await enforceRateLimit(c.env.AI_RATE_LIMITER, `ai:${subject}`, 30);
    if (!ok) {
      c.header('Retry-After', '30');
      c.header('X-RateLimit-Limit', '30');
      return c.json({ error: 'Too many AI requests. Please slow down.' }, 429);
    }
  } else if (
    (path === '/api/support/attachments/sign' ||
      path === '/api/chat/attachments/init' ||
      (path.startsWith('/api/chat/attachments/') && path.endsWith('/upload'))) &&
    !isRead
  ) {
    const ok = await enforceRateLimit(c.env.PDF_RATE_LIMITER, `chat_up:${subject}`, 20);
    if (!ok) {
      c.header('Retry-After', '30');
      c.header('X-RateLimit-Limit', '20');
      return c.json({ error: 'Too many attachment upload requests. Please slow down.' }, 429);
    }
  } else if (path.startsWith('/api/chat/') || path.startsWith('/api/inbox/')) {
    if (isRead) {
      const ok = await enforceRateLimit(c.env.CHAT_READ_RATE_LIMITER, `chat_r:${subject}`, 240);
      if (!ok) {
        c.header('Retry-After', '10');
        c.header('X-RateLimit-Limit', '240');
        return c.json({ error: 'Too many chat/inbox reads. Please slow down.' }, 429);
      }
    } else {
      const ok = await enforceRateLimit(c.env.CHAT_RATE_LIMITER, `chat_w:${subject}`, 120);
      if (!ok) {
        c.header('Retry-After', '15');
        c.header('X-RateLimit-Limit', '120');
        return c.json({ error: 'Too many chat/inbox actions. Please slow down.' }, 429);
      }
    }
  } else if (path.startsWith('/api/address/')) {
    const ok = await enforceRateLimit(c.env.ADDRESS_RATE_LIMITER, `addr:${subject}`, 40);
    if (!ok) {
      c.header('Retry-After', '30');
      c.header('X-RateLimit-Limit', '40');
      return c.json({ error: 'Too many address lookups. Please slow down.' }, 429);
    }
  } else if (!isRead) {
    const ok = await enforceRateLimit(c.env.API_RATE_LIMITER, `mut:${subject}`, 90);
    if (!ok) {
      c.header('Retry-After', '15');
      c.header('X-RateLimit-Limit', '90');
      return c.json({ error: 'Too many requests. Please slow down.' }, 429);
    }
  } else {
    const ok = await enforceRateLimit(c.env.API_READ_RATE_LIMITER, `read:${subject}`, 180);
    if (!ok) {
      c.header('Retry-After', '15');
      c.header('X-RateLimit-Limit', '180');
      return c.json({ error: 'Too many requests. Please slow down.' }, 429);
    }
  }
  return next();
});

// Strict HTTP body size limits before c.req.json() parses payloads (prevents 128 MB isolate OOM)
const onBodyTooLarge = (c: { json: (body: unknown, status: 413) => Response }) =>
  c.json({ error: 'Request payload is too large' }, 413);
app.use('/api/auth/*', bodyLimit({ maxSize: 16 * 1024, onError: onBodyTooLarge }));
app.use('/api/address/*', bodyLimit({ maxSize: 16 * 1024, onError: onBodyTooLarge }));
app.use('/api/quotes/*', async (c, next) => {
  const method = c.req.method.toUpperCase();
  const path = c.req.path;
  const maxSize =
    method === 'PATCH'
      ? 16 * 1024
      : path.endsWith('/presence') || path.endsWith('/lock') || path.endsWith('/leave')
        ? 8 * 1024
        : path.endsWith('/pdf') || path.endsWith('/duplicate')
          ? 32 * 1024
          : 1024 * 1024;
  return bodyLimit({ maxSize, onError: onBodyTooLarge })(c, next);
});
app.use('/api/support/*', bodyLimit({ maxSize: 64 * 1024, onError: onBodyTooLarge }));
app.use('/api/chat/*', async (c, next) => {
  if (c.req.method.toUpperCase() === 'PUT' && c.req.path.endsWith('/upload')) {
    return bodyLimit({ maxSize: 11 * 1024 * 1024, onError: onBodyTooLarge })(c, next);
  }
  return bodyLimit({ maxSize: 64 * 1024, onError: onBodyTooLarge })(c, next);
});
app.use('/api/inbox/*', bodyLimit({ maxSize: 32 * 1024, onError: onBodyTooLarge }));
app.use('/api/realtime/*', bodyLimit({ maxSize: 8 * 1024, onError: onBodyTooLarge }));
app.use('/api/admin/*', bodyLimit({ maxSize: 512 * 1024, onError: onBodyTooLarge }));
app.use('/api/ai/transcribe', bodyLimit({ maxSize: 12 * 1024 * 1024, onError: onBodyTooLarge }));
app.use('/api/ai/*', async (c, next) => {
  if (c.req.path === '/api/ai/transcribe') return next();
  return bodyLimit({ maxSize: 256 * 1024, onError: onBodyTooLarge })(c, next);
});

// CSRF protection on cookie-authenticated mutations
app.use('/api/*', csrfGuard);

// Health / readiness check (minimal payload; never leaks secret values or internal binding inventory)
app.get('/api/health', async (c) => {
  const activeCat = await getActiveCatalog(c.env);
  return c.json({
    ok: true,
    catalogVersion: activeCat.version,
  });
});

// Phase 1 API routes
app.route('/api/auth', authRoutes);
app.route('/api/quotes', quoteRoutes);
app.route('/api/address', addressRoutes);
app.route('/api/admin/users', adminUserRoutes);
app.route('/api/support', supportRoutes);
app.route('/api/chat', chatRoutes);
app.route('/api/inbox', inboxRoutes);
app.route('/api/realtime', realtimeRoutes);
app.route('/api/catalog', catalogPublicRoutes);
app.route('/api/admin/vault', adminVaultRoutes);

// Phase 2 AI & Voice routes
app.route('/api/ai', whisperRoutes);
app.route('/api/ai', agentRoutes);

// Return JSON 404 for unknown /api/* routes instead of falling through to SPA index.html
app.all('/api/*', (c) => c.json({ error: 'API route not found' }, 404));

// Fall through to Cloudflare Workers Static Assets (React SPA)
app.all('*', async (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('Static assets binding not configured', 404);
});

export { QuoteAgentWorkflow } from './ai/workflow';
export { WorkspaceRealtimeHub } from './realtime/hub';

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    if (controller.cron === '*/5 * * * *') {
      ctx.waitUntil(processOfflineEmailDigests(env, controller.cron));
      return;
    }
    ctx.waitUntil(
      Promise.all([
        runSupabaseKeepalive(env, controller.cron),
        processOfflineEmailDigests(env, controller.cron),
      ])
    );
  },
};
