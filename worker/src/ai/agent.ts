import { Hono } from 'hono';
import { z } from 'zod';
import {
  AgentChatSchema,
  AgentConfirmSchema,
  AgentRevertSchema,
  SaveQuotePayloadSchema,
  hasRoleAtLeast,
  type UserRole,
} from '@sliding-doors/shared';
import type { Env, AppVariables } from '../env';
import { logJson } from '../env';
import { requireAuth, createUserSupabase, fetchUserProfile } from '../auth/session';
import { AccessForbiddenError, assertAllowedSeries } from '../auth/access';
import { LockService, QuoteLockedError } from '../services/lockService';
import { QuoteService } from '../services/quoteService';
import {
  executeAgentTurn,
  AgentRunCancelledError,
  type AgentProgressState,
  type ProposalSnapshot,
} from './engine';

export const agentRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

agentRoutes.use('*', requireAuth);

const SendMessageSchema = z.object({
  content: z.string().min(1).max(4000),
  quoteId: z.string().uuid().optional(),
  audioPath: z.string().max(200).nullable().optional(),
  audioDurationSec: z.coerce.number().min(0).max(3600).nullable().optional(),
  replyTo: z
    .object({
      id: z.string(),
      role: z.enum(['user', 'assistant']),
      content: z.string().max(1000),
    })
    .nullable()
    .optional(),
});

const VOICE_BUCKET = 'ai-voice-notes';

function isValidUserAudioPath(userId: string, path: string): boolean {
  const safeUser = userId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${safeUser}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(webm|ogg|mp4|wav)$`, 'i').test(
    path
  );
}

const EditMessageSchema = z.object({
  content: z.string().min(1).max(4000),
  resend: z.boolean().optional().default(false),
});

function buildInitialTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= 48) return clean;
  return `${clean.slice(0, 45).trim()}...`;
}

async function triggerWorkflowOrFallback(
  env: Env,
  executionCtx: { waitUntil: (promise: Promise<unknown>) => void } | undefined,
  params: {
    conversationId: string;
    userId: string;
    actorRole: UserRole;
    runId: string;
    targetQuoteId?: string | null;
  }
) {
  if (env.QUOTE_AGENT_WORKFLOW) {
    await env.QUOTE_AGENT_WORKFLOW.create({
      id: params.runId,
      params,
    });
    return;
  }

  // Fallback for local environments where Workflows binding is unavailable
  const fallbackRun = async () => {
    const { createAdminSupabase } = await import('../auth/session');
    const db = createAdminSupabase(env);
    const writeProgress = async (progress: AgentProgressState) => {
      await db
        .from('ai_conversations')
        .update({ progress, last_heartbeat_at: new Date().toISOString() })
        .eq('id', params.conversationId)
        .eq('active_run_id', params.runId);
      if (params.targetQuoteId) {
        await LockService.acquireAiLock(env, params.targetQuoteId, params.userId, params.conversationId, params.runId, 300).catch(
          () => null
        );
      }
    };
    const isCancelled = async () => {
      const { data: row } = await db
        .from('ai_conversations')
        .select('active_run_id, status')
        .eq('id', params.conversationId)
        .maybeSingle();
      return !row || row.status !== 'running' || String(row.active_run_id || '') !== params.runId;
    };
    try {
      const liveProfile = await fetchUserProfile(env, params.userId);
      const { data, error: histErr } = await db
        .from('ai_messages')
        .select('role, content')
        .eq('conversation_id', params.conversationId)
        .order('created_at', { ascending: false })
        .limit(20);
      if (histErr) throw histErr;
      const history = (data || []).reverse().map((r) => ({
        role: (r.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
        content: String(r.content || ''),
      }));
      const res = await executeAgentTurn(env, {
        userId: params.userId,
        actorRole: liveProfile.role,
        allowedSeries: liveProfile.allowedSeries,
        history,
        targetQuoteId: params.targetQuoteId,
        requestId: params.runId,
        onProgress: writeProgress,
        checkCancelled: isCancelled,
      });
      if (await isCancelled()) return;
      const { data: inserted, error: msgErr } = await db
        .from('ai_messages')
        .insert({
          conversation_id: params.conversationId,
          user_id: params.userId,
          role: 'assistant',
          content: res.reply,
          proposal_id: res.proposal?.proposalId || null,
          proposal_snapshot: res.proposal || null,
          reasoning: res.reasoning || null,
          tool_trace: res.toolTrace.length > 0 ? res.toolTrace : null,
        })
        .select('id')
        .single();
      if (msgErr) throw msgErr;

      const { data: updated, error: convErr } = await db
        .from('ai_conversations')
        .update({
          status: 'idle',
          active_run_id: null,
          progress: null,
          last_error: null,
          ...(res.suggestedTitle ? { title: res.suggestedTitle.slice(0, 80) } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', params.conversationId)
        .eq('active_run_id', params.runId)
        .select('id')
        .maybeSingle();
      if (convErr) throw convErr;
      if (!updated && inserted?.id) {
        await db.from('ai_messages').delete().eq('id', inserted.id);
      }
    } catch (err) {
      if (err instanceof AgentRunCancelledError) return;
      const { error: markErr } = await db
        .from('ai_conversations')
        .update({
          status: 'error',
          active_run_id: null,
          progress: null,
          last_error: (err as Error).message,
          updated_at: new Date().toISOString(),
        })
        .eq('id', params.conversationId)
        .eq('active_run_id', params.runId);
      if (markErr) {
        logJson('error', { requestId: params.runId, event: 'ai_fallback_mark_error_failed', message: markErr.message });
      }
    } finally {
      await LockService.releaseAiLock(env, {
        quoteId: params.targetQuoteId ?? null,
        conversationId: params.conversationId,
        runId: params.runId,
      }).catch(() => null);
    }
  };

  if (executionCtx) {
    executionCtx.waitUntil(fallbackRun());
  } else {
    await fallbackRun();
  }
}

// ── PERSISTENT CONVERSATION ENDPOINTS ─────────────────────────────────

// GET /api/ai/conversations — list caller's chat history (optionally filtered by quoteId)
agentRoutes.get('/conversations', async (c) => {
  const actor = c.get('actor')!;
  const quoteId = c.req.query('quoteId');
  try {
    const db = createUserSupabase(c.env, actor.accessToken);
    let q = db
      .from('ai_conversations')
      .select('id, title, quote_id, status, last_error, created_at, updated_at')
      .eq('user_id', actor.userId)
      .order('updated_at', { ascending: false })
      .limit(50);

    if (quoteId && /^[0-9a-f-]{36}$/i.test(quoteId)) {
      q = q.eq('quote_id', quoteId);
    }

    const { data, error } = await q;

    if (error) throw error;
    return c.json({ conversations: data || [] });
  } catch (err) {
    logJson('error', { requestId: c.get('requestId'), event: 'ai_list_convs_error', message: (err as Error).message });
    return c.json({ error: 'Failed to load conversations' }, 500);
  }
});

// POST /api/ai/conversations — start a new chat session (optionally scoped to a quoteId)
agentRoutes.post('/conversations', async (c) => {
  const actor = c.get('actor')!;
  try {
    const body = (await c.req.json().catch(() => ({}))) as { title?: string; quoteId?: string };
    const scopedQuoteId = body.quoteId && /^[0-9a-f-]{36}$/i.test(body.quoteId) ? body.quoteId : null;
    const db = createUserSupabase(c.env, actor.accessToken);
    if (scopedQuoteId) {
      // B4: Verify caller actually has access to the scoped quote before binding conversation
      const { data: qCheck } = await db.from('quotes').select('id').eq('id', scopedQuoteId).maybeSingle();
      if (!qCheck) {
        return c.json({ error: 'Target quote not found or access forbidden' }, 404);
      }
    }
    const { data, error } = await db
      .from('ai_conversations')
      .insert({
        user_id: actor.userId,
        quote_id: scopedQuoteId,
        title: body.title?.trim() ? body.title.trim().slice(0, 80) : 'New Quote Chat',
        status: 'idle',
      })
      .select('id, title, quote_id, status, last_error, created_at, updated_at')
      .single();

    if (error) throw error;
    return c.json({ conversation: data }, 201);
  } catch (err) {
    logJson('error', { requestId: c.get('requestId'), event: 'ai_create_conv_error', message: (err as Error).message });
    return c.json({ error: 'Failed to create conversation' }, 500);
  }
});

// GET /api/ai/conversations/:id — hydrate conversation + all persisted messages + live proposal confirmation states
agentRoutes.get('/conversations/:id', async (c) => {
  const actor = c.get('actor')!;
  const convId = c.req.param('id');
  try {
    const db = createUserSupabase(c.env, actor.accessToken);
    const { data: conv, error: convErr } = await db
      .from('ai_conversations')
      .select('id, user_id, quote_id, title, status, active_run_id, progress, last_heartbeat_at, last_error, created_at, updated_at')
      .eq('id', convId)
      .maybeSingle();

    if (convErr) throw convErr;
    if (!conv) return c.json({ error: 'Conversation not found' }, 404);

    const { data: msgRows, error: msgErr } = await db
      .from('ai_messages')
      .select(
        'id, role, content, edited, reply_to_id, reply_preview, proposal_id, proposal_snapshot, audio_path, audio_duration_sec, reasoning, tool_trace, created_at'
      )
      .eq('conversation_id', convId)
      .order('created_at', { ascending: true });

    if (msgErr) throw msgErr;

    // Reconcile any proposal confirmation statuses from ai_pending_proposals
    const proposalIds = (msgRows || [])
      .map((m) => m.proposal_id as string | null)
      .filter((id): id is string => Boolean(id));

    const confirmedMap = new Map<
      string,
      {
        quoteId: string;
        mode: 'save' | 'link' | 'pdf';
        includePricing: boolean;
        postVersion: number | null;
        wasCreated: boolean;
      }
    >();
    const revertedMap = new Map<string, { at: string; wasCreated: boolean; quoteId: string | null }>();
    const confirmedQuoteIds = new Set<string>();

    if (proposalIds.length > 0) {
      const { data: props } = await db
        .from('ai_pending_proposals')
        .select('id, status, confirmed_mode, confirmed_include_pricing, result_quote_id, post_version, was_created, reverted_at')
        .in('id', proposalIds);
      for (const p of props || []) {
        if (p.status === 'confirmed' && p.result_quote_id) {
          const qid = String(p.result_quote_id);
          confirmedQuoteIds.add(qid);
          confirmedMap.set(String(p.id), {
            quoteId: qid,
            mode: p.confirmed_mode === 'pdf' ? 'pdf' : p.confirmed_mode === 'save' ? 'save' : 'link',
            includePricing: p.confirmed_include_pricing !== false,
            postVersion: p.post_version !== null && p.post_version !== undefined ? Number(p.post_version) : null,
            wasCreated: Boolean(p.was_created),
          });
        } else if (p.status === 'reverted') {
          revertedMap.set(String(p.id), {
            at: String(p.reverted_at || new Date().toISOString()),
            wasCreated: Boolean(p.was_created),
            quoteId: p.result_quote_id ? String(p.result_quote_id) : null,
          });
        }
      }
    }

    const quoteVersionMap = new Map<string, number>();
    if (confirmedQuoteIds.size > 0) {
      const { data: qRows } = await db
        .from('quotes')
        .select('id, version')
        .in('id', Array.from(confirmedQuoteIds));
      for (const qr of qRows || []) {
        quoteVersionMap.set(String(qr.id), Number(qr.version ?? 1));
      }
    }

    const messages = (msgRows || []).map((m) => {
      let proposal = (m.proposal_snapshot as ProposalSnapshot | null) || null;
      if (proposal && m.proposal_id) {
        const pid = String(m.proposal_id);
        if (revertedMap.has(pid)) {
          proposal = {
            ...proposal,
            confirmed: undefined,
            reverted: revertedMap.get(pid)!,
          };
        } else if (confirmedMap.has(pid)) {
          const cInfo = confirmedMap.get(pid)!;
          const liveVersion = quoteVersionMap.get(cInfo.quoteId);
          const canRevert =
            cInfo.postVersion !== null &&
            liveVersion !== undefined &&
            liveVersion === cInfo.postVersion;
          const pdfSuffix = cInfo.includePricing ? '' : '?pricing=false';
          proposal = {
            ...proposal,
            confirmed: {
              quoteId: cInfo.quoteId,
              mode: cInfo.mode,
              includePricing: cInfo.includePricing,
              postVersion: cInfo.postVersion,
              wasCreated: cInfo.wasCreated,
              canRevert,
              calculatorUrl: `/calculator?quoteId=${encodeURIComponent(cInfo.quoteId)}`,
              pdfUrl: cInfo.mode === 'pdf' ? `/api/quotes/${encodeURIComponent(cInfo.quoteId)}/pdf${pdfSuffix}` : null,
            },
          };
        }
      }
      return {
        id: String(m.id),
        role: m.role as 'user' | 'assistant',
        content: String(m.content),
        createdAt: String(m.created_at),
        edited: Boolean(m.edited),
        replyTo: (m.reply_preview as { id: string; role: 'user' | 'assistant'; content: string } | null) || null,
        proposal,
        audioPath: m.audio_path ? String(m.audio_path) : null,
        audioDurationSec: m.audio_duration_sec !== null && m.audio_duration_sec !== undefined ? Number(m.audio_duration_sec) : null,
        reasoning: m.reasoning ? String(m.reasoning) : null,
        toolTrace: Array.isArray(m.tool_trace) ? m.tool_trace : null,
      };
    });

    return c.json({ conversation: conv, messages });
  } catch (err) {
    logJson('error', { requestId: c.get('requestId'), event: 'ai_get_conv_error', message: (err as Error).message });
    return c.json({ error: 'Failed to fetch conversation' }, 500);
  }
});

// DELETE /api/ai/conversations/:id — remove linked voice blobs + conversation & messages
agentRoutes.delete('/conversations/:id', async (c) => {
  const actor = c.get('actor')!;
  const convId = c.req.param('id');
  try {
    const db = createUserSupabase(c.env, actor.accessToken);
    // B8: Read active_run_id first so we release any AI lock and terminate the running Cloudflare Workflow before deleting
    const { data: convRow } = await db
      .from('ai_conversations')
      .select('id, active_run_id')
      .eq('id', convId)
      .eq('user_id', actor.userId)
      .maybeSingle();

    if (convRow?.active_run_id) {
      const activeRunId = String(convRow.active_run_id);
      await LockService.releaseAiLock(c.env, { conversationId: convId, runId: activeRunId }).catch(() => null);
      if (c.env.QUOTE_AGENT_WORKFLOW) {
        try {
          const instance = await c.env.QUOTE_AGENT_WORKFLOW.get(activeRunId);
          await instance.terminate();
        } catch {
          // Workflow may already have exited
        }
      }
    } else {
      await LockService.releaseAiLock(c.env, { conversationId: convId }).catch(() => null);
    }

    const { data: audioRows } = await db
      .from('ai_messages')
      .select('audio_path')
      .eq('conversation_id', convId)
      .eq('user_id', actor.userId)
      .not('audio_path', 'is', null);

    const pathsToDelete = (audioRows || [])
      .map((r) => String(r.audio_path || ''))
      .filter((p) => p.length > 0);

    if (pathsToDelete.length > 0) {
      await db.storage.from(VOICE_BUCKET).remove(pathsToDelete).catch(() => null);
    }

    const { error } = await db.from('ai_conversations').delete().eq('id', convId).eq('user_id', actor.userId);
    if (error) throw error;
    return c.json({ success: true });
  } catch {
    return c.json({ error: 'Failed to delete conversation' }, 500);
  }
});

// POST /api/ai/conversations/:id/messages — atomic 409 lock, save user message & launch durable Cloudflare Workflow (202)
agentRoutes.post('/conversations/:id/messages', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  const convId = c.req.param('id');

  try {
    const { content, quoteId, audioPath, audioDurationSec, replyTo } = SendMessageSchema.parse(await c.req.json());

    if (audioPath && !isValidUserAudioPath(actor.userId, audioPath)) {
      return c.json({ error: 'Invalid audio attachment path' }, 400);
    }

    const db = createUserSupabase(c.env, actor.accessToken);

    const { data: conv, error: convErr } = await db
      .from('ai_conversations')
      .select('id, title, quote_id, status')
      .eq('id', convId)
      .eq('user_id', actor.userId)
      .maybeSingle();

    if (convErr || !conv) {
      return c.json({ error: 'Conversation not found' }, 404);
    }

    const runId = crypto.randomUUID();
    const shouldAutoTitle = conv.title === 'New Quote Chat';
    const effectiveTargetQuoteId = quoteId || (conv.quote_id ? String(conv.quote_id) : null);

    // B4 + B10: Verify quote access & acquire AI lock BEFORE flipping conversation to running
    let acquiredAiLock = false;
    if (effectiveTargetQuoteId) {
      const aiLock = await LockService.acquireAiLock(
        c.env,
        effectiveTargetQuoteId,
        actor.userId,
        convId,
        runId,
        300
      );
      if (!aiLock.acquired) {
        if (aiLock.code === 'NOT_FOUND') {
          return c.json({ error: 'Target quote not found' }, 404);
        }
        if (aiLock.code === 'FORBIDDEN') {
          return c.json({ error: 'You do not have permission to edit this quote.' }, 403);
        }
        return c.json(
          {
            error:
              aiLock.holderType === 'ai'
                ? 'Another Dalibor run is already working on this quote.'
                : `${aiLock.holderName || 'Another teammate'} is currently editing this quote. Request takeover or wait until they finish.`,
            code: 'LOCKED',
            holderType: aiLock.holderType || 'human',
            holderName: aiLock.holderName ?? null,
          },
          423
        );
      }
      acquiredAiLock = true;
    }

    const nowIso = new Date().toISOString();
    const staleHeartbeatIso = new Date(Date.now() - 6 * 60 * 1000).toISOString();
    const initialProgress: AgentProgressState = {
      phase: 'starting',
      label: 'Starting Dalibor...',
      updatedAt: nowIso,
      steps: [],
    };

    // B10 + M7: Atomic concurrency lock (also reclaims zombie runs stale > 6 min) and persists scoped quote_id
    const { data: lockedConv, error: lockErr } = await db
      .from('ai_conversations')
      .update({
        status: 'running',
        active_run_id: runId,
        progress: initialProgress,
        last_heartbeat_at: nowIso,
        last_error: null,
        ...(effectiveTargetQuoteId && !conv.quote_id ? { quote_id: effectiveTargetQuoteId } : {}),
        ...(shouldAutoTitle ? { title: buildInitialTitle(content) } : {}),
        updated_at: nowIso,
      })
      .eq('id', convId)
      .eq('user_id', actor.userId)
      .or(`status.neq.running,last_heartbeat_at.lt.${staleHeartbeatIso}`)
      .select('id, quote_id')
      .maybeSingle();

    if (lockErr || !lockedConv) {
      if (acquiredAiLock) {
        await LockService.releaseAiLock(c.env, { quoteId: effectiveTargetQuoteId, conversationId: convId, runId }).catch(
          () => null
        );
      }
      if (lockErr) throw lockErr;
      return c.json(
        {
          error: 'Dalibor is still working on your previous request. Please wait until it finishes.',
          code: 'CONVERSATION_RUNNING',
        },
        409
      );
    }

    const storedContent = replyTo
      ? `[Replying to ${replyTo.role}: "${replyTo.content.slice(0, 200)}"]\n${content}`
      : content;

    const { data: userMsgRow, error: msgErr } = await db
      .from('ai_messages')
      .insert({
        conversation_id: convId,
        user_id: actor.userId,
        role: 'user',
        content: storedContent,
        reply_to_id: replyTo?.id && /^[0-9a-f-]{36}$/i.test(replyTo.id) ? replyTo.id : null,
        reply_preview: replyTo || null,
        audio_path: audioPath || null,
        audio_duration_sec: audioPath && audioDurationSec !== undefined ? audioDurationSec : null,
      })
      .select('id, role, content, edited, reply_preview, audio_path, audio_duration_sec, created_at')
      .single();

    if (msgErr) {
      // Release lock if user message insert failed
      await db
        .from('ai_conversations')
        .update({ status: 'idle', active_run_id: null, progress: null })
        .eq('id', convId)
        .eq('active_run_id', runId);
      await LockService.releaseAiLock(c.env, {
        quoteId: effectiveTargetQuoteId,
        conversationId: convId,
        runId,
      }).catch(() => null);
      throw msgErr;
    }

    try {
      await triggerWorkflowOrFallback(c.env, c.executionCtx, {
        conversationId: convId,
        userId: actor.userId,
        actorRole: actor.role,
        runId,
        targetQuoteId: effectiveTargetQuoteId,
      });
    } catch (dispatchErr) {
      // Roll back orphaned 'running' lock if workflow dispatch fails
      await db
        .from('ai_conversations')
        .update({
          status: 'error',
          active_run_id: null,
          progress: null,
          last_error: 'Failed to start Dalibor. Please click Retry.',
          updated_at: new Date().toISOString(),
        })
        .eq('id', convId)
        .eq('active_run_id', runId);
      await LockService.releaseAiLock(c.env, {
        quoteId: effectiveTargetQuoteId,
        conversationId: convId,
        runId,
      }).catch(() => null);
      throw dispatchErr;
    }

    logJson('info', {
      requestId,
      event: 'ai_workflow_dispatched',
      conversationId: convId,
      runId,
      actorUserId: actor.userId,
    });

    return c.json(
      {
        conversationId: convId,
        runId,
        status: 'running',
        userMessage: {
          id: String(userMsgRow.id),
          role: 'user',
          content: String(userMsgRow.content),
          createdAt: String(userMsgRow.created_at),
          edited: false,
          replyTo: replyTo || null,
          proposal: null,
          audioPath: userMsgRow.audio_path ? String(userMsgRow.audio_path) : null,
          audioDurationSec:
            userMsgRow.audio_duration_sec !== null && userMsgRow.audio_duration_sec !== undefined
              ? Number(userMsgRow.audio_duration_sec)
              : null,
          reasoning: null,
          toolTrace: null,
        },
      },
      202
    );
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid message payload', issues: err.issues }, 400);
    }
    logJson('error', { requestId, event: 'ai_send_message_error', message: (err as Error).message });
    return c.json({ error: 'Failed to submit message' }, 500);
  }
});

// PATCH /api/ai/messages/:id — persist message edits (+ optional re-run via Workflow)
agentRoutes.patch('/messages/:id', async (c) => {
  const actor = c.get('actor')!;
  const messageId = c.req.param('id');
  try {
    const { content, resend } = EditMessageSchema.parse(await c.req.json());
    const db = createUserSupabase(c.env, actor.accessToken);

    const { data: msg, error: updateErr } = await db
      .from('ai_messages')
      .update({ content, edited: true })
      .eq('id', messageId)
      .eq('user_id', actor.userId)
      .select('id, conversation_id, content, edited, created_at')
      .maybeSingle();

    if (updateErr || !msg) {
      return c.json({ error: 'Message not found' }, 404);
    }

    if (resend) {
      const runId = crypto.randomUUID();
      const nowIso = new Date().toISOString();
      const initialProgress: AgentProgressState = {
        phase: 'starting',
        label: 'Restarting Dalibor with updated message...',
        updatedAt: nowIso,
        steps: [],
      };
      const staleHeartbeatIso = new Date(Date.now() - 6 * 60 * 1000).toISOString();
      const { data: lockedConv, error: lockErr } = await db
        .from('ai_conversations')
        .update({
          status: 'running',
          active_run_id: runId,
          progress: initialProgress,
          last_heartbeat_at: nowIso,
          last_error: null,
          updated_at: nowIso,
        })
        .eq('id', msg.conversation_id)
        .eq('user_id', actor.userId)
        .or(`status.neq.running,last_heartbeat_at.lt.${staleHeartbeatIso}`)
        .select('id, quote_id')
        .maybeSingle();

      if (lockErr) throw lockErr;
      if (!lockedConv) {
        return c.json(
          { error: 'Dalibor is still working on this conversation. Wait or cancel before re-running.', code: 'CONVERSATION_RUNNING' },
          409
        );
      }

      const resendTargetQuoteId = lockedConv.quote_id ? String(lockedConv.quote_id) : null;
      if (resendTargetQuoteId) {
        try {
          const aiLock = await LockService.acquireAiLock(
            c.env,
            resendTargetQuoteId,
            actor.userId,
            String(msg.conversation_id),
            runId,
            300
          );
          if (!aiLock.acquired) {
            await db
              .from('ai_conversations')
              .update({ status: 'idle', active_run_id: null, progress: null })
              .eq('id', msg.conversation_id)
              .eq('active_run_id', runId);
            if (aiLock.code === 'FORBIDDEN') return c.json({ error: 'You do not have permission to edit this quote.' }, 403);
            if (aiLock.code === 'NOT_FOUND') return c.json({ error: 'Target quote not found.' }, 404);
            return c.json(
              {
                error: `${aiLock.holderName || 'Another teammate'} is currently editing this quote.`,
                code: 'LOCKED',
                holderType: aiLock.holderType || 'human',
                holderName: aiLock.holderName ?? null,
              },
              423
            );
          }
        } catch (lockCallErr) {
          await db
            .from('ai_conversations')
            .update({ status: 'idle', active_run_id: null, progress: null })
            .eq('id', msg.conversation_id)
            .eq('active_run_id', runId);
          throw lockCallErr;
        }
      }

      try {
        await triggerWorkflowOrFallback(c.env, c.executionCtx, {
          conversationId: String(msg.conversation_id),
          userId: actor.userId,
          actorRole: actor.role,
          runId,
          targetQuoteId: resendTargetQuoteId,
        });
      } catch (dispatchErr) {
        await db
          .from('ai_conversations')
          .update({
            status: 'error',
            active_run_id: null,
            progress: null,
            last_error: 'Failed to restart Dalibor. Please click Retry.',
            updated_at: new Date().toISOString(),
          })
          .eq('id', msg.conversation_id)
          .eq('active_run_id', runId);
        await LockService.releaseAiLock(c.env, {
          quoteId: resendTargetQuoteId,
          conversationId: String(msg.conversation_id),
          runId,
        }).catch(() => null);
        throw dispatchErr;
      }

      return c.json({ success: true, message: msg, status: 'running', runId }, 202);
    }

    return c.json({ success: true, message: msg });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid edit payload', issues: err.issues }, 400);
    }
    return c.json({ error: 'Failed to update message' }, 500);
  }
});

// POST /api/ai/conversations/:id/cancel — cancel an active run and fence workflow completion
agentRoutes.post('/conversations/:id/cancel', async (c) => {
  const actor = c.get('actor')!;
  const convId = c.req.param('id');
  try {
    const db = createUserSupabase(c.env, actor.accessToken);
    const { data: conv, error: fetchErr } = await db
      .from('ai_conversations')
      .select('id, status, active_run_id')
      .eq('id', convId)
      .eq('user_id', actor.userId)
      .maybeSingle();

    if (fetchErr || !conv) return c.json({ error: 'Conversation not found' }, 404);
    if (conv.status !== 'running' || !conv.active_run_id) {
      return c.json({ success: true, alreadyIdle: true });
    }

    const activeRunId = String(conv.active_run_id);
    const { error: updErr } = await db
      .from('ai_conversations')
      .update({
        status: 'idle',
        active_run_id: null,
        progress: null,
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', convId)
      .eq('active_run_id', activeRunId);
    if (updErr) throw updErr;

    await LockService.releaseAiLock(c.env, {
      conversationId: convId,
      runId: activeRunId,
    }).catch(() => null);

    if (c.env.QUOTE_AGENT_WORKFLOW) {
      try {
        const instance = await c.env.QUOTE_AGENT_WORKFLOW.get(activeRunId);
        await instance.terminate();
      } catch {
        // Instance may already have exited; DB fencing above prevents stale writes
      }
    }

    return c.json({ success: true, cancelledRunId: activeRunId });
  } catch (err) {
    logJson('error', { requestId: c.get('requestId'), event: 'ai_cancel_error', message: (err as Error).message });
    return c.json({ error: 'Failed to cancel run' }, 500);
  }
});

// POST /api/ai/conversations/:id/retry — re-trigger Workflow on the latest user prompt
agentRoutes.post('/conversations/:id/retry', async (c) => {
  const actor = c.get('actor')!;
  const convId = c.req.param('id');
  try {
    const db = createUserSupabase(c.env, actor.accessToken);
    const { data: conv } = await db
      .from('ai_conversations')
      .select('id')
      .eq('id', convId)
      .eq('user_id', actor.userId)
      .maybeSingle();
    if (!conv) return c.json({ error: 'Conversation not found' }, 404);

    const runId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const staleHeartbeatIso = new Date(Date.now() - 6 * 60 * 1000).toISOString();
    const initialProgress: AgentProgressState = {
      phase: 'starting',
      label: 'Retrying request with Dalibor...',
      updatedAt: nowIso,
      steps: [],
    };
    const { data: lockedConv, error: lockErr } = await db
      .from('ai_conversations')
      .update({
        status: 'running',
        active_run_id: runId,
        progress: initialProgress,
        last_heartbeat_at: nowIso,
        last_error: null,
        updated_at: nowIso,
      })
      .eq('id', convId)
      .eq('user_id', actor.userId)
      .or(`status.neq.running,last_heartbeat_at.lt.${staleHeartbeatIso}`)
      .select('id, quote_id')
      .maybeSingle();

    if (lockErr) throw lockErr;
    if (!lockedConv) {
      return c.json({ error: 'Dalibor is already working on this conversation.', code: 'CONVERSATION_RUNNING' }, 409);
    }

    const retryTargetQuoteId = lockedConv.quote_id ? String(lockedConv.quote_id) : null;
    if (retryTargetQuoteId) {
      try {
        const aiLock = await LockService.acquireAiLock(
          c.env,
          retryTargetQuoteId,
          actor.userId,
          convId,
          runId,
          300
        );
        if (!aiLock.acquired) {
          await db
            .from('ai_conversations')
            .update({ status: 'idle', active_run_id: null, progress: null })
            .eq('id', convId)
            .eq('active_run_id', runId);
          if (aiLock.code === 'FORBIDDEN') return c.json({ error: 'You do not have permission to edit this quote.' }, 403);
          if (aiLock.code === 'NOT_FOUND') return c.json({ error: 'Target quote not found.' }, 404);
          return c.json(
            {
              error: `${aiLock.holderName || 'Another teammate'} is currently editing this quote.`,
              code: 'LOCKED',
              holderType: aiLock.holderType || 'human',
              holderName: aiLock.holderName ?? null,
            },
            423
          );
        }
      } catch (lockCallErr) {
        await db
          .from('ai_conversations')
          .update({ status: 'idle', active_run_id: null, progress: null })
          .eq('id', convId)
          .eq('active_run_id', runId);
        throw lockCallErr;
      }
    }

    try {
      await triggerWorkflowOrFallback(c.env, c.executionCtx, {
        conversationId: convId,
        userId: actor.userId,
        actorRole: actor.role,
        runId,
        targetQuoteId: retryTargetQuoteId,
      });
    } catch (dispatchErr) {
      await db
        .from('ai_conversations')
        .update({
          status: 'error',
          active_run_id: null,
          progress: null,
          last_error: 'Failed to restart Dalibor. Please try again.',
          updated_at: new Date().toISOString(),
        })
        .eq('id', convId)
        .eq('active_run_id', runId);
      await LockService.releaseAiLock(c.env, {
        quoteId: retryTargetQuoteId,
        conversationId: convId,
        runId,
      }).catch(() => null);
      throw dispatchErr;
    }

    return c.json({ conversationId: convId, runId, status: 'running' }, 202);
  } catch (err) {
    logJson('error', { requestId: c.get('requestId'), event: 'ai_retry_error', message: (err as Error).message });
    return c.json({ error: 'Failed to retry run' }, 500);
  }
});

// Legacy synchronous endpoint kept for backward compatibility
agentRoutes.post('/chat', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  let acquiredQuoteId: string | null = null;
  let acquiredRunId: string | null = null;
  try {
    const { message, quoteId, history } = AgentChatSchema.parse(await c.req.json());
    if (quoteId) {
      const syncRunId = crypto.randomUUID();
      const lockRes = await LockService.acquireAiLock(c.env, quoteId, actor.userId, null, syncRunId, 300);
      if (!lockRes.acquired) {
        if (lockRes.code === 'FORBIDDEN') {
          return c.json({ error: 'Access forbidden to this quote' }, 403);
        }
        if (lockRes.code === 'NOT_FOUND') {
          return c.json({ error: 'Quote not found' }, 404);
        }
        return c.json(
          {
            error: `Quote is currently being edited by ${lockRes.holderName || 'another editor'}.`,
            code: 'QUOTE_LOCKED',
            holderType: lockRes.holderType,
            holderName: lockRes.holderName,
            lockEpoch: lockRes.lockEpoch,
          },
          423
        );
      }
      acquiredQuoteId = quoteId;
      acquiredRunId = syncRunId;
    }
    const result = await executeAgentTurn(c.env, {
      userId: actor.userId,
      actorRole: actor.role,
      allowedSeries: actor.allowedSeries,
      history: [...history, { role: 'user', content: message }],
      targetQuoteId: quoteId || null,
      requestId,
    });
    return c.json({ reply: result.reply, proposal: result.proposal });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid chat request', issues: err.issues }, 400);
    }
    return c.json({ error: (err as Error).message || 'AI quoting request failed' }, 500);
  } finally {
    if (acquiredQuoteId && acquiredRunId) {
      await LockService.releaseAiLock(c.env, { quoteId: acquiredQuoteId, runId: acquiredRunId }).catch(() => null);
    }
  }
});

// GET /api/ai/proposals/:id — fetch full structured QuoteConfig[] + metadata for Embedded Calculator Draft Apply
agentRoutes.get('/proposals/:id', async (c) => {
  const actor = c.get('actor')!;
  const proposalId = c.req.param('id');
  if (!/^[0-9a-f-]{36}$/i.test(proposalId)) {
    return c.json({ error: 'Proposal not found' }, 404);
  }
  try {
    const db = createUserSupabase(c.env, actor.accessToken);
    const { data: proposal, error } = await db
      .from('ai_pending_proposals')
      .select('id, user_id, target_quote_id, proposal_payload, computed_total, catalog_version, status, expires_at')
      .eq('id', proposalId)
      .maybeSingle();

    if (error || !proposal) {
      return c.json({ error: 'Proposal not found or access forbidden' }, 404);
    }
    if (proposal.user_id !== actor.userId && !hasRoleAtLeast(actor.role, 'admin')) {
      return c.json({ error: 'Access forbidden' }, 403);
    }

    const parsed = SaveQuotePayloadSchema.safeParse(proposal.proposal_payload);
    if (!parsed.success) {
      return c.json({ error: 'Stored proposal payload is invalid' }, 422);
    }

    assertAllowedSeries(actor, parsed.data.options || []);

    const p = parsed.data;
    return c.json({
      proposalId: String(proposal.id),
      targetQuoteId: proposal.target_quote_id ? String(proposal.target_quote_id) : null,
      status: String(proposal.status),
      expiresAt: String(proposal.expires_at),
      catalogVersion: String(proposal.catalog_version),
      computedTotal: Number(proposal.computed_total || 0),
      meta: {
        quoteName: p.quoteName || undefined,
        customerName: p.customerName || undefined,
        email: p.email || undefined,
        phone: p.phone || undefined,
        address: p.address || undefined,
        city: p.city || undefined,
        province: p.province || undefined,
        postalCode: p.postalCode || undefined,
        notes: p.notes || undefined,
      },
      options: p.options || [],
    });
  } catch (err) {
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code, disallowedSeries: err.disallowedSeries }, 403);
    }
    logJson('error', { requestId: c.get('requestId'), event: 'ai_get_proposal_error', message: (err as Error).message });
    return c.json({ error: 'Failed to load proposal' }, 500);
  }
});

// POST /api/ai/proposals/:id/confirm — atomic, idempotent commit endpoint (supports save | link | pdf)
agentRoutes.post('/proposals/:id/confirm', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  const proposalId = c.req.param('id');
  const db = createUserSupabase(c.env, actor.accessToken);
  let claimedPending = false;

  try {
    const { mode, includePricing, sessionId, lockEpoch } = AgentConfirmSchema.parse(await c.req.json());

    const { data: proposal, error: fetchErr } = await db
      .from('ai_pending_proposals')
      .select('*')
      .eq('id', proposalId)
      .maybeSingle();

    if (fetchErr || !proposal) {
      return c.json({ error: 'Proposal not found or access forbidden' }, 404);
    }

    if (proposal.user_id !== actor.userId && !hasRoleAtLeast(actor.role, 'admin')) {
      return c.json({ error: 'Access forbidden' }, 403);
    }

    if (proposal.status === 'confirmed' && proposal.result_quote_id) {
      const qid = String(proposal.result_quote_id);
      const savedIncludePricing = proposal.confirmed_include_pricing !== false;
      const effectivePricing = mode === 'pdf' ? includePricing : savedIncludePricing;
      const pdfSuffix = effectivePricing ? '' : '?pricing=false';
      return c.json({
        success: true,
        quoteId: qid,
        mode,
        includePricing: effectivePricing,
        postVersion: proposal.post_version !== null && proposal.post_version !== undefined ? Number(proposal.post_version) : null,
        wasCreated: Boolean(proposal.was_created),
        calculatorUrl: `/calculator?quoteId=${encodeURIComponent(qid)}`,
        pdfUrl: mode === 'pdf' ? `/api/quotes/${encodeURIComponent(qid)}/pdf${pdfSuffix}` : null,
      });
    }

    if (proposal.status === 'reverted') {
      return c.json({ error: 'This proposal was already reverted.' }, 409);
    }

    const staleConfirmCutoff = new Date(Date.now() - 60 * 1000).toISOString();
    const isStuckConfirming =
      proposal.status === 'confirming' &&
      proposal.confirming_started_at &&
      new Date(String(proposal.confirming_started_at)).getTime() < Date.now() - 60 * 1000;

    if (proposal.status === 'confirming' && !isStuckConfirming) {
      return c.json({ error: 'This proposal is already being saved. Please wait a moment.' }, 409);
    }

    if ((proposal.status !== 'pending' && !isStuckConfirming) || new Date(proposal.expires_at).getTime() < Date.now()) {
      return c.json({ error: 'Proposal has expired. Please ask Dalibor for a fresh quote proposal.' }, 410);
    }

    // B10: Atomic TOCTOU guard claiming `pending` (or stale >60s `confirming`) -> `confirming`
    const { data: claimed, error: claimErr } = await db
      .from('ai_pending_proposals')
      .update({ status: 'confirming', confirming_started_at: new Date().toISOString() })
      .eq('id', proposalId)
      .or(`status.eq.pending,and(status.eq.confirming,confirming_started_at.lt.${staleConfirmCutoff})`)
      .select('id')
      .maybeSingle();

    if (claimErr) throw claimErr;
    if (!claimed) {
      return c.json({ error: 'This proposal is already being saved. Please wait a moment.' }, 409);
    }
    claimedPending = true;

    const payload = SaveQuotePayloadSchema.parse(proposal.proposal_payload);
    assertAllowedSeries(actor, payload.options || []);
    let savedQuoteId: string;
    let postVersion: number | null = null;
    let wasCreated = false;
    let preSnapshot: Record<string, unknown> | null = null;

    if (proposal.target_quote_id) {
      const targetId = String(proposal.target_quote_id);
      const { data: existingRow, error: existingErr } = await db
        .from('quotes')
        .select(
          'id, series, status, quote_name, customer_name, email, phone, address, city, province, postal_code, notes, config, options, total, saved_total, catalog_version, version'
        )
        .eq('id', targetId)
        .maybeSingle();
      if (existingErr) throw existingErr;
      if (!existingRow) {
        await db.from('ai_pending_proposals').update({ status: 'pending' }).eq('id', proposalId).eq('status', 'confirming');
        claimedPending = false;
        return c.json({ error: 'Target quote not found or access forbidden' }, 404);
      }

      const expectedVersion =
        proposal.target_quote_version !== null && proposal.target_quote_version !== undefined
          ? Number(proposal.target_quote_version)
          : Number(existingRow.version ?? 1);

      preSnapshot = {
        series: existingRow.series,
        status: existingRow.status,
        quote_name: existingRow.quote_name,
        customer_name: existingRow.customer_name,
        email: existingRow.email,
        phone: existingRow.phone,
        address: existingRow.address,
        city: existingRow.city,
        province: existingRow.province,
        postal_code: existingRow.postal_code,
        notes: existingRow.notes,
        config: existingRow.config,
        options: existingRow.options,
        total: existingRow.total,
        saved_total: existingRow.saved_total,
        catalog_version: existingRow.catalog_version,
      };

      const updated = await QuoteService.updateQuote(
        c.env,
        actor,
        targetId,
        {
          ...payload,
          expectedVersion,
          sessionId: sessionId ?? undefined,
          lockEpoch: lockEpoch ?? undefined,
        },
        {
          preserveExistingMeta: true,
          // Standalone AI Assistant has no Calculator tab session; still enforces other-user/AI locks
          requireSessionWhenLocked: Boolean(sessionId),
        }
      );
      if (!updated) {
        await db.from('ai_pending_proposals').update({ status: 'pending', confirming_started_at: null }).eq('id', proposalId).eq('status', 'confirming');
        claimedPending = false;
        return c.json({ error: 'Target quote not found or access forbidden' }, 404);
      }
      savedQuoteId = String(updated.quote.id);
      postVersion = Number(updated.quote.version ?? expectedVersion + 1);
      wasCreated = false;
      // B10: Quote mutation succeeded — never roll proposal back to 'pending' after this point
      claimedPending = false;
    } else {
      // B10: Use deterministic explicitId = proposalId so retries can never create duplicate quotes
      let created;
      try {
        created = await QuoteService.createQuote(c.env, actor, payload, proposalId);
      } catch (createErr) {
        if ((createErr as { code?: string })?.code === '23505') {
          const existing = await QuoteService.getQuoteHydrated(c.env, actor, proposalId);
          if (!existing) throw createErr;
          created = { quote: existing.quote };
        } else {
          throw createErr;
        }
      }
      savedQuoteId = String(created.quote.id);
      postVersion = Number(created.quote.version ?? 1);
      wasCreated = true;
      claimedPending = false;
    }

    const { error: confirmUpdErr } = await db
      .from('ai_pending_proposals')
      .update({
        status: 'confirmed',
        confirmed_mode: mode,
        confirmed_include_pricing: includePricing,
        result_quote_id: savedQuoteId,
        pre_snapshot: preSnapshot,
        post_version: postVersion,
        was_created: wasCreated,
      })
      .eq('id', proposalId)
      .eq('status', 'confirming');
    if (confirmUpdErr) throw confirmUpdErr;
    claimedPending = false;

    const { error: auditErr } = await db.from('ai_audit_logs').insert({
      user_id: actor.userId,
      actor_role: actor.role,
      action: proposal.target_quote_id ? 'ai_quote_updated' : 'ai_quote_created',
      proposal_id: proposalId,
      quote_id: savedQuoteId,
      metadata: {
        mode,
        includePricing,
        catalogVersion: proposal.catalog_version,
        computedTotal: proposal.computed_total,
        postVersion,
        wasCreated,
      },
    });
    if (auditErr) {
      logJson('warn', { requestId, event: 'ai_audit_insert_failed', message: auditErr.message, proposalId });
    }

    logJson('info', {
      requestId,
      event: 'ai_proposal_confirmed',
      actorUserId: actor.userId,
      actorRole: actor.role,
      proposalId,
      quoteId: savedQuoteId,
      mode,
      includePricing,
      postVersion,
      wasCreated,
    });

    const pdfSuffix = includePricing ? '' : '?pricing=false';
    return c.json({
      success: true,
      quoteId: savedQuoteId,
      mode,
      includePricing,
      postVersion,
      wasCreated,
      calculatorUrl: `/calculator?quoteId=${encodeURIComponent(savedQuoteId)}`,
      pdfUrl: mode === 'pdf' ? `/api/quotes/${encodeURIComponent(savedQuoteId)}/pdf${pdfSuffix}` : null,
    });
  } catch (err) {
    if (claimedPending) {
      await db
        .from('ai_pending_proposals')
        .update({ status: 'pending' })
        .eq('id', proposalId)
        .eq('status', 'confirming');
    }
    if (err instanceof QuoteLockedError) {
      return c.json(
        {
          error: err.message,
          code: err.code,
          holderType: err.holderType,
          holderName: err.holderName,
          lockEpoch: err.lockEpoch,
        },
        423
      );
    }
    const status = (err as { status?: number })?.status;
    if (status === 409) {
      return c.json(
        {
          error:
            'This quote was edited after Dalibor created the proposal. Ask Dalibor to refresh the proposal or save from the Calculator.',
          code: 'QUOTE_VERSION_CONFLICT',
        },
        409
      );
    }
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code, disallowedSeries: err.disallowedSeries }, 403);
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: 'Invalid confirmation mode', issues: err.issues }, 400);
    }
    logJson('error', { requestId, event: 'ai_confirm_error', message: (err as Error).message });
    return c.json({ error: 'Failed to confirm quote proposal' }, 500);
  }
});

// POST /api/ai/proposals/:id/revert — version-, lock-, and series-checked undo for both newly created and edited quotes
agentRoutes.post('/proposals/:id/revert', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  const proposalId = c.req.param('id');

  try {
    const rawBody = await c.req.json().catch(() => ({}));
    const { sessionId, lockEpoch } = AgentRevertSchema.parse(rawBody);
    const db = createUserSupabase(c.env, actor.accessToken);
    const { data: proposal, error: fetchErr } = await db
      .from('ai_pending_proposals')
      .select('id, user_id, status, result_quote_id, pre_snapshot, post_version, was_created')
      .eq('id', proposalId)
      .maybeSingle();

    if (fetchErr || !proposal) {
      return c.json({ error: 'Proposal not found or access forbidden' }, 404);
    }
    if (proposal.user_id !== actor.userId && !hasRoleAtLeast(actor.role, 'admin')) {
      return c.json({ error: 'Access forbidden' }, 403);
    }
    if (proposal.status === 'reverted') {
      return c.json({ success: true, alreadyReverted: true, wasCreated: Boolean(proposal.was_created) });
    }
    if (proposal.status !== 'confirmed' || !proposal.result_quote_id) {
      return c.json({ error: 'Only saved proposals can be reverted.' }, 400);
    }

    const quoteId = String(proposal.result_quote_id);
    const expectedVersion =
      proposal.post_version !== null && proposal.post_version !== undefined ? Number(proposal.post_version) : null;

    if (expectedVersion === null) {
      return c.json({ error: 'This proposal predates revert support and cannot be undone automatically.' }, 409);
    }

    // B7: Enforce exclusive write lock before deleting or restoring the quote
    await LockService.assertWriteLock(
      c.env,
      quoteId,
      actor.userId,
      sessionId ?? null,
      lockEpoch ?? null,
      Boolean(sessionId)
    );

    const { data: currentQuote, error: quoteErr } = await db
      .from('quotes')
      .select('id, version, created_by, assigned_to')
      .eq('id', quoteId)
      .maybeSingle();
    if (quoteErr) throw quoteErr;

    if (!currentQuote) {
      if (proposal.was_created) {
        await db
          .from('ai_pending_proposals')
          .update({ status: 'reverted', reverted_at: new Date().toISOString() })
          .eq('id', proposalId)
          .eq('status', 'confirmed');
        return c.json({ success: true, quoteId, wasCreated: true });
      }
      return c.json({ error: 'Target quote no longer exists.' }, 404);
    }

    if (Number(currentQuote.version) !== expectedVersion) {
      return c.json(
        {
          error: 'This quote was modified after Dalibor saved it, so automatic revert is unavailable.',
          code: 'REVERT_VERSION_CONFLICT',
          currentVersion: Number(currentQuote.version),
          expectedVersion,
        },
        409
      );
    }

    if (proposal.was_created) {
      const deleted = await QuoteService.deleteQuote(c.env, actor, quoteId, {
        sessionId: sessionId ?? null,
        lockEpoch: lockEpoch ?? null,
      });
      if (!deleted) {
        return c.json({ error: 'Quote changed during revert or you lack delete permission.' }, 409);
      }
    } else {
      const pre = proposal.pre_snapshot as Record<string, unknown> | null;
      if (!pre || typeof pre !== 'object') {
        return c.json({ error: 'Previous quote snapshot is unavailable.' }, 409);
      }
      // B7: Validate actor still has series access for every door being restored
      const preOpts = Array.isArray(pre.options) ? (pre.options as Array<{ config?: { activeSeries?: string } }>) : [];
      if (preOpts.length > 0) {
        assertAllowedSeries(actor, preOpts);
      }
      const restoreFields: Record<string, unknown> = {
        series: pre.series,
        status: pre.status,
        quote_name: pre.quote_name,
        customer_name: pre.customer_name,
        email: pre.email,
        phone: pre.phone,
        address: pre.address,
        city: pre.city,
        province: pre.province,
        postal_code: pre.postal_code,
        notes: pre.notes,
        config: pre.config,
        options: pre.options,
        total: pre.total,
        saved_total: pre.saved_total,
        catalog_version: pre.catalog_version,
      };
      // B7: Use created_by / assigned_to instead of legacy user_id
      let updQ = db.from('quotes').update(restoreFields).eq('id', quoteId).eq('version', expectedVersion);
      if (!hasRoleAtLeast(actor.role, 'admin')) {
        updQ = updQ.or(`created_by.eq.${actor.userId},assigned_to.eq.${actor.userId}`);
      }
      const { data: restored, error: updErr } = await updQ.select('id, version').maybeSingle();
      if (updErr) throw updErr;
      if (!restored) {
        return c.json({ error: 'Quote changed during revert. Refresh and try again.' }, 409);
      }
    }

    const { error: propUpdErr } = await db
      .from('ai_pending_proposals')
      .update({ status: 'reverted', reverted_at: new Date().toISOString() })
      .eq('id', proposalId)
      .eq('status', 'confirmed');
    if (propUpdErr) throw propUpdErr;

    const { error: auditErr } = await db.from('ai_audit_logs').insert({
      user_id: actor.userId,
      actor_role: actor.role,
      action: 'ai_quote_reverted',
      proposal_id: proposalId,
      quote_id: proposal.was_created ? null : quoteId,
      metadata: { wasCreated: Boolean(proposal.was_created), revertedVersion: expectedVersion },
    });
    if (auditErr) {
      logJson('warn', { requestId, event: 'ai_audit_revert_failed', message: auditErr.message, proposalId });
    }

    return c.json({ success: true, quoteId, wasCreated: Boolean(proposal.was_created) });
  } catch (err) {
    if (err instanceof QuoteLockedError) {
      return c.json(
        {
          error: err.message,
          code: err.code,
          holderType: err.holderType,
          holderName: err.holderName,
          lockEpoch: err.lockEpoch,
        },
        423
      );
    }
    if (err instanceof AccessForbiddenError) {
      return c.json({ error: err.message, code: err.code, disallowedSeries: err.disallowedSeries }, 403);
    }
    logJson('error', { requestId, event: 'ai_revert_error', message: (err as Error).message });
    return c.json({ error: 'Failed to revert proposal' }, 500);
  }
});
