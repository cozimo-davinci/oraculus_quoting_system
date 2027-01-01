import { Hono } from 'hono';
import { z } from 'zod';
import {
  VaultDocUpsertSchema,
  VaultDraftUpdateSchema,
  VaultPublishSchema,
  VaultRollbackSchema,
  type ActiveDoorSeries,
} from '@sliding-doors/shared';
import type { Env, AppVariables } from '../env';
import { logJson } from '../env';
import { requireAuth, requireSysAdmin } from '../auth/session';
import { emitGlobalActivity } from '../services/notificationService';
import { extractFirstName } from '../services/messaging/textUtils';
import { getEffectiveAllowedSeries } from '../auth/access';
import {
  VaultBadRequestError,
  VaultConflictError,
  VaultNotFoundError,
  discardVaultDraft,
  getActiveCatalogRecord,
  getDraftAndPublished,
  getVaultBootstrap,
  listVaultDocs,
  listVaultRevisions,
  publishVaultDraft,
  rollbackVaultToVersion,
  saveVaultDraft,
  upsertVaultDoc,
} from '../services/vaultService';

export const catalogPublicRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();
catalogPublicRoutes.use('*', requireAuth);

// GET /api/catalog/active — returns active published catalog version + patch for live Calculator math
catalogPublicRoutes.get('/active', async (c) => {
  try {
    const { catalog, updatedAt, changeSummary } = await getActiveCatalogRecord(c.env);
    c.header('Cache-Control', 'no-store');
    c.header('X-Catalog-Version', catalog.version);
    return c.json({
      version: catalog.version,
      revision: catalog.revision,
      patch: catalog.patch,
      updatedAt,
      changeSummary,
    });
  } catch (err) {
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'catalog_active_error',
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to load active catalog' }, 500);
  }
});

// GET /api/catalog/docs — authenticated read scoped to caller's allowedSeries
catalogPublicRoutes.get('/docs', async (c) => {
  const actor = c.get('actor')!;
  try {
    const allowedSeries = getEffectiveAllowedSeries(actor);
    const docs = await listVaultDocs(c.env, allowedSeries);
    c.header('Cache-Control', 'no-store');
    return c.json({ docs });
  } catch (err) {
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'catalog_docs_error',
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to load product docs' }, 500);
  }
});

// ── SysAdmin Product Vault Editor Routes ──────────────────────────────
export const adminVaultRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();
adminVaultRoutes.use('*', requireAuth, requireSysAdmin);

// GET /api/admin/vault/bootstrap — single round-trip loader for Product Vault (published + draft + revisions + docs)
adminVaultRoutes.get('/bootstrap', async (c) => {
  try {
    const res = await getVaultBootstrap(c.env);
    c.header('Cache-Control', 'no-store');
    return c.json(res);
  } catch (err) {
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'vault_bootstrap_error',
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to load Product Vault' }, 500);
  }
});

// GET /api/admin/vault/draft
adminVaultRoutes.get('/draft', async (c) => {
  try {
    const res = await getDraftAndPublished(c.env);
    c.header('Cache-Control', 'no-store');
    return c.json(res);
  } catch (err) {
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'vault_get_draft_error',
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to load vault draft' }, 500);
  }
});

// PUT /api/admin/vault/draft — validates CatalogPatch + deterministic smoke test + optimistic lock
adminVaultRoutes.put('/draft', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  try {
    const parsed = VaultDraftUpdateSchema.parse(await c.req.json());
    const result = await saveVaultDraft(c.env, actor.userId, parsed);
    logJson('info', {
      requestId,
      event: 'vault_draft_saved',
      actorUserId: actor.userId,
      updatedAt: result.draft.updatedAt,
    });
    return c.json(result);
  } catch (err) {
    if (err instanceof VaultConflictError) {
      return c.json({ error: err.message, code: err.code }, 409);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid catalog patch', issues: err.issues }, 400);
    }
    logJson('error', { requestId, event: 'vault_save_draft_error', message: (err as Error).message });
    return c.json({ error: (err as Error).message || 'Failed to save draft' }, 400);
  }
});

// DELETE /api/admin/vault/draft — discard pending draft
adminVaultRoutes.delete('/draft', async (c) => {
  try {
    const discarded = await discardVaultDraft(c.env);
    return c.json({ success: true, discarded });
  } catch (err) {
    return c.json({ error: (err as Error).message || 'Failed to discard draft' }, 500);
  }
});

// POST /api/admin/vault/publish — promotes draft to monotonic published version
adminVaultRoutes.post('/publish', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  try {
    const body = await c.req.json().catch(() => ({}));
    const parsed = VaultPublishSchema.parse(body);
    const result = await publishVaultDraft(c.env, actor.userId, parsed);

    c.header('X-Catalog-Version', result.published.versionLabel);
    logJson('info', {
      requestId,
      event: 'vault_published',
      actorUserId: actor.userId,
      version: result.published.versionLabel,
    });

    const actorName = extractFirstName(actor.fullName, actor.email, actor.role);
    await emitGlobalActivity(c.env, {
      audience: 'all',
      category: 'vault_updated',
      actorUserId: actor.userId,
      actorName,
      title: `Catalog ${result.published.versionLabel} published`,
      body: parsed.changeSummary || 'Updated pricing & product catalog is now active.',
      deepLink: '/dashboard',
      entityType: 'catalog',
      entityId: result.published.versionLabel,
    });

    return c.json(result);
  } catch (err) {
    if (err instanceof VaultConflictError) {
      return c.json({ error: err.message, code: err.code }, 409);
    }
    if (err instanceof VaultBadRequestError) {
      return c.json({ error: err.message, code: err.code }, 400);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid publish payload', issues: err.issues }, 400);
    }
    logJson('error', { requestId, event: 'vault_publish_error', message: (err as Error).message });
    return c.json({ error: (err as Error).message || 'Failed to publish catalog revision' }, 400);
  }
});

// GET /api/admin/vault/revisions
adminVaultRoutes.get('/revisions', async (c) => {
  try {
    const revisions = await listVaultRevisions(c.env);
    c.header('Cache-Control', 'no-store');
    return c.json({ revisions });
  } catch (err) {
    logJson('error', { requestId: c.get('requestId'), event: 'vault_list_revisions_error', message: (err as Error).message });
    return c.json({ error: 'Failed to list revisions' }, 500);
  }
});

// POST /api/admin/vault/rollback — monotonic rollback minting a brand-new published version
adminVaultRoutes.post('/rollback', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  try {
    const parsed = VaultRollbackSchema.parse(await c.req.json());
    const result = await rollbackVaultToVersion(c.env, actor.userId, parsed);

    c.header('X-Catalog-Version', result.published.versionLabel);
    logJson('info', {
      requestId,
      event: 'vault_rolled_back',
      actorUserId: actor.userId,
      rolledBackFrom: result.rolledBackFrom,
      newVersion: result.published.versionLabel,
    });

    return c.json(result);
  } catch (err) {
    if (err instanceof VaultNotFoundError) {
      return c.json({ error: err.message, code: err.code }, 404);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid rollback payload', issues: err.issues }, 400);
    }
    logJson('error', { requestId, event: 'vault_rollback_error', message: (err as Error).message });
    return c.json({ error: (err as Error).message || 'Failed to roll back catalog' }, 400);
  }
});

// GET /api/admin/vault/docs
adminVaultRoutes.get('/docs', async (c) => {
  try {
    const docs = await listVaultDocs(c.env);
    c.header('Cache-Control', 'no-store');
    return c.json({ docs });
  } catch (err) {
    return c.json({ error: (err as Error).message || 'Failed to load docs' }, 500);
  }
});

// PUT /api/admin/vault/docs/:series/:topic
adminVaultRoutes.put('/docs/:series/:topic', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  const rawSeries = c.req.param('series');
  const topic = c.req.param('topic');

  if (rawSeries !== 'Capri' && rawSeries !== 'Amalfi') {
    return c.json({ error: 'Series must be Capri or Amalfi' }, 400);
  }

  try {
    const parsed = VaultDocUpsertSchema.parse(await c.req.json());
    const doc = await upsertVaultDoc(c.env, actor.userId, rawSeries as ActiveDoorSeries, topic, parsed);
    logJson('info', {
      requestId,
      event: 'vault_doc_upserted',
      actorUserId: actor.userId,
      series: doc.series,
      topic: doc.topic,
    });

    const actorName = extractFirstName(actor.fullName, actor.email, actor.role);
    await emitGlobalActivity(c.env, {
      audience: 'all',
      seriesKey: doc.series,
      category: 'vault_updated',
      actorUserId: actor.userId,
      actorName,
      title: `${doc.series} documentation updated`,
      body: `${doc.title || doc.topic} was updated by ${actorName}.`,
      deepLink: '/dashboard',
      entityType: 'vault_doc',
      entityId: `${doc.series}:${doc.topic}`,
    });

    return c.json({ doc });
  } catch (err) {
    if (err instanceof VaultBadRequestError) {
      return c.json({ error: err.message, code: err.code }, 400);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid doc payload', issues: err.issues }, 400);
    }
    logJson('error', { requestId, event: 'vault_doc_upsert_error', message: (err as Error).message });
    return c.json({ error: 'Failed to save product documentation' }, 500);
  }
});
