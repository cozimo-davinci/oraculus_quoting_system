import {
  ALL_ACTIVE_DOOR_SERIES,
  hasRoleAtLeast,
  normalizeAllowedSeries,
  type ActiveDoorSeries,
  type ActorContext,
  type UserRole,
} from '@sliding-doors/shared';

export class AccessForbiddenError extends Error {
  status = 403;
  code: string;
  disallowedSeries?: string[];

  constructor(message: string, code = 'ACCESS_FORBIDDEN', disallowedSeries?: string[]) {
    super(message);
    this.name = 'AccessForbiddenError';
    this.code = code;
    this.disallowedSeries = disallowedSeries;
  }
}

/**
 * Resolves the effective door series list for an actor.
 * SysAdmin always has access to all active product series.
 */
export function getEffectiveAllowedSeries(
  actor: Pick<ActorContext, 'role' | 'allowedSeries'>
): ActiveDoorSeries[] {
  if (actor.role === 'sysadmin') {
    return [...ALL_ACTIVE_DOOR_SERIES];
  }
  return normalizeAllowedSeries(actor.allowedSeries);
}

/**
 * Centralized defense-in-depth guard checking every door option's activeSeries
 * against the actor's allowed_series. Throws AccessForbiddenError (HTTP 403) if any series is disallowed.
 */
export function assertAllowedSeries(
  actor: Pick<ActorContext, 'role' | 'allowedSeries'>,
  options: Array<{ config?: { activeSeries?: string | null } }>
): void {
  if (actor.role === 'sysadmin') {
    return;
  }

  const allowed = new Set<string>(getEffectiveAllowedSeries(actor));
  const disallowed = Array.from(
    new Set(
      options
        .map((opt) => opt.config?.activeSeries)
        .filter((series): series is string => typeof series === 'string' && series.length > 0 && !allowed.has(series))
    )
  );

  if (disallowed.length > 0) {
    throw new AccessForbiddenError(
      `Access forbidden: your account does not have permission to quote the ${disallowed.join(', ')} series.`,
      'SERIES_FORBIDDEN',
      disallowed
    );
  }
}

/**
 * Shared writability seam for quote mutations (extended in Stage 5 for created_by/assigned_to
 * and Stage 6 for quote_locks). Throws AccessForbiddenError (HTTP 403) when the actor cannot edit.
 */
export function assertQuoteWritable(
  actor: Pick<ActorContext, 'userId' | 'role'>,
  quote: {
    userId?: string | null;
    user_id?: string | null;
    createdBy?: string | null;
    created_by?: string | null;
    assignedTo?: string | null;
    assigned_to?: string | null;
  }
): void {
  if (hasRoleAtLeast(actor.role, 'admin')) {
    return;
  }
  const createdBy = quote.createdBy ?? quote.created_by ?? quote.userId ?? quote.user_id ?? null;
  const assignedTo = quote.assignedTo ?? quote.assigned_to ?? null;
  if (actor.userId && (actor.userId === createdBy || actor.userId === assignedTo)) {
    return;
  }
  throw new AccessForbiddenError(
    'Access forbidden: you do not have permission to modify this quote.',
    'QUOTE_FORBIDDEN'
  );
}

export interface UserManagementGuardInput {
  actor: Pick<ActorContext, 'userId' | 'role'>;
  action: 'create' | 'update' | 'delete' | 'updateAccess';
  targetUserId?: string;
  targetExistingRole?: UserRole;
  requestedRole?: UserRole;
  requestedAllowedSeries?: ActiveDoorSeries[];
}

/**
 * Enforces strict 3-tier user management hierarchy:
 *  - `user`: cannot manage any accounts.
 *  - `admin`: can ONLY create/update/delete `user` accounts; cannot create/edit/delete `admin` or `sysadmin`,
 *    cannot assign `role = 'admin' | 'sysadmin'`, and cannot edit `allowed_series`.
 *  - `sysadmin`: can manage all accounts and edit `allowed_series`, but cannot delete themselves or demote themselves.
 */
export function assertCanManageUserTarget(input: UserManagementGuardInput): void {
  const { actor, action, targetUserId, targetExistingRole, requestedRole, requestedAllowedSeries } = input;

  if (!hasRoleAtLeast(actor.role, 'admin')) {
    throw new AccessForbiddenError('Access forbidden: Admins only', 'RBAC_FORBIDDEN');
  }

  if (action === 'delete' && targetUserId && targetUserId === actor.userId) {
    const err = new Error('Accounts cannot delete their own active user') as Error & { status?: number };
    err.status = 400;
    throw err;
  }

  if (actor.role === 'sysadmin') {
    if (
      action === 'update' &&
      targetUserId === actor.userId &&
      requestedRole &&
      requestedRole !== 'sysadmin'
    ) {
      throw new AccessForbiddenError('SysAdmin cannot demote their own active account', 'SELF_DEMOTION_FORBIDDEN');
    }
    return;
  }

  // Remaining branch: actor.role === 'admin'
  if (action === 'updateAccess' || requestedAllowedSeries !== undefined) {
    throw new AccessForbiddenError(
      'Access forbidden: Only SysAdmin can modify per-user product access',
      'SYSADMIN_ONLY'
    );
  }

  if (action === 'create') {
    if (requestedRole && requestedRole !== 'user') {
      throw new AccessForbiddenError(
        'Access forbidden: Admins can only create standard user accounts',
        'PRIVILEGE_ESCALATION_FORBIDDEN'
      );
    }
    return;
  }

  if (targetExistingRole && targetExistingRole !== 'user') {
    throw new AccessForbiddenError(
      `Access forbidden: Admins cannot ${action} ${targetExistingRole} accounts`,
      'PRIVILEGE_ESCALATION_FORBIDDEN'
    );
  }

  if (action === 'update' && requestedRole && requestedRole !== 'user') {
    throw new AccessForbiddenError(
      'Access forbidden: Admins cannot promote users to admin or sysadmin',
      'PRIVILEGE_ESCALATION_FORBIDDEN'
    );
  }
}
