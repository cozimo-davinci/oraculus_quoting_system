import { Hono } from 'hono';
import { z } from 'zod';
import {
  hasRoleAtLeast,
  NotificationPreferencesSchema,
} from '@sliding-doors/shared';
import type { Env, AppVariables } from '../env';
import { logJson } from '../env';
import { requireAuth, createAdminSupabase } from '../auth/session';
import {
  mapPrefsRow,
  touchUserActivePresence,
} from '../services/notificationService';

export const inboxRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

inboxRoutes.use('*', requireAuth);

const UUID_RE = /^[0-9a-f-]{36}$/i;

// GET /api/inbox/badges — single consolidated unread badge endpoint for Sidebar + Top Bar
inboxRoutes.get('/badges', async (c) => {
  const actor = c.get('actor')!;
  const adminDb = createAdminSupabase(c.env);
  const isSysAdmin = actor.role === 'sysadmin';

  try {
    const [personalRes, supportRes, memberRoomsRes] = await Promise.all([
      adminDb
        .from('user_notifications')
        .select('id', { count: 'exact', head: true })
        .eq('recipient_user_id', actor.userId)
        .is('read_at', null)
        .is('archived_at', null)
        .eq('counts_toward_badge', true),
      isSysAdmin
        ? adminDb
            .from('support_messages')
            .select('id', { count: 'exact', head: true })
            .neq('sender_role', 'sysadmin')
            .is('read_at', null)
            .is('deleted_at', null)
        : adminDb
            .from('support_messages')
            .select('id', { count: 'exact', head: true })
            .eq('thread_user_id', actor.userId)
            .eq('sender_role', 'sysadmin')
            .is('read_at', null)
            .is('deleted_at', null),
      adminDb
        .from('chat_room_members')
        .select('room_id, last_read_seq, muted_until, chat_rooms!inner(last_seq, last_sender_id)')
        .eq('user_id', actor.userId)
        .is('left_at', null),
    ]);

    const inboxUnread = personalRes.count ?? 0;
    const supportUnread = supportRes.count ?? 0;

    let chatUnread = 0;
    const nowMs = Date.now();
    const rooms = (memberRoomsRes.data || []) as Array<Record<string, unknown>>;
    const roomsWithNew: Array<{ roomId: string; lastReadSeq: number }> = [];
    for (const row of rooms) {
      const mutedUntil = typeof row.muted_until === 'string' ? Date.parse(row.muted_until) : 0;
      if (mutedUntil && mutedUntil > nowMs) continue;
      const roomObj = (row.chat_rooms as Record<string, unknown> | null) || null;
      const roomLastSeq = Number(roomObj?.last_seq || 0);
      const memberReadSeq = Number(row.last_read_seq || 0);
      if (roomLastSeq > memberReadSeq) {
        roomsWithNew.push({ roomId: String(row.room_id), lastReadSeq: memberReadSeq });
      }
    }

    if (roomsWithNew.length > 0) {
      const counts = await Promise.all(
        roomsWithNew.slice(0, 30).map(async (r) => {
          const { count } = await adminDb
            .from('chat_messages')
            .select('id', { count: 'exact', head: true })
            .eq('room_id', r.roomId)
            .gt('seq', r.lastReadSeq)
            .neq('sender_id', actor.userId)
            .is('deleted_at', null);
          return count ?? 0;
        })
      );
      chatUnread = counts.reduce((acc, n) => acc + n, 0);
    }

    return c.json({
      inboxUnread,
      chatUnread,
      supportUnread,
    });
  } catch (err) {
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'inbox_badges_error',
      actorUserId: actor.userId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to load badges' }, 500);
  }
});

// GET /api/inbox/personal
inboxRoutes.get('/personal', async (c) => {
  const actor = c.get('actor')!;
  const adminDb = createAdminSupabase(c.env);
  const unreadOnly = c.req.query('unreadOnly') === 'true';
  const category = c.req.query('category')?.trim() || '';
  const limit = Math.min(50, Math.max(1, Number(c.req.query('limit') || 30)));

  try {
    let query = adminDb
      .from('user_notifications')
      .select('*')
      .eq('recipient_user_id', actor.userId)
      .is('archived_at', null)
      .order('updated_at', { ascending: false })
      .limit(limit);

    if (unreadOnly) {
      query = query.is('read_at', null);
    }
    if (category) {
      query = query.eq('category', category);
    }

    const [{ data, error }, { count: unreadCount }] = await Promise.all([
      query,
      adminDb
        .from('user_notifications')
        .select('id', { count: 'exact', head: true })
        .eq('recipient_user_id', actor.userId)
        .is('read_at', null)
        .is('archived_at', null),
    ]);

    if (error) throw error;

    const items = ((data || []) as Array<Record<string, unknown>>).map((n) => ({
      id: String(n.id),
      category: String(n.category),
      title: String(n.title),
      body: String(n.body || ''),
      actorName: typeof n.actor_name_snapshot === 'string' ? n.actor_name_snapshot : null,
      deepLink: typeof n.deep_link === 'string' ? n.deep_link : null,
      entityType: typeof n.entity_type === 'string' ? n.entity_type : null,
      entityId: typeof n.entity_id === 'string' ? n.entity_id : null,
      eventCount: Number(n.event_count || 1),
      countsTowardBadge: n.counts_toward_badge !== false,
      readAt: typeof n.read_at === 'string' ? n.read_at : null,
      createdAt: String(n.created_at),
      updatedAt: String(n.updated_at || n.created_at),
    }));

    return c.json({ items, unreadCount: unreadCount ?? 0 });
  } catch (err) {
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'inbox_personal_error',
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to load personal inbox' }, 500);
  }
});

// POST /api/inbox/personal/:id/read
inboxRoutes.post('/personal/:id/read', async (c) => {
  const actor = c.get('actor')!;
  const id = c.req.param('id');
  if (!UUID_RE.test(id)) return c.json({ error: 'Invalid notification ID' }, 400);
  const adminDb = createAdminSupabase(c.env);
  const { error } = await adminDb
    .from('user_notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('id', id)
    .eq('recipient_user_id', actor.userId);
  if (error) return c.json({ error: 'Failed to mark notification read' }, 500);
  return c.json({ success: true });
});

// POST /api/inbox/personal/read-all
inboxRoutes.post('/personal/read-all', async (c) => {
  const actor = c.get('actor')!;
  const adminDb = createAdminSupabase(c.env);
  const { error } = await adminDb
    .from('user_notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('recipient_user_id', actor.userId)
    .is('read_at', null)
    .is('archived_at', null);
  if (error) return c.json({ error: 'Failed to mark all read' }, 500);
  return c.json({ success: true });
});

// POST /api/inbox/personal/:id/archive
inboxRoutes.post('/personal/:id/archive', async (c) => {
  const actor = c.get('actor')!;
  const id = c.req.param('id');
  if (!UUID_RE.test(id)) return c.json({ error: 'Invalid notification ID' }, 400);
  const adminDb = createAdminSupabase(c.env);
  const nowIso = new Date().toISOString();
  const { error } = await adminDb
    .from('user_notifications')
    .update({ archived_at: nowIso, read_at: nowIso })
    .eq('id', id)
    .eq('recipient_user_id', actor.userId);
  if (error) return c.json({ error: 'Failed to archive notification' }, 500);
  return c.json({ success: true });
});

// GET /api/inbox/global — live role & allowed_series scoped Global activity stream (write-once, read-filtered)
inboxRoutes.get('/global', async (c) => {
  const actor = c.get('actor')!;
  const adminDb = createAdminSupabase(c.env);
  const isAdmin = hasRoleAtLeast(actor.role, 'admin');
  const limit = Math.min(50, Math.max(1, Number(c.req.query('limit') || 30)));

  try {
    let query = adminDb
      .from('activity_events')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (!isAdmin) {
      query = query.eq('audience', 'all');
    }

    const [{ data, error }, { data: stateRow }] = await Promise.all([
      query,
      adminDb
        .from('user_inbox_state')
        .select('global_last_seen_at')
        .eq('user_id', actor.userId)
        .maybeSingle(),
    ]);
    if (error) throw error;

    const allowedSeriesSet = new Set<string>(actor.allowedSeries);
    const seenAtIso =
      typeof stateRow?.global_last_seen_at === 'string' ? stateRow.global_last_seen_at : null;
    const seenAtMs = seenAtIso ? Date.parse(seenAtIso) : 0;

    const filtered = ((data || []) as Array<Record<string, unknown>>).filter((row) => {
      if (isAdmin) return true;
      const sk = typeof row.series_key === 'string' ? row.series_key : null;
      return !sk || allowedSeriesSet.has(sk);
    });

    const items = filtered.map((e) => {
      const createdAt = String(e.created_at);
      return {
        id: String(e.id),
        audience: String(e.audience),
        seriesKey: typeof e.series_key === 'string' ? e.series_key : null,
        category: String(e.category),
        actorName: typeof e.actor_name_snapshot === 'string' ? e.actor_name_snapshot : null,
        title: String(e.title),
        body: String(e.body || ''),
        deepLink: typeof e.deep_link === 'string' ? e.deep_link : null,
        entityType: typeof e.entity_type === 'string' ? e.entity_type : null,
        entityId: typeof e.entity_id === 'string' ? e.entity_id : null,
        isNew: seenAtMs > 0 ? Date.parse(createdAt) > seenAtMs : false,
        createdAt,
      };
    });

    return c.json({
      items,
      scopeLabel: isAdmin ? 'Company Activity & Updates' : 'Catalog Updates & Announcements',
      globalLastSeenAt: seenAtIso,
    });
  } catch (err) {
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'inbox_global_error',
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to load global activity' }, 500);
  }
});

// POST /api/inbox/global/seen
inboxRoutes.post('/global/seen', async (c) => {
  const actor = c.get('actor')!;
  const adminDb = createAdminSupabase(c.env);
  const nowIso = new Date().toISOString();
  const { error } = await adminDb.from('user_inbox_state').upsert(
    {
      user_id: actor.userId,
      global_last_seen_at: nowIso,
      last_seen_active_at: nowIso,
      updated_at: nowIso,
    },
    { onConflict: 'user_id' }
  );
  if (error) return c.json({ error: 'Failed to update global watermark' }, 500);
  return c.json({ success: true, globalLastSeenAt: nowIso });
});

// POST /api/inbox/heartbeat — called while a visible browser tab has recent user interaction
inboxRoutes.post('/heartbeat', async (c) => {
  const actor = c.get('actor')!;
  await touchUserActivePresence(c.env, actor.userId);
  return c.json({ ok: true });
});

// GET /api/inbox/preferences
inboxRoutes.get('/preferences', async (c) => {
  const actor = c.get('actor')!;
  const adminDb = createAdminSupabase(c.env);
  const { data, error } = await adminDb
    .from('user_notification_preferences')
    .select('*')
    .eq('user_id', actor.userId)
    .maybeSingle();
  if (error) return c.json({ error: 'Failed to load notification preferences' }, 500);
  return c.json({
    preferences: mapPrefsRow(data as Record<string, unknown> | null),
    emailProviderActive: c.env.EMAIL_OUTBOX_LIVE === 'true',
  });
});

// PUT /api/inbox/preferences
inboxRoutes.put('/preferences', async (c) => {
  const actor = c.get('actor')!;
  try {
    const parsed = NotificationPreferencesSchema.parse(await c.req.json());
    const adminDb = createAdminSupabase(c.env);

    const { data: existing } = await adminDb
      .from('user_notification_preferences')
      .select('*')
      .eq('user_id', actor.userId)
      .maybeSingle();

    const current = mapPrefsRow(existing as Record<string, unknown> | null);
    const merged = {
      inAppMentions: parsed.inAppMentions ?? current.inAppMentions,
      inAppDms: parsed.inAppDms ?? current.inAppDms,
      inAppQuoteEvents: parsed.inAppQuoteEvents ?? current.inAppQuoteEvents,
      inAppAccountEvents: parsed.inAppAccountEvents ?? current.inAppAccountEvents,
      inAppGlobalUpdates: parsed.inAppGlobalUpdates ?? current.inAppGlobalUpdates,
      emailEnabled: parsed.emailEnabled ?? current.emailEnabled,
      emailMentions: parsed.emailMentions ?? current.emailMentions,
      emailDms: parsed.emailDms ?? current.emailDms,
      emailQuoteEvents: parsed.emailQuoteEvents ?? current.emailQuoteEvents,
      emailAccountEvents: parsed.emailAccountEvents ?? current.emailAccountEvents,
      emailGlobalUpdates: parsed.emailGlobalUpdates ?? current.emailGlobalUpdates,
    };

    const { error } = await adminDb.from('user_notification_preferences').upsert(
      {
        user_id: actor.userId,
        in_app_mentions: merged.inAppMentions,
        in_app_dms: merged.inAppDms,
        in_app_quote_events: merged.inAppQuoteEvents,
        in_app_account_events: merged.inAppAccountEvents,
        in_app_global_updates: merged.inAppGlobalUpdates,
        email_enabled: merged.emailEnabled,
        email_mentions: merged.emailMentions,
        email_dms: merged.emailDms,
        email_quote_events: merged.emailQuoteEvents,
        email_account_events: merged.emailAccountEvents,
        email_global_updates: merged.emailGlobalUpdates,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    );
    if (error) throw error;

    return c.json({
      preferences: merged,
      emailProviderActive: c.env.EMAIL_OUTBOX_LIVE === 'true',
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid preferences payload', issues: err.issues }, 400);
    }
    return c.json({ error: 'Failed to save notification preferences' }, 500);
  }
});
