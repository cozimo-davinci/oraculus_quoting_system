import {
  DoorConfigSchema,
  MAX_QUOTE_OPTIONS,
  createDefaultQuoteConfig,
  extractQuoteProductPreviews,
  extractQuoteSeriesList,
  hasRoleAtLeast,
  priceQuoteOptions,
  normalizeStoredQuote,
  stripDuplicatedQuoteMeta,
  type ActorContext,
  type CompanyCostBreakdown,
  type CopyLineItemToQuotesSchema,
  type SaveQuotePayloadSchema,
  type UpdateQuoteMetaSchema,
  type PricedOptionTab,
  type NormalizedStoredQuote,
} from '@sliding-doors/shared';
import type { z } from 'zod';
import { createAdminSupabase, createUserSupabase } from '../auth/session';
import { AccessForbiddenError, assertAllowedSeries, getEffectiveAllowedSeries } from '../auth/access';
import { logJson, type Env } from '../env';
import { computeAdminCompanyCost } from './costService';
import { QuoteLockedError } from './lockService';
import { canEditQuoteWithSeries, hasQuoteSeriesAccess } from './messaging/quoteSharePolicy';
import { getActiveCatalog } from './vaultService';

export type SaveQuotePayload = z.infer<typeof SaveQuotePayloadSchema>;
export type UpdateQuoteMeta = z.infer<typeof UpdateQuoteMetaSchema>;
export type CopyLineItemPayload = z.infer<typeof CopyLineItemToQuotesSchema>;

export interface HydratedQuoteResponse {
  quote: NormalizedStoredQuote;
  options: PricedOptionTab[];
  catalogVersion: string;
  liveTotal: number;
  savedTotal: number;
  priceDelta: number;
  catalogChanged: boolean;
  createdByName: string | null;
  assignedToName: string | null;
  canEdit: boolean;
  canDelete: boolean;
  accessMode: 'admin' | 'owner' | 'assigned' | 'participant' | 'chat_readonly' | 'series_readonly';
  sharedByName?: string | null;
  companyCost?: CompanyCostBreakdown;
}

const QUOTE_SUMMARY_COLUMNS =
  'id, user_id, created_by, assigned_to, series, status, quote_name, customer_name, email, phone, address, city, province, postal_code, notes, total, saved_total, catalog_version, version, option_count, created_at, updated_at';

/** Uses pre-projected compact trigger-maintained columns (~800B/row) so listQuotes never transfers full options/config JSONB. */
const QUOTE_LIST_SELECT_COLUMNS = `${QUOTE_SUMMARY_COLUMNS}, preview_options, series_list`;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Resolves display names (`full_name` only — never email, role, or allowed_series)
 * for a set of profile UUIDs.
 */
async function fetchProfileDisplayNames(env: Env, userIds: Array<string | null | undefined>): Promise<Map<string, string | null>> {
  const unique = Array.from(new Set(userIds.filter((id): id is string => typeof id === 'string' && UUID_REGEX.test(id))));
  const map = new Map<string, string | null>();
  if (unique.length === 0) return map;

  const adminDb = createAdminSupabase(env);
  const { data } = await adminDb.from('profiles').select('id, full_name').in('id', unique);
  for (const row of data || []) {
    const raw = typeof row.full_name === 'string' ? row.full_name.trim() : '';
    map.set(String(row.id), raw.length > 0 ? raw : null);
  }
  return map;
}

/**
 * Attaches camelCase `updatedAt` (matching `normalizeStoredQuote`) alongside the
 * raw Postgres snake_case columns so optimistic-locking clients always receive a
 * consistent timestamp regardless of whether the response came from GET or POST/PUT/PATCH.
 */
export function withCamelUpdatedAt<T extends Record<string, unknown>>(
  row: T
): T & { updatedAt: string | null; version?: number } {
  const raw = row.updated_at ?? row.updatedAt;
  return {
    ...row,
    updatedAt: raw ? String(raw) : null,
    ...(row.version !== undefined && row.version !== null ? { version: Number(row.version) } : {}),
  };
}

/**
 * Compares the persisted Postgres `updated_at` against the client's `expectedUpdatedAt`
 * at millisecond precision (normalizing `+00:00` vs `Z` and microsecond formatting).
 * Throws 400 when `expectedUpdatedAt` is non-empty and unparseable (never silently bypasses locking).
 */
export function isQuoteTimestampConflict(
  currentUpdatedAt: unknown,
  expectedUpdatedAt: string | null | undefined
): boolean {
  if (!expectedUpdatedAt) return false;
  const expectedTs = new Date(expectedUpdatedAt).getTime();
  if (!Number.isFinite(expectedTs)) {
    const err = new Error('Invalid expectedUpdatedAt timestamp') as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  const currentTs = currentUpdatedAt ? new Date(String(currentUpdatedAt)).getTime() : 0;
  return currentTs !== expectedTs;
}

/**
 * Maps atomic fenced RPC (`update_quote_fenced` / `delete_quote_fenced`) status payloads
 * into typed domain errors (`QuoteLockedError`, `AccessForbiddenError`, `409 CONFLICT`, or `null` for `404`).
 */
function handleFencedRpcResult(res: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!res) return null;
  const status = Number(res.status ?? 200);
  if (status === 404) return null;
  if (status === 403) {
    throw new AccessForbiddenError(String(res.error || 'Access forbidden'), String(res.code || 'FORBIDDEN'));
  }
  if (status === 423) {
    throw new QuoteLockedError({
      message: String(res.error || 'Quote is currently locked.'),
      holderType: res.holderType === 'ai' ? 'ai' : 'human',
      holderName: typeof res.holderName === 'string' ? res.holderName : null,
      lockEpoch: res.lockEpoch !== undefined && res.lockEpoch !== null ? Number(res.lockEpoch) : null,
      isSameUserOtherTab: Boolean(res.isSameUserOtherTab),
      conversationId: typeof res.conversationId === 'string' ? res.conversationId : null,
    });
  }
  if (status === 409) {
    const err = new Error(String(res.error || 'Quote was modified in another session.')) as Error & {
      status?: number;
      currentUpdatedAt?: string | null;
      currentVersion?: number | null;
    };
    err.status = 409;
    err.currentUpdatedAt = res.currentUpdatedAt ? String(res.currentUpdatedAt) : null;
    err.currentVersion =
      res.currentVersion !== undefined && res.currentVersion !== null ? Number(res.currentVersion) : null;
    throw err;
  }
  return res;
}

function resolveTorontoOffsetMs(utcMs: number): number {
  const tzParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Toronto',
    timeZoneName: 'shortOffset',
  }).formatToParts(new Date(utcMs));
  const offsetText = tzParts.find((p) => p.type === 'timeZoneName')?.value || 'GMT-5';
  const match = /GMT([+-])(\d{1,2})(?::?(\d{2}))?/.exec(offsetText);
  const sign = match?.[1] === '+' ? 1 : -1;
  const offsetHours = match ? Number(match[2]) : 5;
  const offsetMins = match?.[3] ? Number(match[3]) : 0;
  return sign * (offsetHours * 60 + offsetMins) * 60_000;
}

/**
 * Converts a local YYYY-MM-DD calendar date in America/Toronto into a DST-safe half-open UTC range
 * `[startIso, nextDayStartIso)`. Returns null on impossible calendar dates (e.g. 2026-02-31).
 */
function torontoDateBoundsToUtc(yyyyMmDd: string): { startIso: string; nextDayStartIso: string } | null {
  const [yStr, mStr, dStr] = yyyyMmDd.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (!Number.isInteger(y) || y < 2000 || y > 2100 || !Number.isInteger(m) || !Number.isInteger(d)) {
    return null;
  }

  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    return null;
  }

  // Probe at 05:00Z (00:00 EST / 01:00 EDT — always before any 02:00 AM DST transition)
  const startOffsetMs = resolveTorontoOffsetMs(Date.UTC(y, m - 1, d, 5, 0, 0));
  const nextDate = new Date(Date.UTC(y, m - 1, d + 1));
  const ny = nextDate.getUTCFullYear();
  const nm = nextDate.getUTCMonth() + 1;
  const nd = nextDate.getUTCDate();
  const nextOffsetMs = resolveTorontoOffsetMs(Date.UTC(ny, nm - 1, nd, 5, 0, 0));

  const startUtcMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0) - startOffsetMs;
  const nextDayStartUtcMs = Date.UTC(ny, nm - 1, nd, 0, 0, 0, 0) - nextOffsetMs;
  return {
    startIso: new Date(startUtcMs).toISOString(),
    nextDayStartIso: new Date(nextDayStartUtcMs).toISOString(),
  };
}

export type QuoteSortField = 'updated_at' | 'created_at' | 'total';
export type QuoteSortDir = 'asc' | 'desc';

/**
 * Shared Application Service Layer used identically by HTTP routes and AI tools.
 * All queries run via a per-request user-JWT Supabase client so Postgres RLS enforces admin-all / employee-own.
 */
export const QuoteService = {
  async listQuotes(
    env: Env,
    actor: ActorContext,
    opts: {
      page?: number;
      limit?: number;
      search?: string;
      status?: 'draft' | 'saved' | 'all';
      series?: string;
      date?: string;
      userId?: string;
      sharedWithMe?: boolean;
      sortBy?: QuoteSortField;
      sortDir?: QuoteSortDir;
      requestId?: string;
    } = {}
  ) {
    const startedAt = Date.now();
    const rawPage = Number(opts.page);
    const rawLimit = Number(opts.limit);
    const page = Number.isFinite(rawPage) ? Math.max(1, Math.trunc(rawPage)) : 1;
    const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.trunc(rawLimit))) : 20;
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    const sortBy: QuoteSortField =
      opts.sortBy === 'total' || opts.sortBy === 'created_at' || opts.sortBy === 'updated_at'
        ? opts.sortBy
        : 'updated_at';
    const sortDir: QuoteSortDir = opts.sortDir === 'asc' ? 'asc' : 'desc';
    const ascending = sortDir === 'asc';

    // Resolve active chat read-shares for the caller when filtering by "Shared with me"
    let sharedOnlyIds: string[] | null = null;
    if (opts.sharedWithMe) {
      const adminDb = createAdminSupabase(env);
      const [userSharesRes, memberRoomsRes] = await Promise.all([
        adminDb
          .from('quote_read_shares')
          .select('quote_id')
          .eq('scope_type', 'user')
          .eq('grantee_user_id', actor.userId)
          .is('revoked_at', null),
        adminDb
          .from('chat_room_members')
          .select('room_id')
          .eq('user_id', actor.userId)
          .is('left_at', null),
      ]);
      const roomIds = ((memberRoomsRes.data || []) as Array<{ room_id: string }>).map((r) => r.room_id);
      const roomSharesRes =
        roomIds.length > 0
          ? await adminDb
              .from('quote_read_shares')
              .select('quote_id')
              .eq('scope_type', 'room')
              .in('room_id', roomIds)
              .is('revoked_at', null)
          : { data: [] as Array<{ quote_id: string }> };

      sharedOnlyIds = Array.from(
        new Set([
          ...((userSharesRes.data || []) as Array<{ quote_id: string }>).map((r) => r.quote_id),
          ...((roomSharesRes.data || []) as Array<{ quote_id: string }>).map((r) => r.quote_id),
        ])
      );
      if (sharedOnlyIds.length === 0) {
        const activeCatalog = await getActiveCatalog(env);
        return {
          quotes: [],
          total: 0,
          page,
          limit,
          catalogVersion: activeCatalog.version,
        };
      }
    }

    // User-JWT client relies on quotes RLS (admin/sysadmin all; user sees created_by, assigned_to, quote_participants, and active chat read-shares)
    const db = createUserSupabase(env, actor.accessToken);
    let query = db
      .from('quotes')
      .select(QUOTE_LIST_SELECT_COLUMNS, { count: 'exact' })
      .order(sortBy, { ascending, nullsFirst: false })
      .order('id', { ascending: false })
      .range(from, to);

    if (sharedOnlyIds) {
      query = query.in('id', sharedOnlyIds);
    } else if (!hasRoleAtLeast(actor.role, 'admin')) {
      // Keep default Dashboard scoped to owned, assigned, and prior-assignee (quote_participants) quotes —
      // excluding chat-only read shares unless "Shared with me" is explicitly toggled.
      const adminDb = createAdminSupabase(env);
      const { data: partRows } = await adminDb
        .from('quote_participants')
        .select('quote_id')
        .eq('user_id', actor.userId);
      const participantIds = ((partRows || []) as Array<{ quote_id: string }>)
        .map((r) => r.quote_id)
        .filter((id) => UUID_REGEX.test(id));
      if (participantIds.length > 0) {
        query = query.or(
          `created_by.eq.${actor.userId},assigned_to.eq.${actor.userId},id.in.(${participantIds.join(',')})`
        );
      } else {
        query = query.or(`created_by.eq.${actor.userId},assigned_to.eq.${actor.userId}`);
      }
    }

    if (opts.status === 'draft' || opts.status === 'saved') {
      query = query.eq('status', opts.status);
    } else if (opts.status !== 'all') {
      query = query.eq('status', 'saved');
    }

    if (opts.series && (opts.series === 'Capri' || opts.series === 'Amalfi')) {
      query = query.eq('series', opts.series);
    }

    if (opts.userId && UUID_REGEX.test(opts.userId.trim())) {
      const uid = opts.userId.trim();
      query = query.or(`created_by.eq.${uid},assigned_to.eq.${uid}`);
    }

    if (opts.date && ISO_DATE_REGEX.test(opts.date.trim())) {
      const bounds = torontoDateBoundsToUtc(opts.date.trim());
      if (bounds) {
        query = query.gte('updated_at', bounds.startIso).lt('updated_at', bounds.nextDayStartIso);
      }
    }

    if (opts.search && opts.search.trim().length > 0) {
      const raw = opts.search.trim();
      // M4: Strip all PostgREST filter syntax characters (including quotes, backslashes, asterisks, parens)
      const q = raw.replace(/[%_*(),."\\]/g, '');
      const hexCandidate = raw.replace(/^#/, '').replace(/[^0-9a-fA-F]/g, '').toLowerCase().slice(0, 8);
      if (q.length > 0) {
        const filters = [`quote_name.ilike.%${q}%`, `customer_name.ilike.%${q}%`, `email.ilike.%${q}%`];
        if (hexCandidate.length >= 2) {
          // N1: Prefix match uses `idx_quotes_short_id_prefix` text_pattern_ops index
          filters.push(`short_id.ilike.${hexCandidate}%`);
        }
        query = query.or(filters.join(','));
      }
    }

    const [{ data, error, count }, activeCatalog] = await Promise.all([query, getActiveCatalog(env)]);
    if (error) throw error;

    const durationMs = Date.now() - startedAt;
    if (durationMs > 500) {
      logJson('warn', {
        requestId: opts.requestId || 'internal',
        event: 'quotes_list_slow',
        actorUserId: actor.userId,
        durationMs,
        sortBy,
        sortDir,
        hasSearch: Boolean(opts.search?.trim()),
        hasOwnerFilter: Boolean(opts.userId?.trim()),
        hasDateFilter: Boolean(opts.date?.trim()),
        page,
        resultCount: data?.length ?? 0,
      });
    }

    const rows = (data || []) as Array<Record<string, unknown>>;
    const nameMap = await fetchProfileDisplayNames(
      env,
      rows.flatMap((r) => [String(r.created_by || ''), String(r.assigned_to || '')])
    );
    const isAdmin = hasRoleAtLeast(actor.role, 'admin');

    const enriched = rows.map((r) => {
      const createdBy = String(r.created_by || r.user_id || '');
      const assignedTo = String(r.assigned_to || r.user_id || '');
      const { preview_options: rawPreviewOptions, series_list: rawSeriesList, ...summaryRow } = r;
      const syntheticRow = { ...summaryRow, options: rawPreviewOptions };
      const productPreviews = extractQuoteProductPreviews(syntheticRow, 4);
      const seriesList =
        Array.isArray(rawSeriesList) && rawSeriesList.length > 0
          ? (rawSeriesList as string[])
          : extractQuoteSeriesList(syntheticRow);
      return {
        ...summaryRow,
        created_by_name: nameMap.get(createdBy) ?? null,
        assigned_to_name: nameMap.get(assignedTo) ?? null,
        can_edit: canEditQuoteWithSeries(actor, { createdBy, assignedTo }, seriesList),
        can_delete: isAdmin || createdBy === actor.userId,
        series_list: seriesList,
        product_previews: productPreviews,
      };
    });

    return {
      quotes: enriched,
      total: count ?? enriched.length,
      page,
      limit,
      catalogVersion: activeCatalog.version,
    };
  },

  async getQuoteHydrated(env: Env, actor: ActorContext, quoteId: string): Promise<HydratedQuoteResponse | null> {
    // User-JWT client enforces quotes RLS (creator, assigned_to, read-only quote_participants, admin/sysadmin)
    const db = createUserSupabase(env, actor.accessToken);
    const { data, error } = await db.from('quotes').select('*').eq('id', quoteId).maybeSingle();
    if (error) throw error;
    if (!data) return null;

    const activeCatalog = await getActiveCatalog(env, { verifyVersion: true, allowFallback: false });
    const normalized = normalizeStoredQuote(data as Record<string, unknown>);
    const repriced = priceQuoteOptions(normalized.options, activeCatalog);
    const savedTotal = normalized.savedTotal;
    const priceDelta = Math.round((repriced.grandTotal - savedTotal) * 100) / 100;
    const catalogChanged = normalized.savedCatalogVersion !== activeCatalog.version || Math.abs(priceDelta) >= 0.01;
    const companyCost = computeAdminCompanyCost(actor, repriced.options, activeCatalog);

    const nameMap = await fetchProfileDisplayNames(env, [normalized.createdBy, normalized.assignedTo]);
    const isAdmin = hasRoleAtLeast(actor.role, 'admin');
    const isOwner = normalized.createdBy === actor.userId;
    const isAssigned = normalized.assignedTo === actor.userId;
    const quoteSeriesList = repriced.options.map((o) => o.config.activeSeries);
    const hasNativeEdit = isAdmin || isOwner || isAssigned;
    const seriesAllowed = hasQuoteSeriesAccess(actor, quoteSeriesList);
    const canEdit = hasNativeEdit && seriesAllowed;
    const canDelete = isAdmin || isOwner;

    let accessMode: HydratedQuoteResponse['accessMode'] = canEdit
      ? isAdmin
        ? 'admin'
        : isOwner
          ? 'owner'
          : 'assigned'
      : hasNativeEdit && !seriesAllowed
        ? 'series_readonly'
        : 'participant';
    let sharedByName: string | null = null;

    if (!hasNativeEdit) {
      const adminDb = createAdminSupabase(env);
      const { data: partRow } = await adminDb
        .from('quote_participants')
        .select('quote_id')
        .eq('quote_id', quoteId)
        .eq('user_id', actor.userId)
        .maybeSingle();

      if (!partRow) {
        accessMode = 'chat_readonly';
        // Scope sharedByName strictly to shares actually matching this viewer (direct user share or active group share)
        const [{ data: activeRooms }, { data: candidateShares }] = await Promise.all([
          adminDb
            .from('chat_room_members')
            .select('room_id')
            .eq('user_id', actor.userId)
            .is('left_at', null),
          adminDb
            .from('quote_read_shares')
            .select('scope_type, grantee_user_id, room_id, granted_by_name_snapshot')
            .eq('quote_id', quoteId)
            .is('revoked_at', null)
            .order('created_at', { ascending: false }),
        ]);
        const activeRoomSet = new Set(
          ((activeRooms || []) as Array<{ room_id: string }>).map((r) => r.room_id)
        );
        const matchingShare = (
          (candidateShares || []) as Array<{
            scope_type?: string;
            grantee_user_id?: string | null;
            room_id?: string | null;
            granted_by_name_snapshot?: string;
          }>
        ).find(
          (s) =>
            (s.scope_type === 'user' && s.grantee_user_id === actor.userId) ||
            (s.scope_type === 'room' && typeof s.room_id === 'string' && activeRoomSet.has(s.room_id))
        );
        sharedByName = matchingShare?.granted_by_name_snapshot ?? null;
      }
    }

    return {
      quote: normalized,
      options: repriced.options,
      catalogVersion: repriced.catalogVersion,
      liveTotal: repriced.grandTotal,
      savedTotal,
      priceDelta,
      catalogChanged,
      createdByName: nameMap.get(normalized.createdBy) ?? null,
      assignedToName: nameMap.get(normalized.assignedTo) ?? null,
      canEdit,
      canDelete,
      accessMode,
      sharedByName,
      ...(companyCost ? { companyCost } : {}),
    };
  },

  async createQuote(env: Env, actor: ActorContext, payload: SaveQuotePayload, explicitId?: string) {
    const defaultSeries = getEffectiveAllowedSeries(actor)[0] ?? 'Capri';
    const inputOptions =
      payload.options && payload.options.length > 0
        ? payload.options
        : [
            {
              tabId: crypto.randomUUID(),
              tabName: 'Option 1',
              config: createDefaultQuoteConfig(defaultSeries),
            },
          ];

    assertAllowedSeries(actor, inputOptions);

    const activeCatalog = await getActiveCatalog(env, { verifyVersion: true, allowFallback: false });
    const priced = priceQuoteOptions(inputOptions, activeCatalog);
    const primarySeries = priced.options[0]?.config.activeSeries || defaultSeries;

    // Strip any base64 doorImage fields and duplicated quote-level metadata
    const sanitizedOptions = priced.options.map((opt) => ({
      tabId: opt.tabId || crypto.randomUUID(),
      tabName: opt.tabName,
      optionNotes: opt.optionNotes || undefined,
      config: stripDuplicatedQuoteMeta(opt.config as unknown as Record<string, unknown>),
      priceBreakdown: opt.priceBreakdown,
    }));

    const db = createUserSupabase(env, actor.accessToken);
    const insertRow = {
      ...(explicitId ? { id: explicitId } : {}),
      user_id: actor.userId,
      created_by: actor.userId,
      assigned_to: actor.userId,
      series: primarySeries,
      status: payload.status || 'saved',
      quote_name:
        payload.quoteName?.trim() ||
        (payload.customerName?.trim() ? `${payload.customerName.trim()} - ${primarySeries} Quote` : `${primarySeries} Quote`),
      customer_name: payload.customerName?.trim() || null,
      email: payload.email?.trim() || null,
      phone: payload.phone?.trim() || null,
      address: payload.address?.trim() || null,
      city: payload.city?.trim() || null,
      province: payload.province?.trim() || null,
      postal_code: payload.postalCode?.trim() || null,
      notes: payload.notes?.trim() || null,
      config: { notes: payload.notes?.trim() || null, activeSeries: primarySeries },
      options: sanitizedOptions,
      total: priced.grandTotal,
      saved_total: priced.grandTotal,
      catalog_version: priced.catalogVersion,
      pdf_url: null,
    };

    const { data, error } = await db.from('quotes').insert(insertRow).select(QUOTE_SUMMARY_COLUMNS).single();
    if (error) throw error;

    const quoteWithCamel = withCamelUpdatedAt(data as unknown as Record<string, unknown>);
    const companyCost = computeAdminCompanyCost(actor, priced.options, activeCatalog);

    return {
      quoteId: String(data.id),
      quote: quoteWithCamel,
      options: priced.options,
      grandTotal: priced.grandTotal,
      catalogVersion: priced.catalogVersion,
      ...(companyCost ? { companyCost } : {}),
    };
  },

  async updateQuote(
    env: Env,
    actor: ActorContext,
    quoteId: string,
    payload: SaveQuotePayload,
    opts?: { preserveExistingMeta?: boolean; requireSessionWhenLocked?: boolean }
  ) {
    if (!payload.options || payload.options.length === 0) {
      const err = new Error('At least one door option is required when updating a quote');
      (err as Error & { status?: number }).status = 400;
      throw err;
    }

    assertAllowedSeries(actor, payload.options);

    if (payload.expectedUpdatedAt && !Number.isFinite(new Date(payload.expectedUpdatedAt).getTime())) {
      const err = new Error('Invalid expectedUpdatedAt timestamp') as Error & { status?: number };
      err.status = 400;
      throw err;
    }

    const activeCatalog = await getActiveCatalog(env, { verifyVersion: true, allowFallback: false });
    const priced = priceQuoteOptions(payload.options, activeCatalog);
    const primarySeries = priced.options[0]?.config.activeSeries || 'Capri';
    const requiredSeries = Array.from(
      new Set(
        priced.options
          .map((o) => o.config.activeSeries)
          .filter((s): s is 'Capri' | 'Amalfi' => s === 'Capri' || s === 'Amalfi')
      )
    );

    const sanitizedOptions = priced.options.map((opt) => ({
      tabId: opt.tabId || crypto.randomUUID(),
      tabName: opt.tabName,
      optionNotes: opt.optionNotes || undefined,
      config: stripDuplicatedQuoteMeta(opt.config as unknown as Record<string, unknown>),
      priceBreakdown: opt.priceBreakdown,
    }));

    const preserve = Boolean(opts?.preserveExistingMeta);
    const shouldWrite = (val: string | null | undefined): boolean => {
      if (val === undefined) return false;
      if (preserve) return typeof val === 'string' && val.trim().length > 0;
      return true;
    };

    const updateFields: Record<string, unknown> = {
      series: primarySeries,
      status: payload.status || 'saved',
      options: sanitizedOptions,
      total: priced.grandTotal,
      saved_total: priced.grandTotal,
      catalog_version: priced.catalogVersion,
    };

    if (shouldWrite(payload.quoteName)) {
      const cleanedQuoteName = payload.quoteName?.trim();
      updateFields.quote_name = cleanedQuoteName && cleanedQuoteName.length > 0 ? cleanedQuoteName : `${primarySeries} Quote`;
    }
    if (shouldWrite(payload.customerName)) updateFields.customer_name = payload.customerName?.trim() || null;
    if (shouldWrite(payload.email)) updateFields.email = payload.email?.trim() || null;
    if (shouldWrite(payload.phone)) updateFields.phone = payload.phone?.trim() || null;
    if (shouldWrite(payload.address)) updateFields.address = payload.address?.trim() || null;
    if (shouldWrite(payload.city)) updateFields.city = payload.city?.trim() || null;
    if (shouldWrite(payload.province)) updateFields.province = payload.province?.trim() || null;
    if (shouldWrite(payload.postalCode)) updateFields.postal_code = payload.postalCode?.trim() || null;
    if (shouldWrite(payload.notes)) {
      const cleanedNotes = payload.notes?.trim() || null;
      updateFields.notes = cleanedNotes;
      updateFields.config = { notes: cleanedNotes, activeSeries: primarySeries };
    }

    // B6 + M11: Single atomic transaction verifies live RBAC, exclusive lock + lockEpoch, co-editor series drift,
    // optimistic version/updatedAt, and executes UPDATE under advisory lock 6001.
    const adminDb = createAdminSupabase(env);
    const { data: rpcData, error: rpcErr } = await adminDb.rpc('update_quote_fenced', {
      p_quote_id: quoteId,
      p_actor_id: actor.userId,
      p_update_fields: updateFields,
      p_expected_version: payload.expectedVersion ?? null,
      p_expected_updated_at: payload.expectedUpdatedAt ?? null,
      p_session_id: payload.sessionId ?? null,
      p_lock_epoch: payload.lockEpoch ?? null,
      p_required_series: requiredSeries,
      p_require_session_when_locked: opts?.requireSessionWhenLocked !== false,
    });
    if (rpcErr) throw rpcErr;

    const handled = handleFencedRpcResult((rpcData || null) as Record<string, unknown> | null);
    if (!handled || !handled.quote) return null;

    const quoteWithCamel = withCamelUpdatedAt(handled.quote as Record<string, unknown>);
    const companyCost = computeAdminCompanyCost(actor, priced.options, activeCatalog);

    return {
      quote: quoteWithCamel,
      options: priced.options,
      grandTotal: priced.grandTotal,
      catalogVersion: priced.catalogVersion,
      ...(companyCost ? { companyCost } : {}),
    };
  },

  async patchQuoteMeta(env: Env, actor: ActorContext, quoteId: string, meta: UpdateQuoteMeta) {
    const { expectedUpdatedAt, expectedVersion, sessionId, lockEpoch, ...fields } = meta;
    if (expectedUpdatedAt && !Number.isFinite(new Date(expectedUpdatedAt).getTime())) {
      const err = new Error('Invalid expectedUpdatedAt timestamp') as Error & { status?: number };
      err.status = 400;
      throw err;
    }

    const adminDb = createAdminSupabase(env);
    const { data: rpcData, error: rpcErr } = await adminDb.rpc('update_quote_fenced', {
      p_quote_id: quoteId,
      p_actor_id: actor.userId,
      p_update_fields: { ...fields },
      p_expected_version: expectedVersion ?? null,
      p_expected_updated_at: expectedUpdatedAt ?? null,
      p_session_id: sessionId ?? null,
      p_lock_epoch: lockEpoch ?? null,
      p_required_series: [],
      p_require_session_when_locked: true,
    });
    if (rpcErr) throw rpcErr;

    const handled = handleFencedRpcResult((rpcData || null) as Record<string, unknown> | null);
    if (!handled || !handled.quote) return null;
    return withCamelUpdatedAt(handled.quote as Record<string, unknown>);
  },

  async duplicateQuote(env: Env, actor: ActorContext, quoteId: string) {
    const hydrated = await this.getQuoteHydrated(env, actor, quoteId);
    if (!hydrated) return null;

    if (!hydrated.canEdit) {
      throw new AccessForbiddenError(
        'You have read-only access to this quote and cannot duplicate it.',
        'READ_ONLY_GRANT'
      );
    }

    assertAllowedSeries(actor, hydrated.options);

    const baseName = (hydrated.quote.quoteName || '').trim() || 'Untitled Quote';
    const suffix = ' (Copy)';
    const nextName =
      baseName.length + suffix.length <= 200
        ? `${baseName}${suffix}`
        : `${baseName.slice(0, 200 - suffix.length)}${suffix}`;

    const clonedOptions = hydrated.options.slice(0, MAX_QUOTE_OPTIONS).map((opt, idx) => ({
      tabId: crypto.randomUUID(),
      tabName: opt.tabName || `Line Item ${idx + 1}`,
      optionNotes: opt.optionNotes || undefined,
      config: DoorConfigSchema.parse(opt.config),
    }));

    return this.createQuote(env, actor, {
      quoteName: nextName,
      customerName: hydrated.quote.customerName || undefined,
      email: hydrated.quote.email || undefined,
      phone: hydrated.quote.phone || undefined,
      address: hydrated.quote.address || undefined,
      city: hydrated.quote.city || undefined,
      province: hydrated.quote.province || undefined,
      postalCode: hydrated.quote.postalCode || undefined,
      notes: hydrated.quote.notes || undefined,
      status: 'draft',
      options: clonedOptions,
    });
  },

  async copyLineItemToQuotes(env: Env, actor: ActorContext, payload: CopyLineItemPayload) {
    assertAllowedSeries(actor, [payload.option]);

    const activeCatalog = await getActiveCatalog(env, { verifyVersion: true, allowFallback: false });
    const priced = priceQuoteOptions(
      [
        {
          tabId: crypto.randomUUID(),
          tabName: payload.option.tabName || 'Copied Line Item',
          optionNotes: payload.option.optionNotes,
          config: payload.option.config,
        },
      ],
      activeCatalog
    );
    const pricedOpt = priced.options[0];
    const sanitizedOption = {
      tabId: pricedOpt.tabId,
      tabName: pricedOpt.tabName,
      ...(pricedOpt.optionNotes ? { optionNotes: pricedOpt.optionNotes } : {}),
      config: stripDuplicatedQuoteMeta(pricedOpt.config as unknown as Record<string, unknown>),
      priceBreakdown: pricedOpt.priceBreakdown,
    };

    const uniqueTargets = Array.from(new Set(payload.targetQuoteIds));
    const adminDb = createAdminSupabase(env);
    const { data, error } = await adminDb.rpc('copy_line_item_to_quotes', {
      p_actor_id: actor.userId,
      p_actor_role: actor.role,
      p_actor_allowed_series: getEffectiveAllowedSeries(actor),
      p_target_quote_ids: uniqueTargets,
      p_new_option: sanitizedOption,
      p_option_series: pricedOpt.config.activeSeries,
      p_insert_position: payload.position ?? null,
      p_max_options: MAX_QUOTE_OPTIONS,
    });
    if (error) throw error;

    const result = (data || {}) as {
      succeeded?: Array<{
        quoteId: string;
        quoteName: string | null;
        version: number;
        total: number;
        optionCount: number;
        insertedAt: number;
        newTabId: string;
      }>;
      failed?: Array<{
        quoteId: string;
        quoteName: string | null;
        code: 'CAP_EXCEEDED' | 'LOCKED' | 'FORBIDDEN' | 'SERIES_RESTRICTED' | 'NOT_FOUND' | 'CONFLICT';
        message: string;
      }>;
    };

    return {
      succeeded: Array.isArray(result.succeeded) ? result.succeeded : [],
      failed: Array.isArray(result.failed) ? result.failed : [],
      catalogVersion: priced.catalogVersion,
    };
  },

  // M11 + N2: Lightweight metadata lookup for /assignable-users (no 100-item repricing or catalog fetch)
  async getQuoteAssignableMeta(env: Env, actor: ActorContext, quoteId: string) {
    const db = createUserSupabase(env, actor.accessToken);
    const { data, error } = await db
      .from('quotes')
      .select('id, user_id, created_by, assigned_to, series, options')
      .eq('id', quoteId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;

    const createdBy = String(data.created_by || data.user_id || '');
    const assignedTo = String(data.assigned_to || data.user_id || '');

    const rawOptions = Array.isArray(data.options) ? (data.options as Array<Record<string, unknown>>) : [];
    const seriesSet = new Set<'Capri' | 'Amalfi'>();
    for (const opt of rawOptions) {
      const cfg = (opt?.config && typeof opt.config === 'object' ? opt.config : {}) as Record<string, unknown>;
      const s = cfg.activeSeries;
      if (s === 'Capri' || s === 'Amalfi') seriesSet.add(s);
    }
    if (seriesSet.size === 0 && (data.series === 'Capri' || data.series === 'Amalfi')) {
      seriesSet.add(data.series);
    }

    const requiredSeries = Array.from(seriesSet);
    const canEdit = canEditQuoteWithSeries(actor, { createdBy, assignedTo }, requiredSeries);
    const nameMap = await fetchProfileDisplayNames(env, [createdBy, assignedTo]);
    return {
      canEdit,
      requiredSeries,
      createdBy,
      createdByName: nameMap.get(createdBy) ?? null,
      assignedTo,
      assignedToName: nameMap.get(assignedTo) ?? null,
    };
  },

  async listAssignableUsers(
    env: Env,
    actor: ActorContext,
    requiredSeries: string[] = []
  ): Promise<Array<{ id: string; full_name: string | null }>> {
    const adminDb = createAdminSupabase(env);
    const { data, error } = await adminDb.rpc('list_assignable_users', {
      p_actor_id: actor.userId,
      p_required_series: requiredSeries,
    });
    if (error) throw error;
    return Array.isArray(data)
      ? (data as Array<{ id: string; full_name: string | null }>).map((u) => ({
          id: String(u.id),
          full_name: typeof u.full_name === 'string' && u.full_name.trim().length > 0 ? u.full_name.trim() : null,
        }))
      : [];
  },

  async reassignQuote(env: Env, actor: ActorContext, quoteId: string, targetUserId: string) {
    const adminDb = createAdminSupabase(env);
    const { data, error } = await adminDb.rpc('reassign_quote', {
      p_actor_id: actor.userId,
      p_actor_role: actor.role,
      p_quote_id: quoteId,
      p_target_user_id: targetUserId,
    });
    if (error) {
      const pgErr = error as { code?: string; message?: string; details?: string };
      if (pgErr.code === 'P0002') {
        const err = new Error(pgErr.message || 'Not found') as Error & { status?: number };
        err.status = 404;
        throw err;
      }
      if (pgErr.code === '42501') {
        throw new AccessForbiddenError(pgErr.message || 'Forbidden', pgErr.details || 'FORBIDDEN');
      }
      throw error;
    }
    const result = data as {
      quoteId: string;
      createdBy: string;
      assignedTo: string;
      assignedToName: string | null;
      version: number;
      updatedAt: string;
      changed: boolean;
      cancelledConversationId?: string | null;
      cancelledRunId?: string | null;
    };

    // B9: If reassigning revoked a demoted assignee's active AI run, terminate the Cloudflare Workflow too
    if (result?.cancelledRunId && env.QUOTE_AGENT_WORKFLOW) {
      try {
        const instance = await env.QUOTE_AGENT_WORKFLOW.get(result.cancelledRunId);
        await instance.terminate();
      } catch {
        // Already exited or fenced in DB
      }
    }

    return result;
  },

  async deleteQuote(
    env: Env,
    actor: ActorContext,
    quoteId: string,
    opts?: { sessionId?: string | null; lockEpoch?: number | null }
  ): Promise<boolean> {
    const adminDb = createAdminSupabase(env);
    const { data: rpcData, error: rpcErr } = await adminDb.rpc('delete_quote_fenced', {
      p_quote_id: quoteId,
      p_actor_id: actor.userId,
      p_session_id: opts?.sessionId ?? null,
      p_lock_epoch: opts?.lockEpoch ?? null,
    });
    if (rpcErr) throw rpcErr;
    const handled = handleFencedRpcResult((rpcData || null) as Record<string, unknown> | null);
    return Boolean(handled && handled.deleted === true);
  },
};
