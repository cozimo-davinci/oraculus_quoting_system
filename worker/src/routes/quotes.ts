import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  MAX_QUOTE_OPTIONS,
  CopyLineItemToQuotesSchema,
  QuoteLeaveSchema,
  QuoteLockActionSchema,
  QuotePdfPostSchema,
  QuotePresenceHeartbeatSchema,
  ReassignQuoteSchema,
  SaveQuotePayloadSchema,
  UpdateQuoteMetaSchema,
  priceQuoteOptions,
  summarizeQuoteTotals,
} from '@sliding-doors/shared';
import type { Env, AppVariables } from '../env';
import { logJson } from '../env';
import { requireAuth, createAdminSupabase, fetchUserProfile } from '../auth/session';
import { AccessForbiddenError, assertAllowedSeries } from '../auth/access';
import { LockService, QuoteLockedError } from '../services/lockService';
import { QuoteService } from '../services/quoteService';
import { renderQuotePdfBytes } from '../services/pdfService';
import { getActiveCatalog, VaultUnavailableError } from '../services/vaultService';
import { emitGlobalActivity, emitPersonalNotification } from '../services/notificationService';
import { pushRealtimeEvent } from '../realtime/client';
import { extractFirstName } from '../services/messaging/textUtils';
import {
  canRevokeQuoteShare,
  filterUsersLosingQuoteAccess,
} from '../services/messaging/quoteSharePolicy';
import { hasRoleAtLeast, normalizeUserRole, type UserRole } from '@sliding-doors/shared';

export const quoteRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

quoteRoutes.use('*', requireAuth);

function formatTorontoDate(date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Toronto',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function getWaitUntil(
  c: Context<{ Bindings: Env; Variables: AppVariables }>
): ((promise: Promise<unknown>) => void) | undefined {
  try {
    return c.executionCtx.waitUntil.bind(c.executionCtx);
  } catch {
    return undefined;
  }
}

function respondQuoteLocked(c: Context<{ Bindings: Env; Variables: AppVariables }>, err: QuoteLockedError) {
  return c.json(
    {
      error: err.message,
      code: err.code,
      holderType: err.holderType,
      holderName: err.holderName,
      lockEpoch: err.lockEpoch,
      isSameUserOtherTab: err.isSameUserOtherTab,
      conversationId: err.conversationId,
    },
    423
  );
}

function parseSelectedOptionIds(raw: string | undefined): string[] | null {
  if (!raw || !raw.trim()) return null;
  const ids = Array.from(
    new Set(
      raw
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s.length <= 80)
    )
  ).slice(0, MAX_QUOTE_OPTIONS);
  return ids.length > 0 ? ids : null;
}

function parseIncludePricing(pricingQuery: string | undefined, modeQuery?: string): boolean {
  if (modeQuery && ['no-pricing', 'nopricing', 'specs', 'tech'].includes(modeQuery.toLowerCase())) {
    return false;
  }
  if (!pricingQuery) return true;
  const normalized = pricingQuery.trim().toLowerCase();
  return !['false', '0', 'no', 'none', 'off'].includes(normalized);
}

function parseIncludeRepName(raw: string | undefined): boolean {
  if (!raw) return false;
  return ['true', '1', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

/**
 * Atomic up-front claim for `mutation_idempotency_keys` (M6, N3).
 * Deletes expired or stale in-progress rows first, then claims with `INSERT` (unique constraint prevents races).
 */
async function claimMutationIdempotency(
  env: Env,
  userId: string,
  scope: string,
  key: string,
  requestHash: string
): Promise<
  | { state: 'claimed' }
  | { state: 'in_progress' }
  | { state: 'conflict' }
  | { state: 'replay'; status: number; body: Record<string, unknown> }
> {
  const adminDb = createAdminSupabase(env);
  const nowIso = new Date().toISOString();
  const staleInProgressIso = new Date(Date.now() - 2 * 60 * 1000).toISOString();

  // Remove expired or abandoned in-progress rows for this exact key so retries after expiry succeed (N3)
  await adminDb
    .from('mutation_idempotency_keys')
    .delete()
    .eq('user_id', userId)
    .eq('scope', scope)
    .eq('idempotency_key', key)
    .or(`expires_at.lt.${nowIso},and(status.eq.in_progress,created_at.lt.${staleInProgressIso})`);

  const { error: insertErr } = await adminDb.from('mutation_idempotency_keys').insert({
    user_id: userId,
    scope,
    idempotency_key: key,
    request_hash: requestHash,
    status: 'in_progress',
    response_status: 200,
    response_body: {},
    expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  });

  if (!insertErr) {
    return { state: 'claimed' };
  }

  // Unique constraint collision: another request already claimed or completed this key
  const { data: existing } = await adminDb
    .from('mutation_idempotency_keys')
    .select('request_hash, status, response_status, response_body')
    .eq('user_id', userId)
    .eq('scope', scope)
    .eq('idempotency_key', key)
    .maybeSingle();

  if (!existing) return { state: 'in_progress' };
  if (existing.request_hash !== requestHash) return { state: 'conflict' };
  if (existing.status === 'in_progress') return { state: 'in_progress' };
  return {
    state: 'replay',
    status: Number(existing.response_status || 200),
    body: (existing.response_body || {}) as Record<string, unknown>,
  };
}

/**
 * Atomic up-front claim for `quote_idempotency_keys` (M6, N3).
 */
async function claimQuoteIdempotency(
  env: Env,
  userId: string,
  quoteId: string,
  key: string,
  requestHash: string
): Promise<
  | { state: 'claimed' }
  | { state: 'in_progress' }
  | { state: 'conflict' }
  | { state: 'replay'; status: number; body: Record<string, unknown> }
> {
  const adminDb = createAdminSupabase(env);
  const nowIso = new Date().toISOString();
  const staleInProgressIso = new Date(Date.now() - 2 * 60 * 1000).toISOString();

  await adminDb
    .from('quote_idempotency_keys')
    .delete()
    .eq('user_id', userId)
    .eq('quote_id', quoteId)
    .eq('idempotency_key', key)
    .or(`expires_at.lt.${nowIso},and(status.eq.in_progress,created_at.lt.${staleInProgressIso})`);

  const { error: insertErr } = await adminDb.from('quote_idempotency_keys').insert({
    user_id: userId,
    quote_id: quoteId,
    idempotency_key: key,
    request_hash: requestHash,
    status: 'in_progress',
    response_status: 200,
    response_body: {},
    expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  });

  if (!insertErr) return { state: 'claimed' };

  const { data: existing } = await adminDb
    .from('quote_idempotency_keys')
    .select('request_hash, status, response_status, response_body')
    .eq('user_id', userId)
    .eq('quote_id', quoteId)
    .eq('idempotency_key', key)
    .maybeSingle();

  if (!existing) return { state: 'in_progress' };
  if (existing.request_hash !== requestHash) return { state: 'conflict' };
  if (existing.status === 'in_progress') return { state: 'in_progress' };
  return {
    state: 'replay',
    status: Number(existing.response_status || 200),
    body: (existing.response_body || {}) as Record<string, unknown>,
  };
}

// GET /api/quotes — paginated summary list (RLS: admin sees all, employee sees own/assigned/prior; NEVER attaches companyCost)
quoteRoutes.get('/', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  try {
    const rawPage = Number(c.req.query('page') || 1);
    const rawLimit = Number(c.req.query('limit') || 20);
    const page = Number.isFinite(rawPage) ? Math.max(1, Math.trunc(rawPage)) : 1;
    const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.trunc(rawLimit))) : 20;
    const search = (c.req.query('search') || '').slice(0, 200);
    const rawStatus = c.req.query('status');
    const statusParam: 'draft' | 'saved' | 'all' =
      rawStatus === 'draft' || rawStatus === 'saved' || rawStatus === 'all' ? rawStatus : 'saved';
    const series = c.req.query('series') || undefined;
    const date = c.req.query('date') || undefined;
    const userId = c.req.query('userId') || undefined;
    const rawSortBy = c.req.query('sortBy');
    const rawSortDir = c.req.query('sortDir');
    const sortBy =
      rawSortBy === 'total' || rawSortBy === 'created_at' || rawSortBy === 'updated_at'
        ? rawSortBy
        : 'updated_at';
    const sortDir = rawSortDir === 'asc' ? 'asc' : 'desc';

    const result = await QuoteService.listQuotes(c.env, actor, {
      page,
      limit,
      search,
      status: statusParam || 'saved',
      series,
      date,
      userId,
      sharedWithMe: c.req.query('sharedWithMe') === 'true',
      sortBy,
      sortDir,
      requestId,
    });

    c.header('X-Catalog-Version', result.catalogVersion);
    return c.json(result);
  } catch (err) {
    logJson('error', {
      requestId,
      event: 'quotes_list_error',
      actorUserId: actor.userId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to fetch quotes' }, 500);
  }
});

// GET /api/quotes/owners — restricted { id, full_name } list for Dashboard owner filter (never leaks email/role)
quoteRoutes.get('/owners', async (c) => {
  const actor = c.get('actor')!;
  try {
    const users = await QuoteService.listAssignableUsers(c.env, actor, []);
    return c.json({ users });
  } catch (err) {
    logJson('error', { requestId: c.get('requestId'), event: 'quote_owners_error', message: (err as Error).message });
    return c.json({ error: 'Failed to load quote owners' }, 500);
  }
});

// POST /api/quotes/preview-pdf — renders an ephemeral on-demand PDF without storing any file or DB row
quoteRoutes.post('/preview-pdf', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const includePricing = body.includePricing !== false;
    const validated = SaveQuotePayloadSchema.parse(body);
    if (!validated.options || validated.options.length === 0) {
      return c.json({ error: 'At least one door option is required for PDF preview' }, 400);
    }
    assertAllowedSeries(actor, validated.options);
    const activeCatalog = await getActiveCatalog(c.env, { verifyVersion: true, allowFallback: false });
    const priced = priceQuoteOptions(validated.options, activeCatalog);

    const origin = new URL(c.req.url).origin;
    const { pdfResponse, cacheHit } = await renderQuotePdfBytes(
      c.env,
      {
        quoteId: 'PREVIEW',
        quoteName: validated.quoteName || undefined,
        customerName: validated.customerName || undefined,
        email: validated.email || undefined,
        phone: validated.phone || undefined,
        address: validated.address || undefined,
        city: validated.city || undefined,
        province: validated.province || undefined,
        postalCode: validated.postalCode || undefined,
        notes: validated.notes || undefined,
        date: formatTorontoDate(),
        hstRate: activeCatalog.rates.hstRate,
        catalogVersion: priced.catalogVersion,
        options: priced.options,
        grandTotal: priced.grandTotal,
        includePricing,
      },
      requestId,
      origin,
      getWaitUntil(c)
    );

    return new Response(pdfResponse.body, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${includePricing ? 'Quote_Preview' : 'TechSpecs_Preview'}.pdf"`,
        'Cache-Control': 'no-store',
        'X-PDF-Cache': cacheHit ? 'HIT' : 'MISS',
        'X-PDF-Pricing': includePricing ? 'included' : 'omitted',
        'X-Catalog-Version': priced.catalogVersion,
      },
    });
  } catch (err) {
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code, disallowedSeries: err.disallowedSeries }, 403);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid quote payload', issues: err.issues }, 400);
    }
    if (err instanceof VaultUnavailableError) {
      return c.json({ error: err.message, code: err.code }, 503);
    }
    const status = (err as Error & { status?: number }).status || 500;
    const retryAfter = (err as Error & { retryAfter?: string }).retryAfter;
    if (retryAfter) c.header('Retry-After', retryAfter);
    logJson('error', { requestId, event: 'preview_pdf_error', actorUserId: actor.userId, message: (err as Error).message });
    return c.json({ error: (err as Error).message || 'Failed to render PDF preview' }, status as 429 | 500 | 503);
  }
});

// POST /api/quotes/copy-line-item — atomically copies one priced line item into up to 20 target quotes with partial-success reporting
quoteRoutes.post('/copy-line-item', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  let claimedKey: string | null = null;
  try {
    const rawIdemKey = c.req.header('Idempotency-Key')?.trim() || '';
    if (rawIdemKey.length > 128) {
      return c.json({ error: 'Idempotency-Key header exceeds 128 characters' }, 400);
    }

    const body = await c.req.json();
    const validated = CopyLineItemToQuotesSchema.parse(body);

    if (rawIdemKey) {
      const requestHash = await sha256Hex(JSON.stringify(validated));
      const claim = await claimMutationIdempotency(c.env, actor.userId, 'copy-line-item', rawIdemKey, requestHash);
      if (claim.state === 'conflict') {
        return c.json({ error: 'Idempotency-Key was already used with a different payload', code: 'IDEMPOTENCY_CONFLICT' }, 409);
      }
      if (claim.state === 'in_progress') {
        c.header('Retry-After', '2');
        return c.json({ error: 'An identical copy request is already in progress.', code: 'IDEMPOTENCY_IN_PROGRESS' }, 409);
      }
      if (claim.state === 'replay') {
        c.header('X-Idempotent-Replay', 'true');
        return c.json(claim.body, (claim.status || 200) as 200);
      }
      claimedKey = rawIdemKey;
    }

    const result = await QuoteService.copyLineItemToQuotes(c.env, actor, validated);
    const responseBody = { success: true, ...result };

    if (claimedKey) {
      const adminDb = createAdminSupabase(c.env);
      if (result.succeeded.length > 0) {
        await adminDb
          .from('mutation_idempotency_keys')
          .update({
            status: 'completed',
            response_status: 200,
            response_body: responseBody,
          })
          .eq('user_id', actor.userId)
          .eq('scope', 'copy-line-item')
          .eq('idempotency_key', claimedKey);
      } else {
        // M6: Do not cache 100%-failed transient LOCKED copy results for 24 hours
        await adminDb
          .from('mutation_idempotency_keys')
          .delete()
          .eq('user_id', actor.userId)
          .eq('scope', 'copy-line-item')
          .eq('idempotency_key', claimedKey);
      }
      claimedKey = null;
    }

    c.header('X-Catalog-Version', result.catalogVersion);
    return c.json(responseBody, 200);
  } catch (err) {
    if (claimedKey) {
      try {
        const adminDb = createAdminSupabase(c.env);
        await adminDb
          .from('mutation_idempotency_keys')
          .delete()
          .eq('user_id', actor.userId)
          .eq('scope', 'copy-line-item')
          .eq('idempotency_key', claimedKey);
      } catch {
        // ignore cleanup error
      }
    }
    if (err instanceof VaultUnavailableError) {
      return c.json({ error: err.message, code: err.code }, 503);
    }
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code, disallowedSeries: err.disallowedSeries }, 403);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid copy payload', issues: err.issues }, 400);
    }
    logJson('error', { requestId, event: 'quote_copy_line_item_error', message: (err as Error).message });
    return c.json({ error: 'Failed to copy line item to target quotes' }, 500);
  }
});

// POST /api/quotes — create new DB quote
quoteRoutes.post('/', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  try {
    const body = await c.req.json();
    const validated = SaveQuotePayloadSchema.parse(body);
    let created;
    try {
      created = await QuoteService.createQuote(c.env, actor, validated, validated.clientId);
    } catch (createErr) {
      const pgCode = (createErr as { code?: string })?.code;
      if (validated.clientId && pgCode === '23505') {
        const existing = await QuoteService.getQuoteHydrated(c.env, actor, validated.clientId);
        if (existing) {
          c.header('X-Catalog-Version', existing.catalogVersion);
          return c.json(
            {
              success: true,
              quoteId: existing.quote.id,
              quote: existing.quote,
              options: existing.options,
              grandTotal: existing.liveTotal,
              catalogVersion: existing.catalogVersion,
            },
            200
          );
        }
        // M6: Return 409 instead of 500 if clientId collides with another user's quote UUID
        return c.json({ error: 'Quote ID already exists', code: 'CLIENT_ID_CONFLICT' }, 409);
      }
      throw createErr;
    }
    logJson('info', {
      requestId,
      event: 'quote_created',
      actorUserId: actor.userId,
      actorRole: actor.role,
      quoteId: created.quote.id,
      grandTotal: created.grandTotal,
    });
    c.header('X-Catalog-Version', created.catalogVersion);
    return c.json({ success: true, ...created }, 201);
  } catch (err) {
    if (err instanceof VaultUnavailableError) {
      return c.json({ error: err.message, code: err.code }, 503);
    }
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code, disallowedSeries: err.disallowedSeries }, 403);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid quote payload', issues: err.issues }, 400);
    }
    logJson('error', { requestId, event: 'quote_create_error', message: (err as Error).message });
    return c.json({ error: 'Failed to create quote' }, 500);
  }
});

// GET /api/quotes/:id — hydrate single quote repriced live against latest catalog + delta + admin companyCost
quoteRoutes.get('/:id', async (c) => {
  const actor = c.get('actor')!;
  const quoteId = c.req.param('id');
  try {
    const hydrated = await QuoteService.getQuoteHydrated(c.env, actor, quoteId);
    if (!hydrated) {
      return c.json({ error: 'Quote not found' }, 404);
    }
    c.header('Cache-Control', 'no-store');
    c.header('X-Catalog-Version', hydrated.catalogVersion);
    return c.json(hydrated);
  } catch (err) {
    if (err instanceof VaultUnavailableError) {
      return c.json({ error: err.message, code: err.code }, 503);
    }
    logJson('error', { requestId: c.get('requestId'), event: 'quote_get_error', message: (err as Error).message });
    return c.json({ error: 'Failed to fetch quote' }, 500);
  }
});

// PUT /api/quotes/:id — atomic fenced update with server-side repricing, lock/version check, and atomic Idempotency-Key replay
quoteRoutes.put('/:id', async (c) => {
  const actor = c.get('actor')!;
  const quoteId = c.req.param('id');
  let claimedKey: string | null = null;
  try {
    const rawIdemKey = c.req.header('Idempotency-Key')?.trim() || '';
    if (rawIdemKey.length > 128) {
      return c.json({ error: 'Idempotency-Key header exceeds 128 characters' }, 400);
    }

    const body = await c.req.json();
    const validated = SaveQuotePayloadSchema.parse(body);

    if (rawIdemKey) {
      // M6: Exclude volatile transport/fencing fields from idempotency hash
      const { sessionId: _s, lockEpoch: _e, ...hashable } = validated;
      const requestHash = await sha256Hex(JSON.stringify(hashable));
      const claim = await claimQuoteIdempotency(c.env, actor.userId, quoteId, rawIdemKey, requestHash);

      if (claim.state === 'conflict') {
        return c.json({ error: 'Idempotency-Key was already used with a different payload', code: 'IDEMPOTENCY_CONFLICT' }, 409);
      }
      if (claim.state === 'in_progress') {
        c.header('Retry-After', '2');
        return c.json({ error: 'An identical save is already in progress.', code: 'IDEMPOTENCY_IN_PROGRESS' }, 409);
      }
      if (claim.state === 'replay') {
        const replayedBody = claim.body as {
          slim?: boolean;
          quoteId?: string;
          version?: number | null;
          updatedAt?: string | null;
          grandTotal?: number;
          catalogVersion?: string;
        };
        c.header('X-Idempotent-Replay', 'true');
        if (replayedBody?.slim) {
          const hydrated = await QuoteService.getQuoteHydrated(c.env, actor, quoteId);
          if (hydrated && (replayedBody.version == null || hydrated.quote.version === replayedBody.version)) {
            c.header('X-Catalog-Version', hydrated.catalogVersion);
            return c.json(
              {
                success: true,
                quote: hydrated.quote,
                options: hydrated.options,
                grandTotal: hydrated.liveTotal,
                catalogVersion: hydrated.catalogVersion,
                ...(hydrated.companyCost ? { companyCost: hydrated.companyCost } : {}),
              },
              200
            );
          }
          if (replayedBody.catalogVersion) {
            c.header('X-Catalog-Version', String(replayedBody.catalogVersion));
          }
          return c.json(
            {
              success: true,
              quote: {
                id: quoteId,
                version: replayedBody.version ?? null,
                updatedAt: replayedBody.updatedAt ?? null,
              },
              grandTotal: replayedBody.grandTotal,
              catalogVersion: replayedBody.catalogVersion,
            },
            200
          );
        }
        if (replayedBody?.catalogVersion) {
          c.header('X-Catalog-Version', String(replayedBody.catalogVersion));
        }
        return c.json(claim.body, (claim.status || 200) as 200);
      }
      claimedKey = rawIdemKey;
    }

    const updated = await QuoteService.updateQuote(c.env, actor, quoteId, validated);
    if (!updated) {
      if (claimedKey) {
        try {
          await createAdminSupabase(c.env)
            .from('quote_idempotency_keys')
            .delete()
            .eq('user_id', actor.userId)
            .eq('quote_id', quoteId)
            .eq('idempotency_key', claimedKey);
        } catch {
          // ignore cleanup error
        }
      }
      return c.json({ error: 'Quote not found or access forbidden' }, 404);
    }
    const responseBody = { success: true, ...updated };

    if (claimedKey) {
      try {
        const slimBody = {
          slim: true,
          quoteId,
          version: updated.quote.version ?? null,
          updatedAt: updated.quote.updatedAt ?? null,
          grandTotal: updated.grandTotal,
          catalogVersion: updated.catalogVersion,
        };
        await createAdminSupabase(c.env)
          .from('quote_idempotency_keys')
          .update({
            status: 'completed',
            response_status: 200,
            response_body: slimBody,
          })
          .eq('user_id', actor.userId)
          .eq('quote_id', quoteId)
          .eq('idempotency_key', claimedKey);
        claimedKey = null;
      } catch (idemErr) {
        logJson('warn', {
          requestId: c.get('requestId'),
          event: 'quote_idempotency_store_failed',
          message: (idemErr as Error).message,
        });
      }
    }

    c.header('X-Catalog-Version', updated.catalogVersion);

    if (validated.status !== 'draft') {
      const waitUntil = getWaitUntil(c);
      const qRec = updated.quote as Record<string, unknown>;
      const qName = String(qRec.quote_name || qRec.customer_name || `#${quoteId.slice(0, 8)}`);
      const actorName = extractFirstName(actor.fullName, actor.email, actor.role);
      const notifyTargets = Array.from(
        new Set(
          [String(qRec.created_by || ''), String(qRec.assigned_to || '')].filter(
            (uid) => uid.length > 0 && uid !== actor.userId
          )
        )
      );
      const work = (async () => {
        for (const uid of notifyTargets) {
          await emitPersonalNotification(c.env, {
            recipientUserId: uid,
            actorUserId: actor.userId,
            actorName,
            category: 'quote_updated',
            title: `${actorName} updated "${qName}"`,
            body: `New total: $${updated.grandTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            deepLink: `/calculator?quoteId=${quoteId}`,
            entityType: 'quote',
            entityId: quoteId,
            coalesceKey: `quote_updated:${quoteId}:${actor.userId}`,
            coalesceWindowSeconds: 600,
          });
        }
        await emitGlobalActivity(c.env, {
          audience: 'admin',
          category: 'quote_updated',
          actorUserId: actor.userId,
          actorName,
          title: `${actorName} saved "${qName}"`,
          body: `Total $${updated.grandTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
          deepLink: `/calculator?quoteId=${quoteId}`,
          entityType: 'quote',
          entityId: quoteId,
        });
      })();
      if (waitUntil) waitUntil(work);
    }

    return c.json(responseBody);
  } catch (err) {
    if (claimedKey) {
      try {
        await createAdminSupabase(c.env)
          .from('quote_idempotency_keys')
          .delete()
          .eq('user_id', actor.userId)
          .eq('quote_id', quoteId)
          .eq('idempotency_key', claimedKey);
      } catch {
        // ignore cleanup error
      }
    }
    if (err instanceof QuoteLockedError) {
      return respondQuoteLocked(c, err);
    }
    if (err instanceof VaultUnavailableError) {
      return c.json({ error: err.message, code: err.code }, 503);
    }
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code, disallowedSeries: err.disallowedSeries }, 403);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid quote payload', issues: err.issues }, 400);
    }
    const status = (err as Error & { status?: number }).status;
    if (status === 409) {
      const currentUpdatedAt = (err as Error & { currentUpdatedAt?: string | null }).currentUpdatedAt ?? null;
      const currentVersion = (err as Error & { currentVersion?: number | null }).currentVersion ?? null;
      return c.json({ error: (err as Error).message, code: 'CONFLICT', currentUpdatedAt, currentVersion }, 409);
    }
    if (status === 400) {
      return c.json({ error: (err as Error).message }, 400);
    }
    logJson('error', { requestId: c.get('requestId'), event: 'quote_update_error', message: (err as Error).message });
    return c.json({ error: 'Failed to update quote' }, 500);
  }
});

// PATCH /api/quotes/:id — atomic fenced rename / metadata update
quoteRoutes.patch('/:id', async (c) => {
  const actor = c.get('actor')!;
  const quoteId = c.req.param('id');
  try {
    const body = await c.req.json();
    const meta = UpdateQuoteMetaSchema.parse(body);
    const updated = await QuoteService.patchQuoteMeta(c.env, actor, quoteId, meta);
    if (!updated) {
      return c.json({ error: 'Quote not found or access forbidden' }, 404);
    }
    return c.json({ success: true, quote: updated });
  } catch (err) {
    if (err instanceof QuoteLockedError) {
      return respondQuoteLocked(c, err);
    }
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code }, 403);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid update fields', issues: err.issues }, 400);
    }
    const status = (err as Error & { status?: number }).status;
    if (status === 409) {
      const currentUpdatedAt = (err as Error & { currentUpdatedAt?: string | null }).currentUpdatedAt ?? null;
      const currentVersion = (err as Error & { currentVersion?: number | null }).currentVersion ?? null;
      return c.json({ error: (err as Error).message, code: 'CONFLICT', currentUpdatedAt, currentVersion }, 409);
    }
    if (status === 400) {
      return c.json({ error: (err as Error).message }, 400);
    }
    return c.json({ error: 'Failed to update quote' }, 500);
  }
});

// POST /api/quotes/:id/duplicate — clones an existing quote into a new draft with atomic idempotency claim
quoteRoutes.post('/:id/duplicate', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  const quoteId = c.req.param('id');
  const scope = `duplicate:${quoteId}`.slice(0, 128);
  let claimedKey: string | null = null;
  try {
    const rawIdemKey = c.req.header('Idempotency-Key')?.trim() || '';
    if (rawIdemKey.length > 128) {
      return c.json({ error: 'Idempotency-Key header exceeds 128 characters' }, 400);
    }

    if (rawIdemKey) {
      const requestHash = await sha256Hex(scope);
      const claim = await claimMutationIdempotency(c.env, actor.userId, scope, rawIdemKey, requestHash);
      if (claim.state === 'conflict') {
        return c.json({ error: 'Idempotency-Key was already used with a different payload', code: 'IDEMPOTENCY_CONFLICT' }, 409);
      }
      if (claim.state === 'in_progress') {
        c.header('Retry-After', '2');
        return c.json({ error: 'Duplication is already in progress.', code: 'IDEMPOTENCY_IN_PROGRESS' }, 409);
      }
      if (claim.state === 'replay') {
        const slim = claim.body as { quoteId?: string };
        c.header('X-Idempotent-Replay', 'true');
        if (slim?.quoteId) {
          const existing = await QuoteService.getQuoteHydrated(c.env, actor, slim.quoteId);
          if (existing) {
            c.header('X-Catalog-Version', existing.catalogVersion);
            return c.json(
              {
                success: true,
                quoteId: existing.quote.id,
                quote: existing.quote,
                options: existing.options,
                grandTotal: existing.liveTotal,
                catalogVersion: existing.catalogVersion,
              },
              200
            );
          }
        }
        return c.json({ success: true, ...slim }, 200);
      }
      claimedKey = rawIdemKey;
    }

    const duplicated = await QuoteService.duplicateQuote(c.env, actor, quoteId);
    if (!duplicated) {
      if (claimedKey) {
        try {
          await createAdminSupabase(c.env)
            .from('mutation_idempotency_keys')
            .delete()
            .eq('user_id', actor.userId)
            .eq('scope', scope)
            .eq('idempotency_key', claimedKey);
        } catch {
          // ignore cleanup error
        }
      }
      return c.json({ error: 'Quote not found or access forbidden' }, 404);
    }

    if (claimedKey) {
      try {
        await createAdminSupabase(c.env)
          .from('mutation_idempotency_keys')
          .update({
            status: 'completed',
            response_status: 201,
            response_body: {
              slim: true,
              quoteId: duplicated.quoteId,
              version: duplicated.quote.version ?? 1,
              updatedAt: duplicated.quote.updatedAt ?? null,
              grandTotal: duplicated.grandTotal,
              catalogVersion: duplicated.catalogVersion,
            },
          })
          .eq('user_id', actor.userId)
          .eq('scope', scope)
          .eq('idempotency_key', claimedKey);
      } catch {
        // ignore store error
      }
      claimedKey = null;
    }

    logJson('info', {
      requestId,
      event: 'quote_duplicated',
      actorUserId: actor.userId,
      sourceQuoteId: quoteId,
      newQuoteId: duplicated.quoteId,
      optionsCount: duplicated.options.length,
    });
    c.header('X-Catalog-Version', duplicated.catalogVersion);
    return c.json({ success: true, ...duplicated }, 201);
  } catch (err) {
    if (claimedKey) {
      try {
        await createAdminSupabase(c.env)
          .from('mutation_idempotency_keys')
          .delete()
          .eq('user_id', actor.userId)
          .eq('scope', scope)
          .eq('idempotency_key', claimedKey);
      } catch {
        // ignore cleanup error
      }
    }
    if (err instanceof VaultUnavailableError) {
      return c.json({ error: err.message, code: err.code }, 503);
    }
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code, disallowedSeries: err.disallowedSeries }, 403);
    }
    logJson('error', { requestId, event: 'quote_duplicate_error', quoteId, message: (err as Error).message });
    return c.json({ error: 'Failed to duplicate quote' }, 500);
  }
});

// GET /api/quotes/:id/assignable-users — lightweight picker (no 100-item repricing, 403 for read-only viewers)
quoteRoutes.get('/:id/assignable-users', async (c) => {
  const actor = c.get('actor')!;
  const quoteId = c.req.param('id');
  try {
    const meta = await QuoteService.getQuoteAssignableMeta(c.env, actor, quoteId);
    if (!meta) {
      return c.json({ error: 'Quote not found' }, 404);
    }
    if (!meta.canEdit) {
      return c.json({ error: 'You do not have permission to reassign this quote.' }, 403);
    }
    const users = await QuoteService.listAssignableUsers(c.env, actor, meta.requiredSeries);
    return c.json({
      users,
      requiredSeries: meta.requiredSeries,
      currentCreatedBy: meta.createdBy,
      currentCreatedByName: meta.createdByName,
      currentAssignedTo: meta.assignedTo,
      currentAssignedToName: meta.assignedToName,
    });
  } catch (err) {
    logJson('error', { requestId: c.get('requestId'), event: 'assignable_users_error', quoteId, message: (err as Error).message });
    return c.json({ error: 'Failed to load assignable users' }, 500);
  }
});

// POST /api/quotes/:id/reassign — atomically reassigns a quote via RPC (revokes demoted assignee's lock/AI run)
quoteRoutes.post('/:id/reassign', async (c) => {
  const actor = c.get('actor')!;
  const quoteId = c.req.param('id');
  try {
    const body = await c.req.json();
    const { targetUserId } = ReassignQuoteSchema.parse(body);
    const result = await QuoteService.reassignQuote(c.env, actor, quoteId, targetUserId);

    if (result.changed) {
      const waitUntil = getWaitUntil(c);
      const actorName = extractFirstName(actor.fullName, actor.email, actor.role);
      const reassignWork = (async () => {
        await emitPersonalNotification(c.env, {
          recipientUserId: targetUserId,
          actorUserId: actor.userId,
          actorName,
          category: 'quote_assigned',
          title: `${actorName} assigned a quote to you`,
          body: `Quote #${quoteId.slice(0, 8).toUpperCase()} is now assigned to you.`,
          deepLink: `/calculator?quoteId=${quoteId}`,
          entityType: 'quote',
          entityId: quoteId,
        });
        await emitGlobalActivity(c.env, {
          audience: 'admin',
          category: 'quote_assigned',
          actorUserId: actor.userId,
          actorName,
          title: `${actorName} reassigned quote #${quoteId.slice(0, 8).toUpperCase()}`,
          body: `Assigned to ${result.assignedToName || 'a teammate'}.`,
          deepLink: `/calculator?quoteId=${quoteId}`,
          entityType: 'quote',
          entityId: quoteId,
        });
      })();
      if (waitUntil) waitUntil(reassignWork);
      else await reassignWork;
    }

    return c.json({ success: true, ...result });
  } catch (err) {
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code }, 403);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid reassignment payload', issues: err.issues }, 400);
    }
    const status = (err as Error & { status?: number }).status;
    if (status === 404) {
      return c.json({ error: (err as Error).message }, 404);
    }
    logJson('error', { requestId: c.get('requestId'), event: 'quote_reassign_error', quoteId, message: (err as Error).message });
    return c.json({ error: 'Failed to reassign quote' }, 500);
  }
});

interface PdfChunkOptions {
  allOptionIds?: string[] | null;
  chunkIndex?: number;
  totalChunks?: number;
  optionOffset?: number;
  totalOptionsCount?: number;
  suppressFooter?: boolean;
}

async function handleQuotePdfExport(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  quoteId: string,
  includePricing: boolean,
  selectedIds: string[] | null,
  includeRepName: boolean,
  chunkOpts?: PdfChunkOptions
) {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  try {
    const hydrated = await QuoteService.getQuoteHydrated(c.env, actor, quoteId);
    if (!hydrated) {
      return c.json({ error: 'Quote not found' }, 404);
    }

    const exportOptions = selectedIds
      ? hydrated.options.filter((opt) => Boolean(opt.tabId && selectedIds.includes(opt.tabId)))
      : hydrated.options;

    if (exportOptions.length === 0) {
      return c.json({ error: 'No matching quote options found for PDF export' }, 400);
    }

    const activeCatalog = await getActiveCatalog(c.env);

    // For chunked exports, compute the authoritative Grand Total across all selected options (never client-supplied)
    const grandTotalSourceOptions =
      chunkOpts?.allOptionIds && chunkOpts.allOptionIds.length > 0
        ? hydrated.options.filter((opt) => Boolean(opt.tabId && chunkOpts.allOptionIds!.includes(opt.tabId)))
        : selectedIds
          ? exportOptions
          : hydrated.options;

    const exportGrandTotal =
      grandTotalSourceOptions.length === hydrated.options.length
        ? hydrated.liveTotal
        : summarizeQuoteTotals(grandTotalSourceOptions, activeCatalog.rates.hstRate).grandTotal;

    let salesRepName: string | undefined;
    if (includeRepName && hydrated.quote.assignedTo) {
      try {
        const repProfile = await fetchUserProfile(c.env, hydrated.quote.assignedTo, { bypassCache: true });
        if (repProfile.fullName) {
          salesRepName = repProfile.fullName;
        }
      } catch {
        // Fallback cleanly if profile lookup fails or user was removed
      }
    }

    const isFinalChunk =
      chunkOpts?.totalChunks !== undefined &&
      chunkOpts.totalChunks > 1 &&
      chunkOpts.chunkIndex === chunkOpts.totalChunks - 1;

    const origin = new URL(c.req.url).origin;
    const { pdfResponse, cacheHit } = await renderQuotePdfBytes(
      c.env,
      {
        quoteId: hydrated.quote.id,
        quoteName: hydrated.quote.quoteName || undefined,
        customerName: hydrated.quote.customerName || undefined,
        email: hydrated.quote.email || undefined,
        phone: hydrated.quote.phone || undefined,
        address: hydrated.quote.address || undefined,
        city: hydrated.quote.city || undefined,
        province: hydrated.quote.province || undefined,
        postalCode: hydrated.quote.postalCode || undefined,
        notes: hydrated.quote.notes || undefined,
        date: formatTorontoDate(),
        hstRate: activeCatalog.rates.hstRate,
        catalogVersion: hydrated.catalogVersion,
        options: exportOptions,
        grandTotal: exportGrandTotal,
        includePricing,
        salesRepName,
        chunkIndex: chunkOpts?.chunkIndex,
        totalChunks: chunkOpts?.totalChunks,
        optionOffset: chunkOpts?.optionOffset,
        totalOptionsCount: chunkOpts?.totalOptionsCount,
        suppressFooter: chunkOpts?.suppressFooter,
        summaryOptions: isFinalChunk ? grandTotalSourceOptions : undefined,
      },
      requestId,
      origin,
      getWaitUntil(c)
    );

    const safeFileName = (hydrated.quote.quoteName || hydrated.quote.customerName || hydrated.quote.id.slice(0, 8))
      .replace(/[^A-Za-z0-9_-]/g, '_')
      .slice(0, 60);
    const filePrefix = includePricing ? 'Quote' : 'TechSpecs';

    if (!chunkOpts?.chunkIndex || chunkOpts.chunkIndex === 0) {
      const waitUntil = getWaitUntil(c);
      const actorName = extractFirstName(actor.fullName, actor.email, actor.role);
      const qLabel = hydrated.quote.quoteName || hydrated.quote.customerName || `#${quoteId.slice(0, 8)}`;
      const targets = Array.from(
        new Set(
          [hydrated.quote.createdBy, hydrated.quote.assignedTo].filter(
            (uid) => uid && uid !== actor.userId
          )
        )
      );
      const pdfWork = (async () => {
        for (const uid of targets) {
          await emitPersonalNotification(c.env, {
            recipientUserId: uid,
            actorUserId: actor.userId,
            actorName,
            category: 'quote_pdf',
            title: `${actorName} exported PDF for "${qLabel}"`,
            body: includePricing ? 'Pricing PDF generated' : 'No-Pricing Tech Specs PDF generated',
            deepLink: `/quote/preview/${quoteId}`,
            entityType: 'quote',
            entityId: quoteId,
            coalesceKey: `quote_pdf:${quoteId}:${actor.userId}`,
            coalesceWindowSeconds: 180,
          });
        }
        await emitGlobalActivity(c.env, {
          audience: 'admin',
          category: 'quote_pdf',
          actorUserId: actor.userId,
          actorName,
          title: `${actorName} exported PDF for "${qLabel}"`,
          body: includePricing ? 'With pricing' : 'Without pricing',
          deepLink: `/quote/preview/${quoteId}`,
          entityType: 'quote',
          entityId: quoteId,
        });
      })();
      if (waitUntil) waitUntil(pdfWork);
    }

    return new Response(pdfResponse.body, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${filePrefix}_${safeFileName}.pdf"`,
        'Cache-Control': 'no-store',
        'X-PDF-Cache': cacheHit ? 'HIT' : 'MISS',
        'X-PDF-Pricing': includePricing ? 'included' : 'omitted',
        'X-Catalog-Version': hydrated.catalogVersion,
        'X-Live-Total': String(exportGrandTotal),
        'X-Price-Delta': String(hydrated.priceDelta),
      },
    });
  } catch (err) {
    if (err instanceof VaultUnavailableError) {
      return c.json({ error: err.message, code: err.code }, 503);
    }
    const status = (err as Error & { status?: number }).status || 500;
    const retryAfter = (err as Error & { retryAfter?: string }).retryAfter;
    if (retryAfter) c.header('Retry-After', retryAfter);
    logJson('error', { requestId, event: 'quote_pdf_error', quoteId, message: (err as Error).message });
    return c.json({ error: (err as Error).message || 'Failed to render quote PDF' }, status as 429 | 500 | 503);
  }
}

// GET /api/quotes/:id/pdf
quoteRoutes.get('/:id/pdf', async (c) => {
  const quoteId = c.req.param('id');
  const includePricing = parseIncludePricing(c.req.query('pricing'), c.req.query('mode'));
  const includeRepName = parseIncludeRepName(c.req.query('includeRepName') ?? c.req.query('rep'));
  const selectedIds = parseSelectedOptionIds(c.req.query('options'));
  return handleQuotePdfExport(c, quoteId, includePricing, selectedIds, includeRepName);
});

// POST /api/quotes/:id/pdf
quoteRoutes.post('/:id/pdf', async (c) => {
  const quoteId = c.req.param('id');
  try {
    const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const parsed = QuotePdfPostSchema.parse(raw);
    const includePricing = parsed.includePricing ?? parseIncludePricing(c.req.query('pricing'), c.req.query('mode'));
    const includeRepName = parsed.includeRepName ?? parseIncludeRepName(c.req.query('includeRepName') ?? c.req.query('rep'));
    const selectedIds = parsed.optionIds && parsed.optionIds.length > 0 ? Array.from(new Set(parsed.optionIds)) : null;
    const allOptionIds =
      parsed.allOptionIds && parsed.allOptionIds.length > 0 ? Array.from(new Set(parsed.allOptionIds)) : null;
    return handleQuotePdfExport(c, quoteId, includePricing, selectedIds, includeRepName, {
      allOptionIds,
      chunkIndex: parsed.chunkIndex,
      totalChunks: parsed.totalChunks,
      optionOffset: parsed.optionOffset,
      totalOptionsCount: parsed.totalOptionsCount,
      suppressFooter: parsed.suppressFooter,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid PDF export payload', issues: err.issues }, 400);
    }
    return c.json({ error: 'Failed to render quote PDF' }, 500);
  }
});

// POST /api/quotes/:id/presence — combined heartbeat, viewer list, lock acquire/renew & lazy 1-min takeover
quoteRoutes.post('/:id/presence', async (c) => {
  const actor = c.get('actor')!;
  const quoteId = c.req.param('id');
  try {
    const body = await c.req.json();
    const { sessionId, wantsLock } = QuotePresenceHeartbeatSchema.parse(body);
    const snapshot = await LockService.heartbeat(c.env, actor, quoteId, sessionId, wantsLock);
    c.header('Cache-Control', 'no-store');
    return c.json(snapshot);
  } catch (err) {
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code }, 403);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid presence payload', issues: err.issues }, 400);
    }
    const status = (err as Error & { status?: number }).status;
    if (status === 404) {
      return c.json({ error: (err as Error).message }, 404);
    }
    logJson('error', { requestId: c.get('requestId'), event: 'quote_presence_error', quoteId, message: (err as Error).message });
    return c.json({ error: 'Failed to update quote presence' }, 500);
  }
});

// POST /api/quotes/:id/lock — explicit lock actions
quoteRoutes.post('/:id/lock', async (c) => {
  const actor = c.get('actor')!;
  const quoteId = c.req.param('id');
  try {
    const body = await c.req.json();
    const { sessionId, action } = QuoteLockActionSchema.parse(body);
    const result = await LockService.performAction(c.env, actor, quoteId, sessionId, action);
    c.header('Cache-Control', 'no-store');
    return c.json(result);
  } catch (err) {
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code }, 403);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid lock action payload', issues: err.issues }, 400);
    }
    const status = (err as Error & { status?: number; code?: string }).status;
    if (status === 404) {
      return c.json({ error: (err as Error).message }, 404);
    }
    if (status === 409) {
      return c.json(
        { error: (err as Error).message, code: (err as Error & { code?: string }).code || 'TAKEOVER_PENDING' },
        409
      );
    }
    logJson('error', { requestId: c.get('requestId'), event: 'quote_lock_action_error', quoteId, message: (err as Error).message });
    return c.json({ error: 'Failed to update quote lock' }, 500);
  }
});

// POST /api/quotes/:id/leave — lightweight unload release via fetch(..., { keepalive: true })
quoteRoutes.post('/:id/leave', async (c) => {
  const actor = c.get('actor')!;
  const quoteId = c.req.param('id');
  try {
    const body = await c.req.json();
    const { sessionId } = QuoteLeaveSchema.parse(body);
    await LockService.performAction(c.env, actor, quoteId, sessionId, 'leave');
    return c.json({ success: true });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid leave payload' }, 400);
    }
    logJson('warn', { requestId: c.get('requestId'), event: 'quote_leave_failed', quoteId, message: (err as Error).message });
    return c.json({ success: false }, 200);
  }
});

// GET /api/quotes/:id/shares — lightweight owner/admin audit of active revocable read-only shares (works even during Vault outage)
quoteRoutes.get('/:id/shares', async (c) => {
  const actor = c.get('actor')!;
  const quoteId = c.req.param('id');
  const UUID_RE = /^[0-9a-f-]{36}$/i;
  if (!UUID_RE.test(quoteId)) return c.json({ error: 'Invalid quote ID' }, 400);

  try {
    const adminDb = createAdminSupabase(c.env);
    const { data: qRow, error: qErr } = await adminDb
      .from('quotes')
      .select('id, created_by, assigned_to, user_id')
      .eq('id', quoteId)
      .maybeSingle();
    if (qErr) throw qErr;
    if (!qRow) return c.json({ error: 'Quote not found' }, 404);

    const canManage =
      hasRoleAtLeast(actor.role, 'admin') ||
      qRow.created_by === actor.userId ||
      qRow.assigned_to === actor.userId ||
      qRow.user_id === actor.userId;
    if (!canManage) {
      return c.json({ error: 'Only the quote owner, assignee, or an Admin can view shared access.' }, 403);
    }

    const { data: rows, error } = await adminDb
      .from('quote_read_shares')
      .select('id, scope_type, grantee_user_id, room_id, granted_by, granted_by_name_snapshot, created_at')
      .eq('quote_id', quoteId)
      .is('revoked_at', null)
      .order('created_at', { ascending: false });
    if (error) throw error;

    const shareList = (rows || []) as Array<Record<string, unknown>>;
    const profileIds = Array.from(
      new Set(
        shareList
          .flatMap((r) => [
            typeof r.grantee_user_id === 'string' ? r.grantee_user_id : null,
            typeof r.granted_by === 'string' ? r.granted_by : null,
          ])
          .filter((x): x is string => Boolean(x))
      )
    );
    const roomIds = Array.from(
      new Set(
        shareList
          .map((r) => (typeof r.room_id === 'string' ? r.room_id : null))
          .filter((x): x is string => Boolean(x))
      )
    );

    const [profilesRes, roomsRes] = await Promise.all([
      profileIds.length > 0
        ? adminDb.from('profiles').select('id, full_name, role').in('id', profileIds)
        : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
      roomIds.length > 0
        ? adminDb.from('chat_rooms').select('id, name, type').in('id', roomIds)
        : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
    ]);

    const nameMap = new Map<string, string>();
    const roleMap = new Map<string, UserRole>();
    for (const p of (profilesRes.data || []) as Array<Record<string, unknown>>) {
      const pid = String(p.id);
      nameMap.set(pid, String(p.full_name || 'Teammate'));
      roleMap.set(pid, normalizeUserRole(p.role));
    }
    const roomMap = new Map<string, string>();
    for (const r of (roomsRes.data || []) as Array<Record<string, unknown>>) {
      roomMap.set(String(r.id), r.type === 'group' ? String(r.name || 'Group Chat') : 'Direct Message');
    }

    const shares = shareList.map((s) => {
      const scopeType = String(s.scope_type) as 'user' | 'room';
      const granteeUserId = typeof s.grantee_user_id === 'string' ? s.grantee_user_id : null;
      const grantedById = typeof s.granted_by === 'string' ? s.granted_by : null;
      const grantorRole = grantedById ? (roleMap.get(grantedById) ?? null) : null;
      const decision = canRevokeQuoteShare({
        actorId: actor.userId,
        actorRole: actor.role,
        quote: qRow,
        share: { scopeType, granteeUserId, grantorRole },
      });
      return {
        id: String(s.id),
        scopeType,
        granteeUserId,
        granteeLabel:
          scopeType === 'user'
            ? nameMap.get(String(granteeUserId || '')) || 'Teammate'
            : roomMap.get(String(s.room_id || '')) || 'Group Chat',
        roomId: typeof s.room_id === 'string' ? s.room_id : null,
        grantedByName: String(s.granted_by_name_snapshot || 'Teammate'),
        grantedByRole: grantorRole,
        canRevoke: decision.allowed,
        revokeBlockedReason: decision.reason ?? null,
        createdAt: String(s.created_at),
      };
    });

    return c.json({ shares });
  } catch (err) {
    logJson('error', { requestId: c.get('requestId'), event: 'quote_shares_list_error', quoteId, message: (err as Error).message });
    return c.json({ error: 'Failed to load quote shares' }, 500);
  }
});

// DELETE /api/quotes/:id/shares/:shareId — lightweight soft-revoke & live WS viewer eviction (never blocked by Vault outages)
quoteRoutes.delete('/:id/shares/:shareId', async (c) => {
  const actor = c.get('actor')!;
  const quoteId = c.req.param('id');
  const shareId = c.req.param('shareId');
  const UUID_RE = /^[0-9a-f-]{36}$/i;
  if (!UUID_RE.test(quoteId) || !UUID_RE.test(shareId)) {
    return c.json({ error: 'Invalid quote or share ID' }, 400);
  }

  try {
    const adminDb = createAdminSupabase(c.env);
    const { data: qRow, error: qErr } = await adminDb
      .from('quotes')
      .select('id, created_by, assigned_to, user_id')
      .eq('id', quoteId)
      .maybeSingle();
    if (qErr) throw qErr;
    if (!qRow) return c.json({ error: 'Quote not found' }, 404);

    const canManage =
      hasRoleAtLeast(actor.role, 'admin') ||
      qRow.created_by === actor.userId ||
      qRow.assigned_to === actor.userId ||
      qRow.user_id === actor.userId;
    if (!canManage) {
      return c.json({ error: 'Only the quote owner, assignee, or an Admin can revoke shared access.' }, 403);
    }

    const { data: shareRow } = await adminDb
      .from('quote_read_shares')
      .select('id, scope_type, grantee_user_id, room_id, granted_by, revoked_at')
      .eq('id', shareId)
      .eq('quote_id', quoteId)
      .maybeSingle();

    if (!shareRow || shareRow.revoked_at) {
      return c.json({ error: 'Active share not found' }, 404);
    }

    let grantorRole: UserRole | null = null;
    if (typeof shareRow.granted_by === 'string') {
      const { data: grantorProfile } = await adminDb
        .from('profiles')
        .select('role')
        .eq('id', shareRow.granted_by)
        .maybeSingle();
      if (grantorProfile) {
        grantorRole = normalizeUserRole(grantorProfile.role);
      }
    }

    const revokeDecision = canRevokeQuoteShare({
      actorId: actor.userId,
      actorRole: actor.role,
      quote: qRow,
      share: {
        scopeType: String(shareRow.scope_type) as 'user' | 'room',
        granteeUserId: typeof shareRow.grantee_user_id === 'string' ? shareRow.grantee_user_id : null,
        grantorRole,
      },
    });
    if (!revokeDecision.allowed) {
      return c.json(
        { error: revokeDecision.reason || 'Access forbidden', code: revokeDecision.code },
        403
      );
    }

    const revokedAt = new Date().toISOString();
    const { error: revErr } = await adminDb
      .from('quote_read_shares')
      .update({ revoked_at: revokedAt, revoked_by: actor.userId })
      .eq('id', shareId);
    if (revErr) throw revErr;

    let candidateUserIds: string[] = [];
    if (shareRow.scope_type === 'user' && typeof shareRow.grantee_user_id === 'string') {
      candidateUserIds = [shareRow.grantee_user_id];
    } else if (shareRow.scope_type === 'room' && typeof shareRow.room_id === 'string') {
      const { data: mems } = await adminDb
        .from('chat_room_members')
        .select('user_id')
        .eq('room_id', shareRow.room_id)
        .is('left_at', null);
      candidateUserIds = ((mems || []) as Array<{ user_id: string }>).map((m) => m.user_id);
    }

    // Only evict users who truly lost all access (never evict owners, assignees, Admins, participants, or multi-share holders)
    const evictedUserIds = await filterUsersLosingQuoteAccess(c.env, quoteId, candidateUserIds);

    if (evictedUserIds.length > 0) {
      await pushRealtimeEvent(
        c.env,
        { userIds: evictedUserIds },
        { type: 'quote_access_revoked', quoteId, roomId: typeof shareRow.room_id === 'string' ? shareRow.room_id : undefined }
      );
    }

    logJson('info', {
      requestId: c.get('requestId'),
      event: 'quote_read_share_revoked',
      quoteId,
      shareId,
      actorUserId: actor.userId,
      candidateCount: candidateUserIds.length,
      evictedCount: evictedUserIds.length,
    });

    return c.json({ success: true, revokedAt });
  } catch (err) {
    logJson('error', { requestId: c.get('requestId'), event: 'quote_share_revoke_error', quoteId, shareId, message: (err as Error).message });
    return c.json({ error: 'Failed to revoke share' }, 500);
  }
});

// DELETE /api/quotes/:id — atomic fenced delete (enforces creator/admin permission + exclusive lock)
quoteRoutes.delete('/:id', async (c) => {
  const actor = c.get('actor')!;
  const quoteId = c.req.param('id');
  try {
    const sessionId = c.req.header('X-Quote-Session-Id')?.trim() || null;
    const rawEpoch = c.req.header('X-Quote-Lock-Epoch')?.trim();
    const lockEpoch = rawEpoch && /^\d+$/.test(rawEpoch) ? Number(rawEpoch) : null;
    const deleted = await QuoteService.deleteQuote(c.env, actor, quoteId, { sessionId, lockEpoch });
    if (!deleted) {
      return c.json({ error: 'Quote not found or access forbidden' }, 404);
    }
    return c.json({ success: true });
  } catch (err) {
    if (err instanceof QuoteLockedError) {
      return respondQuoteLocked(c, err);
    }
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code }, 403);
    }
    logJson('error', { requestId: c.get('requestId'), event: 'quote_delete_error', quoteId, message: (err as Error).message });
    return c.json({ error: 'Failed to delete quote' }, 500);
  }
});
