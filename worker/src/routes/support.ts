import { Hono } from 'hono';
import { z } from 'zod';
import {
  SupportMarkReadSchema,
  SupportMessageSchema,
  normalizeUserRole,
  type UserRole,
} from '@sliding-doors/shared';
import type { Env, AppVariables } from '../env';
import { logJson } from '../env';
import { requireAuth, createUserSupabase, createAdminSupabase } from '../auth/session';

export const supportRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

supportRoutes.use('*', requireAuth);

// Short isolate-local email cache for active SysAdmin inbox thread authors
const USER_EMAIL_CACHE_TTL_MS = 5 * 60_000;
const userEmailCache = new Map<string, { email: string; fetchedAt: number }>();

export interface SupportThreadSummary {
  threadUserId: string;
  email: string;
  role: UserRole;
  lastMessage: string;
  lastMessageAt: string;
  lastSenderRole: UserRole;
  unreadCount: number;
  messageCount: number;
}

/**
 * Pure helper to determine which thread a caller is permitted to target.
 * Non-sysadmins are always locked to their own thread (`actor.userId`).
 */
export function resolveSupportThreadUserId(
  actor: { userId: string; role: UserRole },
  requestedThreadUserId?: string | null
): string {
  if (actor.role === 'sysadmin' && requestedThreadUserId && /^[0-9a-f-]{36}$/i.test(requestedThreadUserId)) {
    return requestedThreadUserId;
  }
  return actor.userId;
}

// GET /api/support/unread-count — polled independently by Sidebar & Profile via React Query
supportRoutes.get('/unread-count', async (c) => {
  const actor = c.get('actor')!;
  try {
    const db = createUserSupabase(c.env, actor.accessToken);
    let query = db
      .from('support_messages')
      .select('id', { count: 'exact', head: true })
      .is('read_at', null)
      .neq('sender_id', actor.userId);

    if (actor.role !== 'sysadmin') {
      query = query.eq('thread_user_id', actor.userId);
    }

    const { count, error } = await query;
    if (error) throw error;

    c.header('Cache-Control', 'no-store');
    return c.json({ unreadCount: count ?? 0 });
  } catch (err) {
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'support_unread_count_error',
      actorUserId: actor.userId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to load unread count' }, 500);
  }
});

// GET /api/support/messages — own thread for user/admin; all threads + selected thread for sysadmin
supportRoutes.get('/messages', async (c) => {
  const actor = c.get('actor')!;
  const requestedThreadId = c.req.query('threadUserId');

  try {
    const db = createUserSupabase(c.env, actor.accessToken);

    if (actor.role !== 'sysadmin') {
      const { data: rows, error } = await db
        .from('support_messages')
        .select('id, thread_user_id, sender_id, sender_role, body, read_at, created_at')
        .eq('thread_user_id', actor.userId)
        .order('created_at', { ascending: true })
        .limit(200);

      if (error) throw error;
      c.header('Cache-Control', 'no-store');
      return c.json({
        threadUserId: actor.userId,
        messages: rows || [],
      });
    }

    // SysAdmin inbox: aggregate all threads across support_messages (visible via RLS is_sysadmin())
    const { data: allRows, error: allErr } = await db
      .from('support_messages')
      .select('id, thread_user_id, sender_id, sender_role, body, read_at, created_at')
      .order('created_at', { ascending: false })
      .limit(1000);

    if (allErr) throw allErr;

    const rows = allRows || [];
    const threadMap = new Map<
      string,
      {
        lastMessage: string;
        lastMessageAt: string;
        lastSenderRole: UserRole;
        unreadCount: number;
        messageCount: number;
      }
    >();

    for (const row of rows) {
      const tid = String(row.thread_user_id);
      const isUnreadFromUser = !row.read_at && String(row.sender_id) !== actor.userId;
      const existing = threadMap.get(tid);
      if (!existing) {
        threadMap.set(tid, {
          lastMessage: String(row.body || ''),
          lastMessageAt: String(row.created_at),
          lastSenderRole: normalizeUserRole(row.sender_role),
          unreadCount: isUnreadFromUser ? 1 : 0,
          messageCount: 1,
        });
      } else {
        existing.messageCount += 1;
        if (isUnreadFromUser) existing.unreadCount += 1;
      }
    }

    // Resolve emails & roles ONLY for the thread user IDs actually present (never scan all users)
    const threadIds = Array.from(threadMap.keys());
    const roleMap = new Map<string, UserRole>();
    const emailMap = new Map<string, string>();

    if (threadIds.length > 0) {
      const adminDb = createAdminSupabase(c.env);
      const { data: profiles } = await adminDb
        .from('profiles')
        .select('id, role')
        .in('id', threadIds);
      for (const p of profiles || []) {
        roleMap.set(String(p.id), normalizeUserRole(p.role));
      }

      const now = Date.now();
      const missingIds: string[] = [];
      for (const tid of threadIds) {
        const cached = userEmailCache.get(tid);
        if (cached && now - cached.fetchedAt < USER_EMAIL_CACHE_TTL_MS) {
          emailMap.set(tid, cached.email);
        } else {
          missingIds.push(tid);
        }
      }

      if (missingIds.length > 0) {
        const results = await Promise.all(
          missingIds.map((tid) => adminDb.auth.admin.getUserById(tid).catch(() => ({ data: null, error: null })))
        );
        results.forEach((res, idx) => {
          const tid = missingIds[idx];
          const email = res?.data?.user?.email;
          if (email) {
            emailMap.set(tid, email);
            userEmailCache.set(tid, { email, fetchedAt: now });
          }
        });
      }
    }

    const threads: SupportThreadSummary[] = Array.from(threadMap.entries())
      .map(([tid, info]) => ({
        threadUserId: tid,
        email: emailMap.get(tid) || `${tid.slice(0, 8)}...`,
        role: roleMap.get(tid) ?? 'user',
        ...info,
      }))
      .sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime());

    const activeThreadId =
      requestedThreadId && /^[0-9a-f-]{36}$/i.test(requestedThreadId)
        ? requestedThreadId
        : threads[0]?.threadUserId || null;

    let messages: Array<Record<string, unknown>> = [];
    if (activeThreadId) {
      const { data: threadMsgs, error: threadErr } = await db
        .from('support_messages')
        .select('id, thread_user_id, sender_id, sender_role, body, read_at, created_at')
        .eq('thread_user_id', activeThreadId)
        .order('created_at', { ascending: true })
        .limit(200);
      if (threadErr) throw threadErr;
      messages = (threadMsgs || []) as Array<Record<string, unknown>>;
    }

    c.header('Cache-Control', 'no-store');
    return c.json({
      threadUserId: activeThreadId,
      threads,
      messages,
    });
  } catch (err) {
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'support_list_messages_error',
      actorUserId: actor.userId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to load support messages' }, 500);
  }
});

// POST /api/support/messages — server-derived sender_id & sender_role; users locked to own thread
supportRoutes.post('/messages', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  try {
    const parsed = SupportMessageSchema.parse(await c.req.json());

    if (actor.role === 'sysadmin' && !parsed.threadUserId) {
      return c.json({ error: 'SysAdmin must specify threadUserId when replying to a user request' }, 400);
    }

    const threadUserId = resolveSupportThreadUserId(actor, parsed.threadUserId);
    const db = createUserSupabase(c.env, actor.accessToken);

    const { data, error } = await db
      .from('support_messages')
      .insert({
        thread_user_id: threadUserId,
        sender_id: actor.userId,
        sender_role: actor.role,
        body: parsed.body,
      })
      .select('id, thread_user_id, sender_id, sender_role, body, read_at, created_at')
      .single();

    if (error) throw error;

    logJson('info', {
      requestId,
      event: 'support_message_sent',
      actorUserId: actor.userId,
      actorRole: actor.role,
      threadUserId,
      messageId: data.id,
    });

    return c.json({ message: data }, 201);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid message payload', issues: err.issues }, 400);
    }
    logJson('error', {
      requestId,
      event: 'support_send_message_error',
      actorUserId: actor.userId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to send support message' }, 500);
  }
});

// POST /api/support/messages/read — explicitly marks opposite-party unread messages as read
supportRoutes.post('/messages/read', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  try {
    const rawBody = await c.req.json().catch(() => ({}));
    const parsed = SupportMarkReadSchema.parse(rawBody);
    const threadUserId = resolveSupportThreadUserId(actor, parsed.threadUserId);

    const db = createUserSupabase(c.env, actor.accessToken);
    const { data, error } = await db
      .from('support_messages')
      .update({ read_at: new Date().toISOString() })
      .eq('thread_user_id', threadUserId)
      .neq('sender_id', actor.userId)
      .is('read_at', null)
      .select('id');

    if (error) throw error;

    return c.json({ success: true, markedCount: data?.length ?? 0 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid read payload', issues: err.issues }, 400);
    }
    logJson('error', {
      requestId,
      event: 'support_mark_read_error',
      actorUserId: actor.userId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to mark messages as read' }, 500);
  }
});
