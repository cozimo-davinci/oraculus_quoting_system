import {
  hasRoleAtLeast,
  normalizeUserRole,
  type ActiveDoorSeries,
  type ActorContext,
  type UserRole,
} from '@sliding-doors/shared';
import { createAdminSupabase } from '../../auth/session';
import { getEffectiveAllowedSeries } from '../../auth/access';
import type { Env } from '../../env';

export interface QuoteOwnershipRef {
  createdBy?: string | null;
  created_by?: string | null;
  assignedTo?: string | null;
  assigned_to?: string | null;
  userId?: string | null;
  user_id?: string | null;
}

function resolveQuoteActors(quote: QuoteOwnershipRef): { createdBy: string; assignedTo: string } {
  const fallback = String(quote.userId ?? quote.user_id ?? '');
  return {
    createdBy: String(quote.createdBy ?? quote.created_by ?? fallback),
    assignedTo: String(quote.assignedTo ?? quote.assigned_to ?? fallback),
  };
}

/**
 * Checks whether an actor's `allowedSeries` covers every active door series present in a quote.
 * SysAdmin always passes; non-sysadmin roles (including Admin) are constrained by `allowedSeries`.
 */
export function hasQuoteSeriesAccess(
  actor: Pick<ActorContext, 'role' | 'allowedSeries'>,
  quoteSeries: readonly string[]
): boolean {
  if (actor.role === 'sysadmin') return true;
  const required = quoteSeries.filter(
    (s): s is ActiveDoorSeries => s === 'Capri' || s === 'Amalfi'
  );
  if (required.length === 0) return true;
  const allowed = new Set<string>(getEffectiveAllowedSeries(actor));
  return required.every((s) => allowed.has(s));
}

/**
 * Returns true if the user has native quote access via role (Admin/SysAdmin) or quote ownership/assignment.
 * Used both for edit eligibility and to avoid creating redundant DM `quote_read_shares` rows.
 */
export function hasNativeQuoteAccess(
  user: { id: string; role: UserRole },
  quote: QuoteOwnershipRef
): boolean {
  if (hasRoleAtLeast(user.role, 'admin')) return true;
  const { createdBy, assignedTo } = resolveQuoteActors(quote);
  return Boolean(user.id && (user.id === createdBy || user.id === assignedTo));
}

/**
 * Computes effective edit eligibility: requires native quote access AND series permission.
 * A series-restricted Admin opens out-of-series quotes in read-only mode instead of failing on Save.
 */
export function canEditQuoteWithSeries(
  actor: Pick<ActorContext, 'userId' | 'role' | 'allowedSeries'>,
  quote: QuoteOwnershipRef,
  quoteSeries: readonly string[]
): boolean {
  const native = hasNativeQuoteAccess({ id: actor.userId, role: actor.role }, quote);
  if (!native) return false;
  return hasQuoteSeriesAccess(actor, quoteSeries);
}

export interface RevokeQuoteShareDecision {
  allowed: boolean;
  code?: 'FORBIDDEN' | 'SELF_REVOKE_FORBIDDEN' | 'SYSADMIN_GRANT_PROTECTED';
  reason?: string;
}

/**
 * Authoritative policy check for revoking a `quote_read_shares` row:
 *  - Caller must be the quote's creator, current assignee, Admin, or SysAdmin.
 *  - Nobody can self-revoke a direct user share targeting themselves.
 *  - Non-SysAdmin callers cannot revoke a share granted by a SysAdmin.
 */
export function canRevokeQuoteShare(input: {
  actorId: string;
  actorRole: UserRole;
  quote: QuoteOwnershipRef;
  share: {
    scopeType: 'user' | 'room';
    granteeUserId?: string | null;
    grantorRole?: UserRole | null;
  };
}): RevokeQuoteShareDecision {
  const { actorId, actorRole, quote, share } = input;
  const canManage = hasNativeQuoteAccess({ id: actorId, role: actorRole }, quote);
  if (!canManage) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      reason: 'Only the quote owner, assignee, or an Admin can revoke shared access.',
    };
  }

  if (share.scopeType === 'user' && share.granteeUserId && share.granteeUserId === actorId) {
    return {
      allowed: false,
      code: 'SELF_REVOKE_FORBIDDEN',
      reason: 'You cannot revoke your own shared access.',
    };
  }

  if (share.grantorRole === 'sysadmin' && actorRole !== 'sysadmin') {
    return {
      allowed: false,
      code: 'SYSADMIN_GRANT_PROTECTED',
      reason: 'Only a SysAdmin can revoke shared access granted by a SysAdmin.',
    };
  }

  return { allowed: true };
}

/**
 * Filters a list of candidate user IDs down to ONLY those users who truly no longer have ANY
 * access to `quoteId` (neither native admin/owner/assignee access, nor `quote_participants`,
 * nor another active direct/room `quote_read_shares` grant).
 *
 * Prevents `quote_access_revoked` WebSocket events from falsely evicting active editors or
 * multi-share viewers and discarding unsaved Calculator work.
 */
export async function filterUsersLosingQuoteAccess(
  env: Env,
  quoteId: string,
  candidateUserIds: readonly string[]
): Promise<string[]> {
  const uniqueCandidates = Array.from(new Set(candidateUserIds.filter(Boolean)));
  if (uniqueCandidates.length === 0) return [];

  const adminDb = createAdminSupabase(env);
  const [quoteRes, profilesRes, participantsRes, activeSharesRes] = await Promise.all([
    adminDb
      .from('quotes')
      .select('id, created_by, assigned_to, user_id')
      .eq('id', quoteId)
      .maybeSingle(),
    adminDb
      .from('profiles')
      .select('id, role, disabled_at')
      .in('id', uniqueCandidates),
    adminDb
      .from('quote_participants')
      .select('user_id')
      .eq('quote_id', quoteId)
      .in('user_id', uniqueCandidates),
    adminDb
      .from('quote_read_shares')
      .select('scope_type, grantee_user_id, room_id')
      .eq('quote_id', quoteId)
      .is('revoked_at', null),
  ]);

  const quote = quoteRes.data as QuoteOwnershipRef | null;
  if (!quote) {
    // Quote no longer exists — everyone lost access
    return uniqueCandidates;
  }

  const roleMap = new Map<string, UserRole>();
  const disabledSet = new Set<string>();
  for (const p of (profilesRes.data || []) as Array<{ id: string; role?: unknown; disabled_at?: string | null }>) {
    roleMap.set(String(p.id), normalizeUserRole(p.role));
    if (p.disabled_at) disabledSet.add(String(p.id));
  }

  const participantSet = new Set(
    ((participantsRes.data || []) as Array<{ user_id: string }>).map((r) => String(r.user_id))
  );

  const activeShares = (activeSharesRes.data || []) as Array<{
    scope_type?: string;
    grantee_user_id?: string | null;
    room_id?: string | null;
  }>;

  const directShareUsers = new Set<string>();
  const remainingRoomIds: string[] = [];
  for (const s of activeShares) {
    if (s.scope_type === 'user' && typeof s.grantee_user_id === 'string') {
      directShareUsers.add(s.grantee_user_id);
    } else if (s.scope_type === 'room' && typeof s.room_id === 'string') {
      remainingRoomIds.push(s.room_id);
    }
  }

  const usersWithRoomShare = new Set<string>();
  if (remainingRoomIds.length > 0) {
    const { data: roomMems } = await adminDb
      .from('chat_room_members')
      .select('user_id')
      .in('room_id', Array.from(new Set(remainingRoomIds)))
      .in('user_id', uniqueCandidates)
      .is('left_at', null);
    for (const m of (roomMems || []) as Array<{ user_id: string }>) {
      usersWithRoomShare.add(String(m.user_id));
    }
  }

  return uniqueCandidates.filter((uid) => {
    if (disabledSet.has(uid)) return true;
    const role = roleMap.get(uid) ?? 'user';
    if (hasNativeQuoteAccess({ id: uid, role }, quote)) return false;
    if (participantSet.has(uid)) return false;
    if (directShareUsers.has(uid)) return false;
    if (usersWithRoomShare.has(uid)) return false;
    return true;
  });
}
