import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  ALL_ACTIVE_DOOR_SERIES,
  ChatAttachmentInitSchema,
  ChatCreateDmSchema,
  ChatCreateGroupSchema,
  ChatEditMessageSchema,
  ChatMarkReadSchema,
  ChatMuteRoomSchema,
  ChatSendMessageSchema,
  ChatTranslateSchema,
  ChatUpdateGroupSchema,
  PDF_CHUNK_THRESHOLD,
  extractQuoteProductPreviews,
  extractQuoteSeriesList,
  hasRoleAtLeast,
  normalizeAllowedSeries,
  normalizeUserRole,
  type ActiveDoorSeries,
  type ChatAttachmentDTO,
  type ChatDirectoryUser,
  type ChatQuoteCardDTO,
  type UserRole,
} from '@sliding-doors/shared';
import type { Env, AppVariables } from '../env';
import { logJson } from '../env';
import { requireAuth, createAdminSupabase, fetchUserProfile } from '../auth/session';
import {
  CHAT_MIME_ALLOWLIST,
  MAX_CHAT_AUDIO_BYTES,
  MAX_DAILY_CHAT_UPLOAD_BYTES,
  MAX_PENDING_CHAT_UPLOADS,
  extractFirstName,
  extractSafeLinks,
  normalizeChatMime,
  parseSingleByteRange,
  readBoundedStream,
  sanitizeAttachmentFileName,
  verifyAttachmentMagicBytes,
} from '../services/messaging/textUtils';
import {
  transcribeAudioSingleFlight,
  translateMessageText,
} from '../services/messaging/translationService';
import { fetchLinkPreviewMetadata } from '../services/messaging/linkPreviewService';
import {
  canEditQuoteWithSeries,
  filterUsersLosingQuoteAccess,
  hasNativeQuoteAccess,
} from '../services/messaging/quoteSharePolicy';
import { QuoteService } from '../services/quoteService';
import { getActiveCatalog } from '../services/vaultService';
import { renderQuotePdfBytes } from '../services/pdfService';
import {
  emitGlobalActivity,
  emitPersonalNotificationsBatch,
  type PersonalNotificationInput,
} from '../services/notificationService';
import { pushRealtimeEvent } from '../realtime/client';

export const chatRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

chatRoutes.use('*', requireAuth);

const UUID_RE = /^[0-9a-f-]{36}$/i;

function getWaitUntil(c: Context<{ Bindings: Env; Variables: AppVariables }>): ((p: Promise<unknown>) => void) | undefined {
  try {
    return (p: Promise<unknown>) => c.executionCtx.waitUntil(p);
  } catch {
    return undefined;
  }
}

function formatTorontoDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

async function loadDirectory(env: Env, actorId: string): Promise<Map<string, ChatDirectoryUser>> {
  const adminDb = createAdminSupabase(env);
  const { data, error } = await adminDb.rpc('list_chat_directory', { p_actor_id: actorId });
  if (error) throw error;
  const map = new Map<string, ChatDirectoryUser>();
  for (const row of (data || []) as Array<Record<string, unknown>>) {
    const id = String(row.id);
    const role = normalizeUserRole(row.role);
    const fullName =
      typeof row.full_name === 'string' && row.full_name.trim().length > 0 ? row.full_name.trim() : null;
    const email = typeof row.email === 'string' ? row.email : '';
    map.set(id, {
      id,
      email,
      fullName,
      firstName: extractFirstName(fullName, email, role),
      role,
      allowedSeries:
        role === 'sysadmin' ? [...ALL_ACTIVE_DOOR_SERIES] : normalizeAllowedSeries(row.allowed_series),
      isActive: row.is_active !== false,
    });
  }
  return map;
}

async function requireActiveRoomMembership(
  env: Env,
  roomId: string,
  userId: string
): Promise<{
  room: Record<string, unknown>;
  membership: Record<string, unknown>;
} | null> {
  if (!UUID_RE.test(roomId)) return null;
  const adminDb = createAdminSupabase(env);
  const [{ data: room }, { data: membership }] = await Promise.all([
    adminDb.from('chat_rooms').select('*').eq('id', roomId).is('archived_at', null).maybeSingle(),
    adminDb
      .from('chat_room_members')
      .select('*')
      .eq('room_id', roomId)
      .eq('user_id', userId)
      .is('left_at', null)
      .maybeSingle(),
  ]);
  if (!room || !membership) return null;
  return {
    room: room as Record<string, unknown>,
    membership: membership as Record<string, unknown>,
  };
}

async function getActiveRoomMemberIds(env: Env, roomId: string): Promise<string[]> {
  const adminDb = createAdminSupabase(env);
  const { data } = await adminDb
    .from('chat_room_members')
    .select('user_id')
    .eq('room_id', roomId)
    .is('left_at', null);
  return ((data || []) as Array<{ user_id: string }>).map((r) => r.user_id);
}

async function getUserDailyChatUploadBytes(env: Env, userId: string): Promise<number> {
  const adminDb = createAdminSupabase(env);
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  // Count ALL uploads in the last 24h (including deleted rows) so deleting messages cannot reset quota
  const { data } = await adminDb
    .from('chat_attachments')
    .select('size_bytes')
    .eq('uploader_id', userId)
    .gte('created_at', since24h);
  return ((data || []) as Array<{ size_bytes: number }>).reduce(
    (sum, r) => sum + Number(r.size_bytes || 0),
    0
  );
}

async function evictMemberFromRoomShares(env: Env, roomId: string, userId: string): Promise<void> {
  const adminDb = createAdminSupabase(env);
  const { data: activeShares } = await adminDb
    .from('quote_read_shares')
    .select('quote_id')
    .eq('scope_type', 'room')
    .eq('room_id', roomId)
    .is('revoked_at', null);

  const quoteIds = Array.from(
    new Set(((activeShares || []) as Array<{ quote_id: string }>).map((s) => s.quote_id))
  );
  await Promise.all(
    quoteIds.map(async (quoteId) => {
      const evicted = await filterUsersLosingQuoteAccess(env, quoteId, [userId]);
      if (evicted.length > 0) {
        await pushRealtimeEvent(env, { userIds: evicted }, { type: 'quote_access_revoked', quoteId, roomId });
      }
    })
  );
}

function mapAttachmentRow(row: Record<string, unknown>): ChatAttachmentDTO {
  return {
    id: String(row.id),
    messageId: typeof row.message_id === 'string' ? row.message_id : null,
    fileName: String(row.file_name || 'attachment'),
    mimeType: String(row.mime_type || 'application/octet-stream'),
    kind: (row.kind as ChatAttachmentDTO['kind']) || 'file',
    sizeBytes: Number(row.size_bytes || 0),
    durationSec: row.duration_sec !== null && row.duration_sec !== undefined ? Number(row.duration_sec) : null,
    transcriptText: typeof row.transcript_text === 'string' ? row.transcript_text : null,
    detectedLang: typeof row.detected_lang === 'string' ? row.detected_lang : null,
    contentUrl: `/api/chat/attachments/${String(row.id)}/content`,
    createdAt: String(row.created_at),
  };
}

function extractMessageQuoteRefs(
  row: Record<string, unknown>
): Array<{ quoteId: string; shareId: string | null }> {
  const meta = row.quote_shares_meta;
  if (Array.isArray(meta) && meta.length > 0) {
    const out: Array<{ quoteId: string; shareId: string | null }> = [];
    for (const item of meta) {
      if (item && typeof item === 'object' && typeof (item as { quoteId?: unknown }).quoteId === 'string') {
        const qId = String((item as { quoteId: string }).quoteId);
        const sId =
          typeof (item as { shareId?: unknown }).shareId === 'string'
            ? String((item as { shareId: string }).shareId)
            : null;
        out.push({ quoteId: qId, shareId: sId });
      }
    }
    if (out.length > 0) return out;
  }
  if (typeof row.quote_id === 'string') {
    return [
      {
        quoteId: row.quote_id,
        shareId: typeof row.quote_share_id === 'string' ? row.quote_share_id : null,
      },
    ];
  }
  return [];
}

/**
 * Hydrates interactive quote cards live per viewer against current permissions & revocations.
 * Never leaks customer PII, series, or pricing to unauthorized or revoked viewers.
 */
async function hydrateQuoteCardsForViewer(
  env: Env,
  actor: { userId: string; role: UserRole; allowedSeries: ActiveDoorSeries[] },
  refs: Array<{ quoteId: string; shareId: string | null }>
): Promise<Map<string, ChatQuoteCardDTO>> {
  const result = new Map<string, ChatQuoteCardDTO>();
  if (refs.length === 0) return result;

  const uniqueQuoteIds = Array.from(new Set(refs.map((r) => r.quoteId)));
  const uniqueShareIds = Array.from(
    new Set(refs.map((r) => r.shareId).filter((s): s is string => Boolean(s)))
  );
  const adminDb = createAdminSupabase(env);
  const isAdmin = hasRoleAtLeast(actor.role, 'admin');

  const [quotesRes, participantsRes, activeSharesRes, explicitSharesRes] = await Promise.all([
    adminDb
      .from('quotes')
      .select(
        'id, short_id, quote_name, customer_name, total, series, series_list, preview_options, option_count, updated_at, created_by, assigned_to, user_id'
      )
      .in('id', uniqueQuoteIds),
    adminDb
      .from('quote_participants')
      .select('quote_id')
      .eq('user_id', actor.userId)
      .in('quote_id', uniqueQuoteIds),
    adminDb
      .from('quote_read_shares')
      .select('id, quote_id, scope_type, grantee_user_id, room_id, granted_by_name_snapshot, revoked_at')
      .in('quote_id', uniqueQuoteIds)
      .is('revoked_at', null),
    uniqueShareIds.length > 0
      ? adminDb
          .from('quote_read_shares')
          .select('id, quote_id, revoked_at, granted_by_name_snapshot')
          .in('id', uniqueShareIds)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
  ]);

  const quoteMap = new Map<string, Record<string, unknown>>();
  for (const q of (quotesRes.data || []) as Array<Record<string, unknown>>) {
    quoteMap.set(String(q.id), q);
  }
  const participantQuoteIds = new Set(
    ((participantsRes.data || []) as Array<{ quote_id: string }>).map((p) => p.quote_id)
  );
  const explicitShareMap = new Map<string, Record<string, unknown>>();
  for (const s of (explicitSharesRes.data || []) as Array<Record<string, unknown>>) {
    explicitShareMap.set(String(s.id), s);
  }

  const shareRoomIds = Array.from(
    new Set(
      ((activeSharesRes.data || []) as Array<Record<string, unknown>>)
        .filter((s) => s.scope_type === 'room' && typeof s.room_id === 'string')
        .map((s) => String(s.room_id))
    )
  );
  const activeMemberRoomSet = new Set<string>();
  if (shareRoomIds.length > 0) {
    const { data: memRows } = await adminDb
      .from('chat_room_members')
      .select('room_id')
      .eq('user_id', actor.userId)
      .is('left_at', null)
      .in('room_id', shareRoomIds);
    for (const m of (memRows || []) as Array<{ room_id: string }>) {
      activeMemberRoomSet.add(m.room_id);
    }
  }

  const activeShareByQuote = new Map<string, Record<string, unknown>>();
  for (const s of (activeSharesRes.data || []) as Array<Record<string, unknown>>) {
    const matchesUser = s.scope_type === 'user' && s.grantee_user_id === actor.userId;
    const matchesRoom =
      s.scope_type === 'room' && typeof s.room_id === 'string' && activeMemberRoomSet.has(s.room_id);
    if (matchesUser || matchesRoom) {
      activeShareByQuote.set(String(s.quote_id), s);
    }
  }

  for (const ref of refs) {
    const key = `${ref.quoteId}:${ref.shareId || ''}`;
    if (result.has(key)) continue;

    const q = quoteMap.get(ref.quoteId);
    const explicitShare = ref.shareId ? explicitShareMap.get(ref.shareId) : null;
    const wasExplicitlyRevoked = Boolean(explicitShare && explicitShare.revoked_at);

    if (!q) {
      result.set(key, {
        quoteId: ref.quoteId,
        shareId: ref.shareId,
        accessible: false,
        revoked: wasExplicitlyRevoked,
        canEdit: false,
        grantedByName: null,
        quoteName: null,
        shortId: null,
        customerName: null,
        total: null,
        optionCount: 0,
        seriesList: [],
        updatedAt: null,
        productPreviews: [],
      });
      continue;
    }

    const createdBy = String(q.created_by || q.user_id || '');
    const assignedTo = String(q.assigned_to || q.user_id || '');
    const hasNative = isAdmin || createdBy === actor.userId || assignedTo === actor.userId;
    const activeShare = activeShareByQuote.get(ref.quoteId);
    const canView = hasNative || participantQuoteIds.has(ref.quoteId) || Boolean(activeShare);

    if (!canView) {
      result.set(key, {
        quoteId: ref.quoteId,
        shareId: ref.shareId,
        accessible: false,
        revoked: wasExplicitlyRevoked,
        canEdit: false,
        grantedByName:
          typeof explicitShare?.granted_by_name_snapshot === 'string'
            ? explicitShare.granted_by_name_snapshot
            : null,
        quoteName: null,
        shortId: typeof q.short_id === 'string' ? q.short_id : null,
        customerName: null,
        total: null,
        optionCount: 0,
        seriesList: [],
        updatedAt: null,
        productPreviews: [],
      });
      continue;
    }

    const syntheticRow = { ...q, options: q.preview_options };
    const productPreviews = extractQuoteProductPreviews(syntheticRow, 3);
    const seriesList =
      Array.isArray(q.series_list) && q.series_list.length > 0
        ? (q.series_list as string[])
        : extractQuoteSeriesList(syntheticRow);
    const canEdit = canEditQuoteWithSeries(actor, { createdBy, assignedTo }, seriesList);

    result.set(key, {
      quoteId: ref.quoteId,
      shareId: ref.shareId ?? (typeof activeShare?.id === 'string' ? activeShare.id : null),
      accessible: true,
      revoked: false,
      canEdit,
      grantedByName:
        !hasNative && typeof activeShare?.granted_by_name_snapshot === 'string'
          ? activeShare.granted_by_name_snapshot
          : null,
      quoteName: typeof q.quote_name === 'string' ? q.quote_name : 'Untitled Quote',
      shortId: typeof q.short_id === 'string' ? q.short_id : null,
      customerName: typeof q.customer_name === 'string' ? q.customer_name : null,
      total: typeof q.total === 'number' ? q.total : Number(q.total || 0),
      optionCount: Number(q.option_count || productPreviews.length || 1),
      seriesList,
      updatedAt: typeof q.updated_at === 'string' ? q.updated_at : null,
      productPreviews,
    });
  }

  return result;
}

// GET /api/chat/directory — teammate directory for DMs, group creation, and @mentions
chatRoutes.get('/directory', async (c) => {
  const actor = c.get('actor')!;
  try {
    const dir = await loadDirectory(c.env, actor.userId);
    const users = Array.from(dir.values()).filter((u) => u.isActive);
    return c.json({ users });
  } catch (err) {
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'chat_directory_error',
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to load team directory' }, 500);
  }
});

// GET /api/chat/rooms — list all DM and group conversations using single-query unread RPC (zero N+1)
chatRoutes.get('/rooms', async (c) => {
  const actor = c.get('actor')!;
  const adminDb = createAdminSupabase(c.env);

  try {
    const [membershipsRes, directory, unreadRes] = await Promise.all([
      adminDb
        .from('chat_room_members')
        .select('room_id, member_role, last_read_at, last_read_seq, muted_until, joined_at')
        .eq('user_id', actor.userId)
        .is('left_at', null),
      loadDirectory(c.env, actor.userId),
      adminDb.rpc('get_chat_unread_counts', {
        p_user_id: actor.userId,
        p_exclude_muted: false,
      }),
    ]);

    if (membershipsRes.error) throw membershipsRes.error;
    const myMemberships = (membershipsRes.data || []) as Array<Record<string, unknown>>;
    if (myMemberships.length === 0) {
      return c.json({ rooms: [] });
    }

    const roomIds = myMemberships.map((m) => String(m.room_id));
    const [roomsRes, allMembersRes] = await Promise.all([
      adminDb.from('chat_rooms').select('*').in('id', roomIds).is('archived_at', null),
      adminDb
        .from('chat_room_members')
        .select('room_id, user_id, member_role, joined_at')
        .in('room_id', roomIds)
        .is('left_at', null),
    ]);

    if (roomsRes.error) throw roomsRes.error;
    const roomMap = new Map<string, Record<string, unknown>>();
    for (const r of (roomsRes.data || []) as Array<Record<string, unknown>>) {
      roomMap.set(String(r.id), r);
    }

    const membersByRoom = new Map<string, Array<{ userId: string; memberRole: string }>>();
    for (const m of (allMembersRes.data || []) as Array<Record<string, unknown>>) {
      const rid = String(m.room_id);
      const list = membersByRoom.get(rid) || [];
      list.push({ userId: String(m.user_id), memberRole: String(m.member_role) });
      membersByRoom.set(rid, list);
    }

    const unreadCounts = new Map<string, number>();
    for (const row of (unreadRes.data || []) as Array<{ room_id: string; unread_count: number }>) {
      unreadCounts.set(String(row.room_id), Number(row.unread_count || 0));
    }

    const rooms = myMemberships
      .map((m) => {
        const rid = String(m.room_id);
        const room = roomMap.get(rid);
        if (!room) return null;
        const type = room.type === 'group' ? 'group' : 'dm';
        const roomMembers = membersByRoom.get(rid) || [];
        let title = typeof room.name === 'string' && room.name.trim() ? room.name.trim() : 'Group Chat';
        let peer: ChatDirectoryUser | null = null;

        if (type === 'dm') {
          const other = roomMembers.find((rm) => rm.userId !== actor.userId);
          if (other) {
            peer = directory.get(other.userId) || null;
          }
          title = peer?.fullName || peer?.email || 'Direct Message';
        }

        const mutedUntil = typeof m.muted_until === 'string' ? m.muted_until : null;
        return {
          id: rid,
          type,
          title,
          peer: peer
            ? {
                id: peer.id,
                fullName: peer.fullName,
                firstName: peer.firstName,
                email: peer.email,
                role: peer.role,
                isActive: peer.isActive,
              }
            : null,
          memberCount: roomMembers.length,
          myRole: String(m.member_role || 'member') as 'owner' | 'member',
          lastSeq: Number(room.last_seq || 0),
          lastReadSeq: Number(m.last_read_seq || 0),
          lastMessagePreview: String(room.last_message_preview || ''),
          lastMessageAt:
            typeof room.last_message_at === 'string' ? room.last_message_at : String(room.created_at),
          lastSenderName: typeof room.last_sender_name === 'string' ? room.last_sender_name : null,
          unreadCount: unreadCounts.get(rid) ?? 0,
          mutedUntil,
          isMuted: Boolean(mutedUntil && Date.parse(mutedUntil) > Date.now()),
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt));

    return c.json({ rooms });
  } catch (err) {
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'chat_rooms_error',
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to load chat conversations' }, 500);
  }
});

// POST /api/chat/dm — get or create deduplicated 1-on-1 DM room
chatRoutes.post('/dm', async (c) => {
  const actor = c.get('actor')!;
  try {
    const { targetUserId } = ChatCreateDmSchema.parse(await c.req.json());
    if (targetUserId === actor.userId) {
      return c.json({ error: 'Cannot start a direct message with yourself' }, 400);
    }

    const dir = await loadDirectory(c.env, actor.userId);
    const target = dir.get(targetUserId);
    if (!target || !target.isActive) {
      return c.json({ error: 'Teammate not found or deactivated' }, 404);
    }

    const adminDb = createAdminSupabase(c.env);
    const { data: roomId, error } = await adminDb.rpc('get_or_create_dm_room', {
      p_user_a: actor.userId,
      p_user_b: targetUserId,
      p_company_id: null,
    });
    if (error || typeof roomId !== 'string') {
      throw error || new Error('Failed to create DM room');
    }

    await pushRealtimeEvent(
      c.env,
      { userIds: [actor.userId, targetUserId] },
      { type: 'chat_room_updated', roomId }
    );

    return c.json({ roomId });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid DM request', issues: err.issues }, 400);
    }
    logJson('error', { requestId: c.get('requestId'), event: 'chat_dm_error', message: (err as Error).message });
    return c.json({ error: 'Failed to open direct message' }, 500);
  }
});

// POST /api/chat/groups — create a creator-managed group chat
chatRoutes.post('/groups', async (c) => {
  const actor = c.get('actor')!;
  try {
    const { name, memberIds } = ChatCreateGroupSchema.parse(await c.req.json());
    const dir = await loadDirectory(c.env, actor.userId);
    const validMemberIds = Array.from(
      new Set(memberIds.filter((uid) => uid !== actor.userId && dir.get(uid)?.isActive))
    );
    if (validMemberIds.length === 0) {
      return c.json({ error: 'Select at least one active teammate for the group' }, 400);
    }

    const adminDb = createAdminSupabase(c.env);
    const { data: room, error: roomErr } = await adminDb
      .from('chat_rooms')
      .insert({
        type: 'group',
        name: name.trim(),
        created_by: actor.userId,
        last_message_preview: 'Group created',
        last_sender_id: actor.userId,
        last_sender_name: extractFirstName(actor.fullName, actor.email, actor.role),
      })
      .select('id')
      .single();
    if (roomErr || !room) throw roomErr || new Error('Failed to create group');

    const memberRows = [
      { room_id: room.id, user_id: actor.userId, member_role: 'owner', added_by: actor.userId },
      ...validMemberIds.map((uid) => ({
        room_id: room.id,
        user_id: uid,
        member_role: 'member',
        added_by: actor.userId,
      })),
    ];
    const { error: memErr } = await adminDb.from('chat_room_members').insert(memberRows);
    if (memErr) throw memErr;

    const allMemberIds = [actor.userId, ...validMemberIds];
    const actorFirst = extractFirstName(actor.fullName, actor.email, actor.role);
    const waitUntil = getWaitUntil(c);
    const asyncWork = Promise.all([
      pushRealtimeEvent(c.env, { userIds: allMemberIds }, { type: 'chat_room_updated', roomId: room.id }),
      emitPersonalNotificationsBatch(
        c.env,
        validMemberIds.map((uid) => ({
          recipientUserId: uid,
          actorUserId: actor.userId,
          actorName: actorFirst,
          category: 'mention',
          title: `Added to group "${name.trim()}"`,
          body: `${actorFirst} created a new group chat with you.`,
          deepLink: `/chat/${room.id}`,
          entityType: 'chat_room',
          entityId: room.id,
          countsTowardBadge: true,
        }))
      ),
    ]);
    if (waitUntil) waitUntil(asyncWork);
    else await asyncWork;

    return c.json({ roomId: room.id }, 201);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid group payload', issues: err.issues }, 400);
    }
    logJson('error', { requestId: c.get('requestId'), event: 'chat_group_create_error', message: (err as Error).message });
    return c.json({ error: 'Failed to create group chat' }, 500);
  }
});

// GET /api/chat/rooms/:roomId — detailed room metadata, members & active quote shares
chatRoutes.get('/rooms/:roomId', async (c) => {
  const actor = c.get('actor')!;
  const roomId = c.req.param('roomId');
  const access = await requireActiveRoomMembership(c.env, roomId, actor.userId);
  if (!access) return c.json({ error: 'Conversation not found' }, 404);

  const adminDb = createAdminSupabase(c.env);
  const [membersRes, directory, sharesRes] = await Promise.all([
    adminDb
      .from('chat_room_members')
      .select('user_id, member_role, joined_at')
      .eq('room_id', roomId)
      .is('left_at', null)
      .order('joined_at', { ascending: true }),
    loadDirectory(c.env, actor.userId),
    adminDb
      .from('quote_read_shares')
      .select('id, quote_id, granted_by, granted_by_name_snapshot, created_at, quotes(quote_name, short_id)')
      .eq('room_id', roomId)
      .is('revoked_at', null)
      .order('created_at', { ascending: false }),
  ]);

  const members = ((membersRes.data || []) as Array<Record<string, unknown>>).map((m) => {
    const uid = String(m.user_id);
    const info = directory.get(uid);
    return {
      userId: uid,
      fullName: info?.fullName ?? null,
      firstName: info?.firstName ?? 'Former User',
      email: info?.email ?? '',
      role: info?.role ?? 'user',
      isActive: info?.isActive ?? false,
      memberRole: String(m.member_role || 'member') as 'owner' | 'member',
      joinedAt: String(m.joined_at),
    };
  });

  const canManage =
    access.room.type === 'group' &&
    (access.membership.member_role === 'owner' || hasRoleAtLeast(actor.role, 'admin'));

  return c.json({
    room: {
      id: roomId,
      type: access.room.type,
      name: access.room.name,
      myRole: access.membership.member_role,
      canManage,
      mutedUntil: access.membership.muted_until ?? null,
      lastSeq: Number(access.room.last_seq || 0),
    },
    members,
    activeShares: ((sharesRes.data || []) as Array<Record<string, unknown>>).map((s) => {
      const q = (s.quotes as Record<string, unknown> | null) || null;
      return {
        id: String(s.id),
        quoteId: String(s.quote_id),
        quoteName: typeof q?.quote_name === 'string' ? q.quote_name : null,
        shortId: typeof q?.short_id === 'string' ? q.short_id : null,
        grantedBy: typeof s.granted_by === 'string' ? s.granted_by : null,
        grantedByName: String(s.granted_by_name_snapshot || 'Teammate'),
        createdAt: String(s.created_at),
      };
    }),
  });
});

// PATCH /api/chat/rooms/:roomId — group rename, add/remove member (with cross-series share guard & eviction), atomic owner transfer
chatRoutes.patch('/rooms/:roomId', async (c) => {
  const actor = c.get('actor')!;
  const roomId = c.req.param('roomId');
  const access = await requireActiveRoomMembership(c.env, roomId, actor.userId);
  if (!access) return c.json({ error: 'Conversation not found' }, 404);
  if (access.room.type !== 'group') {
    return c.json({ error: 'Direct messages cannot be modified like groups' }, 400);
  }

  const isAdmin = hasRoleAtLeast(actor.role, 'admin');
  const isOwnerOrAdmin = access.membership.member_role === 'owner' || isAdmin;
  if (!isOwnerOrAdmin) {
    return c.json({ error: 'Only the group creator or an Admin can manage this group' }, 403);
  }

  try {
    const parsed = ChatUpdateGroupSchema.parse(await c.req.json());
    const adminDb = createAdminSupabase(c.env);
    const activeMemberIds = await getActiveRoomMemberIds(c.env, roomId);
    const activeMemberSet = new Set(activeMemberIds);
    const affectedUsers = new Set<string>(activeMemberIds);

    if (parsed.name) {
      const { error } = await adminDb
        .from('chat_rooms')
        .update({ name: parsed.name.trim(), updated_at: new Date().toISOString() })
        .eq('id', roomId);
      if (error) throw error;
    }

    if (parsed.addMemberIds && parsed.addMemberIds.length > 0) {
      const dir = await loadDirectory(c.env, actor.userId);
      // Exclude already-active members so upserts can never demote the existing group owner
      const validIds = Array.from(
        new Set(parsed.addMemberIds.filter((uid) => !activeMemberSet.has(uid) && dir.get(uid)?.isActive))
      );

      if (validIds.length > 0) {
        // B3: Prevent regular-user group owners from adding restricted-series users into groups with active cross-series room quote shares
        if (!isAdmin) {
          const { data: roomShares } = await adminDb
            .from('quote_read_shares')
            .select('quote_id, quotes(series, series_list)')
            .eq('scope_type', 'room')
            .eq('room_id', roomId)
            .is('revoked_at', null);

          const requiredSeries = new Set<'Capri' | 'Amalfi'>();
          for (const row of (roomShares || []) as Array<{ quotes?: { series?: string; series_list?: string[] } | null }>) {
            const list = row.quotes?.series_list;
            if (Array.isArray(list) && list.length > 0) {
              for (const s of list) {
                if (s === 'Capri' || s === 'Amalfi') requiredSeries.add(s);
              }
            } else if (row.quotes?.series === 'Capri' || row.quotes?.series === 'Amalfi') {
              requiredSeries.add(row.quotes.series);
            }
          }

          if (requiredSeries.size > 0) {
            const blocked = validIds.filter((uid) => {
              const u = dir.get(uid);
              if (!u) return true;
              if (u.role === 'sysadmin') return false;
              return !Array.from(requiredSeries).every((s) => u.allowedSeries.includes(s));
            });
            if (blocked.length > 0) {
              return c.json(
                {
                  error:
                    'This group contains active quote shares for product series outside a selected teammate’s access. Ask an Admin to add them or revoke those shares first.',
                  code: 'CROSS_SERIES_GROUP_ADD_REQUIRES_ADMIN',
                },
                403
              );
            }
          }
        }

        const nowIso = new Date().toISOString();
        const currentLastSeq = Number(access.room.last_seq || 0);
        const rows = validIds.map((uid) => ({
          room_id: roomId,
          user_id: uid,
          member_role: 'member',
          added_by: actor.userId,
          joined_at: nowIso,
          left_at: null,
          last_read_seq: currentLastSeq,
          last_read_at: nowIso,
        }));
        const { error } = await adminDb
          .from('chat_room_members')
          .upsert(rows, { onConflict: 'room_id,user_id' });
        if (error) throw error;
        validIds.forEach((uid) => affectedUsers.add(uid));
      }
    }

    if (parsed.removeMemberId) {
      const { error } = await adminDb
        .from('chat_room_members')
        .update({ left_at: new Date().toISOString(), member_role: 'member' })
        .eq('room_id', roomId)
        .eq('user_id', parsed.removeMemberId);
      if (error) throw error;
      affectedUsers.add(parsed.removeMemberId);
      await adminDb.rpc('promote_group_owner_if_needed', { p_room_id: roomId });
      // M6: Live-evict removed member from any open tabs showing room-shared quotes
      await evictMemberFromRoomShares(c.env, roomId, parsed.removeMemberId);
    }

    if (parsed.transferOwnerId) {
      const { data: ok, error } = await adminDb.rpc('transfer_chat_group_owner', {
        p_room_id: roomId,
        p_new_owner_id: parsed.transferOwnerId,
      });
      if (error) throw error;
      if (!ok) {
        return c.json({ error: 'Selected user is not an active member of this group' }, 400);
      }
    }

    await pushRealtimeEvent(
      c.env,
      { userIds: Array.from(affectedUsers) },
      { type: 'chat_room_updated', roomId }
    );

    return c.json({ success: true });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid group update payload', issues: err.issues }, 400);
    }
    logJson('error', { requestId: c.get('requestId'), event: 'chat_group_update_error', roomId, message: (err as Error).message });
    return c.json({ error: 'Failed to update group' }, 500);
  }
});

// POST /api/chat/rooms/:roomId/leave — leave group with deterministic ownership succession & live quote eviction
chatRoutes.post('/rooms/:roomId/leave', async (c) => {
  const actor = c.get('actor')!;
  const roomId = c.req.param('roomId');
  const access = await requireActiveRoomMembership(c.env, roomId, actor.userId);
  if (!access) return c.json({ error: 'Conversation not found' }, 404);
  if (access.room.type !== 'group') {
    return c.json({ error: 'You cannot leave a 1-on-1 direct message' }, 400);
  }

  try {
    const adminDb = createAdminSupabase(c.env);
    const memberIds = await getActiveRoomMemberIds(c.env, roomId);
    const { error } = await adminDb
      .from('chat_room_members')
      .update({ left_at: new Date().toISOString(), member_role: 'member' })
      .eq('room_id', roomId)
      .eq('user_id', actor.userId);
    if (error) throw error;

    await adminDb.rpc('promote_group_owner_if_needed', { p_room_id: roomId });
    await evictMemberFromRoomShares(c.env, roomId, actor.userId);
    await pushRealtimeEvent(c.env, { userIds: memberIds }, { type: 'chat_room_updated', roomId });
    return c.json({ success: true });
  } catch (err) {
    logJson('error', { requestId: c.get('requestId'), event: 'chat_group_leave_error', roomId, message: (err as Error).message });
    return c.json({ error: 'Failed to leave group' }, 500);
  }
});

// PATCH /api/chat/rooms/:roomId/mute
chatRoutes.patch('/rooms/:roomId/mute', async (c) => {
  const actor = c.get('actor')!;
  const roomId = c.req.param('roomId');
  const access = await requireActiveRoomMembership(c.env, roomId, actor.userId);
  if (!access) return c.json({ error: 'Conversation not found' }, 404);

  try {
    const { mutedUntil } = ChatMuteRoomSchema.parse(await c.req.json());
    const adminDb = createAdminSupabase(c.env);
    const { error } = await adminDb
      .from('chat_room_members')
      .update({ muted_until: mutedUntil })
      .eq('room_id', roomId)
      .eq('user_id', actor.userId);
    if (error) throw error;
    return c.json({ success: true, mutedUntil });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid mute payload', issues: err.issues }, 400);
    }
    return c.json({ error: 'Failed to update mute state' }, 500);
  }
});

// GET /api/chat/rooms/:roomId/messages — paginated messages + ?beforeSeq= + ?afterSeq= + ?q= FTS + live quote cards
chatRoutes.get('/rooms/:roomId/messages', async (c) => {
  const actor = c.get('actor')!;
  const roomId = c.req.param('roomId');
  const access = await requireActiveRoomMembership(c.env, roomId, actor.userId);
  if (!access) return c.json({ error: 'Conversation not found' }, 404);

  const limit = Math.min(80, Math.max(10, Number(c.req.query('limit') || 50)));
  const beforeSeq = c.req.query('beforeSeq') ? Number(c.req.query('beforeSeq')) : null;
  const afterSeq = c.req.query('afterSeq') ? Number(c.req.query('afterSeq')) : null;
  const q = c.req.query('q')?.trim() || '';
  const adminDb = createAdminSupabase(c.env);

  try {
    let query = adminDb.from('chat_messages').select('*').eq('room_id', roomId);

    if (q) {
      query = query.is('deleted_at', null).textSearch('search_vector', q, {
        type: 'websearch',
        config: 'simple',
      });
    }
    if (afterSeq !== null && Number.isFinite(afterSeq)) {
      query = query.gt('seq', afterSeq).order('seq', { ascending: true }).limit(limit);
    } else {
      if (beforeSeq !== null && Number.isFinite(beforeSeq)) {
        query = query.lt('seq', beforeSeq);
      }
      query = query.order('seq', { ascending: false }).limit(limit + 1);
    }

    const { data, error } = await query;
    if (error) throw error;

    const rawRows = (data || []) as Array<Record<string, unknown>>;
    const hasMore = afterSeq === null && rawRows.length > limit;
    const sliced = hasMore ? rawRows.slice(0, limit) : rawRows;
    const ordered = afterSeq !== null ? sliced : [...sliced].reverse();

    const msgIds = ordered.map((m) => String(m.id));
    const replyIds = Array.from(
      new Set(
        ordered
          .map((m) => (typeof m.reply_to_id === 'string' ? m.reply_to_id : null))
          .filter((x): x is string => Boolean(x))
      )
    );
    const quoteRefs = ordered
      .filter((m) => !m.deleted_at)
      .flatMap((m) => extractMessageQuoteRefs(m));

    const [attRes, replyRes, directory, quoteCards] = await Promise.all([
      msgIds.length > 0
        ? adminDb
            .from('chat_attachments')
            .select('*')
            .in('message_id', msgIds)
            .eq('room_id', roomId)
            .eq('status', 'attached')
            .order('created_at', { ascending: true })
        : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
      // B1: Strictly scope reply hydration to room_id so cross-room IDOR is impossible
      replyIds.length > 0
        ? adminDb
            .from('chat_messages')
            .select('id, sender_id, sender_name_snapshot, body, deleted_at, has_media, quote_id')
            .eq('room_id', roomId)
            .in('id', replyIds)
        : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
      loadDirectory(c.env, actor.userId),
      hydrateQuoteCardsForViewer(c.env, actor, quoteRefs),
    ]);

    const attByMsg = new Map<string, ChatAttachmentDTO[]>();
    for (const row of (attRes.data || []) as Array<Record<string, unknown>>) {
      const mid = String(row.message_id || '');
      if (!mid) continue;
      const list = attByMsg.get(mid) || [];
      list.push(mapAttachmentRow(row));
      attByMsg.set(mid, list);
    }

    const replyMap = new Map<string, Record<string, unknown>>();
    for (const r of (replyRes.data || []) as Array<Record<string, unknown>>) {
      replyMap.set(String(r.id), r);
    }

    const messages = ordered.map((m) => {
      const id = String(m.id);
      const senderId = typeof m.sender_id === 'string' ? m.sender_id : null;
      const senderInfo = senderId ? directory.get(senderId) : null;
      const isDeactivated = Boolean(!senderId || (senderInfo && !senderInfo.isActive));
      const baseName =
        senderInfo?.firstName ||
        (typeof m.sender_name_snapshot === 'string' && m.sender_name_snapshot.trim()
          ? m.sender_name_snapshot.trim()
          : 'Former User');
      const senderFirstName =
        isDeactivated && !baseName.includes('(Deactivated)') ? `${baseName} (Deactivated)` : baseName;

      const replyRaw = typeof m.reply_to_id === 'string' ? replyMap.get(m.reply_to_id) : null;
      const deleted = Boolean(m.deleted_at);
      const msgQuoteRefs = deleted ? [] : extractMessageQuoteRefs(m);
      const hydratedCards = msgQuoteRefs
        .map((ref) => quoteCards.get(`${ref.quoteId}:${ref.shareId || ''}`) ?? null)
        .filter((card): card is ChatQuoteCardDTO => Boolean(card));
      const quoteCard = hydratedCards[0] ?? null;

      return {
        id,
        roomId,
        seq: Number(m.seq || 0),
        senderId,
        senderFirstName,
        senderRole: normalizeUserRole(m.sender_role_snapshot),
        isDeactivated,
        body: deleted ? '' : String(m.body || ''),
        deletedAt: typeof m.deleted_at === 'string' ? m.deleted_at : null,
        editedAt: typeof m.edited_at === 'string' ? m.edited_at : null,
        createdAt: String(m.created_at),
        mentionedUserIds: Array.isArray(m.mentioned_user_ids) ? (m.mentioned_user_ids as string[]) : [],
        extractedLinks: deleted ? [] : Array.isArray(m.extracted_links) ? (m.extracted_links as string[]) : [],
        attachments: deleted ? [] : attByMsg.get(id) || [],
        quoteCard,
        quoteCards: hydratedCards,
        replyTo: replyRaw
          ? {
              id: String(replyRaw.id),
              senderFirstName: String(replyRaw.sender_name_snapshot || 'Teammate'),
              body: replyRaw.deleted_at
                ? 'Message deleted'
                : String(replyRaw.body || (replyRaw.quote_id ? '[Shared Quote]' : '[Attachment]')).slice(0, 140),
              deleted: Boolean(replyRaw.deleted_at),
            }
          : null,
      };
    });

    return c.json({
      messages,
      hasMore,
      lastSeq: Number(access.room.last_seq || 0),
    });
  } catch (err) {
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'chat_messages_error',
      roomId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to load messages' }, 500);
  }
});

// GET /api/chat/rooms/:roomId/media — Shared Media modal (media, files, links, shared quotes)
chatRoutes.get('/rooms/:roomId/media', async (c) => {
  const actor = c.get('actor')!;
  const roomId = c.req.param('roomId');
  const access = await requireActiveRoomMembership(c.env, roomId, actor.userId);
  if (!access) return c.json({ error: 'Conversation not found' }, 404);

  const adminDb = createAdminSupabase(c.env);
  const [attRes, linkMsgRes, quoteMsgRes] = await Promise.all([
    adminDb
      .from('chat_attachments')
      .select('*')
      .eq('room_id', roomId)
      .eq('status', 'attached')
      .order('created_at', { ascending: false })
      .limit(100),
    adminDb
      .from('chat_messages')
      .select('id, extracted_links, created_at, sender_name_snapshot')
      .eq('room_id', roomId)
      .is('deleted_at', null)
      .not('extracted_links', 'eq', '{}')
      .order('created_at', { ascending: false })
      .limit(80),
    adminDb
      .from('chat_messages')
      .select('id, quote_id, quote_share_id, quote_shares_meta, created_at, sender_name_snapshot')
      .eq('room_id', roomId)
      .is('deleted_at', null)
      .not('quote_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(50),
  ]);

  const attachments = ((attRes.data || []) as Array<Record<string, unknown>>).map(mapAttachmentRow);
  const media = attachments.filter((a) => a.kind === 'image' || a.kind === 'audio');
  const files = attachments.filter((a) => a.kind === 'pdf' || a.kind === 'file');

  const links: Array<{ url: string; messageId: string; senderFirstName: string; createdAt: string }> = [];
  for (const m of (linkMsgRes.data || []) as Array<Record<string, unknown>>) {
    const urls = Array.isArray(m.extracted_links) ? (m.extracted_links as string[]) : [];
    for (const u of urls) {
      links.push({
        url: u,
        messageId: String(m.id),
        senderFirstName: String(m.sender_name_snapshot || 'Teammate'),
        createdAt: String(m.created_at),
      });
    }
  }

  const quoteMsgs = (quoteMsgRes.data || []) as Array<Record<string, unknown>>;
  const allRefs = quoteMsgs.flatMap((m) => extractMessageQuoteRefs(m));
  const quoteCardsMap = await hydrateQuoteCardsForViewer(c.env, actor, allRefs);
  const quotes: Array<{
    messageId: string;
    senderFirstName: string;
    createdAt: string;
    card: ChatQuoteCardDTO;
  }> = [];
  for (const m of quoteMsgs) {
    for (const ref of extractMessageQuoteRefs(m)) {
      const card = quoteCardsMap.get(`${ref.quoteId}:${ref.shareId || ''}`);
      if (!card) continue;
      quotes.push({
        messageId: String(m.id),
        senderFirstName: String(m.sender_name_snapshot || 'Teammate'),
        createdAt: String(m.created_at),
        card,
      });
    }
  }

  return c.json({ media, files, links, quotes });
});

// GET /api/chat/link-preview?url=... — SSRF-hardened Open Graph / page metadata preview for hover cards
chatRoutes.get('/link-preview', async (c) => {
  const rawUrl = c.req.query('url')?.trim() || '';
  if (!rawUrl || rawUrl.length > 2048) {
    return c.json({ error: 'Invalid URL' }, 400);
  }
  const preview = await fetchLinkPreviewMetadata(rawUrl);
  if (!preview) {
    return c.json({ error: 'URL is not allowed for preview' }, 400);
  }
  c.header('Cache-Control', 'private, max-age=1800');
  return c.json({ preview });
});

// POST /api/chat/attachments/init — creates pending R2 attachment row after quota & MIME validation
chatRoutes.post('/attachments/init', async (c) => {
  const actor = c.get('actor')!;
  if (!c.env.CHAT_MEDIA_BUCKET) {
    return c.json({ error: 'Chat media storage bucket is not configured' }, 503);
  }

  try {
    const parsed = ChatAttachmentInitSchema.parse(await c.req.json());
    const access = await requireActiveRoomMembership(c.env, parsed.roomId, actor.userId);
    if (!access) return c.json({ error: 'Conversation not found' }, 404);

    const mime = normalizeChatMime(parsed.mimeType);
    const rule = CHAT_MIME_ALLOWLIST[mime];
    if (!rule) {
      return c.json(
        {
          error:
            'Unsupported file type. Allowed: images (PNG/JPG/WebP/GIF), PDF, CSV, Excel, Word, TXT, JSON, ZIP, and audio (max 5 MB). Video uploads are not enabled.',
        },
        400
      );
    }

    if (parsed.sizeBytes > rule.maxBytes) {
      const mb = Math.round(rule.maxBytes / (1024 * 1024));
      return c.json({ error: `File exceeds the ${mb} MB limit for ${rule.kind} attachments.` }, 400);
    }

    const adminDb = createAdminSupabase(c.env);
    const [{ count: pendingCount }, used24h] = await Promise.all([
      adminDb
        .from('chat_attachments')
        .select('id', { count: 'exact', head: true })
        .eq('uploader_id', actor.userId)
        .in('status', ['pending', 'uploaded']),
      getUserDailyChatUploadBytes(c.env, actor.userId),
    ]);

    if ((pendingCount ?? 0) >= MAX_PENDING_CHAT_UPLOADS) {
      return c.json({ error: 'Too many staged uploads. Send or remove existing files first.' }, 429);
    }

    if (used24h + parsed.sizeBytes > MAX_DAILY_CHAT_UPLOAD_BYTES) {
      return c.json({ error: 'Daily chat upload quota (100 MB / 24h) reached.' }, 429);
    }

    const attachmentId = crypto.randomUUID();
    const storageKey = `chat/${parsed.roomId}/${attachmentId}.${rule.ext}`;
    const safeName = sanitizeAttachmentFileName(parsed.fileName);

    const { error: insertErr } = await adminDb.from('chat_attachments').insert({
      id: attachmentId,
      room_id: parsed.roomId,
      uploader_id: actor.userId,
      storage_key: storageKey,
      file_name: safeName,
      mime_type: mime,
      kind: rule.kind,
      size_bytes: parsed.sizeBytes,
      duration_sec: parsed.durationSec ?? null,
      status: 'pending',
    });
    if (insertErr) throw insertErr;

    return c.json(
      {
        attachmentId,
        uploadUrl: `/api/chat/attachments/${attachmentId}/upload`,
        kind: rule.kind,
        mimeType: mime,
        fileName: safeName,
      },
      201
    );
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid attachment metadata', issues: err.issues }, 400);
    }
    logJson('error', { requestId: c.get('requestId'), event: 'chat_attach_init_error', message: (err as Error).message });
    return c.json({ error: 'Failed to prepare file upload' }, 500);
  }
});

// DELETE /api/chat/attachments/:id — cancel a staged (pending/uploaded) attachment immediately (frees pending slot)
chatRoutes.delete('/attachments/:id', async (c) => {
  const actor = c.get('actor')!;
  const id = c.req.param('id');
  if (!UUID_RE.test(id)) return c.json({ error: 'Invalid attachment ID' }, 400);

  const adminDb = createAdminSupabase(c.env);
  const { data: att } = await adminDb
    .from('chat_attachments')
    .select('id, storage_key, status')
    .eq('id', id)
    .eq('uploader_id', actor.userId)
    .in('status', ['pending', 'uploaded'])
    .maybeSingle();

  if (!att) return c.json({ error: 'Staged attachment not found' }, 404);

  const { error } = await adminDb
    .from('chat_attachments')
    .update({ status: 'deleted' })
    .eq('id', id)
    .in('status', ['pending', 'uploaded']);
  if (error) return c.json({ error: 'Failed to cancel attachment' }, 500);

  if (c.env.CHAT_MEDIA_BUCKET && typeof att.storage_key === 'string') {
    await c.env.CHAT_MEDIA_BUCKET.delete(att.storage_key).catch(() => {});
  }
  return c.json({ success: true });
});

// PUT /api/chat/attachments/:id/upload — byte-limited stream to R2 + 4 KiB magic-byte check + atomic pending->uploaded
chatRoutes.put('/attachments/:id/upload', async (c) => {
  const actor = c.get('actor')!;
  const id = c.req.param('id');
  if (!UUID_RE.test(id)) return c.json({ error: 'Invalid attachment ID' }, 400);
  if (!c.env.CHAT_MEDIA_BUCKET) return c.json({ error: 'Chat storage unavailable' }, 503);

  const adminDb = createAdminSupabase(c.env);
  const { data: att } = await adminDb
    .from('chat_attachments')
    .select('*')
    .eq('id', id)
    .eq('uploader_id', actor.userId)
    .eq('status', 'pending')
    .maybeSingle();

  if (!att) {
    return c.json({ error: 'Pending attachment not found or already uploaded' }, 404);
  }

  // Re-verify active room membership before accepting bytes
  const access = await requireActiveRoomMembership(c.env, String(att.room_id), actor.userId);
  if (!access) {
    await adminDb.from('chat_attachments').update({ status: 'deleted' }).eq('id', id);
    return c.json({ error: 'Conversation not found' }, 404);
  }

  const rule = CHAT_MIME_ALLOWLIST[String(att.mime_type)];
  if (!rule) return c.json({ error: 'Unsupported MIME type' }, 400);

  const contentLength = Number(c.req.header('content-length') || 0);
  if (contentLength > rule.maxBytes) {
    await adminDb.from('chat_attachments').update({ status: 'deleted' }).eq('id', id);
    return c.json({ error: 'Uploaded file exceeds allowed size limit' }, 413);
  }
  if (!c.req.raw.body) {
    return c.json({ error: 'Empty upload stream' }, 400);
  }

  const storageKey = String(att.storage_key);
  let r2Stored = false;
  try {
    // Enforce hard byte cap on chunked streams too (closes Transfer-Encoding: chunked bypass)
    // and collect into an exact-length Uint8Array required by Cloudflare R2Bucket.put()
    const bytes = await readBoundedStream(c.req.raw.body, rule.maxBytes);

    if (bytes.byteLength <= 0 || bytes.byteLength > rule.maxBytes) {
      await adminDb.from('chat_attachments').update({ status: 'deleted' }).eq('id', id);
      return c.json({ error: 'Uploaded file failed size verification' }, 413);
    }

    // Re-check 24h quota against authoritative byte size (blocks declared sizeBytes: 1 spoofing)
    const declaredBytes = Number(att.size_bytes || 0);
    const used24h = await getUserDailyChatUploadBytes(c.env, actor.userId);
    const effective24h = used24h - declaredBytes + bytes.byteLength;
    if (effective24h > MAX_DAILY_CHAT_UPLOAD_BYTES) {
      await adminDb.from('chat_attachments').update({ status: 'deleted', size_bytes: bytes.byteLength }).eq('id', id);
      return c.json({ error: 'Daily chat upload quota (100 MB / 24h) exceeded.' }, 429);
    }

    // Inspect up to 4 KiB in-memory BEFORE writing to R2 (magic-byte / BOM-stripped XSS check)
    const inspectLen = att.kind === 'file' ? 4096 : 64;
    if (!verifyAttachmentMagicBytes(String(att.mime_type), bytes.subarray(0, inspectLen))) {
      await adminDb.from('chat_attachments').update({ status: 'deleted', size_bytes: bytes.byteLength }).eq('id', id);
      logJson('warn', {
        requestId: c.get('requestId'),
        event: 'chat_upload_magic_bytes_rejected',
        actorUserId: actor.userId,
        mimeType: att.mime_type,
      });
      return c.json({ error: 'File content does not match declared file type' }, 400);
    }

    const putObj = await c.env.CHAT_MEDIA_BUCKET.put(storageKey, bytes, {
      httpMetadata: {
        contentType: String(att.mime_type),
      },
      customMetadata: {
        attachmentId: id,
        roomId: String(att.room_id),
        uploaderId: actor.userId,
      },
    });
    if (!putObj) {
      await adminDb.from('chat_attachments').update({ status: 'deleted' }).eq('id', id);
      return c.json({ error: 'Failed to store uploaded file' }, 500);
    }
    r2Stored = true;

    // Atomically mark 'uploaded' so repeat uploads fail and only verified blobs can be attached/read
    const { data: transitioned, error: updErr } = await adminDb
      .from('chat_attachments')
      .update({ size_bytes: putObj.size, status: 'uploaded' })
      .eq('id', id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();

    if (updErr || !transitioned) {
      await c.env.CHAT_MEDIA_BUCKET.delete(storageKey).catch(() => {});
      return c.json({ error: 'Attachment upload state conflict' }, 409);
    }

    logJson('info', {
      requestId: c.get('requestId'),
      event: 'chat_upload_stored',
      actorUserId: actor.userId,
      attachmentId: id,
      actualBytes: putObj.size,
      mimeType: att.mime_type,
      kind: att.kind,
    });

    return c.json({
      ok: true,
      attachmentId: id,
      sizeBytes: putObj.size,
      contentUrl: `/api/chat/attachments/${id}/content`,
    });
  } catch (err) {
    if (r2Stored) {
      await c.env.CHAT_MEDIA_BUCKET.delete(storageKey).catch(() => {});
    }
    await adminDb.from('chat_attachments').update({ status: 'deleted' }).eq('id', id);
    if ((err as Error).message === 'PAYLOAD_TOO_LARGE') {
      return c.json({ error: 'Uploaded file exceeds allowed size limit' }, 413);
    }
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'chat_upload_error',
      attachmentId: id,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to upload file' }, 500);
  }
});

// GET /api/chat/attachments/:id/content — authorized R2 streaming with explicit RFC 9110 Range + XSS headers + no-store
chatRoutes.get('/attachments/:id/content', async (c) => {
  const actor = c.get('actor')!;
  const id = c.req.param('id');
  if (!UUID_RE.test(id)) return c.json({ error: 'Invalid attachment ID' }, 400);
  if (!c.env.CHAT_MEDIA_BUCKET) return c.json({ error: 'Storage unavailable' }, 503);

  const adminDb = createAdminSupabase(c.env);
  const { data: att } = await adminDb
    .from('chat_attachments')
    .select('*')
    .eq('id', id)
    .in('status', ['attached', 'uploaded'])
    .maybeSingle();

  if (!att) return c.json({ error: 'Attachment not found' }, 404);
  if (att.status === 'uploaded' && att.uploader_id !== actor.userId) {
    return c.json({ error: 'Attachment not found' }, 404);
  }

  const access = await requireActiveRoomMembership(c.env, String(att.room_id), actor.userId);
  if (!access) return c.json({ error: 'Access forbidden' }, 403);

  const storageKey = String(att.storage_key);
  const rangeHeader = c.req.header('Range');
  const downloadForced = c.req.query('download') === '1' || att.kind === 'file';
  const safeFileName = sanitizeAttachmentFileName(String(att.file_name || 'attachment')).replace(/"/g, '');

  const baseHeaders = new Headers();
  baseHeaders.set('Content-Type', String(att.mime_type || 'application/octet-stream'));
  baseHeaders.set('Accept-Ranges', 'bytes');
  baseHeaders.set('X-Content-Type-Options', 'nosniff');
  baseHeaders.set('Content-Security-Policy', "default-src 'none'; sandbox");
  baseHeaders.set('Cache-Control', 'private, no-store');
  baseHeaders.set(
    'Content-Disposition',
    `${downloadForced ? 'attachment' : 'inline'}; filename="${safeFileName}"`
  );

  if (rangeHeader) {
    const head = await c.env.CHAT_MEDIA_BUCKET.head(storageKey);
    if (!head) return c.json({ error: 'File object not found' }, 404);
    const parsed = parseSingleByteRange(rangeHeader, head.size);
    if (!parsed) {
      baseHeaders.set('Content-Range', `bytes */${head.size}`);
      return new Response(null, { status: 416, headers: baseHeaders });
    }
    const r2Obj = await c.env.CHAT_MEDIA_BUCKET.get(storageKey, {
      range: { offset: parsed.start, length: parsed.length },
    });
    if (!r2Obj) return c.json({ error: 'File object not found' }, 404);
    baseHeaders.set('Content-Range', `bytes ${parsed.start}-${parsed.end}/${head.size}`);
    baseHeaders.set('Content-Length', String(parsed.length));
    return new Response(r2Obj.body, { status: 206, headers: baseHeaders });
  }

  const r2Obj = await c.env.CHAT_MEDIA_BUCKET.get(storageKey);
  if (!r2Obj) return c.json({ error: 'File object not found' }, 404);
  baseHeaders.set('Content-Length', String(r2Obj.size));
  return new Response(r2Obj.body, { status: 200, headers: baseHeaders });
});

// POST /api/chat/rooms/:roomId/messages — send message with verified R2 attachments, @mentions, and quote share
chatRoutes.post('/rooms/:roomId/messages', async (c) => {
  const actor = c.get('actor')!;
  const roomId = c.req.param('roomId');
  const access = await requireActiveRoomMembership(c.env, roomId, actor.userId);
  if (!access) return c.json({ error: 'Conversation not found' }, 404);

  const adminDb = createAdminSupabase(c.env);
  try {
    const parsed = ChatSendMessageSchema.parse(await c.req.json());
    const attachmentIds = Array.from(new Set(parsed.attachmentIds));
    const roomMemberIds = await getActiveRoomMemberIds(c.env, roomId);
    const roomMemberSet = new Set(roomMemberIds);
    const mentionedUserIds = Array.from(
      new Set(parsed.mentionedUserIds.filter((uid) => uid !== actor.userId && roomMemberSet.has(uid)))
    );

    // B1: Strictly verify replyToId belongs to this room before inserting
    let verifiedReplyToId: string | null = null;
    if (parsed.replyToId) {
      const { data: replyRow } = await adminDb
        .from('chat_messages')
        .select('id')
        .eq('id', parsed.replyToId)
        .eq('room_id', roomId)
        .maybeSingle();
      if (!replyRow) {
        return c.json({ error: 'Referenced reply message does not belong to this conversation' }, 400);
      }
      verifiedReplyToId = String(replyRow.id);
    }

    // Verify all uploaded attachments exist in R2 in parallel before committing message
    if (attachmentIds.length > 0) {
      if (!c.env.CHAT_MEDIA_BUCKET) {
        return c.json({ error: 'Chat storage unavailable' }, 503);
      }
      const { data: uploadedRows } = await adminDb
        .from('chat_attachments')
        .select('id, storage_key')
        .in('id', attachmentIds)
        .eq('room_id', roomId)
        .eq('uploader_id', actor.userId)
        .eq('status', 'uploaded');

      if (!uploadedRows || uploadedRows.length !== attachmentIds.length) {
        return c.json({ error: 'One or more attachments are invalid, unverified, or already used' }, 400);
      }
      const heads = await Promise.all(
        (uploadedRows as Array<{ id: string; storage_key: string }>).map((row) =>
          c.env.CHAT_MEDIA_BUCKET!.head(row.storage_key)
        )
      );
      if (heads.some((h) => !h)) {
        return c.json({ error: 'One or more files have not finished uploading yet' }, 400);
      }
    }

    // Merge legacy singular quoteShare + multi quoteShares (max 5 unique quoteId+mode pairs per message)
    const rawRequestedShares = [
      ...(parsed.quoteShares ?? []),
      ...(parsed.quoteShare ? [parsed.quoteShare] : []),
    ];
    const requestedShares: typeof rawRequestedShares = [];
    const seenShareKeys = new Set<string>();
    for (const item of rawRequestedShares) {
      const k = `${item.quoteId}:${item.mode}`;
      if (seenShareKeys.has(k)) continue;
      seenShareKeys.add(k);
      requestedShares.push(item);
      if (requestedShares.length >= 5) break;
    }

    const liveQuoteEntries: Array<{ quoteId: string; shareId: string | null; title: string }> = [];
    const extraPdfAttachmentIds: string[] = [];
    const extraPdfStorageKeys: string[] = [];
    const sharedQuoteTitles: string[] = [];

    if (requestedShares.length > 0) {
      const isAdmin = hasRoleAtLeast(actor.role, 'admin');
      const targetUserIds = roomMemberIds.filter((uid) => uid !== actor.userId);
      let cachedDir: Map<string, ChatDirectoryUser> | null = null;
      const getDir = async () => {
        if (!cachedDir) cachedDir = await loadDirectory(c.env, actor.userId);
        return cachedDir;
      };
      let activeCatalog: Awaited<ReturnType<typeof getActiveCatalog>> | null = null;
      let runningQuota24h: number | null = null;

      try {
        for (const qs of requestedShares) {
          const hydrated = await QuoteService.getQuoteHydrated(c.env, actor, qs.quoteId);
          if (!hydrated) {
            return c.json({ error: 'Quote not found or you do not have permission to share it' }, 404);
          }
          const quoteTitle =
            hydrated.quote.quoteName || hydrated.quote.customerName || `#${hydrated.quote.id.slice(0, 8)}`;
          sharedQuoteTitles.push(quoteTitle);

          const quoteSeries = Array.from(
            new Set(
              hydrated.options
                .map((o) => o.config.activeSeries)
                .filter((s): s is 'Capri' | 'Amalfi' => s === 'Capri' || s === 'Amalfi')
            )
          );

          if (qs.mode === 'pdf_snapshot') {
            if (!c.env.CHAT_MEDIA_BUCKET) {
              return c.json({ error: 'Chat storage unavailable for PDF snapshot' }, 503);
            }
            if (!hydrated.canEdit && !isAdmin) {
              return c.json(
                { error: 'Only the quote owner, assignee, or an Admin can attach a PDF snapshot of this quote.' },
                403
              );
            }
            if (!isAdmin && quoteSeries.length > 0 && targetUserIds.length > 0) {
              const dir = await getDir();
              const blockedRecipients = targetUserIds.filter((uid) => {
                const u = dir.get(uid);
                if (!u) return true;
                if (u.role === 'sysadmin') return false;
                return !quoteSeries.every((s) => u.allowedSeries.includes(s));
              });
              if (blockedRecipients.length > 0) {
                return c.json(
                  {
                    error:
                      'Sharing a quote PDF with teammates outside its product series requires an Admin or SysAdmin.',
                    code: 'CROSS_SERIES_PDF_REQUIRES_ADMIN',
                  },
                  403
                );
              }
            }
            if (c.env.PDF_RATE_LIMITER) {
              const ok = (await c.env.PDF_RATE_LIMITER.limit({ key: `pdf:u:${actor.userId}` })).success;
              if (!ok) {
                c.header('Retry-After', '30');
                return c.json({ error: 'Too many PDF requests. Please slow down.' }, 429);
              }
            }
            if (runningQuota24h === null) {
              runningQuota24h = await getUserDailyChatUploadBytes(c.env, actor.userId);
            }
            if (runningQuota24h >= MAX_DAILY_CHAT_UPLOAD_BYTES) {
              return c.json({ error: 'Daily chat upload quota (100 MB / 24h) reached.' }, 429);
            }

            if (hydrated.options.length > PDF_CHUNK_THRESHOLD) {
              return c.json(
                {
                  error: `Quote "${quoteTitle}" has ${hydrated.options.length} options (above the ${PDF_CHUNK_THRESHOLD}-option chat PDF snapshot limit). Share a Live Quote Card instead or download the PDF from Quote Preview.`,
                },
                400
              );
            }

            if (!activeCatalog) activeCatalog = await getActiveCatalog(c.env);
            let salesRepName: string | undefined;
            if (hydrated.quote.assignedTo) {
              try {
                const rep = await fetchUserProfile(c.env, hydrated.quote.assignedTo, { bypassCache: true });
                if (rep.fullName) salesRepName = rep.fullName;
              } catch {
                // ignore
              }
            }

            const origin = new URL(c.req.url).origin;
            const { pdfResponse } = await renderQuotePdfBytes(
              c.env,
              {
                quoteId: hydrated.quote.id,
                quoteName: hydrated.quote.quoteName || undefined,
                customerName: hydrated.quote.customerName || undefined,
                email: hydrated.quote.email || undefined,
                phone: hydrated.quote.phone || undefined,
                address: hydrated.quote.address || undefined,
                city: hydrated.quote.city || undefined,
                province: hydrated.quote.province || undefined,
                postalCode: hydrated.quote.postalCode || undefined,
                notes: hydrated.quote.notes || undefined,
                date: formatTorontoDate(),
                hstRate: activeCatalog.rates.hstRate,
                catalogVersion: hydrated.catalogVersion,
                options: hydrated.options,
                grandTotal: hydrated.liveTotal,
                includePricing: qs.includePricing,
                salesRepName,
              },
              c.get('requestId'),
              origin,
              getWaitUntil(c)
            );

            const pdfBytes = await pdfResponse.arrayBuffer();
            const pdfAttId = crypto.randomUUID();
            const safeName = sanitizeAttachmentFileName(
              `${qs.includePricing ? 'Quote' : 'TechSpecs'}_${quoteTitle}.pdf`
            );
            const storageKey = `chat/${roomId}/${pdfAttId}.pdf`;

            await c.env.CHAT_MEDIA_BUCKET.put(storageKey, pdfBytes, {
              httpMetadata: { contentType: 'application/pdf' },
              customMetadata: { attachmentId: pdfAttId, roomId, uploaderId: actor.userId, quoteId: qs.quoteId },
            });
            extraPdfStorageKeys.push(storageKey);

            const { error: pdfAttErr } = await adminDb.from('chat_attachments').insert({
              id: pdfAttId,
              room_id: roomId,
              uploader_id: actor.userId,
              storage_key: storageKey,
              file_name: safeName,
              mime_type: 'application/pdf',
              kind: 'pdf',
              size_bytes: pdfBytes.byteLength,
              status: 'uploaded',
            });
            if (pdfAttErr) throw pdfAttErr;
            runningQuota24h += pdfBytes.byteLength;
            extraPdfAttachmentIds.push(pdfAttId);
          } else {
            // mode === 'live_card'
            let thisShareId: string | null = null;
            if (qs.grantReadAccess) {
              const isOwnerOrAssignee =
                hydrated.quote.createdBy === actor.userId || hydrated.quote.assignedTo === actor.userId;

              if (!isAdmin && !isOwnerOrAssignee) {
                return c.json(
                  { error: 'Only the quote owner, assignee, or an Admin can grant read-only access.' },
                  403
                );
              }

              if (!isAdmin && quoteSeries.length > 0 && targetUserIds.length > 0) {
                const dir = await getDir();
                const blockedRecipients = targetUserIds.filter((uid) => {
                  const u = dir.get(uid);
                  if (!u) return true;
                  if (u.role === 'sysadmin') return false;
                  return !quoteSeries.every((s) => u.allowedSeries.includes(s));
                });
                if (blockedRecipients.length > 0) {
                  return c.json(
                    {
                      error:
                        'Cross-series live read access requires an Admin or SysAdmin. Ask an Admin to share live access.',
                      code: 'CROSS_SERIES_GRANT_REQUIRES_ADMIN',
                    },
                    403
                  );
                }
              }

              const actorFirst = extractFirstName(actor.fullName, actor.email, actor.role);
              if (access.room.type === 'dm') {
                const recipientId = targetUserIds[0];
                if (recipientId) {
                  // Skip creating a redundant ghost read-share when the DM recipient already has native quote access
                  const dir = await getDir();
                  const recipientInfo = dir.get(recipientId);
                  const recipientHasNative = recipientInfo
                    ? hasNativeQuoteAccess(
                        { id: recipientId, role: recipientInfo.role },
                        { createdBy: hydrated.quote.createdBy, assignedTo: hydrated.quote.assignedTo }
                      )
                    : false;

                  if (!recipientHasNative) {
                    const { data: createdShare, error: shareErr } = await adminDb
                      .from('quote_read_shares')
                      .insert({
                        quote_id: qs.quoteId,
                        scope_type: 'user',
                        grantee_user_id: recipientId,
                        room_id: roomId,
                        granted_by: actor.userId,
                        granted_by_name_snapshot: actorFirst,
                      })
                      .select('id')
                      .maybeSingle();

                    if (shareErr?.code === '23505') {
                      const { data: existingShare } = await adminDb
                        .from('quote_read_shares')
                        .select('id')
                        .eq('quote_id', qs.quoteId)
                        .eq('scope_type', 'user')
                        .eq('grantee_user_id', recipientId)
                        .is('revoked_at', null)
                        .maybeSingle();
                      thisShareId = existingShare?.id ? String(existingShare.id) : null;
                    } else if (shareErr) {
                      throw shareErr;
                    } else if (createdShare?.id) {
                      thisShareId = String(createdShare.id);
                    }
                  }
                }
              } else {
                const { data: createdShare, error: shareErr } = await adminDb
                  .from('quote_read_shares')
                  .insert({
                    quote_id: qs.quoteId,
                    scope_type: 'room',
                    room_id: roomId,
                    granted_by: actor.userId,
                    granted_by_name_snapshot: actorFirst,
                  })
                  .select('id')
                  .maybeSingle();

                if (shareErr?.code === '23505') {
                  const { data: existingShare } = await adminDb
                    .from('quote_read_shares')
                    .select('id')
                    .eq('quote_id', qs.quoteId)
                    .eq('scope_type', 'room')
                    .eq('room_id', roomId)
                    .is('revoked_at', null)
                    .maybeSingle();
                  thisShareId = existingShare?.id ? String(existingShare.id) : null;
                } else if (shareErr) {
                  throw shareErr;
                } else if (createdShare?.id) {
                  thisShareId = String(createdShare.id);
                }
              }

              if (thisShareId) {
                logJson('info', {
                  requestId: c.get('requestId'),
                  event: 'quote_read_share_granted',
                  quoteId: qs.quoteId,
                  shareId: thisShareId,
                  roomId,
                  actorUserId: actor.userId,
                });
              }
            }

            liveQuoteEntries.push({
              quoteId: qs.quoteId,
              shareId: thisShareId,
              title: quoteTitle,
            });
          }
        }
      } catch (shareLoopErr) {
        // Roll back any PDF snapshots already written to R2/DB during this loop
        await Promise.all(
          extraPdfStorageKeys.map((k) => c.env.CHAT_MEDIA_BUCKET?.delete(k).catch(() => {}))
        );
        if (extraPdfAttachmentIds.length > 0) {
          await adminDb.from('chat_attachments').update({ status: 'deleted' }).in('id', extraPdfAttachmentIds);
        }
        throw shareLoopErr;
      }
    }

    const linkedQuoteId = liveQuoteEntries[0]?.quoteId ?? null;
    const linkedShareId = liveQuoteEntries[0]?.shareId ?? null;
    const quoteSharesMeta = liveQuoteEntries.map((e) => ({ quoteId: e.quoteId, shareId: e.shareId }));
    const grantedLiveEntries = liveQuoteEntries.filter((e) => Boolean(e.shareId));
    const sharedQuoteSummary =
      sharedQuoteTitles.length > 1
        ? `${sharedQuoteTitles[0]} (+${sharedQuoteTitles.length - 1} more)`
        : sharedQuoteTitles[0] || null;

    const allAttachIds = [...attachmentIds, ...extraPdfAttachmentIds];
    const extractedLinks = extractSafeLinks(parsed.body);
    const senderFirstName = extractFirstName(actor.fullName, actor.email, actor.role);

    const { data: insertedMsg, error: msgErr } = await adminDb
      .from('chat_messages')
      .insert({
        room_id: roomId,
        sender_id: actor.userId,
        sender_name_snapshot: senderFirstName,
        sender_role_snapshot: actor.role,
        body: parsed.body,
        reply_to_id: verifiedReplyToId,
        quote_id: linkedQuoteId,
        quote_share_id: linkedShareId,
        quote_shares_meta: quoteSharesMeta,
        mentioned_user_ids: mentionedUserIds,
        extracted_links: extractedLinks,
        has_media: allAttachIds.length > 0,
      })
      .select('*')
      .single();

    if (msgErr || !insertedMsg) throw msgErr || new Error('Failed to store chat message');

    // B5: Atomic attachment claim preventing concurrent double-submit attachment steal
    if (allAttachIds.length > 0) {
      const { data: claimed, error: claimErr } = await adminDb
        .from('chat_attachments')
        .update({ message_id: insertedMsg.id, status: 'attached' })
        .in('id', allAttachIds)
        .eq('room_id', roomId)
        .eq('uploader_id', actor.userId)
        .eq('status', 'uploaded')
        .select('id');

      if (claimErr || !claimed || claimed.length !== allAttachIds.length) {
        await adminDb.from('chat_messages').delete().eq('id', insertedMsg.id);
        return c.json({ error: 'Attachments were already submitted. Please retry.' }, 409);
      }
    }

    const grantedShareIds = grantedLiveEntries
      .map((e) => e.shareId)
      .filter((s): s is string => Boolean(s));
    if (grantedShareIds.length > 0) {
      await adminDb
        .from('quote_read_shares')
        .update({ message_id: insertedMsg.id })
        .in('id', grantedShareIds)
        .is('message_id', null);
    }

    // N1: Monotonic cursor advance so concurrent tabs never regress last_read_seq
    await adminDb
      .from('chat_room_members')
      .update({ last_read_seq: insertedMsg.seq, last_read_at: insertedMsg.created_at })
      .eq('room_id', roomId)
      .eq('user_id', actor.userId)
      .lt('last_read_seq', Number(insertedMsg.seq || 0));

    // M1: Batched notifications (respect per-room mute for plain messages; mentions & quote shares always notify)
    const recipients = roomMemberIds.filter((uid) => uid !== actor.userId);
    const mentionedSet = new Set(mentionedUserIds);
    const mutedRecipientSet = new Set<string>();
    if (recipients.length > 0) {
      const { data: muteRows } = await adminDb
        .from('chat_room_members')
        .select('user_id, muted_until')
        .eq('room_id', roomId)
        .in('user_id', recipients)
        .is('left_at', null)
        .not('muted_until', 'is', null);
      const nowMs = Date.now();
      for (const r of (muteRows || []) as Array<{ user_id: string; muted_until: string | null }>) {
        if (r.muted_until && Date.parse(r.muted_until) > nowMs) {
          mutedRecipientSet.add(String(r.user_id));
        }
      }
    }

    const roomTitle =
      access.room.type === 'group' ? String(access.room.name || 'Group Chat') : senderFirstName;
    const snippet =
      parsed.body.trim().slice(0, 140) ||
      (sharedQuoteSummary ? `Shared quote: ${sharedQuoteSummary}` : 'Sent an attachment');

    const notificationBatch: PersonalNotificationInput[] = recipients
      .map((uid): PersonalNotificationInput | null => {
        if (mentionedSet.has(uid)) {
          return {
            recipientUserId: uid,
            actorUserId: actor.userId,
            actorName: senderFirstName,
            category: 'mention',
            title: `${senderFirstName} mentioned you in ${roomTitle}`,
            body: snippet,
            deepLink: `/chat/${roomId}?msg=${insertedMsg.id}`,
            entityType: 'chat_message',
            entityId: String(insertedMsg.id),
            countsTowardBadge: true,
          };
        }
        if (liveQuoteEntries.length > 0) {
          const primary = liveQuoteEntries[0];
          return {
            recipientUserId: uid,
            actorUserId: actor.userId,
            actorName: senderFirstName,
            category: 'quote_shared',
            title:
              liveQuoteEntries.length > 1
                ? `${senderFirstName} shared ${liveQuoteEntries.length} quotes with you`
                : `${senderFirstName} shared a quote with you`,
            body: sharedQuoteSummary || snippet,
            deepLink: `/chat/${roomId}?msg=${insertedMsg.id}`,
            entityType: 'quote',
            entityId: primary.quoteId,
            countsTowardBadge: true,
          };
        }
        if (mutedRecipientSet.has(uid)) {
          return null;
        }
        return {
          recipientUserId: uid,
          actorUserId: actor.userId,
          actorName: senderFirstName,
          category: 'dm',
          title:
            access.room.type === 'group'
              ? `${senderFirstName} in ${roomTitle}`
              : `Message from ${senderFirstName}`,
          body: snippet,
          deepLink: `/chat/${roomId}?msg=${insertedMsg.id}`,
          entityType: 'chat_room',
          entityId: roomId,
          coalesceKey: `chat_room:${roomId}`,
          countsTowardBadge: true,
          coalesceWindowSeconds: 600,
        };
      })
      .filter((item): item is PersonalNotificationInput => item !== null);

    const asyncWork = (async () => {
      await Promise.all([
        pushRealtimeEvent(
          c.env,
          { userIds: roomMemberIds },
          {
            type: 'chat_message',
            roomId,
            messageId: String(insertedMsg.id),
            seq: Number(insertedMsg.seq || 0),
          }
        ),
        emitPersonalNotificationsBatch(c.env, notificationBatch),
        ...grantedLiveEntries.map((entry) =>
          emitGlobalActivity(c.env, {
            audience: 'admin',
            category: 'quote_shared',
            actorUserId: actor.userId,
            actorName: senderFirstName,
            title: `${senderFirstName} granted read-only quote access`,
            body: `${entry.title} shared in ${access.room.type === 'group' ? `group "${roomTitle}"` : 'a direct message'}.`,
            deepLink: `/calculator?quoteId=${entry.quoteId}`,
            entityType: 'quote',
            entityId: entry.quoteId,
          })
        ),
      ]);
    })();

    const waitUntil = getWaitUntil(c);
    if (waitUntil) waitUntil(asyncWork);
    else await asyncWork;

    return c.json({ id: insertedMsg.id, seq: insertedMsg.seq, createdAt: insertedMsg.created_at }, 201);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid message payload', issues: err.issues }, 400);
    }
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'chat_send_error',
      roomId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to send message' }, 500);
  }
});

// PATCH /api/chat/messages/:id — edit own message (requires active room membership)
chatRoutes.patch('/messages/:id', async (c) => {
  const actor = c.get('actor')!;
  const id = c.req.param('id');
  if (!UUID_RE.test(id)) return c.json({ error: 'Invalid message ID' }, 400);

  try {
    const { body } = ChatEditMessageSchema.parse(await c.req.json());
    const adminDb = createAdminSupabase(c.env);
    const { data: msg } = await adminDb
      .from('chat_messages')
      .select('id, room_id, sender_id, deleted_at')
      .eq('id', id)
      .maybeSingle();

    if (!msg || msg.deleted_at) return c.json({ error: 'Message not found' }, 404);
    const access = await requireActiveRoomMembership(c.env, String(msg.room_id), actor.userId);
    if (!access) return c.json({ error: 'Conversation not found' }, 404);
    if (msg.sender_id !== actor.userId) {
      return c.json({ error: 'You can only edit your own messages' }, 403);
    }

    const editedAt = new Date().toISOString();
    const { error } = await adminDb
      .from('chat_messages')
      .update({
        body,
        extracted_links: extractSafeLinks(body),
        edited_at: editedAt,
      })
      .eq('id', id);
    if (error) throw error;

    const memberIds = await getActiveRoomMemberIds(c.env, String(msg.room_id));
    await pushRealtimeEvent(
      c.env,
      { userIds: memberIds },
      { type: 'chat_message_updated', roomId: String(msg.room_id), messageId: id }
    );

    return c.json({ success: true, editedAt });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid edit payload', issues: err.issues }, 400);
    }
    return c.json({ error: 'Failed to edit message' }, 500);
  }
});

// DELETE /api/chat/messages/:id — soft-delete own message (or admin/sysadmin within membership & role hierarchy)
chatRoutes.delete('/messages/:id', async (c) => {
  const actor = c.get('actor')!;
  const id = c.req.param('id');
  if (!UUID_RE.test(id)) return c.json({ error: 'Invalid message ID' }, 400);

  try {
    const adminDb = createAdminSupabase(c.env);
    const { data: msg } = await adminDb
      .from('chat_messages')
      .select('id, room_id, sender_id, sender_role_snapshot, deleted_at')
      .eq('id', id)
      .maybeSingle();

    if (!msg || msg.deleted_at) return c.json({ error: 'Message not found' }, 404);
    const access = await requireActiveRoomMembership(c.env, String(msg.room_id), actor.userId);
    if (!access) return c.json({ error: 'Conversation not found' }, 404);

    const isOwn = msg.sender_id === actor.userId;
    const senderRole = normalizeUserRole(msg.sender_role_snapshot);
    const canAdminModerate =
      hasRoleAtLeast(actor.role, 'admin') && (actor.role === 'sysadmin' || senderRole !== 'sysadmin');

    if (!isOwn && !canAdminModerate) {
      return c.json({ error: 'Not allowed to delete this message' }, 403);
    }

    const deletedAt = new Date().toISOString();
    const [{ error: msgDelErr }, { error: attDelErr }] = await Promise.all([
      adminDb
        .from('chat_messages')
        .update({ deleted_at: deletedAt, body: '', extracted_links: [] })
        .eq('id', id),
      adminDb.from('chat_attachments').update({ status: 'deleted' }).eq('message_id', id),
    ]);
    if (msgDelErr || attDelErr) throw msgDelErr || attDelErr;

    const memberIds = await getActiveRoomMemberIds(c.env, String(msg.room_id));
    await pushRealtimeEvent(
      c.env,
      { userIds: memberIds },
      { type: 'chat_message_updated', roomId: String(msg.room_id), messageId: id }
    );

    return c.json({ success: true, deletedAt });
  } catch (err) {
    logJson('error', { requestId: c.get('requestId'), event: 'chat_delete_error', messageId: id, message: (err as Error).message });
    return c.json({ error: 'Failed to delete message' }, 500);
  }
});

// POST /api/chat/rooms/:roomId/read — monotonic read cursor advance & bidirectional Inbox clear
chatRoutes.post('/rooms/:roomId/read', async (c) => {
  const actor = c.get('actor')!;
  const roomId = c.req.param('roomId');
  const access = await requireActiveRoomMembership(c.env, roomId, actor.userId);
  if (!access) return c.json({ error: 'Conversation not found' }, 404);

  const raw = await c.req.json().catch(() => ({}));
  const parsed = ChatMarkReadSchema.safeParse(raw);
  const currentReadSeq = Number(access.membership.last_read_seq || 0);
  const targetSeq = Math.max(
    currentReadSeq,
    parsed.success && parsed.data.lastReadSeq !== undefined
      ? Math.min(parsed.data.lastReadSeq, Number(access.room.last_seq || 0))
      : Number(access.room.last_seq || 0)
  );
  const nowIso = new Date().toISOString();

  const adminDb = createAdminSupabase(c.env);
  await Promise.all([
    targetSeq > currentReadSeq
      ? adminDb
          .from('chat_room_members')
          .update({ last_read_seq: targetSeq, last_read_at: nowIso })
          .eq('room_id', roomId)
          .eq('user_id', actor.userId)
          .lt('last_read_seq', targetSeq)
      : Promise.resolve(),
    adminDb
      .from('user_notifications')
      .update({ read_at: nowIso })
      .eq('recipient_user_id', actor.userId)
      .is('read_at', null)
      .like('deep_link', `/chat/${roomId}%`),
  ]);

  return c.json({ success: true, lastReadSeq: targetSeq });
});

// POST /api/chat/messages/:id/translate — single-flight 76-language translation (+ Whisper ASR even on captioned audio)
chatRoutes.post('/messages/:id/translate', async (c) => {
  const actor = c.get('actor')!;
  const id = c.req.param('id');
  if (!UUID_RE.test(id)) return c.json({ error: 'Invalid message ID' }, 400);

  try {
    const { targetLang } = ChatTranslateSchema.parse(await c.req.json());
    const adminDb = createAdminSupabase(c.env);
    const { data: msg } = await adminDb
      .from('chat_messages')
      .select('id, room_id, body, transcript_text, edited_at, deleted_at')
      .eq('id', id)
      .maybeSingle();

    if (!msg || msg.deleted_at) return c.json({ error: 'Message not found' }, 404);
    const access = await requireActiveRoomMembership(c.env, String(msg.room_id), actor.userId);
    if (!access) return c.json({ error: 'Access forbidden' }, 403);

    const textToTranslate = String(msg.body || '').trim();
    let transcriptText = typeof msg.transcript_text === 'string' ? msg.transcript_text.trim() : '';

    // M9: Run Whisper ASR whenever an audio attachment exists and has no transcript yet (even if captioned)
    if (!transcriptText) {
      const { data: audioAtt } = await adminDb
        .from('chat_attachments')
        .select('id, storage_key, size_bytes, transcript_text, detected_lang')
        .eq('message_id', id)
        .eq('kind', 'audio')
        .eq('status', 'attached')
        .limit(1)
        .maybeSingle();

      if (audioAtt) {
        if (typeof audioAtt.transcript_text === 'string' && audioAtt.transcript_text.trim()) {
          transcriptText = audioAtt.transcript_text.trim();
        } else {
          if (Number(audioAtt.size_bytes || 0) > MAX_CHAT_AUDIO_BYTES) {
            return c.json({ error: 'Audio exceeds 5 MB transcription limit' }, 400);
          }
          if (!c.env.CHAT_MEDIA_BUCKET) {
            return c.json({ error: 'Storage unavailable' }, 503);
          }
          const asr = await transcribeAudioSingleFlight(c.env, `chat-att:${audioAtt.id}`, async () => {
            const obj = await c.env.CHAT_MEDIA_BUCKET!.get(String(audioAtt.storage_key));
            if (!obj) throw new Error('Audio object not found');
            return obj.arrayBuffer();
          });
          transcriptText = asr.transcriptText;
          await Promise.all([
            adminDb
              .from('chat_attachments')
              .update({ transcript_text: asr.transcriptText, detected_lang: asr.detectedLang })
              .eq('id', audioAtt.id),
            adminDb.from('chat_messages').update({ transcript_text: asr.transcriptText }).eq('id', id),
          ]);
        }
      }
    }

    const combinedSource = [textToTranslate, transcriptText].filter(Boolean).join('\n\n').trim();
    if (!combinedSource) {
      return c.json({ error: 'This message has no translatable text or audio' }, 400);
    }

    const sourceVersion = `${msg.edited_at || 'v1'}:${combinedSource.length}`;
    const { data: cached } = await adminDb
      .from('chat_message_translations')
      .select('translated_text, source_lang')
      .eq('message_id', id)
      .eq('target_lang', targetLang)
      .eq('source_version', sourceVersion)
      .maybeSingle();

    if (cached?.translated_text) {
      return c.json({
        targetLang,
        sourceLang: cached.source_lang ?? null,
        translatedText: cached.translated_text,
        transcriptText: transcriptText || null,
        cacheHit: true,
      });
    }

    const translated = await translateMessageText(
      c.env,
      combinedSource,
      targetLang,
      `${id}:${targetLang}:${sourceVersion}`
    );
    await adminDb.from('chat_message_translations').upsert(
      {
        message_id: id,
        target_lang: targetLang,
        source_version: sourceVersion,
        source_lang: translated.sourceLang,
        translated_text: translated.translatedText,
      },
      { onConflict: 'message_id,target_lang,source_version' }
    );

    return c.json({
      targetLang,
      sourceLang: translated.sourceLang,
      translatedText: translated.translatedText,
      transcriptText: transcriptText || null,
      cacheHit: false,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Unsupported target language', issues: err.issues }, 400);
    }
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'chat_translate_error',
      messageId: id,
      message: (err as Error).message,
    });
    return c.json({ error: 'Translation failed. Please retry.' }, 500);
  }
});
