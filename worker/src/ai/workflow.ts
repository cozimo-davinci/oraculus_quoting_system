import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { NonRetryableError } from 'cloudflare:workflows';
import { SaveQuotePayloadSchema, renderDoorSvg } from '@sliding-doors/shared';
import type { Env, QuoteWorkflowParams } from '../env';
import { logJson } from '../env';
import { createAdminSupabase, fetchUserProfile } from '../auth/session';
import { LockService } from '../services/lockService';
import {
  executeAgentTurn,
  AgentRunCancelledError,
  type AgentProgressState,
  type ProposalSnapshot,
} from './engine';

/**
 * Durable Cloudflare Workflow for executing Dalibor quoting turns independently of browser connections.
 * Survives tab refreshes, closed browsers, and long reasoning turns (> 30s).
 *
 * All completion and error writes are fenced by `active_run_id = runId` so a cancelled or
 * superseded run can never persist stale messages or overwrite a newer run's status.
 */
export class QuoteAgentWorkflow extends WorkflowEntrypoint<Env, QuoteWorkflowParams> {
  async run(event: WorkflowEvent<QuoteWorkflowParams>, step: WorkflowStep): Promise<void> {
    const { conversationId, userId, runId, targetQuoteId } = event.payload;
    let lockedQuoteId: string | null = targetQuoteId || null;

    const writeProgress = async (progress: AgentProgressState): Promise<void> => {
      const db = createAdminSupabase(this.env);
      // Intentionally do NOT bump `updated_at` so progress writes never reset client poll windows.
      await db
        .from('ai_conversations')
        .update({
          progress,
          last_heartbeat_at: new Date().toISOString(),
        })
        .eq('id', conversationId)
        .eq('active_run_id', runId);

      if (lockedQuoteId) {
        await LockService.acquireAiLock(this.env, lockedQuoteId, userId, conversationId, runId, 300).catch(() => null);
      }
    };

    const isCancelled = async (): Promise<boolean> => {
      const db = createAdminSupabase(this.env);
      const { data } = await db
        .from('ai_conversations')
        .select('active_run_id, status')
        .eq('id', conversationId)
        .maybeSingle();
      if (!data) return true;
      return data.status !== 'running' || String(data.active_run_id || '') !== runId;
    };

    try {
      // Step 1: Load the NEWEST 20 messages + any confirmed quote IDs from Supabase Postgres
      const loadedContext = await step.do('load-conversation-history', async () => {
        if (await isCancelled()) {
          throw new NonRetryableError('Run cancelled before loading history');
        }

        const db = createAdminSupabase(this.env);
        const { data, error } = await db
          .from('ai_messages')
          .select('role, content, proposal_id, created_at')
          .eq('conversation_id', conversationId)
          .order('created_at', { ascending: false })
          .limit(20);
        if (error) throw error;

        // Reverse back to chronological order
        const rows = (data || []).reverse();
        const proposalIds = rows
          .map((r) => r.proposal_id as string | null)
          .filter((id): id is string => Boolean(id));

        const confirmedQuoteByProp = new Map<string, string>();
        let latestConfirmedQuoteId: string | null = null;
        if (proposalIds.length > 0) {
          const { data: props, error: propsErr } = await db
            .from('ai_pending_proposals')
            .select('id, status, result_quote_id')
            .in('id', proposalIds);
          if (propsErr) throw propsErr;
          for (const p of props || []) {
            if (p.status === 'confirmed' && p.result_quote_id) {
              confirmedQuoteByProp.set(String(p.id), String(p.result_quote_id));
            }
          }
        }

        const history = rows.map((row) => {
          const role = (row.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant';
          let content = String(row.content || '');
          const linkedQuoteId = row.proposal_id ? confirmedQuoteByProp.get(String(row.proposal_id)) : undefined;
          if (linkedQuoteId) {
            latestConfirmedQuoteId = linkedQuoteId;
            content += `\n[Confirmed and saved as quoteId: ${linkedQuoteId}]`;
          }
          return { role, content };
        });

        const { data: convMeta } = await db
          .from('ai_conversations')
          .select('quote_id')
          .eq('id', conversationId)
          .maybeSingle();

        const liveProfile = await fetchUserProfile(this.env, userId);
        const resolvedTargetQuoteId =
          targetQuoteId || (convMeta?.quote_id ? String(convMeta.quote_id) : null) || latestConfirmedQuoteId;

        if (resolvedTargetQuoteId) {
          const aiLock = await LockService.acquireAiLock(
            this.env,
            resolvedTargetQuoteId,
            userId,
            conversationId,
            runId,
            300
          );
          if (!aiLock.acquired) {
            if (aiLock.code === 'FORBIDDEN') {
              throw new NonRetryableError('You do not have permission to edit this quote.');
            }
            if (aiLock.code === 'LOCKED') {
              throw new NonRetryableError(
                aiLock.holderType === 'ai'
                  ? 'Another Dalibor run is already working on this quote.'
                  : `${aiLock.holderName || 'Another teammate'} is currently editing this quote. Try again once they finish or request takeover.`
              );
            }
          }
        }

        return {
          history,
          liveRole: liveProfile.role,
          liveAllowedSeries: liveProfile.allowedSeries,
          resolvedTargetQuoteId,
        };
      });

      lockedQuoteId = loadedContext.resolvedTargetQuoteId;

      // Step 2: Execute multi-turn Workers AI + pricing tools (omit SVGs from step output to stay well under 1 MiB)
      const turnResult = await step.do(
        'execute-ai-quoting-turn',
        {
          retries: { limit: 1, delay: '5 seconds', backoff: 'exponential' },
          timeout: '5 minutes',
        },
        async () => {
          try {
            return await executeAgentTurn(this.env, {
              userId,
              actorRole: loadedContext.liveRole,
              allowedSeries: loadedContext.liveAllowedSeries,
              history: loadedContext.history,
              targetQuoteId: loadedContext.resolvedTargetQuoteId,
              requestId: runId,
              includeSvgPreviews: false,
              onProgress: writeProgress,
              checkCancelled: isCancelled,
            });
          } catch (err) {
            if (err instanceof AgentRunCancelledError) {
              throw new NonRetryableError(err.message);
            }
            throw err;
          }
        }
      );

      // Step 3: Hydrate SVG previews & persist assistant reply (strictly fenced by active_run_id = runId)
      await step.do('persist-assistant-reply', async () => {
        if (await isCancelled()) return;

        const db = createAdminSupabase(this.env);
        let proposalToStore: ProposalSnapshot | null = turnResult.proposal;

        if (proposalToStore?.proposalId) {
          const { data: propRow } = await db
            .from('ai_pending_proposals')
            .select('proposal_payload')
            .eq('id', proposalToStore.proposalId)
            .maybeSingle();
          const parsed = propRow?.proposal_payload
            ? SaveQuotePayloadSchema.safeParse(propRow.proposal_payload)
            : null;
          if (parsed?.success && parsed.data.options) {
            const prefixBase = `ai-prop-${proposalToStore.proposalId.slice(0, 8)}`;
            proposalToStore = {
              ...proposalToStore,
              options: proposalToStore.options.map((opt, idx) => {
                const srcCfg = parsed.data.options?.[idx]?.config;
                return {
                  ...opt,
                  svg: srcCfg
                    ? renderDoorSvg(srcCfg, {
                        idPrefix: `${prefixBase}-${idx}`,
                        showDimensions: true,
                        maxHeight: null,
                      })
                    : opt.svg || '',
                };
              }),
            };
          }
        }

        // M7: Upsert with unique (conversation_id, run_id) so Cloudflare Workflow step retries never insert duplicate replies
        const { data: insertedMsg, error: msgErr } = await db
          .from('ai_messages')
          .upsert(
            {
              conversation_id: conversationId,
              user_id: userId,
              role: 'assistant',
              run_id: runId,
              content: turnResult.reply,
              proposal_id: proposalToStore?.proposalId || null,
              proposal_snapshot: proposalToStore || null,
              reasoning: turnResult.reasoning || null,
              tool_trace: turnResult.toolTrace.length > 0 ? turnResult.toolTrace : null,
            },
            { onConflict: 'conversation_id,run_id', ignoreDuplicates: true }
          )
          .select('id')
          .maybeSingle();
        if (msgErr) throw msgErr;

        const updates: Record<string, unknown> = {
          status: 'idle',
          active_run_id: null,
          progress: null,
          last_error: null,
          updated_at: new Date().toISOString(),
        };
        if (turnResult.suggestedTitle) {
          updates.title = turnResult.suggestedTitle.slice(0, 80);
        }

        const { data: updatedConv, error: convErr } = await db
          .from('ai_conversations')
          .update(updates)
          .eq('id', conversationId)
          .eq('active_run_id', runId)
          .select('id')
          .maybeSingle();

        if (convErr) throw convErr;

        // If another run or cancellation won the race while inserting, drop the orphaned assistant message
        if (!updatedConv && insertedMsg?.id) {
          await db.from('ai_messages').delete().eq('id', insertedMsg.id);
        }

        await LockService.releaseAiLock(this.env, {
          quoteId: lockedQuoteId,
          conversationId,
          runId,
        }).catch(() => null);
      });
    } catch (err) {
      const errMsg = (err as Error)?.message || 'Dalibor could not complete the request. Please retry.';
      // B10: Never match arbitrary error substrings like "cancelled" — check explicit cancel class or live DB cancellation
      const wasExplicitlyCancelled = err instanceof AgentRunCancelledError || (await isCancelled().catch(() => false));

      if (wasExplicitlyCancelled) {
        await LockService.releaseAiLock(this.env, {
          quoteId: lockedQuoteId,
          conversationId,
          runId,
        }).catch(() => null);
        logJson('info', {
          requestId: runId,
          event: 'quote_agent_workflow_cancelled',
          conversationId,
          actorUserId: userId,
        });
        return;
      }

      logJson('error', {
        requestId: runId,
        event: 'quote_agent_workflow_failed',
        conversationId,
        actorUserId: userId,
        message: errMsg,
      });

      await step.do('mark-conversation-error', async () => {
        const db = createAdminSupabase(this.env);
        await db
          .from('ai_conversations')
          .update({
            status: 'error',
            active_run_id: null,
            progress: null,
            last_error: errMsg,
            updated_at: new Date().toISOString(),
          })
          .eq('id', conversationId)
          .eq('active_run_id', runId);

        await LockService.releaseAiLock(this.env, {
          quoteId: lockedQuoteId,
          conversationId,
          runId,
        }).catch(() => null);
      });
    }
  }
}
