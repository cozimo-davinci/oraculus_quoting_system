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
  sanitizeAttachmentFileName,
  verifyAttachmentMagicBytes,
} from '../services/messaging/textUtils';
import {
  transcribeAudioSingleFlight,
  translateMessageText,
} from '../services/messaging/translationService';
import { QuoteService } from '../services/quoteService';
import { getActiveCatalog } from '../services/vaultService';
import { renderQuotePdfBytes } from '../services/pdfService';
import { emitGlobalActivity, emitPersonalNotification } from '../services/notificationService';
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
    adminDb.from('chat_rooms').select('*').eq('id', roomId).maybeSingle(),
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

/**
 * Hydrates interactive quote cards live per viewer against current permissions & revocations.
 * Never leaks customer PII, series, or pricing to unauthorized or revoked viewers.
 */
async function hydrateQuoteCardsForViewer(
  env: Env,
  actor: { userId: string; role: UserRole },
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

  // Active memberships for room-scoped shares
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
    const canEdit = isAdmin || createdBy === actor.userId || assignedTo === actor.userId;
    const activeShare = activeShareByQuote.get(ref.quoteId);
    const canView = canEdit || participantQuoteIds.has(ref.quoteId) || Boolean(activeShare);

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

    result.set(key, {
      quoteId: ref.quoteId,
      shareId: ref.shareId ?? (typeof activeShare?.id === 'string' ? activeShare.id : null),
      accessible: true,
      revoked: false,
      canEdit,
      grantedByName:
        typeof activeShare?.granted_by_name_snapshot === 'string'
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

// GET /api/chat/rooms — list all DM and group conversations for the current user
chatRoutes.get('/rooms', async (c) => {
  const actor = c.get('actor')!;
  const adminDb = createAdminSupabase(c.env);

  try {
    const [membershipsRes, directory] = await Promise.all([
      adminDb
        .from('chat_room_members')
        .select('room_id, member_role, last_read_at, last_read_seq, muted_until, joined_at')
        .eq('user_id', actor.userId)
        .is('left_at', null),
      loadDirectory(c.env, actor.userId),
    ]);

    if (membershipsRes.error) throw membershipsRes.error;
    const myMemberships = (membershipsRes.data || []) as Array<Record<string, unknown>>;
    if (myMemberships.length === 0) {
      return c.json({ rooms: [] });
    }

    const roomIds = myMemberships.map((m) => String(m.room_id));
    const [roomsRes, allMembersRes] = await Promise.all([
      adminDb
        .from('chat_rooms')
        .select('*')
        .in('id', roomIds)
        .is('archived_at', null),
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
    await Promise.all(
      myMemberships.map(async (m) => {
        const rid = String(m.room_id);
        const room = roomMap.get(rid);
        if (!room) return;
        const lastSeq = Number(room.last_seq || 0);
        const readSeq = Number(m.last_read_seq || 0);
        if (lastSeq <= readSeq) {
          unreadCounts.set(rid, 0);
          return;
        }
        const { count } = await adminDb
          .from('chat_messages')
          .select('id', { count: 'exact', head: true })
          .eq('room_id', rid)
          .gt('seq', readSeq)
          .neq('sender_id', actor.userId)
          .is('deleted_at', null);
        unreadCounts.set(rid, count ?? 0);
      })
    );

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
    await pushRealtimeEvent(
      c.env,
      { userIds: allMemberIds },
      { type: 'chat_room_updated', roomId: room.id }
    );

    const actorFirst = extractFirstName(actor.fullName, actor.email, actor.role);
    const waitUntil = getWaitUntil(c);
    const notifyWork = Promise.all(
      validMemberIds.map((uid) =>
        emitPersonalNotification(c.env, {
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
        })
      )
    );
    if (waitUntil) waitUntil(notifyWork);
    else await notifyWork;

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
      .select('id, quote_id, granted_by, granted_by_name_snapshot, created_at')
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
    activeShares: (sharesRes.data || []).map((s) => ({
      id: String(s.id),
      quoteId: String(s.quote_id),
      grantedBy: typeof s.granted_by === 'string' ? s.granted_by : null,
      grantedByName: String(s.granted_by_name_snapshot || 'Teammate'),
      createdAt: String(s.created_at),
    })),
  });
});

// PATCH /api/chat/rooms/:roomId — group rename, add/remove member, transfer ownership
chatRoutes.patch('/rooms/:roomId', async (c) => {
  const actor = c.get('actor')!;
  const roomId = c.req.param('roomId');
  const access = await requireActiveRoomMembership(c.env, roomId, actor.userId);
  if (!access) return c.json({ error: 'Conversation not found' }, 404);
  if (access.room.type !== 'group') {
    return c.json({ error: 'Direct messages cannot be modified like groups' }, 400);
  }

  const isOwnerOrAdmin =
    access.membership.member_role === 'owner' || hasRoleAtLeast(actor.role, 'admin');
  if (!isOwnerOrAdmin) {
    return c.json({ error: 'Only the group creator or an Admin can manage this group' }, 403);
  }

  try {
    const parsed = ChatUpdateGroupSchema.parse(await c.req.json());
    const adminDb = createAdminSupabase(c.env);
    const affectedUsers = new Set<string>(await getActiveRoomMemberIds(c.env, roomId));

    if (parsed.name) {
      await adminDb
        .from('chat_rooms')
        .update({ name: parsed.name.trim(), updated_at: new Date().toISOString() })
        .eq('id', roomId);
    }

    if (parsed.addMemberIds && parsed.addMemberIds.length > 0) {
      const dir = await loadDirectory(c.env, actor.userId);
      const validIds = parsed.addMemberIds.filter((uid) => dir.get(uid)?.isActive);
      if (validIds.length > 0) {
        const rows = validIds.map((uid) => ({
          room_id: roomId,
          user_id: uid,
          member_role: 'member',
          added_by: actor.userId,
          left_at: null,
        }));
        await adminDb
          .from('chat_room_members')
          .upsert(rows, { onConflict: 'room_id,user_id' });
        validIds.forEach((uid) => affectedUsers.add(uid));
      }
    }

    if (parsed.removeMemberId) {
      await adminDb
        .from('chat_room_members')
        .update({ left_at: new Date().toISOString(), member_role: 'member' })
        .eq('room_id', roomId)
        .eq('user_id', parsed.removeMemberId);
      affectedUsers.add(parsed.removeMemberId);
      await adminDb.rpc('promote_group_owner_if_needed', { p_room_id: roomId });
    }

    if (parsed.transferOwnerId) {
      const { data: targetMem } = await adminDb
        .from('chat_room_members')
        .select('user_id')
        .eq('room_id', roomId)
        .eq('user_id', parsed.transferOwnerId)
        .is('left_at', null)
        .maybeSingle();
      if (!targetMem) {
        return c.json({ error: 'Selected user is not an active member of this group' }, 400);
      }
      await adminDb
        .from('chat_room_members')
        .update({ member_role: 'member' })
        .eq('room_id', roomId)
        .eq('member_role', 'owner');
      await adminDb
        .from('chat_room_members')
        .update({ member_role: 'owner' })
        .eq('room_id', roomId)
        .eq('user_id', parsed.transferOwnerId);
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
    return c.json({ error: 'Failed to update group' }, 500);
  }
});

// POST /api/chat/rooms/:roomId/leave — leave group with deterministic ownership succession
chatRoutes.post('/rooms/:roomId/leave', async (c) => {
  const actor = c.get('actor')!;
  const roomId = c.req.param('roomId');
  const access = await requireActiveRoomMembership(c.env, roomId, actor.userId);
  if (!access) return c.json({ error: 'Conversation not found' }, 404);
  if (access.room.type !== 'group') {
    return c.json({ error: 'You cannot leave a 1-on-1 direct message' }, 400);
  }

  const adminDb = createAdminSupabase(c.env);
  const memberIds = await getActiveRoomMemberIds(c.env, roomId);
  await adminDb
    .from('chat_room_members')
    .update({ left_at: new Date().toISOString(), member_role: 'member' })
    .eq('room_id', roomId)
    .eq('user_id', actor.userId);

  await adminDb.rpc('promote_group_owner_if_needed', { p_room_id: roomId });
  await pushRealtimeEvent(c.env, { userIds: memberIds }, { type: 'chat_room_updated', roomId });
  return c.json({ success: true });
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
    await adminDb
      .from('chat_room_members')
      .update({ muted_until: mutedUntil })
      .eq('room_id', roomId)
      .eq('user_id', actor.userId);
    return c.json({ success: true, mutedUntil });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid mute payload', issues: err.issues }, 400);
    }
    return c.json({ error: 'Failed to update mute state' }, 500);
  }
});

// GET /api/chat/rooms/:roomId/messages — paginated messages + ?afterSeq= delta + ?q= FTS + live quote card hydration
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
    let query = adminDb
      .from('chat_messages')
      .select('*')
      .eq('room_id', roomId);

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
      .filter((m) => typeof m.quote_id === 'string' && !m.deleted_at)
      .map((m) => ({
        quoteId: String(m.quote_id),
        shareId: typeof m.quote_share_id === 'string' ? m.quote_share_id : null,
      }));

    const [attRes, replyRes, directory, quoteCards] = await Promise.all([
      msgIds.length > 0
        ? adminDb
            .from('chat_attachments')
            .select('*')
            .in('message_id', msgIds)
            .eq('status', 'attached')
            .order('created_at', { ascending: true })
        : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
      replyIds.length > 0
        ? adminDb
            .from('chat_messages')
            .select('id, sender_id, sender_name_snapshot, body, deleted_at, has_media, quote_id')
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
      const senderFirstName = isDeactivated && !baseName.includes('(Deactivated)') ? `${baseName} (Deactivated)` : baseName;

      const replyRaw = typeof m.reply_to_id === 'string' ? replyMap.get(m.reply_to_id) : null;
      const deleted = Boolean(m.deleted_at);
      const qId = typeof m.quote_id === 'string' ? m.quote_id : null;
      const qShareId = typeof m.quote_share_id === 'string' ? m.quote_share_id : null;
      const quoteCard = !deleted && qId ? quoteCards.get(`${qId}:${qShareId || ''}`) ?? null : null;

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
      .select('id, quote_id, quote_share_id, created_at, sender_name_snapshot')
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
  const quoteCardsMap = await hydrateQuoteCardsForViewer(
    c.env,
    actor,
    quoteMsgs.map((m) => ({
      quoteId: String(m.quote_id),
      shareId: typeof m.quote_share_id === 'string' ? m.quote_share_id : null,
    }))
  );
  const quotes = quoteMsgs
    .map((m) => {
      const card = quoteCardsMap.get(`${String(m.quote_id)}:${typeof m.quote_share_id === 'string' ? m.quote_share_id : ''}`);
      if (!card) return null;
      return {
        messageId: String(m.id),
        senderFirstName: String(m.sender_name_snapshot || 'Teammate'),
        createdAt: String(m.created_at),
        card,
      };
    })
    .filter(Boolean);

  return c.json({ media, files, links, quotes });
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
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const [{ count: pendingCount }, { data: recentRows }] = await Promise.all([
      adminDb
        .from('chat_attachments')
        .select('id', { count: 'exact', head: true })
        .eq('uploader_id', actor.userId)
        .eq('status', 'pending'),
      adminDb
        .from('chat_attachments')
        .select('size_bytes')
        .eq('uploader_id', actor.userId)
        .gte('created_at', since24h)
        .neq('status', 'deleted'),
    ]);

    if ((pendingCount ?? 0) >= MAX_PENDING_CHAT_UPLOADS) {
      return c.json({ error: 'Too many pending uploads. Send or cancel existing files first.' }, 429);
    }

    const used24h = ((recentRows || []) as Array<{ size_bytes: number }>).reduce(
      (sum, r) => sum + Number(r.size_bytes || 0),
      0
    );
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

// PUT /api/chat/attachments/:id/upload — streams bytes directly to R2 with exact size & magic-byte validation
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
    return c.json({ error: 'Pending attachment not found' }, 404);
  }

  const rule = CHAT_MIME_ALLOWLIST[String(att.mime_type)];
  if (!rule) return c.json({ error: 'Unsupported MIME type' }, 400);

  const contentLength = Number(c.req.header('content-length') || 0);
  if (contentLength > rule.maxBytes) {
    return c.json({ error: 'Uploaded file exceeds allowed size limit' }, 413);
  }
  if (!c.req.raw.body) {
    return c.json({ error: 'Empty upload stream' }, 400);
  }

  const storageKey = String(att.storage_key);
  try {
    const putObj = await c.env.CHAT_MEDIA_BUCKET.put(storageKey, c.req.raw.body, {
      httpMetadata: {
        contentType: String(att.mime_type),
      },
      customMetadata: {
        attachmentId: id,
        roomId: String(att.room_id),
        uploaderId: actor.userId,
      },
    });

    if (!putObj || putObj.size <= 0 || putObj.size > rule.maxBytes) {
      await c.env.CHAT_MEDIA_BUCKET.delete(storageKey);
      return c.json({ error: 'Uploaded file failed size verification' }, 413);
    }

    // Verify leading 32 magic bytes directly from R2 (zero full-file Worker RAM buffering)
    const headChunk = await c.env.CHAT_MEDIA_BUCKET.get(storageKey, {
      range: { offset: 0, length: 32 },
    });
    const headBuf = headChunk ? new Uint8Array(await headChunk.arrayBuffer()) : new Uint8Array();
    if (!verifyAttachmentMagicBytes(String(att.mime_type), headBuf)) {
      await c.env.CHAT_MEDIA_BUCKET.delete(storageKey);
      await adminDb.from('chat_attachments').update({ status: 'deleted' }).eq('id', id);
      logJson('warn', {
        requestId: c.get('requestId'),
        event: 'chat_upload_magic_bytes_rejected',
        actorUserId: actor.userId,
        mimeType: att.mime_type,
      });
      return c.json({ error: 'File content does not match declared file type' }, 400);
    }

    // Persist authoritative byte size from R2
    await adminDb.from('chat_attachments').update({ size_bytes: putObj.size }).eq('id', id);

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
    await c.env.CHAT_MEDIA_BUCKET.delete(storageKey).catch(() => {});
    logJson('error', {
      requestId: c.get('requestId'),
      event: 'chat_upload_error',
      attachmentId: id,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to upload file' }, 500);
  }
});

// GET /api/chat/attachments/:id/content — authorized R2 streaming with HTTP 206 Range + XSS headers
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
    .neq('status', 'deleted')
    .maybeSingle();

  if (!att) return c.json({ error: 'Attachment not found' }, 404);

  const access = await requireActiveRoomMembership(c.env, String(att.room_id), actor.userId);
  if (!access) return c.json({ error: 'Access forbidden' }, 403);

  const rangeHeader = c.req.header('Range');
  const storageKey = String(att.storage_key);
  const r2Obj = rangeHeader
    ? await c.env.CHAT_MEDIA_BUCKET.get(storageKey, { range: c.req.raw.headers })
    : await c.env.CHAT_MEDIA_BUCKET.get(storageKey);

  if (!r2Obj) {
    return c.json({ error: 'File object not found' }, 404);
  }

  const downloadForced = c.req.query('download') === '1' || att.kind === 'file';
  const safeFileName = sanitizeAttachmentFileName(String(att.file_name || 'attachment')).replace(/"/g, '');
  const headers = new Headers();
  headers.set('Content-Type', String(att.mime_type || 'application/octet-stream'));
  headers.set('Accept-Ranges', 'bytes');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
  headers.set('Cache-Control', 'private, max-age=300');
  headers.set(
    'Content-Disposition',
    `${downloadForced ? 'attachment' : 'inline'}; filename="${safeFileName}"`
  );

  if (rangeHeader && r2Obj.range && 'offset' in r2Obj.range) {
    const start = r2Obj.range.offset ?? 0;
    const len = r2Obj.range.length ?? r2Obj.size - start;
    const end = Math.max(start, start + len - 1);
    headers.set('Content-Range', `bytes ${start}-${end}/${r2Obj.size}`);
    headers.set('Content-Length', String(len));
    return new Response(r2Obj.body, { status: 206, headers });
  }

  headers.set('Content-Length', String(r2Obj.size));
  return new Response(r2Obj.body, { status: 200, headers });
});

// POST /api/chat/rooms/:roomId/messages — send message with attachments, @mentions, and quote share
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

    // Verify all pending attachments exist in R2 before committing message
    if (attachmentIds.length > 0) {
      if (!c.env.CHAT_MEDIA_BUCKET) {
        return c.json({ error: 'Chat storage unavailable' }, 503);
      }
      const { data: pendingRows } = await adminDb
        .from('chat_attachments')
        .select('id, storage_key')
        .in('id', attachmentIds)
        .eq('room_id', roomId)
        .eq('uploader_id', actor.userId)
        .eq('status', 'pending');

      if (!pendingRows || pendingRows.length !== attachmentIds.length) {
        return c.json({ error: 'One or more attachments are invalid or already used' }, 400);
      }
      for (const row of pendingRows as Array<{ id: string; storage_key: string }>) {
        const head = await c.env.CHAT_MEDIA_BUCKET.head(row.storage_key);
        if (!head) {
          return c.json({ error: 'One or more files have not finished uploading yet' }, 400);
        }
      }
    }

    let linkedQuoteId: string | null = null;
    let linkedShareId: string | null = null;
    const extraPdfAttachmentIds: string[] = [];
    let sharedQuoteTitle: string | null = null;

    if (parsed.quoteShare) {
      const qs = parsed.quoteShare;
      const hydrated = await QuoteService.getQuoteHydrated(c.env, actor, qs.quoteId);
      if (!hydrated) {
        return c.json({ error: 'Quote not found or you do not have permission to share it' }, 404);
      }
      sharedQuoteTitle = hydrated.quote.quoteName || hydrated.quote.customerName || `#${hydrated.quote.id.slice(0, 8)}`;

      if (qs.mode === 'pdf_snapshot') {
        if (!c.env.CHAT_MEDIA_BUCKET) {
          return c.json({ error: 'Chat storage unavailable for PDF snapshot' }, 503);
        }
        if (hydrated.options.length > PDF_CHUNK_THRESHOLD) {
          return c.json(
            {
              error: `This quote has ${hydrated.options.length} options (above the ${PDF_CHUNK_THRESHOLD}-option chat PDF snapshot limit). Share a Live Quote Card instead or download the PDF from Quote Preview.`,
            },
            400
          );
        }

        const activeCatalog = await getActiveCatalog(c.env);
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
          `${qs.includePricing ? 'Quote' : 'TechSpecs'}_${sharedQuoteTitle}.pdf`
        );
        const storageKey = `chat/${roomId}/${pdfAttId}.pdf`;

        await c.env.CHAT_MEDIA_BUCKET.put(storageKey, pdfBytes, {
          httpMetadata: { contentType: 'application/pdf' },
          customMetadata: { attachmentId: pdfAttId, roomId, uploaderId: actor.userId, quoteId: qs.quoteId },
        });

        await adminDb.from('chat_attachments').insert({
          id: pdfAttId,
          room_id: roomId,
          uploader_id: actor.userId,
          storage_key: storageKey,
          file_name: safeName,
          mime_type: 'application/pdf',
          kind: 'pdf',
          size_bytes: pdfBytes.byteLength,
          status: 'pending',
        });
        extraPdfAttachmentIds.push(pdfAttId);
      } else {
        // mode === 'live_card'
        linkedQuoteId = qs.quoteId;
        if (qs.grantReadAccess) {
          const isAdmin = hasRoleAtLeast(actor.role, 'admin');
          const isOwnerOrAssignee =
            hydrated.quote.createdBy === actor.userId || hydrated.quote.assignedTo === actor.userId;

          if (!isAdmin && !isOwnerOrAssignee) {
            return c.json(
              { error: 'Only the quote owner, assignee, or an Admin can grant read-only access.' },
              403
            );
          }

          // Least-privilege cross-series guard: regular user owners can only grant live access within matching allowed_series
          const quoteSeries = Array.from(
            new Set(
              hydrated.options
                .map((o) => o.config.activeSeries)
                .filter((s): s is 'Capri' | 'Amalfi' => s === 'Capri' || s === 'Amalfi')
            )
          );

          const targetUserIds = roomMemberIds.filter((uid) => uid !== actor.userId);
          if (!isAdmin && quoteSeries.length > 0 && targetUserIds.length > 0) {
            const dir = await loadDirectory(c.env, actor.userId);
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
                    'Cross-series live read access requires an Admin or SysAdmin. Attach a Static PDF Copy instead, or ask an Admin to share live access.',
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
              const { data: existingShare } = await adminDb
                .from('quote_read_shares')
                .select('id')
                .eq('quote_id', qs.quoteId)
                .eq('scope_type', 'user')
                .eq('grantee_user_id', recipientId)
                .is('revoked_at', null)
                .maybeSingle();

              if (existingShare?.id) {
                linkedShareId = String(existingShare.id);
              } else {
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
                  .single();
                if (shareErr) throw shareErr;
                linkedShareId = String(createdShare.id);
              }
            }
          } else {
            // Group room share binds to live group membership
            const { data: existingShare } = await adminDb
              .from('quote_read_shares')
              .select('id')
              .eq('quote_id', qs.quoteId)
              .eq('scope_type', 'room')
              .eq('room_id', roomId)
              .is('revoked_at', null)
              .maybeSingle();

            if (existingShare?.id) {
              linkedShareId = String(existingShare.id);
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
                .single();
              if (shareErr) throw shareErr;
              linkedShareId = String(createdShare.id);
            }
          }

          logJson('info', {
            requestId: c.get('requestId'),
            event: 'quote_read_share_granted',
            quoteId: qs.quoteId,
            shareId: linkedShareId,
            roomId,
            actorUserId: actor.userId,
          });
        }
      }
    }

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
        reply_to_id: parsed.replyToId ?? null,
        quote_id: linkedQuoteId,
        quote_share_id: linkedShareId,
        mentioned_user_ids: mentionedUserIds,
        extracted_links: extractedLinks,
        has_media: allAttachIds.length > 0,
      })
      .select('*')
      .single();

    if (msgErr || !insertedMsg) throw msgErr || new Error('Failed to store chat message');

    if (allAttachIds.length > 0) {
      await adminDb
        .from('chat_attachments')
        .update({ message_id: insertedMsg.id, status: 'attached' })
        .in('id', allAttachIds);
    }

    if (linkedShareId) {
      await adminDb
        .from('quote_read_shares')
        .update({ message_id: insertedMsg.id })
        .eq('id', linkedShareId)
        .is('message_id', null);
    }

    // Advance sender's own read cursor so sender never sees their own message as unread
    await adminDb
      .from('chat_room_members')
      .update({ last_read_seq: insertedMsg.seq, last_read_at: insertedMsg.created_at })
      .eq('room_id', roomId)
      .eq('user_id', actor.userId);

    // Push realtime event & emit Personal notifications + Global activity (non-blocking)
    const recipients = roomMemberIds.filter((uid) => uid !== actor.userId);
    const mentionedSet = new Set(mentionedUserIds);
    const roomTitle =
      access.room.type === 'group'
        ? String(access.room.name || 'Group Chat')
        : senderFirstName;
    const snippet =
      parsed.body.trim().slice(0, 140) ||
      (linkedQuoteId ? `Shared quote: ${sharedQuoteTitle || 'Quote'}` : 'Sent an attachment');

    const asyncWork = (async () => {
      await pushRealtimeEvent(
        c.env,
        { userIds: roomMemberIds },
        {
          type: 'chat_message',
          roomId,
          messageId: String(insertedMsg.id),
          seq: Number(insertedMsg.seq || 0),
        }
      );

      for (const uid of recipients) {
        if (mentionedSet.has(uid)) {
          await emitPersonalNotification(c.env, {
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
          });
        } else if (linkedShareId && linkedQuoteId) {
          await emitPersonalNotification(c.env, {
            recipientUserId: uid,
            actorUserId: actor.userId,
            actorName: senderFirstName,
            category: 'quote_shared',
            title: `${senderFirstName} shared a quote with you`,
            body: sharedQuoteTitle || snippet,
            deepLink: `/chat/${roomId}?msg=${insertedMsg.id}`,
            entityType: 'quote',
            entityId: linkedQuoteId,
            countsTowardBadge: true,
          });
        } else {
          // Regular DM/group message: stored for Personal Inbox feed & 30-min offline email digest,
          // countsTowardBadge: false to avoid double-counting with the Team Chat sidebar unread badge
          await emitPersonalNotification(c.env, {
            recipientUserId: uid,
            actorUserId: actor.userId,
            actorName: senderFirstName,
            category: 'dm',
            title: access.room.type === 'group' ? `${senderFirstName} in ${roomTitle}` : `Message from ${senderFirstName}`,
            body: snippet,
            deepLink: `/chat/${roomId}?msg=${insertedMsg.id}`,
            entityType: 'chat_room',
            entityId: roomId,
            coalesceKey: `chat_room:${roomId}`,
            countsTowardBadge: false,
            coalesceWindowSeconds: 600,
          });
        }
      }

      if (linkedShareId && linkedQuoteId) {
        await emitGlobalActivity(c.env, {
          audience: 'admin',
          category: 'quote_shared',
          actorUserId: actor.userId,
          actorName: senderFirstName,
          title: `${senderFirstName} granted read-only quote access`,
          body: `${sharedQuoteTitle || 'Quote'} shared in ${access.room.type === 'group' ? `group "${roomTitle}"` : 'a direct message'}.`,
          deepLink: `/calculator?quoteId=${linkedQuoteId}`,
          entityType: 'quote',
          entityId: linkedQuoteId,
        });
      }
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
    return c.json({ error: (err as Error).message || 'Failed to send message' }, 500);
  }
});

// PATCH /api/chat/messages/:id — edit own message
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
    if (msg.sender_id !== actor.userId) {
      return c.json({ error: 'You can only edit your own messages' }, 403);
    }

    const editedAt = new Date().toISOString();
    await adminDb
      .from('chat_messages')
      .update({
        body,
        extracted_links: extractSafeLinks(body),
        edited_at: editedAt,
      })
      .eq('id', id);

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

// DELETE /api/chat/messages/:id — soft-delete own message (or admin/sysadmin) & mark attachments deleted
chatRoutes.delete('/messages/:id', async (c) => {
  const actor = c.get('actor')!;
  const id = c.req.param('id');
  if (!UUID_RE.test(id)) return c.json({ error: 'Invalid message ID' }, 400);

  const adminDb = createAdminSupabase(c.env);
  const { data: msg } = await adminDb
    .from('chat_messages')
    .select('id, room_id, sender_id, deleted_at')
    .eq('id', id)
    .maybeSingle();

  if (!msg || msg.deleted_at) return c.json({ error: 'Message not found' }, 404);
  if (msg.sender_id !== actor.userId && !hasRoleAtLeast(actor.role, 'admin')) {
    return c.json({ error: 'Not allowed to delete this message' }, 403);
  }

  const deletedAt = new Date().toISOString();
  await Promise.all([
    adminDb
      .from('chat_messages')
      .update({ deleted_at: deletedAt, body: '', extracted_links: [] })
      .eq('id', id),
    adminDb.from('chat_attachments').update({ status: 'deleted' }).eq('message_id', id),
  ]);

  const memberIds = await getActiveRoomMemberIds(c.env, String(msg.room_id));
  await pushRealtimeEvent(
    c.env,
    { userIds: memberIds },
    { type: 'chat_message_updated', roomId: String(msg.room_id), messageId: id }
  );

  return c.json({ success: true, deletedAt });
});

// POST /api/chat/rooms/:roomId/read — advance member read cursor & bidirectionally clear room notifications
chatRoutes.post('/rooms/:roomId/read', async (c) => {
  const actor = c.get('actor')!;
  const roomId = c.req.param('roomId');
  const access = await requireActiveRoomMembership(c.env, roomId, actor.userId);
  if (!access) return c.json({ error: 'Conversation not found' }, 404);

  const raw = await c.req.json().catch(() => ({}));
  const parsed = ChatMarkReadSchema.safeParse(raw);
  const targetSeq = Math.max(
    Number(access.membership.last_read_seq || 0),
    parsed.success && parsed.data.lastReadSeq !== undefined
      ? Math.min(parsed.data.lastReadSeq, Number(access.room.last_seq || 0))
      : Number(access.room.last_seq || 0)
  );
  const nowIso = new Date().toISOString();

  const adminDb = createAdminSupabase(c.env);
  await Promise.all([
    adminDb
      .from('chat_room_members')
      .update({ last_read_seq: targetSeq, last_read_at: nowIso })
      .eq('room_id', roomId)
      .eq('user_id', actor.userId),
    adminDb
      .from('user_notifications')
      .update({ read_at: nowIso })
      .eq('recipient_user_id', actor.userId)
      .is('read_at', null)
      .like('deep_link', `/chat/${roomId}%`),
  ]);

  return c.json({ success: true, lastReadSeq: targetSeq });
});

// POST /api/chat/messages/:id/translate — on-demand 76-language translation (+ Whisper ASR for audio <= 5 MB)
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

    let textToTranslate = String(msg.body || '').trim();
    let transcriptText = typeof msg.transcript_text === 'string' ? msg.transcript_text.trim() : '';

    // If audio message has no transcript yet, run single-flight Whisper ASR from R2 (<= 5 MB cap)
    if (!textToTranslate && !transcriptText) {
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

    const translated = await translateMessageText(c.env, combinedSource, targetLang);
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
    return c.json({ error: (err as Error).message || 'Translation failed' }, 500);
  }
});
