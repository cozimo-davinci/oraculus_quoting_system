import { describe, expect, it } from 'vitest';
import {
  canEditQuoteWithSeries,
  canRevokeQuoteShare,
  hasNativeQuoteAccess,
  hasQuoteSeriesAccess,
} from './quoteSharePolicy';

describe('messaging/quoteSharePolicy', () => {
  const quote = {
    createdBy: 'owner-1',
    assignedTo: 'assignee-1',
  };

  it('enforces series access for Admin and User while bypassing for SysAdmin', () => {
    expect(
      hasQuoteSeriesAccess({ role: 'sysadmin', allowedSeries: ['Capri'] }, ['Amalfi', 'Capri'])
    ).toBe(true);
    expect(
      hasQuoteSeriesAccess({ role: 'admin', allowedSeries: ['Capri'] }, ['Capri'])
    ).toBe(true);
    expect(
      hasQuoteSeriesAccess({ role: 'admin', allowedSeries: ['Capri'] }, ['Amalfi'])
    ).toBe(false);
    expect(
      hasQuoteSeriesAccess({ role: 'admin', allowedSeries: ['Capri'] }, ['Capri', 'Amalfi'])
    ).toBe(false);
    expect(
      hasQuoteSeriesAccess({ role: 'user', allowedSeries: ['Amalfi'] }, ['Amalfi'])
    ).toBe(true);
  });

  it('computes native access and series-aware canEdit accurately', () => {
    expect(hasNativeQuoteAccess({ id: 'sys-1', role: 'sysadmin' }, quote)).toBe(true);
    expect(hasNativeQuoteAccess({ id: 'adm-1', role: 'admin' }, quote)).toBe(true);
    expect(hasNativeQuoteAccess({ id: 'owner-1', role: 'user' }, quote)).toBe(true);
    expect(hasNativeQuoteAccess({ id: 'assignee-1', role: 'user' }, quote)).toBe(true);
    expect(hasNativeQuoteAccess({ id: 'other-1', role: 'user' }, quote)).toBe(false);

    // Series-restricted Admin opens out-of-series quote read-only instead of hitting 403 on Save
    expect(
      canEditQuoteWithSeries(
        { userId: 'adm-1', role: 'admin', allowedSeries: ['Capri'] },
        quote,
        ['Amalfi']
      )
    ).toBe(false);
    expect(
      canEditQuoteWithSeries(
        { userId: 'adm-1', role: 'admin', allowedSeries: ['Capri', 'Amalfi'] },
        quote,
        ['Amalfi']
      )
    ).toBe(true);
    expect(
      canEditQuoteWithSeries(
        { userId: 'sys-1', role: 'sysadmin', allowedSeries: ['Capri'] },
        quote,
        ['Amalfi']
      )
    ).toBe(true);
    expect(
      canEditQuoteWithSeries(
        { userId: 'other-1', role: 'user', allowedSeries: ['Capri', 'Amalfi'] },
        quote,
        ['Capri']
      )
    ).toBe(false);
  });

  it('blocks self-revocation and protects SysAdmin-granted shares from lower roles', () => {
    // Unrelated user cannot revoke
    expect(
      canRevokeQuoteShare({
        actorId: 'other-1',
        actorRole: 'user',
        quote,
        share: { scopeType: 'user', granteeUserId: 'viewer-1', grantorRole: 'user' },
      })
    ).toMatchObject({ allowed: false, code: 'FORBIDDEN' });

    // Admin cannot self-revoke a direct user share targeting themselves
    expect(
      canRevokeQuoteShare({
        actorId: 'adm-1',
        actorRole: 'admin',
        quote,
        share: { scopeType: 'user', granteeUserId: 'adm-1', grantorRole: 'admin' },
      })
    ).toMatchObject({ allowed: false, code: 'SELF_REVOKE_FORBIDDEN' });

    // Admin cannot revoke a share granted by a SysAdmin
    expect(
      canRevokeQuoteShare({
        actorId: 'adm-1',
        actorRole: 'admin',
        quote,
        share: { scopeType: 'user', granteeUserId: 'viewer-1', grantorRole: 'sysadmin' },
      })
    ).toMatchObject({ allowed: false, code: 'SYSADMIN_GRANT_PROTECTED' });

    // Quote owner cannot revoke a room share granted by a SysAdmin
    expect(
      canRevokeQuoteShare({
        actorId: 'owner-1',
        actorRole: 'user',
        quote,
        share: { scopeType: 'room', granteeUserId: null, grantorRole: 'sysadmin' },
      })
    ).toMatchObject({ allowed: false, code: 'SYSADMIN_GRANT_PROTECTED' });

    // SysAdmin can revoke SysAdmin-granted shares (targeting other users or rooms)
    expect(
      canRevokeQuoteShare({
        actorId: 'sys-1',
        actorRole: 'sysadmin',
        quote,
        share: { scopeType: 'user', granteeUserId: 'adm-1', grantorRole: 'sysadmin' },
      })
    ).toEqual({ allowed: true });

    // Admin can revoke shares granted by Admin or User
    expect(
      canRevokeQuoteShare({
        actorId: 'adm-1',
        actorRole: 'admin',
        quote,
        share: { scopeType: 'room', granteeUserId: null, grantorRole: 'user' },
      })
    ).toEqual({ allowed: true });

    // Quote owner / assignee can revoke non-SysAdmin shares
    expect(
      canRevokeQuoteShare({
        actorId: 'assignee-1',
        actorRole: 'user',
        quote,
        share: { scopeType: 'user', granteeUserId: 'viewer-1', grantorRole: 'user' },
      })
    ).toEqual({ allowed: true });
  });
});
