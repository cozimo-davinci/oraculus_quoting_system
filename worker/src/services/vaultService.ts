import {
  BASE_CATALOG,
  CatalogPatchSchema,
  buildEffectiveCatalog,
  formatCatalogVersion,
  validateEffectiveCatalogSmoke,
  type ActiveDoorSeries,
  type CatalogPatch,
  type CatalogSmokeSample,
  type EffectiveCatalog,
} from '@sliding-doors/shared';
import type { Env } from '../env';
import { createAdminSupabase } from '../auth/session';

export interface CatalogRevisionRecord {
  version: number;
  versionLabel: string;
  status: 'draft' | 'published' | 'archived';
  patch: CatalogPatch;
  changeSummary: string;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProductVaultDocRecord {
  id: string;
  series: ActiveDoorSeries;
  topic: string;
  title: string;
  contentMd: string;
  specsJson: Record<string, unknown>;
  updatedBy: string | null;
  updatedAt: string;
}

export class VaultConflictError extends Error {
  status = 409;
  code = 'CONFLICT';
  constructor(message: string) {
    super(message);
    this.name = 'VaultConflictError';
  }
}

export class VaultBadRequestError extends Error {
  status = 400;
  code = 'BAD_REQUEST';
  constructor(message: string) {
    super(message);
    this.name = 'VaultBadRequestError';
  }
}

export class VaultNotFoundError extends Error {
  status = 404;
  code = 'NOT_FOUND';
  constructor(message: string) {
    super(message);
    this.name = 'VaultNotFoundError';
  }
}

export class VaultUnavailableError extends Error {
  status = 503;
  code = 'SERVICE_UNAVAILABLE';
  constructor(message = 'Catalog service is temporarily unavailable. Please retry in a moment.') {
    super(message);
    this.name = 'VaultUnavailableError';
  }
}

// Isolate-local TTL cache for read-only requests with single-flight deduplication.
// Bypassed on quote writes, PDF renders, and Vault mutations.
const ISOLATE_CACHE_TTL_MS = 30_000;
const NEGATIVE_CACHE_TTL_MS = 15_000;

interface CachedCatalogEntry {
  catalog: EffectiveCatalog;
  revNum: number;
  updatedAt: string;
  changeSummary: string;
  fetchedAt: number;
  ttlMs: number;
}

type CatalogFetchResult = { catalog: EffectiveCatalog; updatedAt: string; changeSummary: string; revNum: number };
let cachedCatalog: CachedCatalogEntry | null = null;
let inFlightCatalogPromise: Promise<CatalogFetchResult> | null = null;
let inFlightVersionCheckPromise: Promise<CatalogFetchResult> | null = null;

export function invalidateLocalCatalogCache(): void {
  cachedCatalog = null;
  inFlightCatalogPromise = null;
  inFlightVersionCheckPromise = null;
}

/**
 * Returns the cached catalog version string if warm inside this isolate (never triggers a DB query).
 */
export function getCachedCatalogVersion(): string | null {
  if (!cachedCatalog) return null;
  if (Date.now() - cachedCatalog.fetchedAt >= cachedCatalog.ttlMs) return null;
  return cachedCatalog.catalog.version;
}

function mapRevisionRow(row: Record<string, unknown>): CatalogRevisionRecord {
  const version = Number(row.version ?? 0);
  const parsedPatch = CatalogPatchSchema.safeParse(row.patch ?? {});
  return {
    version,
    versionLabel: version >= 0 ? formatCatalogVersion(version) : 'draft',
    status: (row.status as 'draft' | 'published' | 'archived') || 'published',
    patch: parsedPatch.success ? parsedPatch.data : {},
    changeSummary: String(row.change_summary || ''),
    updatedBy: row.updated_by ? String(row.updated_by) : null,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

/**
 * Pure helper computing the next monotonic revision number.
 * Ensures both Publish and Rollback always mint a strictly greater version string (zero cache collisions).
 */
export function computeNextMonotonicVersion(existingVersions: number[]): number {
  const nonNegative = existingVersions.filter((v) => Number.isInteger(v) && v >= 0);
  if (nonNegative.length === 0) return 1;
  return Math.max(...nonNegative) + 1;
}

export async function getActiveCatalogRecord(
  env: Env,
  opts: { bypassCache?: boolean; verifyVersion?: boolean; allowFallback?: boolean } = {}
): Promise<{ catalog: EffectiveCatalog; updatedAt: string; changeSummary: string }> {
  const bypassCache = Boolean(opts.bypassCache);
  const verifyVersion = Boolean(opts.verifyVersion);
  const allowFallback = opts.allowFallback ?? (!bypassCache && !verifyVersion);

  if (!bypassCache && !verifyVersion && cachedCatalog && Date.now() - cachedCatalog.fetchedAt < cachedCatalog.ttlMs) {
    return {
      catalog: cachedCatalog.catalog,
      updatedAt: cachedCatalog.updatedAt,
      changeSummary: cachedCatalog.changeSummary,
    };
  }

  const runFetch = async (): Promise<CatalogFetchResult> => {
    const adminDb = createAdminSupabase(env);
    const { data, error } = await adminDb
      .from('catalog_revisions')
      .select('version, status, patch, change_summary, updated_at')
      .eq('status', 'published')
      .order('version', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      throw new VaultUnavailableError(`Failed to load active catalog: ${error.message}`);
    }

    const completedAt = Date.now();
    if (!data) {
      // Query succeeded with zero published rows: negative-cache baseline safely
      if (!cachedCatalog) {
        cachedCatalog = {
          catalog: BASE_CATALOG,
          revNum: 0,
          updatedAt: new Date(0).toISOString(),
          changeSummary: 'Baseline catalog',
          fetchedAt: completedAt,
          ttlMs: NEGATIVE_CACHE_TTL_MS,
        };
      }
      return {
        catalog: BASE_CATALOG,
        revNum: 0,
        updatedAt: new Date(0).toISOString(),
        changeSummary: 'Baseline catalog',
      };
    }

    const revNum = Number(data.version ?? 0);
    const catalog = buildEffectiveCatalog(data.patch ?? {}, revNum);
    const updatedAt = String(data.updated_at || new Date().toISOString());
    const changeSummary = String(data.change_summary || '');

    // Guard cache overwrite so a slower stale read never regresses a newer revision
    if (!cachedCatalog || revNum >= cachedCatalog.revNum) {
      cachedCatalog = {
        catalog,
        revNum,
        updatedAt,
        changeSummary,
        fetchedAt: completedAt,
        ttlMs: ISOLATE_CACHE_TTL_MS,
      };
    }
    return { catalog, revNum, updatedAt, changeSummary };
  };

  const runVersionCheck = async (): Promise<CatalogFetchResult> => {
    const snapshot = cachedCatalog;
    if (!snapshot) {
      return runFetch();
    }
    const adminDb = createAdminSupabase(env);
    const { data, error } = await adminDb
      .from('catalog_revisions')
      .select('version')
      .eq('status', 'published')
      .order('version', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      throw new VaultUnavailableError(`Failed to verify active catalog version: ${error.message}`);
    }

    const remoteRev = data ? Number(data.version ?? 0) : 0;
    if (remoteRev === snapshot.revNum) {
      // Cache matches current DB version — refresh TTL without downloading or rebuilding the patch JSONB
      if (cachedCatalog && cachedCatalog.revNum === snapshot.revNum) {
        cachedCatalog.fetchedAt = Date.now();
      }
      return {
        catalog: snapshot.catalog,
        revNum: snapshot.revNum,
        updatedAt: snapshot.updatedAt,
        changeSummary: snapshot.changeSummary,
      };
    }

    return runFetch();
  };

  try {
    if (verifyVersion && !bypassCache) {
      if (inFlightVersionCheckPromise) {
        const shared = await inFlightVersionCheckPromise;
        return { catalog: shared.catalog, updatedAt: shared.updatedAt, changeSummary: shared.changeSummary };
      }
      let p!: Promise<{
        catalog: EffectiveCatalog;
        revNum: number;
        updatedAt: string;
        changeSummary: string;
      }>;
      p = runVersionCheck().finally(() => {
        if (inFlightVersionCheckPromise === p) inFlightVersionCheckPromise = null;
      });
      inFlightVersionCheckPromise = p;
      const result = await p;
      return { catalog: result.catalog, updatedAt: result.updatedAt, changeSummary: result.changeSummary };
    }

    if (!bypassCache && inFlightCatalogPromise) {
      const shared = await inFlightCatalogPromise;
      return { catalog: shared.catalog, updatedAt: shared.updatedAt, changeSummary: shared.changeSummary };
    }
    let p!: Promise<{
      catalog: EffectiveCatalog;
      revNum: number;
      updatedAt: string;
      changeSummary: string;
    }>;
    p = runFetch().finally(() => {
      if (inFlightCatalogPromise === p) inFlightCatalogPromise = null;
    });
    if (!bypassCache) {
      inFlightCatalogPromise = p;
    }
    const result = await p;
    return { catalog: result.catalog, updatedAt: result.updatedAt, changeSummary: result.changeSummary };
  } catch (err) {
    if (!allowFallback) {
      throw err instanceof VaultUnavailableError
        ? err
        : new VaultUnavailableError((err as Error).message || 'Catalog lookup failed');
    }
    if (cachedCatalog) {
      return {
        catalog: cachedCatalog.catalog,
        updatedAt: cachedCatalog.updatedAt,
        changeSummary: cachedCatalog.changeSummary,
      };
    }
    return {
      catalog: BASE_CATALOG,
      updatedAt: new Date(0).toISOString(),
      changeSummary: 'Baseline catalog',
    };
  }
}

export async function getActiveCatalog(
  env: Env,
  opts: { bypassCache?: boolean; verifyVersion?: boolean; allowFallback?: boolean } = {}
): Promise<EffectiveCatalog> {
  const res = await getActiveCatalogRecord(env, opts);
  return res.catalog;
}

export async function getDraftAndPublished(env: Env): Promise<{
  published: CatalogRevisionRecord;
  draft: CatalogRevisionRecord | null;
}> {
  const adminDb = createAdminSupabase(env);
  const [pubRes, draftRes] = await Promise.all([
    adminDb
      .from('catalog_revisions')
      .select('*')
      .eq('status', 'published')
      .order('version', { ascending: false })
      .limit(1)
      .maybeSingle(),
    adminDb.from('catalog_revisions').select('*').eq('status', 'draft').maybeSingle(),
  ]);

  if (pubRes.error) throw pubRes.error;
  if (draftRes.error) throw draftRes.error;

  const published: CatalogRevisionRecord = pubRes.data
    ? mapRevisionRow(pubRes.data as Record<string, unknown>)
    : {
        version: 0,
        versionLabel: formatCatalogVersion(0),
        status: 'published',
        patch: {},
        changeSummary: 'Baseline catalog',
        updatedBy: null,
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
      };

  const draft = draftRes.data ? mapRevisionRow(draftRes.data as Record<string, unknown>) : null;
  return { published, draft };
}

/**
 * Loads published revision, pending draft, revision history, and product docs in a SINGLE SQL round-trip
 * via `get_vault_bootstrap()` (eliminates 3 HTTP requests + 7 sequential/parallel DB queries on Product Vault load).
 */
export async function getVaultBootstrap(env: Env): Promise<{
  published: CatalogRevisionRecord;
  draft: CatalogRevisionRecord | null;
  revisions: CatalogRevisionRecord[];
  docs: ProductVaultDocRecord[];
}> {
  const adminDb = createAdminSupabase(env);
  const { data, error } = await adminDb.rpc('get_vault_bootstrap');
  if (error) throw error;

  const payload = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const rawPub = payload.published && typeof payload.published === 'object'
    ? (payload.published as Record<string, unknown>)
    : null;
  const rawDraft = payload.draft && typeof payload.draft === 'object'
    ? (payload.draft as Record<string, unknown>)
    : null;
  const rawRevisions = Array.isArray(payload.revisions)
    ? (payload.revisions as Array<Record<string, unknown>>)
    : [];
  const rawDocs = Array.isArray(payload.docs)
    ? (payload.docs as Array<Record<string, unknown>>)
    : [];

  const published: CatalogRevisionRecord = rawPub
    ? mapRevisionRow(rawPub)
    : {
        version: 0,
        versionLabel: formatCatalogVersion(0),
        status: 'published',
        patch: {},
        changeSummary: 'Baseline catalog',
        updatedBy: null,
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
      };

  const draft = rawDraft ? mapRevisionRow(rawDraft) : null;
  const revisions = rawRevisions.map((row) => mapRevisionRow(row));
  const docs: ProductVaultDocRecord[] = rawDocs.map((row) => ({
    id: String(row.id),
    series: (row.series === 'Amalfi' ? 'Amalfi' : 'Capri') as ActiveDoorSeries,
    topic: String(row.topic),
    title: String(row.title),
    contentMd: String(row.content_md || ''),
    specsJson: (row.specs_json && typeof row.specs_json === 'object' ? row.specs_json : {}) as Record<string, unknown>,
    updatedBy: row.updated_by ? String(row.updated_by) : null,
    updatedAt: String(row.updated_at || new Date().toISOString()),
  }));

  return { published, draft, revisions, docs };
}

export async function saveVaultDraft(
  env: Env,
  actorUserId: string,
  input: { patch: CatalogPatch; changeSummary: string; expectedUpdatedAt?: string | null }
): Promise<{ draft: CatalogRevisionRecord; smokeSamples: CatalogSmokeSample[] }> {
  const validatedPatch = CatalogPatchSchema.parse(input.patch);
  const compiled = buildEffectiveCatalog(validatedPatch, 0);
  const smoke = validateEffectiveCatalogSmoke(compiled);

  const adminDb = createAdminSupabase(env);
  const { data: existingDraft, error: fetchErr } = await adminDb
    .from('catalog_revisions')
    .select('*')
    .eq('status', 'draft')
    .maybeSingle();

  if (fetchErr) throw fetchErr;

  if (existingDraft) {
    if (input.expectedUpdatedAt) {
      const currentTs = new Date(String(existingDraft.updated_at)).getTime();
      const expectedTs = new Date(input.expectedUpdatedAt).getTime();
      if (Number.isFinite(expectedTs) && currentTs !== expectedTs) {
        throw new VaultConflictError(
          'Draft was updated in another session. Reload the Product Vault before saving.'
        );
      }
    }

    const { data: updated, error: updErr } = await adminDb
      .from('catalog_revisions')
      .update({
        patch: validatedPatch,
        change_summary: input.changeSummary.trim(),
        updated_by: actorUserId,
      })
      .eq('version', existingDraft.version)
      .eq('status', 'draft')
      .eq('updated_at', String(existingDraft.updated_at))
      .select('*')
      .maybeSingle();

    if (updErr) throw updErr;
    if (!updated) {
      throw new VaultConflictError(
        'Draft was updated in another session. Reload the Product Vault before saving.'
      );
    }
    return {
      draft: mapRevisionRow(updated as Record<string, unknown>),
      smokeSamples: smoke.samples,
    };
  }

  // Insert single draft row using reserved sentinel version = -1
  const { data: inserted, error: insErr } = await adminDb
    .from('catalog_revisions')
    .insert({
      version: -1,
      status: 'draft',
      patch: validatedPatch,
      change_summary: input.changeSummary.trim(),
      updated_by: actorUserId,
    })
    .select('*')
    .single();

  if (insErr) throw insErr;
  return {
    draft: mapRevisionRow(inserted as Record<string, unknown>),
    smokeSamples: smoke.samples,
  };
}

export async function discardVaultDraft(env: Env): Promise<boolean> {
  const adminDb = createAdminSupabase(env);
  const { data, error } = await adminDb
    .from('catalog_revisions')
    .delete()
    .eq('status', 'draft')
    .select('version');
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

export async function publishVaultDraft(
  env: Env,
  actorUserId: string,
  input: { changeSummary?: string; expectedUpdatedAt?: string | null }
): Promise<{ published: CatalogRevisionRecord; smokeSamples: CatalogSmokeSample[] }> {
  const adminDb = createAdminSupabase(env);
  const { data: draftRow, error: draftErr } = await adminDb
    .from('catalog_revisions')
    .select('*')
    .eq('status', 'draft')
    .maybeSingle();

  if (draftErr) throw draftErr;
  if (!draftRow) {
    throw new VaultBadRequestError('No saved draft found to publish.');
  }

  if (input.expectedUpdatedAt && !Number.isFinite(new Date(input.expectedUpdatedAt).getTime())) {
    throw new VaultBadRequestError('Invalid expectedUpdatedAt timestamp.');
  }

  // Validate patch & deterministic pricing smoke test before acquiring the DB publish transaction lock
  const validatedPatch = CatalogPatchSchema.parse(draftRow.patch ?? {});
  const smoke = validateEffectiveCatalogSmoke(buildEffectiveCatalog(validatedPatch, 1));

  // Atomic Postgres transaction: locks draft row, verifies expectedUpdatedAt, mints max+1 version,
  // archives previous published row, inserts new published row, and deletes draft with zero gap.
  const { data: rpcData, error: rpcErr } = await adminDb.rpc('publish_vault_draft', {
    p_actor_id: actorUserId,
    p_change_summary: input.changeSummary?.trim() || null,
    p_expected_updated_at: input.expectedUpdatedAt || null,
  });

  if (rpcErr) {
    const code = String((rpcErr as { code?: string }).code || '');
    const details = String((rpcErr as { details?: string }).details || '');
    if (code === '40001' || details.includes('DRAFT_CONFLICT')) {
      throw new VaultConflictError(
        rpcErr.message || 'Draft changed in another session before publish. Reload to review latest changes.'
      );
    }
    if (code === 'P0002' || details.includes('NO_DRAFT')) {
      throw new VaultBadRequestError(rpcErr.message || 'No saved draft found to publish.');
    }
    throw rpcErr;
  }

  const inserted = (Array.isArray(rpcData) ? rpcData[0] : rpcData) as Record<string, unknown> | undefined;
  if (!inserted) {
    throw new VaultBadRequestError('Publish RPC returned no published revision.');
  }

  invalidateLocalCatalogCache();

  return {
    published: mapRevisionRow(inserted),
    smokeSamples: smoke.samples,
  };
}

export async function listVaultRevisions(env: Env): Promise<CatalogRevisionRecord[]> {
  const adminDb = createAdminSupabase(env);
  const { data, error } = await adminDb
    .from('catalog_revisions')
    .select('*')
    .in('status', ['published', 'archived'])
    .order('version', { ascending: false })
    .limit(50);

  if (error) throw error;
  return (data || []).map((row) => mapRevisionRow(row as Record<string, unknown>));
}

export async function rollbackVaultToVersion(
  env: Env,
  actorUserId: string,
  input: { targetVersion: number; changeSummary?: string }
): Promise<{ published: CatalogRevisionRecord; rolledBackFrom: number; smokeSamples: CatalogSmokeSample[] }> {
  const adminDb = createAdminSupabase(env);
  const { data: targetRow, error: targetErr } = await adminDb
    .from('catalog_revisions')
    .select('*')
    .eq('version', input.targetVersion)
    .in('status', ['published', 'archived'])
    .maybeSingle();

  if (targetErr) throw targetErr;
  if (!targetRow) {
    throw new VaultNotFoundError(`Revision v${input.targetVersion} not found.`);
  }

  const validatedPatch = CatalogPatchSchema.parse(targetRow.patch ?? {});
  const smoke = validateEffectiveCatalogSmoke(buildEffectiveCatalog(validatedPatch, input.targetVersion));

  // Atomic Postgres transaction: locks publish mutex, archives current published row,
  // and inserts a strictly greater monotonic version (never reuses version numbers).
  const { data: rpcData, error: rpcErr } = await adminDb.rpc('rollback_vault_to_version', {
    p_actor_id: actorUserId,
    p_target_version: input.targetVersion,
    p_change_summary: input.changeSummary?.trim() || null,
  });

  if (rpcErr) {
    const code = String((rpcErr as { code?: string }).code || '');
    const details = String((rpcErr as { details?: string }).details || '');
    if (code === 'P0002' || details.includes('TARGET_NOT_FOUND')) {
      throw new VaultNotFoundError(rpcErr.message || `Revision v${input.targetVersion} not found.`);
    }
    throw rpcErr;
  }

  const inserted = (Array.isArray(rpcData) ? rpcData[0] : rpcData) as Record<string, unknown> | undefined;
  if (!inserted) {
    throw new VaultNotFoundError(`Revision v${input.targetVersion} could not be restored.`);
  }

  invalidateLocalCatalogCache();

  return {
    published: mapRevisionRow(inserted),
    rolledBackFrom: input.targetVersion,
    smokeSamples: smoke.samples,
  };
}

export async function listVaultDocs(
  env: Env,
  allowedSeries?: ActiveDoorSeries[],
  topicFilter?: string
): Promise<ProductVaultDocRecord[]> {
  const adminDb = createAdminSupabase(env);
  let q = adminDb
    .from('product_vault_docs')
    .select('id, series, topic, title, content_md, specs_json, updated_by, updated_at')
    .order('series', { ascending: true })
    .order('topic', { ascending: true });

  if (allowedSeries && allowedSeries.length > 0) {
    q = q.in('series', allowedSeries);
  }
  if (topicFilter && topicFilter.trim()) {
    q = q.ilike('topic', `%${topicFilter.trim().replace(/[%_*(),."\\]/g, '')}%`);
  }

  const { data, error } = await q;
  if (error) throw error;

  return (data || []).map((row) => ({
    id: String(row.id),
    series: (row.series === 'Amalfi' ? 'Amalfi' : 'Capri') as ActiveDoorSeries,
    topic: String(row.topic),
    title: String(row.title),
    contentMd: String(row.content_md || ''),
    specsJson: (row.specs_json && typeof row.specs_json === 'object' ? row.specs_json : {}) as Record<string, unknown>,
    updatedBy: row.updated_by ? String(row.updated_by) : null,
    updatedAt: String(row.updated_at || new Date().toISOString()),
  }));
}

export async function upsertVaultDoc(
  env: Env,
  actorUserId: string,
  series: ActiveDoorSeries,
  topic: string,
  input: { title: string; contentMd: string; specsJson?: Record<string, unknown> }
): Promise<ProductVaultDocRecord> {
  const cleanTopic = topic.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
  if (!cleanTopic || cleanTopic.length > 80) {
    throw new VaultBadRequestError('Topic must be 1-80 URL-safe characters.');
  }

  const adminDb = createAdminSupabase(env);
  const nowIso = new Date().toISOString();

  const { data, error } = await adminDb
    .from('product_vault_docs')
    .upsert(
      {
        series,
        topic: cleanTopic,
        title: input.title.trim(),
        content_md: input.contentMd,
        specs_json: input.specsJson ?? {},
        updated_by: actorUserId,
        updated_at: nowIso,
      },
      { onConflict: 'series,topic' }
    )
    .select('id, series, topic, title, content_md, specs_json, updated_by, updated_at')
    .single();

  if (error) throw error;

  return {
    id: String(data.id),
    series: (data.series === 'Amalfi' ? 'Amalfi' : 'Capri') as ActiveDoorSeries,
    topic: String(data.topic),
    title: String(data.title),
    contentMd: String(data.content_md || ''),
    specsJson: (data.specs_json && typeof data.specs_json === 'object' ? data.specs_json : {}) as Record<string, unknown>,
    updatedBy: data.updated_by ? String(data.updated_by) : null,
    updatedAt: String(data.updated_at || nowIso),
  };
}
