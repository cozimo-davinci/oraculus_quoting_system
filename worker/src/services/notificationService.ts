import type { ActivityCategory, NotificationCategory, NotificationPreferencesDTO } from '@sliding-doors/shared';
import type { Env } from '../env';
import { logJson } from '../env';
import { createAdminSupabase } from '../auth/session';
import { pushRealtimeEvent } from '../realtime/client';

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferencesDTO = {
  inAppMentions: true,
  inAppDms: true,
  inAppQuoteEvents: true,
  inAppAccountEvents: true,
  inAppGlobalUpdates: true,
  emailEnabled: true,
  emailMentions: true,
  emailDms: true,
  emailQuoteEvents: true,
  emailAccountEvents: true,
  emailGlobalUpdates: false,
};

export function mapPrefsRow(row: Record<string, unknown> | null | undefined): NotificationPreferencesDTO {
  if (!row) return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  return {
    inAppMentions: row.in_app_mentions !== false,
    inAppDms: row.in_app_dms !== false,
    inAppQuoteEvents: row.in_app_quote_events !== false,
    inAppAccountEvents: row.in_app_account_events !== false,
    inAppGlobalUpdates: row.in_app_global_updates !== false,
    emailEnabled: row.email_enabled !== false,
    emailMentions: row.email_mentions !== false,
    emailDms: row.email_dms !== false,
    emailQuoteEvents: row.email_quote_events !== false,
    emailAccountEvents: row.email_account_events !== false,
    emailGlobalUpdates: row.email_global_updates === true,
  };
}

function isInAppEnabledForCategory(prefs: NotificationPreferencesDTO, category: NotificationCategory): boolean {
  switch (category) {
    case 'mention':
      return prefs.inAppMentions;
    case 'dm':
    case 'support':
      return prefs.inAppDms;
    case 'quote_assigned':
    case 'quote_updated':
    case 'quote_pdf':
    case 'quote_shared':
      return prefs.inAppQuoteEvents;
    case 'account_access':
    case 'system':
      return prefs.inAppAccountEvents;
    default:
      return true;
  }
}

export interface PersonalNotificationInput {
  recipientUserId: string;
  actorUserId?: string | null;
  actorName?: string | null;
  category: NotificationCategory;
  title: string;
  body: string;
  deepLink?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  coalesceKey?: string | null;
  countsTowardBadge?: boolean;
  coalesceWindowSeconds?: number;
}

/**
 * Batched personal notification emitter (3 total subrequests regardless of group size:
 * 1 preference query + 1 batch SQL RPC + 1 batched Durable Object push).
 */
export async function emitPersonalNotificationsBatch(
  env: Env,
  inputs: PersonalNotificationInput[]
): Promise<number> {
  const candidates = inputs.filter(
    (item) => item.recipientUserId && (!item.actorUserId || item.actorUserId !== item.recipientUserId)
  );
  if (candidates.length === 0) return 0;

  try {
    const adminDb = createAdminSupabase(env);
    const recipientIds = Array.from(new Set(candidates.map((c) => c.recipientUserId)));

    const { data: prefRows } = await adminDb
      .from('user_notification_preferences')
      .select('*')
      .in('user_id', recipientIds);

    const prefMap = new Map<string, NotificationPreferencesDTO>();
    for (const row of (prefRows || []) as Array<Record<string, unknown>>) {
      prefMap.set(String(row.user_id), mapPrefsRow(row));
    }

    const allowed = candidates.filter((item) => {
      const prefs = prefMap.get(item.recipientUserId) ?? DEFAULT_NOTIFICATION_PREFERENCES;
      return isInAppEnabledForCategory(prefs, item.category);
    });
    if (allowed.length === 0) return 0;

    const payload = allowed.map((item) => ({
      recipientUserId: item.recipientUserId,
      actorUserId: item.actorUserId ?? null,
      actorName: item.actorName ?? null,
      category: item.category,
      title: item.title.slice(0, 180),
      body: (item.body || '').slice(0, 400),
      deepLink: item.deepLink ?? null,
      entityType: item.entityType ?? null,
      entityId: item.entityId ?? null,
      coalesceKey: item.coalesceKey ?? null,
      countsTowardBadge: item.countsTowardBadge !== false,
      coalesceWindowSeconds: item.coalesceWindowSeconds ?? 600,
    }));

    const { error } = await adminDb.rpc('upsert_coalesced_notifications_batch', {
      p_items: payload,
    });
    if (error) {
      logJson('warn', {
        requestId: 'notif',
        event: 'notification_batch_emit_error',
        count: payload.length,
        message: error.message,
      });
      return 0;
    }

    await pushRealtimeEvent(
      env,
      { userIds: Array.from(new Set(allowed.map((a) => a.recipientUserId))) },
      { type: 'notification_new' }
    );
    return allowed.length;
  } catch (err) {
    logJson('warn', {
      requestId: 'notif',
      event: 'notification_batch_emit_exception',
      message: (err as Error).message,
    });
    return 0;
  }
}

export async function emitPersonalNotification(
  env: Env,
  input: PersonalNotificationInput
): Promise<string | null> {
  const count = await emitPersonalNotificationsBatch(env, [input]);
  return count > 0 ? 'ok' : null;
}

export async function emitGlobalActivity(
  env: Env,
  input: {
    audience: 'all' | 'admin';
    seriesKey?: 'Capri' | 'Amalfi' | null;
    category: ActivityCategory;
    actorUserId?: string | null;
    actorName?: string | null;
    title: string;
    body?: string;
    deepLink?: string | null;
    entityType?: string | null;
    entityId?: string | null;
  }
): Promise<void> {
  try {
    const adminDb = createAdminSupabase(env);
    const { error } = await adminDb.from('activity_events').insert({
      audience: input.audience,
      series_key: input.seriesKey ?? null,
      category: input.category,
      actor_user_id: input.actorUserId ?? null,
      actor_name_snapshot: input.actorName ?? null,
      title: input.title.slice(0, 180),
      body: (input.body || '').slice(0, 400),
      deep_link: input.deepLink ?? null,
      entity_type: input.entityType ?? null,
      entity_id: input.entityId ?? null,
    });
    if (error) {
      logJson('warn', {
        requestId: 'activity',
        event: 'activity_emit_error',
        category: input.category,
        message: error.message,
      });
      return;
    }
    // Scope WS push strictly to admins when audience === 'admin' (prevents waking non-admin tabs)
    await pushRealtimeEvent(
      env,
      { broadcastAll: true, ...(input.audience === 'admin' ? { minRole: 'admin' as const } : {}) },
      { type: 'activity_new' }
    );
  } catch (err) {
    logJson('warn', {
      requestId: 'activity',
      event: 'activity_emit_exception',
      message: (err as Error).message,
    });
  }
}

export async function touchUserActivePresence(env: Env, userId: string): Promise<void> {
  try {
    const adminDb = createAdminSupabase(env);
    const nowIso = new Date().toISOString();
    await adminDb.from('user_inbox_state').upsert(
      {
        user_id: userId,
        last_seen_active_at: nowIso,
        updated_at: nowIso,
      },
      { onConflict: 'user_id' }
    );
  } catch {
    // Non-fatal
  }
}

/**
 * Scheduled 5-minute outbox processor.
 * Claims users inactive >= 30 minutes with unread email-eligible alerts (strictly 1 digest per offline stretch).
 * Runs in shadow mode (`skipped_provider_disabled`) until an external email delivery adapter is wired.
 */
export async function processOfflineEmailDigests(env: Env, cron: string): Promise<{ claimed: number; providerLive: boolean }> {
  const requestId = `outbox-${crypto.randomUUID().slice(0, 8)}`;
  // Keep providerLive false until a concrete delivery adapter (e.g. Resend / Cloudflare Email) is configured
  const providerLive = false;

  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) {
    return { claimed: 0, providerLive };
  }

  try {
    const adminDb = createAdminSupabase(env);
    const { data, error } = await adminDb.rpc('claim_offline_email_digests', {
      p_inactivity_minutes: 30,
      p_limit: 50,
      p_provider_enabled: providerLive,
    });
    if (error) {
      logJson('error', {
        requestId,
        event: 'email_outbox_claim_error',
        cron,
        message: error.message,
      });
      return { claimed: 0, providerLive };
    }
    const rows = Array.isArray(data) ? data : [];
    if (rows.length > 0) {
      logJson('info', {
        requestId,
        event: 'email_outbox_shadow_recorded',
        cron,
        count: rows.length,
        providerLive,
      });
    }
    return { claimed: rows.length, providerLive };
  } catch (err) {
    logJson('error', {
      requestId,
      event: 'email_outbox_exception',
      cron,
      message: (err as Error).message,
    });
    return { claimed: 0, providerLive };
  }
}
