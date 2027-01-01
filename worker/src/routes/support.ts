import { Hono } from 'hono';
import { z } from 'zod';
import {
  SupportAttachmentSignSchema,
  SupportEditMessageSchema,
  SupportMarkReadSchema,
  SupportMessageSchema,
  SupportThreadStatusSchema,
  SupportTranslateSchema,
  getSupportedLanguageByCode,
  normalizeUserRole,
  type UserRole,
} from '@sliding-doors/shared';
import type { Env, AppVariables } from '../env';
import { logJson } from '../env';
import {
  requireAuth,
  createUserSupabase,
  createAdminSupabase,
  fetchUserProfile,
} from '../auth/session';
import { pushRealtimeEvent } from '../realtime/client';
import { emitPersonalNotification, emitPersonalNotificationsBatch } from '../services/notificationService';

export const supportRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

supportRoutes.use('*', requireAuth);

const SUPPORT_BUCKET = 'support-attachments';
const DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB safe default on Supabase Free tier; configurable up to 25 MB
const MAX_HARD_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_ASR_AUDIO_BYTES = 5 * 1024 * 1024; // 5 MB hard cap for Worker Whisper transcription
const MAX_PENDING_UPLOADS_PER_USER = 10;
const MAX_DAILY_UPLOAD_BYTES_PER_USER = 50 * 1024 * 1024; // 50 MB / 24h anti-flooding cap
const SIGNED_URL_TTL_SEC = 3600;

const UUID_RE = /^[0-9a-f-]{36}$/i;
const URL_RE = /\bhttps?:\/\/[^\s<>"{}|\\^`[\]]+/gi;

// Single-flight deduplication map to prevent concurrent ASR OOM amplification on the same audio attachment
const inFlightAsr = new Map<string, Promise<{ transcriptText: string; detectedLang: string | null }>>();

const MIME_TO_KIND: Record<string, { kind: 'image' | 'pdf' | 'audio'; ext: string }> = {
  'application/pdf': { kind: 'pdf', ext: 'pdf' },
  'image/jpeg': { kind: 'image', ext: 'jpg' },
  'image/png': { kind: 'image', ext: 'png' },
  'image/webp': { kind: 'image', ext: 'webp' },
  'image/gif': { kind: 'image', ext: 'gif' },
  'audio/webm': { kind: 'audio', ext: 'webm' },
  'audio/mp4': { kind: 'audio', ext: 'm4a' },
  'audio/mpeg': { kind: 'audio', ext: 'mp3' },
  'audio/ogg': { kind: 'audio', ext: 'ogg' },
  'audio/wav': { kind: 'audio', ext: 'wav' },
};

export interface SupportThreadSummary {
  threadUserId: string;
  email: string;
  fullName: string | null;
  role: UserRole;
  status: 'open' | 'resolved';
  resolvedAt: string | null;
  lastMessage: string;
  lastMessageAt: string;
  lastSenderRole: UserRole;
  unreadCount: number;
  messageCount: number;
}

export interface SupportAttachmentDTO {
  id: string;
  messageId: string | null;
  fileName: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'audio';
  sizeBytes: number;
  durationSec: number | null;
  transcriptText: string | null;
  detectedLang: string | null;
  signedUrl: string | null;
  createdAt: string;
}

function getMaxSupportUploadBytes(env: Env): number {
  const parsed = Number(env.SUPPORT_MAX_UPLOAD_BYTES);
  if (Number.isFinite(parsed) && parsed >= 1024 * 1024 && parsed <= MAX_HARD_UPLOAD_BYTES) {
    return Math.floor(parsed);
  }
  return DEFAULT_MAX_UPLOAD_BYTES;
}

/**
 * Extracts validated http(s) links from message text (capped at 10 unique URLs).
 */
export function extractSafeLinks(text: string): string[] {
  if (!text) return [];
  const matches = text.match(URL_RE) || [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?)]+$/, '');
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      const href = parsed.toString();
      if (href.length > 2048) continue;
      if (!seen.has(href)) {
        seen.add(href);
        out.push(href);
        if (out.length >= 10) break;
      }
    } catch {
      // ignore malformed URLs
    }
  }
  return out;
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const parts: string[] = [];
  const step = 49_152; // 48 KiB (multiple of 3)
  for (let offset = 0; offset < bytes.length; offset += step) {
    const end = Math.min(bytes.length, offset + step);
    let chunk = '';
    let i = offset;
    for (; i + 2 < end; i += 3) {
      const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      chunk +=
        B64_CHARS[(n >>> 18) & 63] +
        B64_CHARS[(n >>> 12) & 63] +
        B64_CHARS[(n >>> 6) & 63] +
        B64_CHARS[n & 63];
    }
    if (i < end) {
      const b0 = bytes[i];
      const b1 = i + 1 < end ? bytes[i + 1] : 0;
      const n = (b0 << 16) | (b1 << 8);
      chunk += B64_CHARS[(n >>> 18) & 63] + B64_CHARS[(n >>> 12) & 63];
      chunk += i + 1 < end ? B64_CHARS[(n >>> 6) & 63] + '=' : '==';
    }
    parts.push(chunk);
  }
  return parts.join('');
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function extractFirstName(fullName: string | null, email?: string | null, role?: UserRole): string {
  const trimmed = fullName?.trim();
  if (trimmed) {
    const parts = trimmed.split(/\s+/).filter(Boolean);
    return parts[0] || trimmed;
  }
  if (email) {
    const local = email.split('@')[0] || '';
    const token = local.split(/[._-]+/).filter(Boolean)[0];
    if (token) return token.charAt(0).toUpperCase() + token.slice(1);
  }
  return role === 'sysadmin' ? 'SysAdmin' : role === 'admin' ? 'Admin' : 'User';
}

/**
 * Verifies live sysadmin role (bypassing the 45-second profile cache) before running any service-role action.
 */
async function verifyLiveSysAdmin(env: Env, actor: { userId: string; role: UserRole }): Promise<boolean> {
  if (actor.role !== 'sysadmin') return false;
  try {
    const fresh = await fetchUserProfile(env, actor.userId, { bypassCache: true });
    return fresh.role === 'sysadmin';
  } catch {
    return false;
  }
}

/**
 * Single-subrequest directory resolution via SECURITY DEFINER SQL RPC (eliminates N+1 getUserById calls).
 */
async function resolveUserDirectory(
  env: Env,
  userIds: string[]
): Promise<Map<string, { fullName: string | null; email: string; role: UserRole }>> {
  const uniqueIds = Array.from(new Set(userIds.filter((id) => UUID_RE.test(id))));
  const out = new Map<string, { fullName: string | null; email: string; role: UserRole }>();
  if (uniqueIds.length === 0) return out;

  const adminDb = createAdminSupabase(env);
  const { data, error } = await adminDb.rpc('get_support_user_directory', {
    p_user_ids: uniqueIds,
  });
  if (error) {
    throw error;
  }

  for (const row of (data || []) as Array<{
    user_id: string;
    email: string;
    full_name: string | null;
    role: string;
  }>) {
    out.set(String(row.user_id), {
      email: row.email || `${String(row.user_id).slice(0, 8)}...`,
      fullName: typeof row.full_name === 'string' && row.full_name.trim() ? row.full_name.trim() : null,
      role: normalizeUserRole(row.role),
    });
  }
  return out;
}

async function batchSignAttachmentRows(
  env: Env,
  rows: Array<Record<string, unknown>>
): Promise<SupportAttachmentDTO[]> {
  if (rows.length === 0) return [];
  const adminDb = createAdminSupabase(env);
  const urlByPath = new Map<string, string>();

  const inlinePaths: string[] = [];
  const pdfRows: Array<{ path: string; fileName: string }> = [];

  for (const r of rows) {
    const path = String(r.storage_path || '');
    if (!path) continue;
    if (r.kind === 'pdf') {
      pdfRows.push({
        path,
        fileName: String(r.file_name || 'document.pdf').replace(/["/\\]/g, '_').slice(0, 120),
      });
    } else {
      inlinePaths.push(path);
    }
  }

  await Promise.all([
    inlinePaths.length > 0
      ? adminDb.storage
          .from(SUPPORT_BUCKET)
          .createSignedUrls(inlinePaths, SIGNED_URL_TTL_SEC)
          .then(({ data }) => {
            for (const item of data || []) {
              if (item.path && item.signedUrl) urlByPath.set(item.path, item.signedUrl);
            }
          })
      : Promise.resolve(),
    ...pdfRows.map(async (pdf) => {
      const { data } = await adminDb.storage
        .from(SUPPORT_BUCKET)
        .createSignedUrl(pdf.path, SIGNED_URL_TTL_SEC, { download: pdf.fileName });
      if (data?.signedUrl) urlByPath.set(pdf.path, data.signedUrl);
    }),
  ]);

  return rows.map((r) => {
    const path = String(r.storage_path || '');
    return {
      id: String(r.id),
      messageId: r.message_id ? String(r.message_id) : null,
      fileName: String(r.file_name || 'file'),
      mimeType: String(r.mime_type || 'application/octet-stream'),
      kind: (r.kind === 'image' || r.kind === 'pdf' || r.kind === 'audio' ? r.kind : 'pdf') as
        | 'image'
        | 'pdf'
        | 'audio',
      sizeBytes: Number(r.size_bytes || 0),
      durationSec: r.duration_sec !== null && r.duration_sec !== undefined ? Number(r.duration_sec) : null,
      transcriptText: typeof r.transcript_text === 'string' ? r.transcript_text : null,
      detectedLang: typeof r.detected_lang === 'string' ? r.detected_lang : null,
      signedUrl: urlByPath.get(path) ?? null,
      createdAt: String(r.created_at || ''),
    };
  });
}

/**
 * Pure helper to determine which thread a caller is permitted to target.
 * Non-sysadmins are always locked to their own thread (`actor.userId`).
 */
export function resolveSupportThreadUserId(
  actor: { userId: string; role: UserRole },
  requestedThreadUserId?: string | null
): string {
  if (actor.role === 'sysadmin' && requestedThreadUserId && UUID_RE.test(requestedThreadUserId)) {
    return requestedThreadUserId;
  }
  return actor.userId;
}

// GET /api/support/unread-count — polled independently by Sidebar & Support via React Query
supportRoutes.get('/unread-count', async (c) => {
  const actor = c.get('actor')!;
  try {
    const db = createUserSupabase(c.env, actor.accessToken);
    let query = db
      .from('support_messages')
      .select('id', { count: 'exact', head: true })
      .is('read_at', null)
      .is('deleted_at', null)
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

// GET /api/support/messages — normalized threads (for SysAdmin) + cursor-paginated thread messages
supportRoutes.get('/messages', async (c) => {
  const actor = c.get('actor')!;
  const requestedThreadId = c.req.query('threadUserId');
  const statusFilter = c.req.query('status') || 'all';
  const threadSearch = (c.req.query('threadSearch') || '').trim().slice(0, 200).toLowerCase();
  const beforeCursor = c.req.query('before') || null;
  const rawLimit = Number(c.req.query('limit') ?? 60);
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(10, Math.trunc(rawLimit))) : 60;

  if (beforeCursor && !Number.isFinite(Date.parse(beforeCursor))) {
    return c.json({ error: 'Invalid before cursor timestamp.' }, 400);
  }

  try {
    const db = createUserSupabase(c.env, actor.accessToken);
    const adminDb = createAdminSupabase(c.env);
    const isVerifiedSysAdmin = actor.role === 'sysadmin' ? await verifyLiveSysAdmin(c.env, actor) : false;

    let threads: SupportThreadSummary[] | undefined;
    let activeThreadId: string | null = isVerifiedSysAdmin ? null : actor.userId;
    let activeThreadStatus: 'open' | 'resolved' = 'open';

    if (isVerifiedSysAdmin) {
      let threadQuery = db
        .from('support_threads')
        .select(
          'thread_user_id, status, resolved_at, last_message_at, last_message_preview, last_sender_id, last_sender_role'
        )
        .order('last_message_at', { ascending: false })
        .limit(200);

      if (statusFilter === 'open' || statusFilter === 'resolved') {
        threadQuery = threadQuery.eq('status', statusFilter);
      }

      const { data: threadRows, error: threadErr } = await threadQuery;
      if (threadErr) throw threadErr;

      const tRows = (threadRows || []) as Array<Record<string, unknown>>;
      const threadIds = tRows.map((t) => String(t.thread_user_id));

      const [countsRes, directory] = await Promise.all([
        threadIds.length > 0
          ? adminDb.rpc('get_support_thread_counts', {
              p_thread_user_ids: threadIds,
              p_actor_id: actor.userId,
            })
          : Promise.resolve({ data: [], error: null }),
        resolveUserDirectory(c.env, threadIds),
      ]);

      if (countsRes.error) throw countsRes.error;
      const countsByThread = new Map<string, { unreadCount: number; messageCount: number }>();
      for (const row of (countsRes.data || []) as Array<{
        thread_user_id: string;
        unread_count: number;
        message_count: number;
      }>) {
        countsByThread.set(String(row.thread_user_id), {
          unreadCount: Number(row.unread_count || 0),
          messageCount: Number(row.message_count || 0),
        });
      }

      let mappedThreads: SupportThreadSummary[] = tRows.map((t) => {
        const tid = String(t.thread_user_id);
        const dir = directory.get(tid);
        const counts = countsByThread.get(tid);
        return {
          threadUserId: tid,
          email: dir?.email || `${tid.slice(0, 8)}...`,
          fullName: dir?.fullName ?? null,
          role: dir?.role ?? 'user',
          status: t.status === 'resolved' ? 'resolved' : 'open',
          resolvedAt: t.resolved_at ? String(t.resolved_at) : null,
          lastMessage: String(t.last_message_preview || ''),
          lastMessageAt: String(t.last_message_at),
          lastSenderRole: normalizeUserRole(t.last_sender_role),
          unreadCount: counts?.unreadCount ?? 0,
          messageCount: counts?.messageCount ?? 0,
        };
      });

      if (threadSearch) {
        mappedThreads = mappedThreads.filter(
          (t) =>
            t.email.toLowerCase().includes(threadSearch) ||
            (t.fullName && t.fullName.toLowerCase().includes(threadSearch)) ||
            t.lastMessage.toLowerCase().includes(threadSearch)
        );
      }

      threads = mappedThreads;
      activeThreadId =
        requestedThreadId && UUID_RE.test(requestedThreadId)
          ? requestedThreadId
          : mappedThreads[0]?.threadUserId || null;

      if (activeThreadId) {
        const matched = mappedThreads.find((t) => t.threadUserId === activeThreadId);
        if (matched) {
          activeThreadStatus = matched.status;
        } else {
          const { data: st } = await db
            .from('support_threads')
            .select('status')
            .eq('thread_user_id', activeThreadId)
            .maybeSingle();
          if (st?.status === 'resolved') activeThreadStatus = 'resolved';
        }
      }
    } else {
      const { data: ownThread } = await db
        .from('support_threads')
        .select('status')
        .eq('thread_user_id', actor.userId)
        .maybeSingle();
      if (ownThread?.status === 'resolved') activeThreadStatus = 'resolved';
    }

    let rawMessages: Array<Record<string, unknown>> = [];
    let hasMore = false;

    if (activeThreadId) {
      let msgQuery = db
        .from('support_messages')
        .select(
          'id, thread_user_id, sender_id, sender_role, body, read_at, created_at, reply_to_id, edited_at, deleted_at, extracted_links, has_media, transcript_text'
        )
        .eq('thread_user_id', activeThreadId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(limit + 1);

      if (beforeCursor) {
        msgQuery = msgQuery.lt('created_at', beforeCursor);
      }

      const { data: fetchedMsgs, error: msgErr } = await msgQuery;
      if (msgErr) throw msgErr;

      const list = (fetchedMsgs || []) as Array<Record<string, unknown>>;
      if (list.length > limit) {
        hasMore = true;
        list.pop();
      }
      rawMessages = list.reverse();
    }

    // Batch resolve sender names, quoted reply snippets, and signed attachments
    const messageIds = rawMessages.map((m) => String(m.id));
    const replyIds = Array.from(
      new Set(rawMessages.map((m) => (m.reply_to_id ? String(m.reply_to_id) : '')).filter(Boolean))
    );
    const senderIds = rawMessages.map((m) => String(m.sender_id));

    const [senderDir, attachmentRes, replyRes] = await Promise.all([
      resolveUserDirectory(c.env, senderIds),
      messageIds.length > 0
        ? db
            .from('support_attachments')
            .select(
              'id, message_id, storage_path, file_name, mime_type, kind, size_bytes, duration_sec, transcript_text, detected_lang, created_at'
            )
            .in('message_id', messageIds)
            .eq('status', 'attached')
        : Promise.resolve({ data: [], error: null }),
      replyIds.length > 0
        ? db
            .from('support_messages')
            .select('id, sender_id, sender_role, body, deleted_at, has_media')
            .in('id', replyIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

    const replySenderIds = ((replyRes.data || []) as Array<Record<string, unknown>>).map((r) =>
      String(r.sender_id || '')
    );
    const missingReplySenders = replySenderIds.filter((id) => UUID_RE.test(id) && !senderDir.has(id));
    if (missingReplySenders.length > 0) {
      const extraDir = await resolveUserDirectory(c.env, missingReplySenders);
      for (const [k, v] of extraDir.entries()) senderDir.set(k, v);
    }

    // Disambiguate duplicate first names in this thread
    const firstNameCounts = new Map<string, number>();
    for (const [, info] of senderDir.entries()) {
      const fn = extractFirstName(info.fullName, info.email, info.role).toLowerCase();
      firstNameCounts.set(fn, (firstNameCounts.get(fn) ?? 0) + 1);
    }
    const formatDisplayFirstName = (uid: string, role: UserRole): string => {
      const info = senderDir.get(uid);
      const base = extractFirstName(info?.fullName ?? null, info?.email ?? null, role);
      if ((firstNameCounts.get(base.toLowerCase()) ?? 0) > 1 && info?.fullName) {
        const parts = info.fullName.trim().split(/\s+/);
        if (parts.length >= 2 && parts[1][0]) {
          return `${base} ${parts[1][0].toUpperCase()}.`;
        }
      }
      return base;
    };

    const signedAttachments = await batchSignAttachmentRows(
      c.env,
      (attachmentRes.data || []) as Array<Record<string, unknown>>
    );
    const attachmentsByMessage = new Map<string, SupportAttachmentDTO[]>();
    for (const att of signedAttachments) {
      if (!att.messageId) continue;
      const arr = attachmentsByMessage.get(att.messageId) || [];
      arr.push(att);
      attachmentsByMessage.set(att.messageId, arr);
    }

    const replyMap = new Map<
      string,
      { id: string; senderName: string; body: string; deleted: boolean; hasMedia: boolean }
    >();
    for (const r of (replyRes.data || []) as Array<Record<string, unknown>>) {
      const rid = String(r.id);
      const deleted = Boolean(r.deleted_at);
      replyMap.set(rid, {
        id: rid,
        senderName: formatDisplayFirstName(String(r.sender_id), normalizeUserRole(r.sender_role)),
        body: deleted ? '' : String(r.body || ''),
        deleted,
        hasMedia: Boolean(r.has_media),
      });
    }

    const messages = rawMessages.map((m) => {
      const mid = String(m.id);
      const sid = String(m.sender_id);
      const role = normalizeUserRole(m.sender_role);
      const deleted = Boolean(m.deleted_at);
      const replyToId = m.reply_to_id ? String(m.reply_to_id) : null;
      return {
        id: mid,
        thread_user_id: String(m.thread_user_id),
        sender_id: sid,
        sender_role: role,
        sender_name: formatDisplayFirstName(sid, role),
        body: deleted ? '' : String(m.body || ''),
        read_at: m.read_at ? String(m.read_at) : null,
        created_at: String(m.created_at),
        edited_at: m.edited_at ? String(m.edited_at) : null,
        deleted_at: m.deleted_at ? String(m.deleted_at) : null,
        reply_to_id: deleted ? null : replyToId,
        reply_to: deleted ? null : replyToId ? replyMap.get(replyToId) ?? null : null,
        extracted_links: deleted ? [] : Array.isArray(m.extracted_links) ? m.extracted_links : [],
        has_media: deleted ? false : Boolean(m.has_media),
        attachments: deleted ? [] : attachmentsByMessage.get(mid) || [],
      };
    });

    const nextCursor = hasMore && messages.length > 0 ? messages[0].created_at : null;

    c.header('Cache-Control', 'no-store');
    return c.json({
      threadUserId: activeThreadId,
      threadStatus: activeThreadStatus,
      maxUploadBytes: getMaxSupportUploadBytes(c.env),
      maxAsrAudioBytes: MAX_ASR_AUDIO_BYTES,
      hasMore,
      nextCursor,
      ...(threads !== undefined ? { threads } : {}),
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

// POST /api/support/attachments/sign — short-lived direct-to-Storage signed upload URL with per-user quotas
supportRoutes.post('/attachments/sign', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  try {
    const parsed = SupportAttachmentSignSchema.parse(await c.req.json());
    const maxBytes = getMaxSupportUploadBytes(c.env);
    if (parsed.sizeBytes > maxBytes) {
      return c.json(
        {
          error: `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB upload limit.`,
          maxUploadBytes: maxBytes,
        },
        413
      );
    }

    const mimeInfo = MIME_TO_KIND[parsed.mimeType];
    if (!mimeInfo) {
      return c.json({ error: 'Unsupported file type.' }, 400);
    }

    let threadUserId = actor.userId;
    if (parsed.threadUserId && parsed.threadUserId !== actor.userId) {
      const isSysAdmin = await verifyLiveSysAdmin(c.env, actor);
      if (!isSysAdmin) {
        return c.json({ error: 'Forbidden' }, 403);
      }
      threadUserId = parsed.threadUserId;
    } else if (actor.role === 'sysadmin' && !parsed.threadUserId) {
      return c.json({ error: 'SysAdmin must specify threadUserId when uploading an attachment.' }, 400);
    }

    const adminDb = createAdminSupabase(c.env);

    // Enforce anti-flooding quotas: max 10 pending uploads + max 50 MB / 24h per user
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const [pendingRes, dailyRes] = await Promise.all([
      adminDb
        .from('support_attachments')
        .select('id', { count: 'exact', head: true })
        .eq('uploader_id', actor.userId)
        .eq('status', 'pending'),
      adminDb
        .from('support_attachments')
        .select('size_bytes')
        .eq('uploader_id', actor.userId)
        .gte('created_at', since24h)
        .limit(200),
    ]);

    if ((pendingRes.count ?? 0) >= MAX_PENDING_UPLOADS_PER_USER) {
      return c.json(
        { error: 'Too many pending attachments. Send or remove existing attachments first.' },
        429
      );
    }

    const dailyBytes = (dailyRes.data || []).reduce((sum, r) => sum + Number(r.size_bytes || 0), 0);
    if (dailyBytes + parsed.sizeBytes > MAX_DAILY_UPLOAD_BYTES_PER_USER) {
      return c.json(
        { error: 'Daily attachment upload quota (50 MB / 24 hours) exceeded. Please try again later.' },
        429
      );
    }

    const attachmentId = crypto.randomUUID();
    const storagePath = `${threadUserId}/${attachmentId}.${mimeInfo.ext}`;

    const { error: insertErr } = await adminDb.from('support_attachments').insert({
      id: attachmentId,
      thread_user_id: threadUserId,
      uploader_id: actor.userId,
      storage_path: storagePath,
      file_name: parsed.fileName.replace(/[/\\]/g, '_').slice(0, 200),
      mime_type: parsed.mimeType,
      kind: mimeInfo.kind,
      size_bytes: parsed.sizeBytes,
      duration_sec: parsed.durationSec ?? null,
      status: 'pending',
    });
    if (insertErr) {
      if ((insertErr as { code?: string }).code === '23503') {
        return c.json({ error: 'Target user thread not found.' }, 404);
      }
      throw insertErr;
    }

    const { data: signedData, error: signErr } = await adminDb.storage
      .from(SUPPORT_BUCKET)
      .createSignedUploadUrl(storagePath);

    if (signErr || !signedData?.signedUrl) {
      await adminDb.from('support_attachments').delete().eq('id', attachmentId);
      throw signErr || new Error('Failed to create signed upload URL');
    }

    logJson('info', {
      requestId,
      event: 'support_upload_signed',
      actorUserId: actor.userId,
      threadUserId,
      uploadId: attachmentId,
      mimeType: parsed.mimeType,
      kind: mimeInfo.kind,
      declaredBytes: parsed.sizeBytes,
    });

    return c.json({
      attachmentId,
      storagePath,
      signedUrl: signedData.signedUrl,
      token: signedData.token,
      maxUploadBytes: maxBytes,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid upload request', issues: err.issues }, 400);
    }
    logJson('error', {
      requestId,
      event: 'support_upload_sign_error',
      actorUserId: actor.userId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to prepare attachment upload' }, 500);
  }
});

// DELETE /api/support/attachments/:id — immediately removes a cancelled pending attachment blob & row
supportRoutes.delete('/attachments/:id', async (c) => {
  const actor = c.get('actor')!;
  const attachmentId = c.req.param('id');
  if (!UUID_RE.test(attachmentId)) {
    return c.json({ error: 'Invalid attachment ID' }, 400);
  }
  try {
    const adminDb = createAdminSupabase(c.env);
    const { data: row, error: fetchErr } = await adminDb
      .from('support_attachments')
      .select('id, storage_path, uploader_id, status')
      .eq('id', attachmentId)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!row || row.uploader_id !== actor.userId || row.status !== 'pending') {
      return c.json({ error: 'Pending attachment not found.' }, 404);
    }

    await adminDb.storage.from(SUPPORT_BUCKET).remove([String(row.storage_path)]).catch(() => null);
    await adminDb.from('support_attachments').delete().eq('id', attachmentId).eq('status', 'pending');

    return c.json({ success: true });
  } catch (err) {
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'support_attachment_cancel_error',
      actorUserId: actor.userId,
      attachmentId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to remove attachment' }, 500);
  }
});

// POST /api/support/messages — sends message with optional reply_to_id and verified direct-uploaded attachments
supportRoutes.post('/messages', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  try {
    const parsed = SupportMessageSchema.parse(await c.req.json());

    let threadUserId = actor.userId;
    if (parsed.threadUserId && parsed.threadUserId !== actor.userId) {
      const isSysAdmin = await verifyLiveSysAdmin(c.env, actor);
      if (!isSysAdmin) {
        return c.json({ error: 'Forbidden' }, 403);
      }
      threadUserId = parsed.threadUserId;
    } else if (actor.role === 'sysadmin' && !parsed.threadUserId) {
      return c.json({ error: 'SysAdmin must specify threadUserId when replying to a user request' }, 400);
    }

    const db = createUserSupabase(c.env, actor.accessToken);
    const adminDb = createAdminSupabase(c.env);

    const attachmentIds = Array.from(new Set(parsed.attachmentIds || []));
    const verifiedAttachments: Array<Record<string, unknown>> = [];
    const maxBytes = getMaxSupportUploadBytes(c.env);

    if (attachmentIds.length > 0) {
      const { data: pendingRows, error: attErr } = await adminDb
        .from('support_attachments')
        .select('id, thread_user_id, uploader_id, storage_path, file_name, mime_type, kind, size_bytes, status')
        .in('id', attachmentIds)
        .eq('thread_user_id', threadUserId)
        .eq('uploader_id', actor.userId)
        .eq('status', 'pending');

      if (attErr) throw attErr;
      if (!pendingRows || pendingRows.length !== attachmentIds.length) {
        return c.json({ error: 'One or more attachments are invalid or expired.' }, 400);
      }

      // Exact indexed storage.objects lookup (independent of folder size — fixes 200-file .list() limit)
      const paths = pendingRows.map((r) => String(r.storage_path));
      const { data: storageObjs, error: storageErr } = await adminDb.rpc('get_support_storage_objects', {
        p_paths: paths,
      });
      if (storageErr) {
        logJson('error', {
          requestId,
          event: 'support_storage_verify_error',
          actorUserId: actor.userId,
          message: storageErr.message,
        });
        return c.json({ error: 'Unable to verify uploaded attachments. Please retry.' }, 503);
      }

      const objByPath = new Map<string, { sizeBytes: number; mimeType: string }>();
      for (const obj of (storageObjs || []) as Array<{
        name: string;
        size_bytes: number;
        mime_type: string;
      }>) {
        objByPath.set(String(obj.name), {
          sizeBytes: Number(obj.size_bytes || 0),
          mimeType: String(obj.mime_type || '').split(';')[0].trim().toLowerCase(),
        });
      }

      for (const row of pendingRows) {
        const sp = String(row.storage_path || '');
        const expectedMime = String(row.mime_type || '').toLowerCase();
        const objMeta = objByPath.get(sp);
        if (!objMeta || objMeta.sizeBytes <= 0) {
          return c.json({ error: `Attachment "${row.file_name}" has not finished uploading.` }, 400);
        }
        if (objMeta.sizeBytes > maxBytes) {
          await adminDb.storage.from(SUPPORT_BUCKET).remove([sp]).catch(() => null);
          await adminDb.from('support_attachments').update({ status: 'deleted' }).eq('id', row.id);
          return c.json({ error: `Attachment "${row.file_name}" exceeds size limit.` }, 413);
        }
        if (objMeta.mimeType && objMeta.mimeType !== expectedMime) {
          await adminDb.storage.from(SUPPORT_BUCKET).remove([sp]).catch(() => null);
          await adminDb.from('support_attachments').update({ status: 'deleted' }).eq('id', row.id);
          return c.json({ error: `Attachment "${row.file_name}" type does not match declared MIME type.` }, 400);
        }
        verifiedAttachments.push({ ...row, actualSize: objMeta.sizeBytes });
      }
    }

    // Verify reply_to_id belongs to the same thread if provided
    let replyToId: string | null = null;
    if (parsed.replyToId) {
      const { data: targetMsg } = await db
        .from('support_messages')
        .select('id')
        .eq('id', parsed.replyToId)
        .eq('thread_user_id', threadUserId)
        .maybeSingle();
      if (targetMsg?.id) replyToId = String(targetMsg.id);
    }

    const extractedLinks = extractSafeLinks(parsed.body);
    const hasMedia = verifiedAttachments.length > 0;

    const { data: inserted, error: insertErr } = await db
      .from('support_messages')
      .insert({
        thread_user_id: threadUserId,
        sender_id: actor.userId,
        sender_role: actor.role,
        body: parsed.body,
        reply_to_id: replyToId,
        extracted_links: extractedLinks,
        has_media: hasMedia,
      })
      .select(
        'id, thread_user_id, sender_id, sender_role, body, read_at, created_at, reply_to_id, edited_at, deleted_at, extracted_links, has_media'
      )
      .single();

    if (insertErr) throw insertErr;

    if (verifiedAttachments.length > 0) {
      const claimResults = await Promise.all(
        verifiedAttachments.map((att) =>
          adminDb
            .from('support_attachments')
            .update({
              message_id: inserted.id,
              status: 'attached',
              size_bytes: Number(att.actualSize || att.size_bytes),
            })
            .eq('id', att.id)
            .eq('status', 'pending')
            .eq('uploader_id', actor.userId)
            .select('id')
        )
      );

      const claimedCount = claimResults.reduce(
        (sum, res) => sum + (res.error ? 0 : (res.data?.length ?? 0)),
        0
      );
      if (claimedCount !== verifiedAttachments.length) {
        // Roll back ghost message if a concurrent submit already claimed these attachments
        await adminDb.from('support_messages').delete().eq('id', inserted.id);
        return c.json({ error: 'Attachments were already submitted. Please retry.' }, 409);
      }
    }

    logJson('info', {
      requestId,
      event: 'support_message_committed',
      actorUserId: actor.userId,
      actorRole: actor.role,
      threadUserId,
      messageId: inserted.id,
      attachmentCount: verifiedAttachments.length,
      actualBytes: verifiedAttachments.reduce((s, a) => s + Number(a.actualSize || 0), 0),
    });

    // Notify opposite side in real time & record Personal Inbox alert (without double-counting Support badge)
    const senderName = extractFirstName(actor.fullName ?? null, actor.email, actor.role);
    const snippet = parsed.body.trim().slice(0, 140) || 'Sent an attachment';
    const notifySupport = (async () => {
      if (actor.role === 'sysadmin' && threadUserId !== actor.userId) {
        await Promise.all([
          pushRealtimeEvent(c.env, { userIds: [threadUserId, actor.userId] }, { type: 'support_updated' }),
          emitPersonalNotification(c.env, {
            recipientUserId: threadUserId,
            actorUserId: actor.userId,
            actorName: senderName,
            category: 'support',
            title: `Support reply from ${senderName}`,
            body: snippet,
            deepLink: '/support',
            entityType: 'support',
            entityId: threadUserId,
            coalesceKey: `support:${threadUserId}`,
            countsTowardBadge: false,
            coalesceWindowSeconds: 600,
          }),
        ]);
      } else {
        const { data: sysadmins } = await adminDb
          .from('profiles')
          .select('id')
          .eq('role', 'sysadmin')
          .is('disabled_at', null);
        const sysIds = ((sysadmins || []) as Array<{ id: string }>)
          .map((s) => s.id)
          .filter((sid) => sid !== actor.userId);
        if (sysIds.length > 0) {
          await pushRealtimeEvent(c.env, { userIds: [...sysIds, actor.userId] }, { type: 'support_updated' });
          await emitPersonalNotificationsBatch(
            c.env,
            sysIds.map((sid) => ({
              recipientUserId: sid,
              actorUserId: actor.userId,
              actorName: senderName,
              category: 'support',
              title: `Support message from ${senderName}`,
              body: snippet,
              deepLink: '/support',
              entityType: 'support',
              entityId: threadUserId,
              coalesceKey: `support:${threadUserId}`,
              countsTowardBadge: false,
              coalesceWindowSeconds: 600,
            }))
          );
        }
      }
    })();
    try {
      c.executionCtx.waitUntil(notifySupport);
    } catch {
      await notifySupport;
    }

    return c.json({ message: inserted }, 201);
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

// PATCH /api/support/messages/:id — sender-only edit via SECURITY DEFINER RPC
supportRoutes.patch('/messages/:id', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  const messageId = c.req.param('id');
  if (!UUID_RE.test(messageId)) {
    return c.json({ error: 'Invalid message ID' }, 400);
  }
  try {
    const parsed = SupportEditMessageSchema.parse(await c.req.json());
    const links = extractSafeLinks(parsed.body);
    const db = createUserSupabase(c.env, actor.accessToken);
    const { data, error } = await db.rpc('edit_support_message', {
      p_message_id: messageId,
      p_body: parsed.body,
      p_links: links,
    });
    if (error) {
      const code = (error as { code?: string }).code;
      if (code === '42501') {
        logJson('warn', { requestId, event: 'support_edit_forbidden', actorUserId: actor.userId, messageId });
        return c.json({ error: 'Only the original sender can edit this message.' }, 403);
      }
      if (code === 'P0002') return c.json({ error: 'Message not found.' }, 404);
      if (code === '22023') return c.json({ error: error.message || 'Cannot edit this message.' }, 409);
      throw error;
    }

    logJson('info', {
      requestId,
      event: 'support_message_edited',
      actorUserId: actor.userId,
      actorRole: actor.role,
      messageId,
    });
    return c.json({ message: data });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid edit payload', issues: err.issues }, 400);
    }
    logJson('error', {
      requestId,
      event: 'support_edit_message_error',
      actorUserId: actor.userId,
      messageId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to edit message' }, 500);
  }
});

// DELETE /api/support/messages/:id — sender or SysAdmin soft-delete via RPC + immediate Storage cleanup
supportRoutes.delete('/messages/:id', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  const messageId = c.req.param('id');
  if (!UUID_RE.test(messageId)) {
    return c.json({ error: 'Invalid message ID' }, 400);
  }
  try {
    const db = createUserSupabase(c.env, actor.accessToken);
    const adminDb = createAdminSupabase(c.env);

    // Gather attachment storage paths before soft-deleting so blobs are purged immediately
    const { data: attRows } = await adminDb
      .from('support_attachments')
      .select('storage_path')
      .eq('message_id', messageId);

    const { data, error } = await db.rpc('delete_support_message', {
      p_message_id: messageId,
    });
    if (error) {
      const code = (error as { code?: string }).code;
      if (code === '42501') {
        logJson('warn', { requestId, event: 'support_delete_forbidden', actorUserId: actor.userId, messageId });
        return c.json({ error: 'You cannot delete this message.' }, 403);
      }
      if (code === 'P0002') return c.json({ error: 'Message not found.' }, 404);
      throw error;
    }

    const storagePaths = (attRows || [])
      .map((r) => String(r.storage_path || '').trim())
      .filter(Boolean);
    if (storagePaths.length > 0) {
      await adminDb.storage.from(SUPPORT_BUCKET).remove(storagePaths).catch(() => null);
      await adminDb.rpc('delete_support_attachment_records', { p_storage_paths: storagePaths });
    }

    logJson('info', {
      requestId,
      event: 'support_message_deleted',
      actorUserId: actor.userId,
      actorRole: actor.role,
      messageId,
      attachmentsPurged: storagePaths.length,
    });
    return c.json({ success: true, message: data });
  } catch (err) {
    logJson('error', {
      requestId,
      event: 'support_delete_message_error',
      actorUserId: actor.userId,
      messageId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to delete message' }, 500);
  }
});

// PATCH /api/support/threads/:threadUserId/status — SysAdmin open/resolved transition via RPC
supportRoutes.patch('/threads/:threadUserId/status', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  const threadUserId = c.req.param('threadUserId');
  if (!UUID_RE.test(threadUserId)) {
    return c.json({ error: 'Invalid thread user ID' }, 400);
  }
  try {
    const parsed = SupportThreadStatusSchema.parse(await c.req.json());
    const db = createUserSupabase(c.env, actor.accessToken);
    const { data, error } = await db.rpc('set_support_thread_status', {
      p_thread_user_id: threadUserId,
      p_status: parsed.status,
    });
    if (error) {
      const code = (error as { code?: string }).code;
      if (code === '42501') return c.json({ error: 'Only SysAdmin can change thread status.' }, 403);
      if (code === 'P0002') return c.json({ error: 'Thread not found.' }, 404);
      throw error;
    }

    logJson('info', {
      requestId,
      event: 'support_thread_status_changed',
      actorUserId: actor.userId,
      actorRole: actor.role,
      threadUserId,
      nextStatus: parsed.status,
    });
    return c.json({ thread: data });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid status payload', issues: err.issues }, 400);
    }
    logJson('error', {
      requestId,
      event: 'support_thread_status_error',
      actorUserId: actor.userId,
      threadUserId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to update thread status' }, 500);
  }
});

// GET /api/support/threads/:threadUserId/search?q=... — server-side FTS + substring fallback
supportRoutes.get('/threads/:threadUserId/search', async (c) => {
  const actor = c.get('actor')!;
  const rawThreadId = c.req.param('threadUserId');
  if (actor.role === 'sysadmin' && !UUID_RE.test(rawThreadId)) {
    return c.json({ error: 'Invalid thread user ID' }, 400);
  }
  const threadUserId = resolveSupportThreadUserId(actor, rawThreadId);
  const q = (c.req.query('q') || '').trim().slice(0, 200);
  if (!q) {
    c.header('Cache-Control', 'no-store');
    return c.json({ matches: [] });
  }
  try {
    const db = createUserSupabase(c.env, actor.accessToken);
    const safePattern = q.replace(/[%_*(),."\\]/g, '');

    let matches: Array<Record<string, unknown>> = [];
    const { data: ftsRows, error: ftsErr } = await db
      .from('support_messages')
      .select('id, sender_id, sender_role, body, transcript_text, created_at')
      .eq('thread_user_id', threadUserId)
      .is('deleted_at', null)
      .textSearch('search_vector', q, { type: 'plain', config: 'simple' })
      .order('created_at', { ascending: false })
      .limit(50);

    if (!ftsErr && ftsRows && ftsRows.length > 0) {
      matches = ftsRows as Array<Record<string, unknown>>;
    } else if (safePattern.length > 0) {
      const { data: likeRows, error: likeErr } = await db
        .from('support_messages')
        .select('id, sender_id, sender_role, body, transcript_text, created_at')
        .eq('thread_user_id', threadUserId)
        .is('deleted_at', null)
        .or(`body.ilike.%${safePattern}%,transcript_text.ilike.%${safePattern}%`)
        .order('created_at', { ascending: false })
        .limit(50);
      if (likeErr) throw likeErr;
      matches = (likeRows || []) as Array<Record<string, unknown>>;
    }

    c.header('Cache-Control', 'no-store');
    return c.json({ matches });
  } catch (err) {
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'support_search_error',
      actorUserId: actor.userId,
      threadUserId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to search messages' }, 500);
  }
});

// GET /api/support/threads/:threadUserId/media — categorized Media, Files, and safe http(s) Links
supportRoutes.get('/threads/:threadUserId/media', async (c) => {
  const actor = c.get('actor')!;
  const rawThreadId = c.req.param('threadUserId');
  if (actor.role === 'sysadmin' && !UUID_RE.test(rawThreadId)) {
    return c.json({ error: 'Invalid thread user ID' }, 400);
  }
  const threadUserId = resolveSupportThreadUserId(actor, rawThreadId);
  try {
    const db = createUserSupabase(c.env, actor.accessToken);
    const [attRes, linkRes] = await Promise.all([
      db
        .from('support_attachments')
        .select(
          'id, message_id, storage_path, file_name, mime_type, kind, size_bytes, duration_sec, transcript_text, detected_lang, created_at'
        )
        .eq('thread_user_id', threadUserId)
        .eq('status', 'attached')
        .order('created_at', { ascending: false })
        .limit(100),
      db
        .from('support_messages')
        .select('id, body, extracted_links, created_at')
        .eq('thread_user_id', threadUserId)
        .is('deleted_at', null)
        .not('extracted_links', 'eq', '{}')
        .order('created_at', { ascending: false })
        .limit(100),
    ]);

    if (attRes.error) throw attRes.error;
    if (linkRes.error) throw linkRes.error;

    const signed = await batchSignAttachmentRows(
      c.env,
      (attRes.data || []) as Array<Record<string, unknown>>
    );

    const media = signed.filter((a) => a.kind === 'image' || a.kind === 'audio');
    const files = signed.filter((a) => a.kind === 'pdf');

    const links: Array<{ url: string; messageId: string; snippet: string; createdAt: string }> = [];
    for (const row of (linkRes.data || []) as Array<Record<string, unknown>>) {
      const urls = Array.isArray(row.extracted_links) ? (row.extracted_links as string[]) : [];
      for (const url of urls) {
        if (!isSafeHttpUrl(url)) continue;
        links.push({
          url,
          messageId: String(row.id),
          snippet: String(row.body || '').slice(0, 120),
          createdAt: String(row.created_at || ''),
        });
      }
    }

    c.header('Cache-Control', 'no-store');
    return c.json({ media, files, links });
  } catch (err) {
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'support_media_list_error',
      actorUserId: actor.userId,
      threadUserId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to load shared media and links' }, 500);
  }
});

// POST /api/support/messages/:id/translate — once-only Whisper ASR (deduped) + allowlisted Workers AI translation
supportRoutes.post('/messages/:id/translate', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  const messageId = c.req.param('id');
  const startedAt = Date.now();

  if (!UUID_RE.test(messageId)) {
    return c.json({ error: 'Invalid message ID' }, 400);
  }
  if (!c.env.AI) {
    return c.json({ error: 'Workers AI binding is not configured' }, 503);
  }

  try {
    // Strictly validated against canonical 76-language allowlist; label derived server-side (zero prompt injection)
    const parsed = SupportTranslateSchema.parse(await c.req.json());
    const langMeta = getSupportedLanguageByCode(parsed.targetLang);
    if (!langMeta) {
      return c.json({ error: 'Unsupported target language.' }, 400);
    }
    const targetLang = langMeta.code;
    const targetLabel = langMeta.name;

    const db = createUserSupabase(c.env, actor.accessToken);
    const adminDb = createAdminSupabase(c.env);

    const { data: msg, error: msgErr } = await db
      .from('support_messages')
      .select('id, thread_user_id, body, deleted_at, edited_at, created_at, transcript_text')
      .eq('id', messageId)
      .maybeSingle();

    if (msgErr) throw msgErr;
    if (!msg || msg.deleted_at) {
      return c.json({ error: 'Message not found' }, 404);
    }

    const sourceVersion = String(msg.edited_at || msg.created_at);

    // 1. Check translation cache first
    const { data: cached } = await db
      .from('support_message_translations')
      .select('translated_text, detected_lang, source_transcript, model_id')
      .eq('message_id', messageId)
      .eq('target_lang', targetLang)
      .eq('source_version', sourceVersion)
      .maybeSingle();

    if (cached) {
      logJson('info', {
        requestId,
        event: 'support_translation_complete',
        actorUserId: actor.userId,
        messageId,
        targetLang,
        cacheHit: true,
        totalDurationMs: Date.now() - startedAt,
      });
      return c.json({
        translatedText: cached.translated_text,
        detectedLang: cached.detected_lang,
        sourceTranscript: cached.source_transcript,
        targetLang,
        cacheHit: true,
      });
    }

    // 2. Check if message has an audio attachment requiring once-only Whisper ASR (deterministic order)
    const { data: audioRows } = await db
      .from('support_attachments')
      .select('id, storage_path, size_bytes, transcript_text, detected_lang')
      .eq('message_id', messageId)
      .eq('kind', 'audio')
      .eq('status', 'attached')
      .order('created_at', { ascending: true })
      .limit(1);

    const audioAtt = audioRows?.[0] as
      | {
          id: string;
          storage_path: string;
          size_bytes: number;
          transcript_text: string | null;
          detected_lang: string | null;
        }
      | undefined;

    let transcriptText = (msg.transcript_text as string | null) || audioAtt?.transcript_text || null;
    let detectedLang = audioAtt?.detected_lang || null;
    let storageDownloadMs = 0;
    let asrMs = 0;
    const modality: 'text' | 'audio' = audioAtt ? 'audio' : 'text';

    if (audioAtt && !transcriptText) {
      // Check authoritative storage.objects size BEFORE downloading into Worker memory
      const { data: storageMeta } = await adminDb.rpc('get_support_storage_objects', {
        p_paths: [audioAtt.storage_path],
      });
      const authoritativeBytes = Number(
        (storageMeta as Array<{ size_bytes?: number }> | null)?.[0]?.size_bytes ?? audioAtt.size_bytes
      );

      if (authoritativeBytes > MAX_ASR_AUDIO_BYTES) {
        logJson('warn', {
          requestId,
          event: 'support_audio_too_large_for_asr',
          actorUserId: actor.userId,
          messageId,
          attachmentId: audioAtt.id,
          audioBytes: authoritativeBytes,
        });
        return c.json(
          { error: 'Audio exceeds the 5 MB limit for automatic transcription and translation.' },
          422
        );
      }

      // Single-flight deduplication to prevent concurrent 5 MB ASR OOM amplification
      let asrPromise = inFlightAsr.get(audioAtt.id);
      if (!asrPromise) {
        asrPromise = (async () => {
          const dlStart = Date.now();
          const { data: blob, error: dlErr } = await adminDb.storage
            .from(SUPPORT_BUCKET)
            .download(audioAtt.storage_path);
          storageDownloadMs = Date.now() - dlStart;
          if (dlErr || !blob) {
            throw dlErr || new Error('Failed to download audio attachment for transcription');
          }

          const buf = await blob.arrayBuffer();
          if (buf.byteLength > MAX_ASR_AUDIO_BYTES) {
            throw new Error('AUDIO_TOO_LARGE');
          }

          const asrStart = Date.now();
          const base64Audio = arrayBufferToBase64(buf);
          const asrResult = await c.env.AI!.run('@cf/openai/whisper-large-v3-turbo', {
            audio: base64Audio,
          });
          asrMs = Date.now() - asrStart;

          const text = typeof asrResult?.text === 'string' ? asrResult.text.trim() : '';
          const info = asrResult?.transcription_info as { language?: string } | undefined;
          const lang = typeof info?.language === 'string' ? info.language : null;

          if (text) {
            const [attUpd, msgUpd] = await Promise.all([
              adminDb
                .from('support_attachments')
                .update({ transcript_text: text, detected_lang: lang })
                .eq('id', audioAtt.id),
              adminDb
                .from('support_messages')
                .update({ transcript_text: text })
                .eq('id', messageId),
            ]);
            if (attUpd.error || msgUpd.error) {
              logJson('warn', {
                requestId,
                event: 'support_transcript_persist_warn',
                messageId,
                attError: attUpd.error?.message,
                msgError: msgUpd.error?.message,
              });
            }
          }

          return { transcriptText: text, detectedLang: lang };
        })().finally(() => {
          inFlightAsr.delete(audioAtt.id);
        });
        inFlightAsr.set(audioAtt.id, asrPromise);
      }

      try {
        const asrOut = await asrPromise;
        transcriptText = asrOut.transcriptText || null;
        detectedLang = asrOut.detectedLang;
      } catch (asrErr) {
        if ((asrErr as Error).message === 'AUDIO_TOO_LARGE') {
          return c.json({ error: 'Audio exceeds the 5 MB transcription cap.' }, 422);
        }
        throw asrErr;
      }
    }

    const textParts = [String(msg.body || '').trim(), transcriptText?.trim() || ''].filter(Boolean);
    const sourceText = textParts.join('\n\n').slice(0, 4000);
    if (!sourceText) {
      return c.json({ error: 'This message has no translatable text or speech.' }, 400);
    }

    // 3. Translate via fast non-reasoning Workers AI model
    const translateModel = c.env.WORKERS_AI_FALLBACK_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
    const trStart = Date.now();
    const aiResp = await c.env.AI.run(translateModel, {
      messages: [
        {
          role: 'system',
          content: `You are a precise translator. Translate the user's message accurately into ${targetLabel} (ISO code: ${targetLang}). Preserve numbers, measurements, URLs, product names (Capri, Amalfi, Oraculus, CCWD), and formatting. Return ONLY the translated text with no quotes, preamble, or commentary.`,
        },
        { role: 'user', content: sourceText },
      ],
      max_tokens: 1500,
      temperature: 0.1,
    });
    const translateMs = Date.now() - trStart;

    const rawOutput =
      typeof aiResp?.response === 'string'
        ? aiResp.response.trim()
        : Array.isArray((aiResp as { choices?: Array<{ message?: { content?: string } }> })?.choices)
          ? String(
              (aiResp as { choices: Array<{ message?: { content?: string } }> }).choices[0]?.message?.content || ''
            ).trim()
          : '';

    if (!rawOutput) {
      throw new Error('Translation model returned an empty response');
    }

    const { error: cacheUpsertErr } = await adminDb.from('support_message_translations').upsert(
      {
        message_id: messageId,
        target_lang: targetLang,
        source_version: sourceVersion,
        detected_lang: detectedLang,
        source_transcript: transcriptText,
        translated_text: rawOutput,
        model_id: translateModel,
      },
      { onConflict: 'message_id,target_lang,source_version' }
    );
    if (cacheUpsertErr) {
      logJson('warn', {
        requestId,
        event: 'support_translation_cache_write_warn',
        messageId,
        targetLang,
        message: cacheUpsertErr.message,
      });
    }

    logJson('info', {
      requestId,
      event: 'support_translation_complete',
      actorUserId: actor.userId,
      messageId,
      attachmentId: audioAtt?.id,
      modality,
      sourceLang: detectedLang,
      targetLang,
      modelId: translateModel,
      cacheHit: false,
      audioBytes: audioAtt?.size_bytes ?? 0,
      storageDownloadMs,
      asrMs,
      translateMs,
      totalDurationMs: Date.now() - startedAt,
    });

    return c.json({
      translatedText: rawOutput,
      detectedLang,
      sourceTranscript: transcriptText,
      targetLang,
      cacheHit: false,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid translation request', issues: err.issues }, 400);
    }
    logJson('error', {
      requestId,
      event: 'support_translation_error',
      actorUserId: actor.userId,
      messageId,
      totalDurationMs: Date.now() - startedAt,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to translate message' }, 500);
  }
});

// POST /api/support/messages/read — explicitly marks opposite-party unread messages as read
supportRoutes.post('/messages/read', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  try {
    const rawBody = await c.req.json().catch(() => ({}));
    const parsed = SupportMarkReadSchema.parse(rawBody);
    if (actor.role === 'sysadmin' && !parsed.threadUserId) {
      return c.json({ error: 'SysAdmin must specify threadUserId' }, 400);
    }
    const threadUserId = resolveSupportThreadUserId(actor, parsed.threadUserId);

    const db = createUserSupabase(c.env, actor.accessToken);
    const { data, error } = await db
      .from('support_messages')
      .update({ read_at: new Date().toISOString() })
      .eq('thread_user_id', threadUserId)
      .neq('sender_id', actor.userId)
      .is('read_at', null)
      .is('deleted_at', null)
      .select('id');

    if (error) throw error;

    // Also mark corresponding Personal Inbox support notifications read so they do not trigger offline email digests
    const adminDb = createAdminSupabase(c.env);
    await adminDb
      .from('user_notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('recipient_user_id', actor.userId)
      .eq('category', 'support')
      .eq('entity_id', threadUserId)
      .is('read_at', null);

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
