import type { Env } from '../env';
import { logJson } from '../env';
import { createAdminSupabase } from '../auth/session';

export interface KeepaliveResult {
  ok: boolean;
  dbOk: boolean;
  authHealthOk: boolean;
  authAdminOk: boolean;
  voiceOrphansRemoved: number;
  supportOrphansRemoved: number;
  supportOrphanBytesFreed: number;
  expiredIdempotencyKeysRemoved: number;
  expiredProposalsRemoved: number;
  zombieConversationsRecovered: number;
  durationMs: number;
  errors: string[];
}

/**
 * Scheduled keepalive + safe batched garbage collection triggered by Cloudflare Cron.
 * - Probes Supabase Postgres & GoTrue Auth so the project stays warm.
 * - Sweeps unreferenced voice blobs via a single SQL join RPC (`find_unreferenced_voice_paths`),
 *   completely avoiding PostgREST `.in()` URL overflows and N+1 Storage listing loops (B2, M9).
 * - Prunes expired idempotency keys, expired proposals (>7d), expired locks/presence, and zombie AI runs via SQL RPC.
 */
export async function runSupabaseKeepalive(env: Env, cron: string): Promise<KeepaliveResult> {
  const startedAt = Date.now();
  const requestId = `cron-${crypto.randomUUID().slice(0, 8)}`;
  const errors: string[] = [];
  let dbOk = false;
  let authHealthOk = false;
  let authAdminOk = false;
  let voiceOrphansRemoved = 0;
  let supportOrphansRemoved = 0;
  let supportOrphanBytesFreed = 0;
  let expiredIdempotencyKeysRemoved = 0;
  let expiredProposalsRemoved = 0;
  let zombieConversationsRecovered = 0;

  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) {
    const msg = 'Supabase credentials missing for keepalive cron';
    logJson('warn', { requestId, event: 'supabase_keepalive_skipped', cron, message: msg });
    return {
      ok: false,
      dbOk,
      authHealthOk,
      authAdminOk,
      voiceOrphansRemoved,
      supportOrphansRemoved,
      supportOrphanBytesFreed,
      expiredIdempotencyKeysRemoved,
      expiredProposalsRemoved,
      zombieConversationsRecovered,
      durationMs: Date.now() - startedAt,
      errors: [msg],
    };
  }

  const adminDb = createAdminSupabase(env);

  // 1. Read-only Postgres DB probe via PostgREST
  try {
    const { error } = await adminDb.from('quotes').select('id', { count: 'estimated', head: true }).limit(1);
    if (error) {
      errors.push(`db: ${error.message}`);
    } else {
      dbOk = true;
    }
  } catch (err) {
    errors.push(`db_exception: ${(err as Error).message}`);
  }

  // 2. Read-only Supabase Auth (GoTrue) /auth/v1/health probe with timeout & body cancel
  try {
    const baseUrl = env.SUPABASE_URL.replace(/\/+$/, '');
    const res = await fetch(`${baseUrl}/auth/v1/health`, {
      method: 'GET',
      headers: {
        apikey: env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_SECRET_KEY,
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      authHealthOk = true;
    } else {
      errors.push(`auth_health: HTTP ${res.status}`);
    }
    await res.body?.cancel();
  } catch (err) {
    errors.push(`auth_health_exception: ${(err as Error).message}`);
  }

  // 3. Read-only Supabase Auth DB probe (1-row listUsers query)
  try {
    const { error } = await adminDb.auth.admin.listUsers({ page: 1, perPage: 1 });
    if (error) {
      errors.push(`auth_admin: ${error.message}`);
    } else {
      authAdminOk = true;
    }
  } catch (err) {
    errors.push(`auth_admin_exception: ${(err as Error).message}`);
  }

  // 4. Safe SQL-verified orphan voice-note GC (2 subrequests total; aborts strictly on DB error)
  try {
    const { data: orphanRows, error: rpcErr } = await adminDb.rpc('find_unreferenced_voice_paths', {
      p_older_than_hours: 24,
      p_limit: 100,
    });
    if (rpcErr || !Array.isArray(orphanRows)) {
      errors.push(`voice_gc_rpc: ${rpcErr?.message || 'Unexpected non-array response'}`);
    } else {
      const orphans = (orphanRows as Array<{ path?: string }>)
        .map((r) => (typeof r.path === 'string' ? r.path.trim() : ''))
        .filter((p) => p.length > 0);
      if (orphans.length > 0) {
        const { error: rmErr } = await adminDb.storage.from('ai-voice-notes').remove(orphans);
        if (rmErr) {
          errors.push(`voice_gc_remove: ${rmErr.message}`);
        } else {
          voiceOrphansRemoved = orphans.length;
        }
      }
    }
  } catch (err) {
    errors.push(`voice_gc_exception: ${(err as Error).message}`);
  }

  // 4b. Safe SQL-verified orphan support-attachment GC (pending >24h, soft-deleted, or unlinked)
  try {
    const { data: supportOrphans, error: supRpcErr } = await adminDb.rpc(
      'find_unreferenced_support_attachments',
      {
        p_older_than_hours: 24,
        p_limit: 100,
      }
    );
    if (supRpcErr || !Array.isArray(supportOrphans)) {
      errors.push(`support_gc_rpc: ${supRpcErr?.message || 'Unexpected non-array response'}`);
    } else {
      const rows = (supportOrphans as Array<{ path?: string; size_bytes?: number }>).filter(
        (r) => typeof r.path === 'string' && r.path.trim().length > 0
      );
      const paths = rows.map((r) => String(r.path).trim());
      if (paths.length > 0) {
        const { error: rmErr } = await adminDb.storage.from('support-attachments').remove(paths);
        if (rmErr) {
          errors.push(`support_gc_remove: ${rmErr.message}`);
        } else {
          supportOrphansRemoved = paths.length;
          supportOrphanBytesFreed = rows.reduce((sum, r) => sum + Number(r.size_bytes || 0), 0);
          await adminDb.from('support_attachments').delete().in('storage_path', paths);
          logJson(paths.length >= 100 ? 'warn' : 'info', {
            requestId,
            event: 'support_orphan_swept',
            count: supportOrphansRemoved,
            bytesFreed: supportOrphanBytesFreed,
            hitBatchCap: paths.length >= 100,
          });
        }
      }
    }
  } catch (err) {
    errors.push(`support_gc_exception: ${(err as Error).message}`);
  }

  // 5. Batched SQL cleanup for expired idempotency keys, >7d proposals, expired locks/presence & zombie AI runs
  try {
    const { data: pruned, error: pruneErr } = await adminDb.rpc('prune_stale_runtime_data');
    if (pruneErr) {
      errors.push(`runtime_gc: ${pruneErr.message}`);
    } else if (pruned && typeof pruned === 'object') {
      const p = pruned as Record<string, unknown>;
      expiredIdempotencyKeysRemoved = Number(p.expiredIdempotencyKeysRemoved || 0);
      expiredProposalsRemoved = Number(p.expiredProposalsRemoved || 0);
      zombieConversationsRecovered = Number(p.zombieConversationsRecovered || 0);
    }
  } catch (err) {
    errors.push(`runtime_gc_exception: ${(err as Error).message}`);
  }

  const durationMs = Date.now() - startedAt;
  const ok = dbOk && (authHealthOk || authAdminOk);

  logJson(ok ? 'info' : 'warn', {
    requestId,
    event: 'supabase_keepalive_complete',
    cron,
    ok,
    dbOk,
    authHealthOk,
    authAdminOk,
    voiceOrphansRemoved,
    supportOrphansRemoved,
    supportOrphanBytesFreed,
    expiredIdempotencyKeysRemoved,
    expiredProposalsRemoved,
    zombieConversationsRecovered,
    durationMs,
    ...(errors.length > 0 ? { errors } : {}),
  });

  return {
    ok,
    dbOk,
    authHealthOk,
    authAdminOk,
    voiceOrphansRemoved,
    supportOrphansRemoved,
    supportOrphanBytesFreed,
    expiredIdempotencyKeysRemoved,
    expiredProposalsRemoved,
    zombieConversationsRecovered,
    durationMs,
    errors,
  };
}
