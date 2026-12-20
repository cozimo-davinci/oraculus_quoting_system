import type { ActorContext, QuotePresenceSnapshot } from '@sliding-doors/shared';
import { createAdminSupabase } from '../auth/session';
import { AccessForbiddenError } from '../auth/access';
import type { Env } from '../env';

export type LockActionType =
  | 'release'
  | 'leave'
  | 'request_takeover'
  | 'approve_takeover'
  | 'deny_takeover'
  | 'force_takeover';

export class QuoteLockedError extends Error {
  status = 423;
  code = 'LOCKED';
  holderType: 'human' | 'ai';
  holderName: string | null;
  lockEpoch: number | null;
  isSameUserOtherTab: boolean;
  conversationId: string | null;

  constructor(params: {
    message: string;
    holderType: 'human' | 'ai';
    holderName?: string | null;
    lockEpoch?: number | null;
    isSameUserOtherTab?: boolean;
    conversationId?: string | null;
  }) {
    super(params.message);
    this.name = 'QuoteLockedError';
    this.holderType = params.holderType;
    this.holderName = params.holderName ?? null;
    this.lockEpoch = params.lockEpoch ?? null;
    this.isSameUserOtherTab = Boolean(params.isSameUserOtherTab);
    this.conversationId = params.conversationId ?? null;
  }
}

export interface LockActionResult extends QuotePresenceSnapshot {
  cancelledConversationId?: string | null;
  cancelledRunId?: string | null;
}

export interface AiLockAcquireResult {
  acquired: boolean;
  code?: 'LOCKED' | 'NOT_FOUND' | 'FORBIDDEN';
  holderType?: 'human' | 'ai';
  holderName?: string | null;
  lockEpoch?: number | null;
}

function mapLockRpcError(error: { code?: string; message?: string; details?: string }): never {
  if (error.code === 'P0002') {
    const err = new Error(error.message || 'Quote not found') as Error & { status?: number };
    err.status = 404;
    throw err;
  }
  if (error.code === 'P0001') {
    const err = new Error(error.message || 'Lock conflict') as Error & { status?: number; code?: string };
    err.status = 409;
    err.code = error.details || 'TAKEOVER_PENDING';
    throw err;
  }
  if (error.code === '42501') {
    throw new AccessForbiddenError(error.message || 'Access forbidden', error.details || 'FORBIDDEN');
  }
  throw error;
}

export const LockService = {
  async heartbeat(
    env: Env,
    actor: ActorContext,
    quoteId: string,
    sessionId: string,
    wantsLock = true
  ): Promise<QuotePresenceSnapshot> {
    const adminDb = createAdminSupabase(env);
    const { data, error } = await adminDb.rpc('quote_presence_heartbeat', {
      p_quote_id: quoteId,
      p_actor_id: actor.userId,
      p_actor_role: actor.role,
      p_session_id: sessionId,
      p_wants_lock: wantsLock,
      p_ttl_seconds: 60,
    });
    if (error) mapLockRpcError(error as { code?: string; message?: string; details?: string });
    return data as QuotePresenceSnapshot;
  },

  async performAction(
    env: Env,
    actor: ActorContext,
    quoteId: string,
    sessionId: string,
    action: LockActionType
  ): Promise<LockActionResult> {
    const adminDb = createAdminSupabase(env);
    const { data, error } = await adminDb.rpc('quote_lock_action', {
      p_quote_id: quoteId,
      p_actor_id: actor.userId,
      p_actor_role: actor.role,
      p_session_id: sessionId,
      p_action: action,
      p_ttl_seconds: 60,
    });
    if (error) mapLockRpcError(error as { code?: string; message?: string; details?: string });

    const result = data as LockActionResult;

    // If displacing an active Dalibor AI run, terminate the Cloudflare Workflow instance too
    if (result?.cancelledRunId && env.QUOTE_AGENT_WORKFLOW) {
      try {
        const instance = await env.QUOTE_AGENT_WORKFLOW.get(result.cancelledRunId);
        await instance.terminate();
      } catch {
        // Instance may already have completed; Postgres fencing already cleared active_run_id & lock
      }
    }

    return result;
  },

  async acquireAiLock(
    env: Env,
    quoteId: string,
    actorId: string,
    conversationId: string | null,
    runId: string,
    ttlSeconds = 300
  ): Promise<AiLockAcquireResult> {
    const adminDb = createAdminSupabase(env);
    const { data, error } = await adminDb.rpc('quote_ai_lock_acquire', {
      p_quote_id: quoteId,
      p_actor_id: actorId,
      p_conversation_id: conversationId,
      p_run_id: runId,
      p_ttl_seconds: ttlSeconds,
    });
    if (error) throw error;
    return (data || { acquired: false }) as AiLockAcquireResult;
  },

  async releaseAiLock(
    env: Env,
    params: { quoteId?: string | null; conversationId?: string | null; runId?: string | null }
  ): Promise<void> {
    if (!params.quoteId && !params.conversationId) return;
    const adminDb = createAdminSupabase(env);
    await adminDb.rpc('quote_ai_lock_release', {
      p_quote_id: params.quoteId ?? null,
      p_conversation_id: params.conversationId ?? null,
      p_run_id: params.runId ?? null,
    });
  },

  async assertWriteLock(
    env: Env,
    quoteId: string,
    actorId: string,
    sessionId?: string | null,
    lockEpoch?: number | null,
    requireSessionWhenLocked = true
  ): Promise<void> {
    const adminDb = createAdminSupabase(env);
    const { data, error } = await adminDb.rpc('check_quote_write_lock', {
      p_quote_id: quoteId,
      p_actor_id: actorId,
      p_session_id: sessionId ?? null,
      p_lock_epoch: lockEpoch ?? null,
      p_require_session_when_locked: requireSessionWhenLocked,
    });
    if (error) throw error;

    const res = data as {
      allowed?: boolean;
      code?: string;
      holderType?: 'human' | 'ai';
      holderName?: string | null;
      lockEpoch?: number | null;
      isSameUserOtherTab?: boolean;
      conversationId?: string | null;
    } | null;

    if (!res || res.allowed !== false) return;

    if (res.code === 'NOT_FOUND') {
      const err = new Error('Quote not found') as Error & { status?: number };
      err.status = 404;
      throw err;
    }
    if (res.code === 'FORBIDDEN') {
      throw new AccessForbiddenError('You do not have permission to edit this quote.', 'FORBIDDEN');
    }

    const holderType = res.holderType === 'ai' ? 'ai' : 'human';
    const holderName = res.holderName ?? null;
    const isSameUserOtherTab = Boolean(res.isSameUserOtherTab);

    const message =
      holderType === 'ai'
        ? 'Dalibor is currently working on this quote. Wait for it to finish or cancel the run to take over.'
        : isSameUserOtherTab
          ? 'This quote is being edited in another browser tab. Take over here before saving.'
          : `${holderName || 'Another teammate'} currently has exclusive edit control of this quote.`;

    throw new QuoteLockedError({
      message,
      holderType,
      holderName,
      lockEpoch: res.lockEpoch !== undefined && res.lockEpoch !== null ? Number(res.lockEpoch) : null,
      isSameUserOtherTab,
      conversationId: res.conversationId ?? null,
    });
  },
};
