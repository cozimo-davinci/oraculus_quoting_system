import { describe, expect, it } from 'vitest';
import {
  hasRoleAtLeast,
  normalizeAllowedSeries,
  normalizeUserRole,
} from '@sliding-doors/shared';
import {
  AccessForbiddenError,
  assertAllowedSeries,
  assertCanManageUserTarget,
  assertQuoteWritable,
  getEffectiveAllowedSeries,
} from './access';
import { resolveSupportThreadUserId } from '../routes/support';

describe('3-tier RBAC helpers', () => {
  it('enforces sysadmin > admin > user hierarchy', () => {
    expect(hasRoleAtLeast('user', 'user')).toBe(true);
    expect(hasRoleAtLeast('user', 'admin')).toBe(false);
    expect(hasRoleAtLeast('user', 'sysadmin')).toBe(false);

    expect(hasRoleAtLeast('admin', 'user')).toBe(true);
    expect(hasRoleAtLeast('admin', 'admin')).toBe(true);
    expect(hasRoleAtLeast('admin', 'sysadmin')).toBe(false);

    expect(hasRoleAtLeast('sysadmin', 'user')).toBe(true);
    expect(hasRoleAtLeast('sysadmin', 'admin')).toBe(true);
    expect(hasRoleAtLeast('sysadmin', 'sysadmin')).toBe(true);

    expect(hasRoleAtLeast(null, 'user')).toBe(false);
    expect(normalizeUserRole('sysadmin')).toBe('sysadmin');
    expect(normalizeUserRole('admin')).toBe('admin');
    expect(normalizeUserRole('unknown')).toBe('user');
  });

  it('normalizes allowedSeries with safe fallback', () => {
    expect(normalizeAllowedSeries(['Amalfi'])).toEqual(['Amalfi']);
    expect(normalizeAllowedSeries(['Amalfi', 'Amalfi', 'Invalid'])).toEqual(['Amalfi']);
    expect(normalizeAllowedSeries([])).toEqual(['Capri', 'Amalfi']);
    expect(normalizeAllowedSeries(null)).toEqual(['Capri', 'Amalfi']);
  });
});

describe('assertAllowedSeries', () => {
  it('permits options matching user allowedSeries', () => {
    expect(() =>
      assertAllowedSeries(
        { role: 'user', allowedSeries: ['Amalfi'] },
        [{ config: { activeSeries: 'Amalfi' } }]
      )
    ).not.toThrow();
  });

  it('rejects disallowed series for user and admin with 403', () => {
    for (const role of ['user', 'admin'] as const) {
      expect(() =>
        assertAllowedSeries(
          { role, allowedSeries: ['Amalfi'] },
          [{ config: { activeSeries: 'Amalfi' } }, { config: { activeSeries: 'Capri' } }]
        )
      ).toThrow(AccessForbiddenError);
    }
  });

  it('bypasses series restriction for sysadmin', () => {
    expect(getEffectiveAllowedSeries({ role: 'sysadmin', allowedSeries: ['Amalfi'] })).toEqual([
      'Capri',
      'Amalfi',
    ]);
    expect(() =>
      assertAllowedSeries(
        { role: 'sysadmin', allowedSeries: ['Amalfi'] },
        [{ config: { activeSeries: 'Capri' } }]
      )
    ).not.toThrow();
  });
});

describe('assertCanManageUserTarget privilege-escalation matrix', () => {
  const userActor = { userId: 'u-1', role: 'user' as const };
  const adminActor = { userId: 'a-1', role: 'admin' as const };
  const sysAdminActor = { userId: 's-1', role: 'sysadmin' as const };

  it('blocks regular users from all management actions', () => {
    expect(() =>
      assertCanManageUserTarget({ actor: userActor, action: 'create', requestedRole: 'user' })
    ).toThrow(AccessForbiddenError);
  });

  it('allows admin to create, update, and delete standard user accounts only', () => {
    expect(() =>
      assertCanManageUserTarget({ actor: adminActor, action: 'create', requestedRole: 'user' })
    ).not.toThrow();
    expect(() =>
      assertCanManageUserTarget({
        actor: adminActor,
        action: 'update',
        targetUserId: 'u-2',
        targetExistingRole: 'user',
        requestedRole: 'user',
      })
    ).not.toThrow();
    expect(() =>
      assertCanManageUserTarget({
        actor: adminActor,
        action: 'delete',
        targetUserId: 'u-2',
        targetExistingRole: 'user',
      })
    ).not.toThrow();
  });

  it('blocks admin from privilege escalation, peer admin/sysadmin edits, and allowedSeries edits', () => {
    expect(() =>
      assertCanManageUserTarget({ actor: adminActor, action: 'create', requestedRole: 'admin' })
    ).toThrow(AccessForbiddenError);
    expect(() =>
      assertCanManageUserTarget({ actor: adminActor, action: 'create', requestedRole: 'sysadmin' })
    ).toThrow(AccessForbiddenError);
    expect(() =>
      assertCanManageUserTarget({
        actor: adminActor,
        action: 'create',
        requestedRole: 'user',
        requestedAllowedSeries: ['Amalfi'],
      })
    ).toThrow(AccessForbiddenError);
    expect(() =>
      assertCanManageUserTarget({
        actor: adminActor,
        action: 'update',
        targetUserId: 'a-2',
        targetExistingRole: 'admin',
      })
    ).toThrow(AccessForbiddenError);
    expect(() =>
      assertCanManageUserTarget({
        actor: adminActor,
        action: 'update',
        targetUserId: 's-1',
        targetExistingRole: 'sysadmin',
      })
    ).toThrow(AccessForbiddenError);
    expect(() =>
      assertCanManageUserTarget({
        actor: adminActor,
        action: 'update',
        targetUserId: 'u-2',
        targetExistingRole: 'user',
        requestedRole: 'admin',
      })
    ).toThrow(AccessForbiddenError);
    expect(() =>
      assertCanManageUserTarget({
        actor: adminActor,
        action: 'delete',
        targetUserId: 'a-2',
        targetExistingRole: 'admin',
      })
    ).toThrow(AccessForbiddenError);
    expect(() =>
      assertCanManageUserTarget({
        actor: adminActor,
        action: 'updateAccess',
        targetUserId: 'u-2',
        targetExistingRole: 'user',
        requestedAllowedSeries: ['Amalfi'],
      })
    ).toThrow(AccessForbiddenError);
  });

  it('allows sysadmin full management while blocking self-delete and self-demotion', () => {
    expect(() =>
      assertCanManageUserTarget({
        actor: sysAdminActor,
        action: 'create',
        requestedRole: 'admin',
        requestedAllowedSeries: ['Capri'],
      })
    ).not.toThrow();
    expect(() =>
      assertCanManageUserTarget({
        actor: sysAdminActor,
        action: 'updateAccess',
        targetUserId: 'u-2',
        targetExistingRole: 'user',
        requestedAllowedSeries: ['Amalfi'],
      })
    ).not.toThrow();
    expect(() =>
      assertCanManageUserTarget({
        actor: sysAdminActor,
        action: 'delete',
        targetUserId: 's-1',
        targetExistingRole: 'sysadmin',
      })
    ).toThrow(/cannot delete their own/i);
    expect(() =>
      assertCanManageUserTarget({
        actor: sysAdminActor,
        action: 'update',
        targetUserId: 's-1',
        targetExistingRole: 'sysadmin',
        requestedRole: 'admin',
      })
    ).toThrow(AccessForbiddenError);
  });
});

describe('resolveSupportThreadUserId ownership lock', () => {
  const otherUuid = '11111111-1111-4111-8111-111111111111';

  it('forces user and admin callers to their own thread even if another threadUserId is passed', () => {
    expect(resolveSupportThreadUserId({ userId: 'u-1', role: 'user' }, otherUuid)).toBe('u-1');
    expect(resolveSupportThreadUserId({ userId: 'a-1', role: 'admin' }, otherUuid)).toBe('a-1');
  });

  it('allows sysadmin to target a valid requested threadUserId', () => {
    expect(resolveSupportThreadUserId({ userId: 's-1', role: 'sysadmin' }, otherUuid)).toBe(otherUuid);
    expect(resolveSupportThreadUserId({ userId: 's-1', role: 'sysadmin' }, undefined)).toBe('s-1');
  });
});

describe('assertQuoteWritable seam', () => {
  it('allows creator, assignee, admin, and sysadmin while blocking prior assignees and unrelated users', () => {
    expect(() => assertQuoteWritable({ userId: 'u-1', role: 'user' }, { createdBy: 'u-1', assignedTo: 'u-2' })).not.toThrow();
    expect(() => assertQuoteWritable({ userId: 'u-2', role: 'user' }, { created_by: 'u-1', assigned_to: 'u-2' })).not.toThrow();
    expect(() => assertQuoteWritable({ userId: 'a-1', role: 'admin' }, { created_by: 'u-1', assigned_to: 'u-2' })).not.toThrow();
    expect(() => assertQuoteWritable({ userId: 's-1', role: 'sysadmin' }, { created_by: 'u-1', assigned_to: 'u-2' })).not.toThrow();
    expect(() => assertQuoteWritable({ userId: 'u-3', role: 'user' }, { createdBy: 'u-1', assignedTo: 'u-2' })).toThrow(AccessForbiddenError);
    expect(() => assertQuoteWritable({ userId: 'u-2', role: 'user' }, {})).toThrow(AccessForbiddenError);
  });
});
