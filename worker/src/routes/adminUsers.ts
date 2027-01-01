import { Hono } from 'hono';
import { z } from 'zod';
import {
  ALL_ACTIVE_DOOR_SERIES,
  CreateUserSchema,
  UpdateUserAccessSchema,
  UpdateUserSchema,
  normalizeAllowedSeries,
  normalizeUserRole,
} from '@sliding-doors/shared';
import type { Env, AppVariables } from '../env';
import { logJson } from '../env';
import {
  requireAuth,
  requireAdminOrSysAdmin,
  requireSysAdmin,
  createAdminSupabase,
  invalidateProfileCache,
} from '../auth/session';
import { forceDisconnectUserSockets, pushRealtimeEvent } from '../realtime/client';
import { emitGlobalActivity, emitPersonalNotification } from '../services/notificationService';
import { extractFirstName } from '../services/messaging/textUtils';
import { AccessForbiddenError, assertCanManageUserTarget, getEffectiveAllowedSeries } from '../auth/access';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const adminUserRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

adminUserRoutes.use('*', requireAuth, requireAdminOrSysAdmin);

// POST /api/admin/users/createUser
adminUserRoutes.post('/createUser', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  try {
    const { email, password, role, allowedSeries, company_id } = CreateUserSchema.parse(await c.req.json());

    assertCanManageUserTarget({
      actor,
      action: 'create',
      requestedRole: role,
      requestedAllowedSeries: allowedSeries,
    });

    const adminDb = createAdminSupabase(c.env);

    // Fetch creator's company_id so non-sysadmins cannot create cross-company null-company accounts (M2)
    const { data: creatorProfile } = await adminDb
      .from('profiles')
      .select('company_id')
      .eq('id', actor.userId)
      .maybeSingle();
    const effectiveCompanyId =
      actor.role === 'sysadmin' ? (company_id ?? creatorProfile?.company_id ?? null) : (creatorProfile?.company_id ?? null);

    const { data: userData, error: userError } = await adminDb.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });

    if (userError || !userData.user) {
      return c.json({ error: userError?.message || 'Failed to create user' }, 400);
    }

    // M2: Non-sysadmin creators inherit their own allowedSeries when omitted (prevents privilege escalation)
    const defaultAllowed =
      actor.role === 'sysadmin' ? [...ALL_ACTIVE_DOOR_SERIES] : getEffectiveAllowedSeries(actor);
    const effectiveAllowed =
      role === 'sysadmin'
        ? [...ALL_ACTIVE_DOOR_SERIES]
        : allowedSeries
          ? normalizeAllowedSeries(allowedSeries)
          : defaultAllowed;

    const { error: profileError } = await adminDb
      .from('profiles')
      .upsert({
        id: userData.user.id,
        role,
        allowed_series: effectiveAllowed,
        company_id: effectiveCompanyId,
      });

    if (profileError) {
      logJson('error', {
        requestId,
        event: 'admin_assign_role_failed',
        actorUserId: actor.userId,
        targetUserId: userData.user.id,
      });
      return c.json({ error: 'User created but failed to assign role' }, 500);
    }

    // Never log passwords
    logJson('info', {
      requestId,
      event: 'admin_user_created',
      actorUserId: actor.userId,
      actorRole: actor.role,
      targetUserId: userData.user.id,
      role,
      allowedSeries: effectiveAllowed,
    });

    return c.json({ user: userData.user, role, allowedSeries: effectiveAllowed }, 201);
  } catch (err) {
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code }, 403);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Validation failed', issues: err.issues }, 400);
    }
    logJson('error', { requestId, event: 'admin_create_user_error', message: (err as Error).message });
    return c.json({ error: 'Internal Server Error' }, 500);
  }
});

// GET /api/admin/users/listUsers — paginated across Supabase pages with role & allowedSeries
adminUserRoutes.get('/listUsers', async (c) => {
  const requestId = c.get('requestId');
  try {
    const adminDb = createAdminSupabase(c.env);
    const { data: profiles, error: profileError } = await adminDb
      .from('profiles')
      .select('id, role, allowed_series, full_name');
    if (profileError) throw profileError;

    const authUsers: Array<{ id: string; [k: string]: unknown }> = [];
    let page = 1;
    const perPage = 100;
    while (true) {
      const { data, error } = await adminDb.auth.admin.listUsers({ page, perPage });
      if (error) throw error;
      const batch = (data?.users || []) as unknown as Array<{ id: string; [k: string]: unknown }>;
      authUsers.push(...batch);
      if (batch.length < perPage) break;
      page++;
    }

    const profileMap = new Map(
      (profiles || []).map((p) => {
        const role = normalizeUserRole(p.role);
        const allowedSeries =
          role === 'sysadmin' ? [...ALL_ACTIVE_DOOR_SERIES] : normalizeAllowedSeries(p.allowed_series);
        const fullName = typeof p.full_name === 'string' && p.full_name.trim().length > 0 ? p.full_name.trim() : null;
        return [p.id as string, { role, allowedSeries, fullName }];
      })
    );

    // M2: Explicit allowlist projection — never spread raw Supabase auth.users internal metadata
    const merged = authUsers.map((u) => {
      const prof = profileMap.get(u.id);
      return {
        id: u.id,
        email: typeof u.email === 'string' ? u.email : '',
        fullName: prof?.fullName ?? null,
        created_at: u.created_at ?? null,
        last_sign_in_at: u.last_sign_in_at ?? null,
        role: prof?.role ?? 'user',
        allowedSeries: prof?.allowedSeries ?? [...ALL_ACTIVE_DOOR_SERIES],
      };
    });

    return c.json(merged);
  } catch (err) {
    logJson('error', { requestId, event: 'admin_list_users_error', message: (err as Error).message });
    return c.json({ error: 'Internal Server Error' }, 500);
  }
});

// PATCH /api/admin/users/:id/access — SysAdmin-only per-user allowed_series update
adminUserRoutes.patch('/:id/access', requireSysAdmin, async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  const id = c.req.param('id');
  if (!UUID_REGEX.test(id)) {
    return c.json({ error: 'Invalid user ID' }, 400);
  }
  try {
    const { allowedSeries } = UpdateUserAccessSchema.parse(await c.req.json());
    const normalized = normalizeAllowedSeries(allowedSeries);
    const adminDb = createAdminSupabase(c.env);

    const { data: existing, error: fetchErr } = await adminDb
      .from('profiles')
      .select('id, role')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!existing) {
      return c.json({ error: 'User profile not found' }, 404);
    }

    assertCanManageUserTarget({
      actor,
      action: 'updateAccess',
      targetUserId: id,
      targetExistingRole: normalizeUserRole(existing.role),
      requestedAllowedSeries: normalized,
    });

    const { error: updateErr } = await adminDb
      .from('profiles')
      .update({ allowed_series: normalized })
      .eq('id', id);

    if (updateErr) throw updateErr;
    invalidateProfileCache(id);

    const actorName = extractFirstName(actor.fullName, actor.email, actor.role);
    await Promise.all([
      pushRealtimeEvent(c.env, { userIds: [id] }, { type: 'session_policy_changed' }),
      emitPersonalNotification(c.env, {
        recipientUserId: id,
        actorUserId: actor.userId,
        actorName,
        category: 'account_access',
        title: 'Product series access updated',
        body: `Your assigned product series are now: ${normalized.join(', ')}.`,
        deepLink: '/profile/account',
        entityType: 'profile',
        entityId: id,
      }),
      emitGlobalActivity(c.env, {
        audience: 'admin',
        category: 'user_updated',
        actorUserId: actor.userId,
        actorName,
        title: `${actorName} updated product series access`,
        body: `Assigned series: ${normalized.join(', ')}`,
        deepLink: '/all-users',
        entityType: 'profile',
        entityId: id,
      }),
    ]);

    logJson('info', {
      requestId,
      event: 'sysadmin_user_access_updated',
      actorUserId: actor.userId,
      targetUserId: id,
      allowedSeries: normalized,
    });

    return c.json({ id, allowedSeries: normalized });
  } catch (err) {
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code }, 403);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Validation failed', issues: err.issues }, 400);
    }
    logJson('error', { requestId, event: 'sysadmin_access_update_error', message: (err as Error).message });
    return c.json({ error: 'Internal Server Error' }, 500);
  }
});

// PUT /api/admin/users/:id
adminUserRoutes.put('/:id', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  const id = c.req.param('id');
  if (!UUID_REGEX.test(id)) {
    return c.json({ error: 'Invalid user ID' }, 400);
  }
  try {
    const { email, password, role, allowedSeries } = UpdateUserSchema.parse(await c.req.json());
    const adminDb = createAdminSupabase(c.env);

    // Fetch target's current role BEFORE any mutation to prevent privilege escalation
    const { data: existingProfile, error: existingErr } = await adminDb
      .from('profiles')
      .select('role')
      .eq('id', id)
      .maybeSingle();

    if (existingErr) throw existingErr;
    if (!existingProfile) {
      return c.json({ error: 'User profile not found' }, 404);
    }
    const targetExistingRole = normalizeUserRole(existingProfile.role);

    assertCanManageUserTarget({
      actor,
      action: 'update',
      targetUserId: id,
      targetExistingRole,
      requestedRole: role,
      requestedAllowedSeries: allowedSeries,
    });

    const authUpdates: { email?: string; password?: string } = {};
    if (email) authUpdates.email = email;
    if (password) authUpdates.password = password;

    if (Object.keys(authUpdates).length > 0) {
      const { error } = await adminDb.auth.admin.updateUserById(id, authUpdates);
      if (error) return c.json({ error: error.message }, 400);
    }

    const profileUpdates: Record<string, unknown> = {};
    if (role) profileUpdates.role = role;
    if (allowedSeries) profileUpdates.allowed_series = normalizeAllowedSeries(allowedSeries);

    if (Object.keys(profileUpdates).length > 0) {
      const { error } = await adminDb.from('profiles').upsert({ id, ...profileUpdates });
      if (error) return c.json({ error: 'Failed to update user profile' }, 500);
      invalidateProfileCache(id);

      const actorName = extractFirstName(actor.fullName, actor.email, actor.role);
      const changes: string[] = [];
      const roleChanged = Boolean(role && role !== targetExistingRole);
      if (roleChanged) changes.push(`Role → ${role}`);
      if (allowedSeries) changes.push(`Series → ${normalizeAllowedSeries(allowedSeries).join(', ')}`);
      if (changes.length > 0) {
        // Force-disconnect sockets on role change so DO role attachment refreshes immediately
        if (roleChanged) {
          await forceDisconnectUserSockets(c.env, id, 'Account role updated');
        }
        await Promise.all([
          pushRealtimeEvent(c.env, { userIds: [id] }, { type: 'session_policy_changed' }),
          emitPersonalNotification(c.env, {
            recipientUserId: id,
            actorUserId: actor.userId,
            actorName,
            category: 'account_access',
            title: 'Account permissions updated',
            body: changes.join(' · '),
            deepLink: '/profile/account',
            entityType: 'profile',
            entityId: id,
          }),
          emitGlobalActivity(c.env, {
            audience: 'admin',
            category: 'user_updated',
            actorUserId: actor.userId,
            actorName,
            title: `${actorName} updated user permissions`,
            body: changes.join(' · '),
            deepLink: '/all-users',
            entityType: 'profile',
            entityId: id,
          }),
        ]);
      }
    }

    logJson('info', {
      requestId,
      event: 'admin_user_updated',
      actorUserId: actor.userId,
      actorRole: actor.role,
      targetUserId: id,
      emailChanged: Boolean(email),
      passwordChanged: Boolean(password),
      role,
      allowedSeriesChanged: Boolean(allowedSeries),
    });

    return c.json({ message: 'User updated successfully' });
  } catch (err) {
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code }, 403);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Validation failed', issues: err.issues }, 400);
    }
    return c.json({ error: 'Internal Server Error' }, 500);
  }
});

// DELETE /api/admin/users/:id
adminUserRoutes.delete('/:id', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  const id = c.req.param('id');
  if (!UUID_REGEX.test(id)) {
    return c.json({ error: 'Invalid user ID' }, 400);
  }
  try {
    const adminDb = createAdminSupabase(c.env);

    // Fetch target's current role BEFORE deletion
    const { data: existingProfile, error: existingErr } = await adminDb
      .from('profiles')
      .select('role')
      .eq('id', id)
      .maybeSingle();

    if (existingErr) throw existingErr;
    if (!existingProfile) {
      return c.json({ error: 'User profile not found' }, 404);
    }
    const targetExistingRole = normalizeUserRole(existingProfile.role);

    assertCanManageUserTarget({
      actor,
      action: 'delete',
      targetUserId: id,
      targetExistingRole,
    });

    // Check if user has quotes OR internal chat history/memberships; preserve history via soft-disable
    const [{ count: quoteRefCount, error: refErr }, { count: chatMsgCount }, { data: memberRooms }] =
      await Promise.all([
        adminDb
          .from('quotes')
          .select('id', { count: 'exact', head: true })
          .or(`user_id.eq.${id},created_by.eq.${id},assigned_to.eq.${id}`),
        adminDb
          .from('chat_messages')
          .select('id', { count: 'exact', head: true })
          .eq('sender_id', id),
        adminDb
          .from('chat_room_members')
          .select('room_id')
          .eq('user_id', id)
          .is('left_at', null),
      ]);
    if (refErr) throw refErr;

    const activeGroupRoomIds = ((memberRooms || []) as Array<{ room_id: string }>).map((r) => r.room_id);
    const hasHistoricalData = (quoteRefCount ?? 0) > 0 || (chatMsgCount ?? 0) > 0 || activeGroupRoomIds.length > 0;

    if (hasHistoricalData) {
      const disabledAt = new Date().toISOString();
      const { error: banErr } = await adminDb.auth.admin.updateUserById(id, {
        ban_duration: '876000h', // ~100 years
      });
      if (banErr) {
        return c.json({ error: banErr.message }, 400);
      }

      await Promise.all([
        adminDb.from('profiles').update({ disabled_at: disabledAt }).eq('id', id),
        adminDb.from('quote_locks').delete().eq('holder_user_id', id),
        adminDb
          .from('chat_room_members')
          .update({ left_at: disabledAt, member_role: 'member' })
          .eq('user_id', id)
          .is('left_at', null),
      ]);

      // Run deterministic group ownership succession so no group is orphaned
      for (const rid of activeGroupRoomIds) {
        await adminDb.rpc('promote_group_owner_if_needed', { p_room_id: rid });
      }

      invalidateProfileCache(id);
      await forceDisconnectUserSockets(c.env, id, 'Account deactivated');

      const actorName = extractFirstName(actor.fullName, actor.email, actor.role);
      await emitGlobalActivity(c.env, {
        audience: 'admin',
        category: 'user_disabled',
        actorUserId: actor.userId,
        actorName,
        title: `${actorName} deactivated a user account`,
        body: 'Historical quotes and chat messages were preserved.',
        deepLink: '/all-users',
        entityType: 'profile',
        entityId: id,
      });

      logJson('info', {
        requestId,
        event: 'admin_user_disabled_preserving_history',
        actorUserId: actor.userId,
        actorRole: actor.role,
        targetUserId: id,
        quoteRefCount: quoteRefCount ?? 0,
        chatMsgCount: chatMsgCount ?? 0,
      });
      return c.json({
        message: 'User deactivated (historical quotes and chat messages preserved).',
        disabled: true,
      });
    }

    const { error } = await adminDb.auth.admin.deleteUser(id);
    if (error) {
      return c.json({ error: error.message }, 400);
    }
    invalidateProfileCache(id);
    await forceDisconnectUserSockets(c.env, id, 'Account deleted');

    logJson('info', {
      requestId,
      event: 'admin_user_deleted',
      actorUserId: actor.userId,
      actorRole: actor.role,
      targetUserId: id,
      targetRole: targetExistingRole,
    });
    return c.json({ message: 'User deleted successfully' });
  } catch (err) {
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code }, 403);
    }
    const status = (err as Error & { status?: number }).status;
    if (status === 400) {
      return c.json({ error: (err as Error).message }, 400);
    }
    return c.json({ error: 'Internal Server Error' }, 500);
  }
});
