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

export async function emitPersonalNotification(
  env: Env,
  input: {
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
): Promise<string | null> {
  // Never self-notify
  if (input.actorUserId && input.actorUserId === input.recipientUserId) {
    return null;
  }

  try {
    const adminDb = createAdminSupabase(env);
    const { data: prefRow } = await adminDb
      .from('user_notification_preferences')
      .select('*')
      .eq('user_id', input.recipientUserId)
      .maybeSingle();

    const prefs = mapPrefsRow(prefRow as Record<string, unknown> | null);
    if (!isInAppEnabledForCategory(prefs, input.category)) {
      return null;
    }

    const { data: notifId, error } = await adminDb.rpc('upsert_coalesced_notification', {
      p_recipient_user_id: input.recipientUserId,
      p_actor_user_id: input.actorUserId ?? null,
      p_actor_name: input.actorName ?? null,
      p_category: input.category,
      p_title: input.title.slice(0, 180),
      p_body: (input.body || '').slice(0, 400),
      p_deep_link: input.deepLink ?? null,
      p_entity_type: input.entityType ?? null,
      p_entity_id: input.entityId ?? null,
      p_coalesce_key: input.coalesceKey ?? null,
      p_counts_toward_badge: input.countsTowardBadge !== false,
      p_coalesce_window_seconds: input.coalesceWindowSeconds ?? 600,
    });
    if (error) {
      logJson('warn', {
        requestId: 'notif',
        event: 'notification_emit_error',
        recipientUserId: input.recipientUserId,
        category: input.category,
        message: error.message,
      });
      return null;
    }

    await pushRealtimeEvent(
      env,
      { userIds: [input.recipientUserId] },
      {
        type: 'notification_new',
        entityId: input.entityId ?? undefined,
      } as never
    );

    return typeof notifId === 'string' ? notifId : null;
  } catch (err) {
    logJson('warn', {
      requestId: 'notif',
      event: 'notification_emit_exception',
      message: (err as Error).message,
    });
    return null;
  }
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
    await pushRealtimeEvent(env, { broadcastAll: true }, { type: 'activity_new' });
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
 * Runs in shadow mode (`skipped_provider_disabled`) until `EMAIL_OUTBOX_LIVE === 'true'` and a live provider is wired.
 */
export async function processOfflineEmailDigests(env: Env, cron: string): Promise<{ claimed: number; providerLive: boolean }> {
  const requestId = `outbox-${crypto.randomUUID().slice(0, 8)}`;
  const providerLive = env.EMAIL_OUTBOX_LIVE === 'true';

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
        event: providerLive ? 'email_outbox_claimed' : 'email_outbox_shadow_recorded',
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
