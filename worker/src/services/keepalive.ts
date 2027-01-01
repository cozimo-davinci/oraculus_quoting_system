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
  chatR2OrphansRemoved: number;
  chatR2OrphanBytesFreed: number;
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
  let chatR2OrphansRemoved = 0;
  let chatR2OrphanBytesFreed = 0;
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
      chatR2OrphansRemoved,
      chatR2OrphanBytesFreed,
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

  // 4b. Safe SQL-verified orphan support-attachment GC (up to 5 batches/run, 2h pending age, immediate deleted)
  try {
    for (let batch = 0; batch < 5; batch++) {
      const { data: supportOrphans, error: supRpcErr } = await adminDb.rpc(
        'find_unreferenced_support_attachments',
        {
          p_older_than_hours: 2,
          p_limit: 100,
        }
      );
      if (supRpcErr || !Array.isArray(supportOrphans)) {
        errors.push(`support_gc_rpc: ${supRpcErr?.message || 'Unexpected non-array response'}`);
        break;
      }
      const rows = (supportOrphans as Array<{ path?: string; size_bytes?: number }>).filter(
        (r) => typeof r.path === 'string' && r.path.trim().length > 0
      );
      const paths = rows.map((r) => String(r.path).trim());
      if (paths.length === 0) break;

      const { error: rmErr } = await adminDb.storage.from('support-attachments').remove(paths);
      if (rmErr) {
        errors.push(`support_gc_remove: ${rmErr.message}`);
        break;
      }

      const { error: delRecErr } = await adminDb.rpc('delete_support_attachment_records', {
        p_storage_paths: paths,
      });
      if (delRecErr) {
        errors.push(`support_gc_db_delete: ${delRecErr.message}`);
      }

      supportOrphansRemoved += paths.length;
      supportOrphanBytesFreed += rows.reduce((sum, r) => sum + Number(r.size_bytes || 0), 0);

      if (paths.length < 100) break;
    }

    // Also prune DB-only abandoned pending/deleted rows that never reached storage.objects
    const { error: abandonErr } = await adminDb.rpc('prune_abandoned_support_attachments', {
      p_older_than_hours: 2,
    });
    if (abandonErr) {
      errors.push(`support_gc_prune_abandoned: ${abandonErr.message}`);
    }

    if (supportOrphansRemoved > 0) {
      logJson(supportOrphansRemoved >= 500 ? 'warn' : 'info', {
        requestId,
        event: 'support_orphan_swept',
        count: supportOrphansRemoved,
        bytesFreed: supportOrphanBytesFreed,
        hitBatchCap: supportOrphansRemoved >= 500,
      });
    }
  } catch (err) {
    errors.push(`support_gc_exception: ${(err as Error).message}`);
  }

  // 4c. Atomic R2 orphan garbage collection for Internal Team Chat attachments (claims rows before deleting R2 objects)
  if (env.CHAT_MEDIA_BUCKET) {
    try {
      for (let batch = 0; batch < 5; batch++) {
        const { data: r2Rows, error: r2Err } = await adminDb.rpc('claim_orphan_chat_attachments', {
          p_older_than_hours: 2,
          p_limit: 100,
        });

        if (r2Err) {
          errors.push(`chat_r2_gc_claim: ${r2Err.message}`);
          break;
        }
        const rows = (r2Rows || []) as Array<{ id: string; storage_key: string; size_bytes: number }>;
        if (rows.length === 0) break;

        const keys = rows.map((r) => r.storage_key).filter(Boolean);
        if (keys.length > 0) {
          await env.CHAT_MEDIA_BUCKET.delete(keys);
        }
        const ids = rows.map((r) => r.id);
        const { error: delErr } = await adminDb
          .from('chat_attachments')
          .delete()
          .in('id', ids)
          .eq('status', 'deleting');

        if (delErr) {
          errors.push(`chat_r2_gc_db_delete: ${delErr.message}`);
          break;
        }

        chatR2OrphansRemoved += rows.length;
        chatR2OrphanBytesFreed += rows.reduce((sum, r) => sum + Number(r.size_bytes || 0), 0);
        if (rows.length < 100) break;
      }

      if (chatR2OrphansRemoved > 0) {
        logJson(chatR2OrphansRemoved >= 500 ? 'warn' : 'info', {
          requestId,
          event: 'chat_r2_orphan_swept',
          count: chatR2OrphansRemoved,
          bytesFreed: chatR2OrphanBytesFreed,
          hitBatchCap: chatR2OrphansRemoved >= 500,
        });
      }
    } catch (err) {
      errors.push(`chat_r2_gc_exception: ${(err as Error).message}`);
    }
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
    chatR2OrphansRemoved,
    chatR2OrphanBytesFreed,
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
    chatR2OrphansRemoved,
    chatR2OrphanBytesFreed,
    expiredIdempotencyKeysRemoved,
    expiredProposalsRemoved,
    zombieConversationsRecovered,
    durationMs,
    errors,
  };
}
