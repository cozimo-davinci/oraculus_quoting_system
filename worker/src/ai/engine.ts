import { z } from 'zod';
import {
  SaveQuotePayloadSchema,
  AI_DOOR_OPTION_JSON_SCHEMA,
  createDefaultQuoteConfig,
  getExpandedGlazingChoices,
  hasRoleAtLeast,
  normalizeStoredQuote,
  priceQuoteOptions,
  renderDoorSvg,
  type ActiveDoorSeries,
  type UserRole,
} from '@sliding-doors/shared';
import type { Env } from '../env';
import { logJson } from '../env';
import { createAdminSupabase } from '../auth/session';
import { assertAllowedSeries, getEffectiveAllowedSeries } from '../auth/access';
import { getActiveCatalog, listVaultDocs } from '../services/vaultService';

export interface ToolTraceEntry {
  name: string;
  status: 'ok' | 'error';
  durationMs: number;
  summary: string;
}

export interface AgentProgressStep {
  id: string;
  label: string;
  status: 'running' | 'ok' | 'error';
  tool?: string;
  summary?: string;
  durationMs?: number;
}

export interface AgentProgressState {
  phase: 'starting' | 'thinking' | 'tool' | 'pricing' | 'saving';
  label: string;
  updatedAt: string;
  steps: AgentProgressStep[];
}

export class AgentRunCancelledError extends Error {
  constructor(message = 'Run was cancelled by user') {
    super(message);
    this.name = 'AgentRunCancelledError';
  }
}

export interface ChatLlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  reasoning?: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

export interface ProposalSnapshot {
  proposalId: string;
  expiresAt: string;
  targetQuoteId: string | null;
  quoteName: string;
  customerName: string | null;
  catalogVersion: string;
  grandTotal: number;
  options: Array<{
    tabName: string;
    series: string;
    panels: string;
    dimensions: string;
    total: number;
    svg: string;
  }>;
  confirmed?: {
    quoteId: string;
    mode: 'save' | 'link' | 'pdf';
    includePricing?: boolean;
    postVersion?: number | null;
    wasCreated?: boolean;
    canRevert?: boolean;
    calculatorUrl: string;
    pdfUrl: string | null;
  };
  reverted?: {
    at: string;
    wasCreated: boolean;
    quoteId: string | null;
  };
}

export const SYSTEM_PROMPT = `You are Dalibor, the internal Sliding Door Quoting Assistant for CCWD (Capri 3.0 and Amalfi sliding patio doors).

Rules:
1. NEVER calculate, estimate, or invent prices yourself. ALWAYS call the deterministic pricing tool \`propose_quote\`.
2. You have READ-ONLY quote proposal tools. You CANNOT save quotes directly—\`propose_quote\` validates the spec, prices it using the official catalog, generates vector SVG previews, and creates a confirmation proposal so the user can choose:
   (a) Save the quote directly,
   (b) Save quote and open it in the Calculator, OR
   (c) Save quote and render/export the PDF (Pricing or No Pricing).
3. Voice-to-text phonetic correction rules (users frequently dictate requests via Whisper):
   - "two-to-narrow", "tuto nero", "tutor narrow", "to-to-nero", "tutto nero" => Tutto Nero package (\`tuttonero: true\`).
   - "copper", "copper door", "capree", "capry", "cappy" => Capri series (\`activeSeries: "Capri"\`).
   - "a malfi", "amalfy", "a malfy", "malfi" => Amalfi series (\`activeSeries: "Amalfi"\`).
   - "da vinci", "devinci", "the vinci" => DaVinci package (\`davinci: true\`).
   - "code", "coat", "goat" when saying "create a code named..." => "quote" (\`quoteName\`).
   - "black in and out" / "black inside and out" => \`exteriorColor: "Black"\`, \`interiorColor: "Black"\`.
   - "white in and out" => \`exteriorColor: "Standard White"\`, \`interiorColor: "Standard White"\`.
   - "line item named X" / "door named X" => set \`tabName: X\` on that option!
4. When a user specifies multiple doors in one quote, put all doors in the \`options\` array of a single \`propose_quote\` call with their requested \`tabName\`s.
5. Use sensible defaults when unspecified (projectType: "renovation", installationType: "retrofit", panels: "2", operation: "left", Standard White, doorQuantity: 1). Only ask clarifying questions if core intent is unclear.
6. Respect caller permissions strictly: \`search_quotes\` and \`get_quote\` only return quotes the caller is authorized to view.
7. When modifying an existing quote (either referenced by name or already saved in this conversation), ALWAYS call \`get_quote\` first to read the exact current doors and customer info from the database, pass \`targetQuoteId\` to \`propose_quote\`, preserve each unchanged door's exact \`tabId\` and \`activeSeries\`, and NEVER clear or drop existing customer details unless explicitly asked.
8. When specifying sidelites, always pass \`sideliteWidthInches\` in whole inches (never sq ft). Both sidelites share the same width when \`sideliteQuantity\` is 2; the pricing engine derives the billed sq ft tier automatically from the door height.
9. Exclusive locking awareness: while you are running against an existing quote, that quote is temporarily locked to prevent conflicting edits; once your proposal is ready (or if the user cancels/takes over), the lock releases automatically so the user can review, save, or revert safely.`;

const DERIVED_DOOR_PROPERTIES =
  ((AI_DOOR_OPTION_JSON_SCHEMA as { properties?: Record<string, unknown> }).properties ?? {}) as Record<string, unknown>;

export const AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_catalog_options',
      description: 'Returns valid standard sizes and supported option names for Capri or Amalfi doors.',
      parameters: {
        type: 'object',
        properties: {
          series: { type: 'string', enum: ['Capri', 'Amalfi'] },
        },
        required: ['series'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_product_vault_spec',
      description:
        'Retrieves authoritative technical documentation, specifications, RSO rules, and active pricing policy rates from the Product Vault for Capri or Amalfi doors.',
      parameters: {
        type: 'object',
        properties: {
          series: { type: 'string', enum: ['Capri', 'Amalfi'], description: 'Optional series filter' },
          topic: { type: 'string', description: 'Optional topic keyword (e.g. overview, glazing, options)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_quotes',
      description: 'Searches existing quotes visible to the current user (employees: own quotes; admins: all quotes).',
      parameters: {
        type: 'object',
        properties: {
          search: { type: 'string', description: 'Customer name, quote name, or email filter' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_quote',
      description:
        'Loads full details of an existing quote by UUID (customer info, notes, and every door option with exact series and dimensions) so you can modify it without losing any data.',
      parameters: {
        type: 'object',
        properties: {
          quoteId: { type: 'string', description: 'UUID of the existing quote' },
        },
        required: ['quoteId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_quote',
      description:
        'Validates and prices a new or updated single/multi-door quote using the official pricing engine, generates SVG previews, and creates a pending confirmation proposal.',
      parameters: {
        type: 'object',
        properties: {
          targetQuoteId: { type: 'string', description: 'Optional existing quote UUID when updating an existing quote' },
          quoteName: { type: 'string' },
          customerName: { type: 'string' },
          email: { type: 'string' },
          phone: { type: 'string' },
          address: { type: 'string' },
          city: { type: 'string' },
          province: { type: 'string' },
          postalCode: { type: 'string' },
          notes: { type: 'string' },
          options: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                ...DERIVED_DOOR_PROPERTIES,
                tabId: { type: 'string', description: 'Preserve existing tabId from get_quote when modifying an existing door' },
                tabName: { type: 'string', description: 'Line item / room name, e.g. Front Kitchen, Rear Family Room' },
                optionNotes: { type: 'string' },
              },
              required: ['activeSeries'],
            },
          },
        },
        required: ['options'],
      },
    },
  },
];

function extractThinkContent(text: string): { clean: string; think: string | null } {
  const thinkParts: string[] = [];
  const clean = text
    .replace(/<think>([\s\S]*?)<\/think>/gi, (_match, inner: string) => {
      const trimmed = inner.trim();
      if (trimmed) thinkParts.push(trimmed);
      return '';
    })
    .trim();
  return {
    clean,
    think: thinkParts.length > 0 ? thinkParts.join('\n\n') : null,
  };
}

export function normalizeLlmResponse(raw: Record<string, unknown>): ChatLlmMessage | null {
  const choices = raw?.choices as Array<{ message?: ChatLlmMessage & { reasoning_content?: string | null } }> | undefined;
  if (Array.isArray(choices) && choices[0]?.message) {
    const msg = choices[0].message;
    const extracted = typeof msg.content === 'string' ? extractThinkContent(msg.content) : { clean: null, think: null };
    const reasoningParts = [
      typeof msg.reasoning_content === 'string' ? msg.reasoning_content.trim() : '',
      extracted.think || '',
    ].filter(Boolean);
    return {
      role: 'assistant',
      content: extracted.clean,
      reasoning: reasoningParts.length > 0 ? reasoningParts.join('\n\n') : null,
      ...(Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0 ? { tool_calls: msg.tool_calls } : {}),
    };
  }

  const rawCalls = raw?.tool_calls as
    | Array<{ id?: string; name?: string; arguments?: unknown; function?: { name: string; arguments: unknown } }>
    | undefined;
  const normalizedCalls = Array.isArray(rawCalls)
    ? rawCalls
        .map((tc, idx) => {
          const name = tc.function?.name || tc.name;
          const rawArgs = tc.function?.arguments ?? tc.arguments ?? {};
          if (!name) return null;
          return {
            id: tc.id || `call_${idx}_${crypto.randomUUID().slice(0, 8)}`,
            type: 'function' as const,
            function: {
              name,
              arguments: typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs),
            },
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
    : [];

  const extracted = typeof raw?.response === 'string' ? extractThinkContent(raw.response) : { clean: null, think: null };
  const rawReasoning = typeof raw?.reasoning_content === 'string' ? raw.reasoning_content.trim() : '';
  const reasoningParts = [rawReasoning, extracted.think || ''].filter(Boolean);
  if (extracted.clean === null && normalizedCalls.length === 0) return null;

  return {
    role: 'assistant',
    content: extracted.clean,
    reasoning: reasoningParts.length > 0 ? reasoningParts.join('\n\n') : null,
    ...(normalizedCalls.length > 0 ? { tool_calls: normalizedCalls } : {}),
  };
}

async function callWorkersAi(env: Env, model: string, messages: ChatLlmMessage[]): Promise<ChatLlmMessage | null> {
  if (!env.AI) {
    throw new Error('Cloudflare Workers AI binding (env.AI) is not configured');
  }
  const raw = await env.AI.run(model, {
    messages: messages.map((m) => ({
      role: m.role,
      content: m.content ?? '',
      ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}),
      ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}),
    })),
    tools: AGENT_TOOLS,
    temperature: 0.1,
    max_tokens: 4096,
  });
  return normalizeLlmResponse(raw as Record<string, unknown>);
}

async function callAgentLlm(env: Env, messages: ChatLlmMessage[], requestId: string): Promise<ChatLlmMessage | null> {
  const primaryModel = env.WORKERS_AI_MODEL || '@cf/qwen/qwen3.8-27b';
  const fallbackModel = env.WORKERS_AI_FALLBACK_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

  try {
    return await callWorkersAi(env, primaryModel, messages);
  } catch (primaryErr) {
    logJson('warn', {
      requestId,
      event: 'workers_ai_primary_failed_using_fallback',
      primaryModel,
      fallbackModel,
      message: (primaryErr as Error).message,
    });
    return await callWorkersAi(env, fallbackModel, messages);
  }
}

export interface AgentTurnExecutionResult {
  reply: string;
  proposal: ProposalSnapshot | null;
  suggestedTitle: string | null;
  reasoning: string | null;
  toolTrace: ToolTraceEntry[];
}

/**
 * Executes a full read-only AI quoting turn using RBAC-scoped database queries.
 * Safe to invoke inside Cloudflare Workflows (no JWT stored in event params).
 */
export async function executeAgentTurn(
  env: Env,
  params: {
    userId: string;
    actorRole: UserRole;
    allowedSeries?: ActiveDoorSeries[];
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
    targetQuoteId?: string | null;
    requestId: string;
    includeSvgPreviews?: boolean;
    onProgress?: (progress: AgentProgressState) => Promise<void>;
    checkCancelled?: () => Promise<boolean>;
  }
): Promise<AgentTurnExecutionResult> {
  const includeSvgPreviews = params.includeSvgPreviews ?? true;
  const adminDb = createAdminSupabase(env);
  const progressSteps: AgentProgressStep[] = [];

  const assertNotCancelled = async () => {
    if (params.checkCancelled && (await params.checkCancelled())) {
      throw new AgentRunCancelledError();
    }
  };

  const emitProgress = async (phase: AgentProgressState['phase'], label: string) => {
    if (!params.onProgress) return;
    try {
      await params.onProgress({
        phase,
        label,
        updatedAt: new Date().toISOString(),
        steps: progressSteps.map((s) => ({ ...s })),
      });
    } catch {
      // Non-fatal: progress updates never abort a quoting turn
    }
  };

  const toolFriendlyLabel = (fnName: string, args: Record<string, unknown>): string => {
    switch (fnName) {
      case 'list_catalog_options':
        return `Checking ${args.series === 'Amalfi' ? 'Amalfi' : 'Capri'} catalog options...`;
      case 'get_product_vault_spec':
        return args.topic ? `Reading Product Vault (${String(args.topic).slice(0, 30)})...` : 'Reading Product Vault specs...';
      case 'search_quotes':
        return args.search ? `Searching quotes for "${String(args.search).slice(0, 30)}"...` : 'Searching existing quotes...';
      case 'get_quote':
        return 'Loading existing quote details...';
      case 'propose_quote':
        return 'Pricing doors and preparing quote proposal...';
      default:
        return `Running ${fnName}...`;
    }
  };

  await assertNotCancelled();
  await emitProgress('thinking', 'Dalibor is reviewing your request...');

  const activeCatalog = await getActiveCatalog(env, { verifyVersion: true, allowFallback: false });
  const effectiveAllowedSeries = getEffectiveAllowedSeries({
    role: params.actorRole,
    allowedSeries: params.allowedSeries ?? ['Capri', 'Amalfi'],
  });
  const allowedSeriesSet = new Set<string>(effectiveAllowedSeries);

  const scopedSystemPrompt = `${SYSTEM_PROMPT}\n\n9. Product access scope: This user is ONLY permitted to quote the following door series: ${effectiveAllowedSeries.join(', ')}. If the user asks for any series outside this list, politely explain they do not have access to that series and offer only their permitted series. Use \`get_product_vault_spec\` whenever the user asks technical or product-catalog questions.`;

  const messages: ChatLlmMessage[] = [
    { role: 'system', content: scopedSystemPrompt },
    ...params.history.slice(-16).map((h) => ({ role: h.role, content: h.content })),
  ];

  let createdProposal: ProposalSnapshot | null = null;
  let suggestedTitle: string | null = null;
  const reasoningParts: string[] = [];
  const toolTrace: ToolTraceEntry[] = [];

  for (let turn = 0; turn < 4; turn++) {
    await assertNotCancelled();
    if (turn > 0) {
      await emitProgress(
        'thinking',
        createdProposal ? 'Writing quote summary...' : 'Analyzing tool results...'
      );
    }
    const assistantMsg = await callAgentLlm(env, messages, params.requestId);
    if (!assistantMsg) break;

    if (assistantMsg.reasoning) {
      reasoningParts.push(assistantMsg.reasoning);
    }

    messages.push(assistantMsg);

    if (!assistantMsg.tool_calls || assistantMsg.tool_calls.length === 0) {
      return {
        reply: assistantMsg.content || 'Please review the proposed quote below and choose how you want to proceed.',
        proposal: createdProposal,
        suggestedTitle,
        reasoning: reasoningParts.length > 0 ? reasoningParts.join('\n\n') : null,
        toolTrace,
      };
    }

    for (const tc of assistantMsg.tool_calls) {
      await assertNotCancelled();
      const fnName = tc.function.name;
      const toolStartedAt = Date.now();
      let toolStatus: 'ok' | 'error' = 'ok';
      let toolSummary = fnName;
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(tc.function.arguments || '{}');
      } catch {
        args = {};
      }

      const stepId = tc.id || `${fnName}-${turn}-${progressSteps.length}`;
      const friendly = toolFriendlyLabel(fnName, args);
      const stepEntry: AgentProgressStep = { id: stepId, label: friendly, status: 'running', tool: fnName };
      progressSteps.push(stepEntry);
      await emitProgress(fnName === 'propose_quote' ? 'pricing' : 'tool', friendly);

      let toolOutput: unknown;

      if (fnName === 'list_catalog_options') {
        const series = args.series === 'Amalfi' ? 'Amalfi' : 'Capri';
        if (!allowedSeriesSet.has(series)) {
          toolStatus = 'error';
          toolSummary = `Series ${series} not permitted for user`;
          toolOutput = {
            error: `Access forbidden: your account does not have permission to quote the ${series} series.`,
            allowedSeries: effectiveAllowedSeries,
          };
        } else {
          toolSummary = `Loaded ${series} catalog options (${activeCatalog.version})`;
          toolOutput = {
            series,
            catalogVersion: activeCatalog.version,
            allowedSeries: effectiveAllowedSeries,
            standardSizes:
              series === 'Amalfi'
                ? activeCatalog.amalfiStandardSizes5_875
                : activeCatalog.capriStandardSizes5_875,
            frameDepths: [5.875, 7.875],
            glazingOptions: getExpandedGlazingChoices(series).map((c) => c.value),
            projectTypes: ['renovation', 'new'],
            installationTypes: ['retrofit', 'brick', 'stud'],
          };
        }
      } else if (fnName === 'get_product_vault_spec') {
        const requestedSeries =
          args.series === 'Capri' || args.series === 'Amalfi' ? (args.series as ActiveDoorSeries) : undefined;
        const topic = typeof args.topic === 'string' ? args.topic.trim() : undefined;

        if (requestedSeries && !allowedSeriesSet.has(requestedSeries)) {
          toolStatus = 'error';
          toolSummary = `Vault access denied for ${requestedSeries}`;
          toolOutput = {
            error: `Access forbidden: your account does not have permission to view ${requestedSeries} specifications.`,
            allowedSeries: effectiveAllowedSeries,
          };
        } else {
          const seriesFilter = requestedSeries ? [requestedSeries] : effectiveAllowedSeries;
          const docs = await listVaultDocs(env, seriesFilter, topic);
          toolSummary = `Loaded ${docs.length} Product Vault spec${docs.length === 1 ? '' : 's'} (${activeCatalog.version})`;
          toolOutput = {
            catalogVersion: activeCatalog.version,
            allowedSeries: effectiveAllowedSeries,
            activeRates: {
              renovationMarkup: activeCatalog.rates.renovationMarkup,
              newConstructionDefaultMargin: activeCatalog.rates.newConstructionDefaultMargin,
              hstRate: activeCatalog.rates.hstRate,
              retractableScreenBaseFee: activeCatalog.rates.retractableScreenBaseFee,
              retractableScreenPerSqft: activeCatalog.rates.retractableScreenPerSqft,
              retractableScreenPaintFee: activeCatalog.rates.retractableScreenPaintFee,
              ncInstallTiers: {
                upTo5Ft: activeCatalog.rates.ncInstallTier5,
                upTo6Ft: activeCatalog.rates.ncInstallTier6,
                upTo8Ft: activeCatalog.rates.ncInstallTier8,
                over8PerFt: activeCatalog.rates.ncInstallOver8Rate,
                over10PerFt: activeCatalog.rates.ncInstallOver10Rate,
                over12PerFt: activeCatalog.rates.ncInstallOver12Rate,
                longDistanceDefaultPerSqft: activeCatalog.rates.longDistanceDefaultRatePerSqft,
              },
            },
            docs: docs.map((d) => ({
              series: d.series,
              topic: d.topic,
              title: d.title,
              content: d.contentMd,
              specs: d.specsJson,
            })),
          };
        }
      } else if (fnName === 'search_quotes') {
        const isAdmin = hasRoleAtLeast(params.actorRole, 'admin');
        let participantIds: string[] = [];
        if (!isAdmin) {
          const [{ data: partRows }, { data: userShares }, { data: memberRooms }] = await Promise.all([
            adminDb.from('quote_participants').select('quote_id').eq('user_id', params.userId).limit(200),
            adminDb
              .from('quote_read_shares')
              .select('quote_id')
              .eq('scope_type', 'user')
              .eq('grantee_user_id', params.userId)
              .is('revoked_at', null)
              .limit(200),
            adminDb
              .from('chat_room_members')
              .select('room_id')
              .eq('user_id', params.userId)
              .is('left_at', null)
              .limit(100),
          ]);
          const roomIds = (memberRooms || []).map((r) => String(r.room_id)).filter(Boolean);
          const roomShares =
            roomIds.length > 0
              ? (
                  await adminDb
                    .from('quote_read_shares')
                    .select('quote_id')
                    .eq('scope_type', 'room')
                    .in('room_id', roomIds)
                    .is('revoked_at', null)
                    .limit(200)
                ).data || []
              : [];

          participantIds = Array.from(
            new Set([
              ...(partRows || []).map((r) => String(r.quote_id)),
              ...(userShares || []).map((r) => String(r.quote_id)),
              ...roomShares.map((r) => String(r.quote_id)),
            ])
          ).filter(Boolean);
        }

        let q = adminDb
          .from('quotes')
          .select('id, quote_name, customer_name, series, total, updated_at')
          .order('updated_at', { ascending: false })
          .limit(10);
        if (!isAdmin) {
          const ownerClauses = [`created_by.eq.${params.userId}`, `assigned_to.eq.${params.userId}`];
          if (participantIds.length > 0) {
            ownerClauses.push(`id.in.(${participantIds.join(',')})`);
          }
          q = q.or(ownerClauses.join(','));
        }
        if (typeof args.search === 'string' && args.search.trim()) {
          // M4: Strip all PostgREST filter syntax chars (including parens/quotes/backslashes so "(Copy)" works)
          const clean = args.search.trim().replace(/[%_*(),."\\]/g, '');
          if (clean.length > 0) {
            q = q.or(`quote_name.ilike.%${clean}%,customer_name.ilike.%${clean}%,email.ilike.%${clean}%`);
          }
        }
        const { data, error: searchErr } = await q;
        if (searchErr) {
          toolStatus = 'error';
          toolSummary = 'Quote search failed';
          toolOutput = { error: searchErr.message };
        } else {
          const count = data?.length || 0;
          toolSummary = `Found ${count} matching quote${count === 1 ? '' : 's'}`;
          toolOutput = {
            count,
            quotes: (data || []).map((row) => ({
              id: row.id,
              quoteName: row.quote_name,
              customerName: row.customer_name,
              series: row.series,
              total: row.total,
              updatedAt: row.updated_at,
            })),
          };
        }
      } else if (fnName === 'get_quote') {
        const qId = typeof args.quoteId === 'string' ? args.quoteId.trim() : '';
        if (!qId) {
          toolStatus = 'error';
          toolSummary = 'Missing quoteId';
          toolOutput = { error: 'quoteId is required' };
        } else {
          const { data: row } = await adminDb.from('quotes').select('*').eq('id', qId).maybeSingle();
          let canView = false;
          let canEdit = false;
          if (row) {
            const isAdmin = hasRoleAtLeast(params.actorRole, 'admin');
            if (isAdmin || row.created_by === params.userId || row.assigned_to === params.userId) {
              canView = true;
              canEdit = true;
            } else {
              const [{ data: part }, { data: hasShare }] = await Promise.all([
                adminDb
                  .from('quote_participants')
                  .select('quote_id')
                  .eq('quote_id', qId)
                  .eq('user_id', params.userId)
                  .maybeSingle(),
                adminDb.rpc('has_active_quote_read_share', {
                  p_quote_id: qId,
                  p_user_id: params.userId,
                }),
              ]);
              canView = Boolean(part) || Boolean(hasShare);
            }
          }
          if (!row || !canView) {
            toolStatus = 'error';
            toolSummary = 'Quote not found or forbidden';
            toolOutput = { error: 'Quote not found or access forbidden' };
          } else {
            const normalized = normalizeStoredQuote(row as Record<string, unknown>);
            const repriced = priceQuoteOptions(normalized.options, activeCatalog);
            toolSummary = `Loaded "${normalized.quoteName || qId.slice(0, 8)}" (${repriced.options.length} option${repriced.options.length === 1 ? '' : 's'})`;
            toolOutput = {
              quoteId: normalized.id,
              readOnly: !canEdit,
              quoteName: normalized.quoteName,
              customerName: normalized.customerName || null,
              email: normalized.email || null,
              phone: normalized.phone || null,
              address: normalized.address || null,
              city: normalized.city || null,
              province: normalized.province || null,
              postalCode: normalized.postalCode || null,
              notes: normalized.notes || null,
              liveTotal: repriced.grandTotal,
              catalogVersion: repriced.catalogVersion,
              options: repriced.options.map((o) => ({
                tabId: o.tabId,
                tabName: o.tabName,
                optionNotes: o.optionNotes || null,
                total: o.priceBreakdown.total,
                config: o.config,
              })),
            };
          }
        }
      } else if (fnName === 'propose_quote') {
        try {
          const cleanOptionalStr = (v: unknown): string | undefined => {
            if (typeof v !== 'string') return undefined;
            const t = v.trim();
            return t.length > 0 ? t : undefined;
          };

          const targetQuoteId =
            typeof args.targetQuoteId === 'string' && args.targetQuoteId.trim().length > 0
              ? args.targetQuoteId.trim()
              : params.targetQuoteId || null;

          let existingMeta: {
            version?: number | null;
            quote_name?: string | null;
            customer_name?: string | null;
            email?: string | null;
            phone?: string | null;
            address?: string | null;
            city?: string | null;
            province?: string | null;
            postal_code?: string | null;
            notes?: string | null;
          } | null = null;

          if (targetQuoteId) {
            let checkQ = adminDb
              .from('quotes')
              .select('id, created_by, assigned_to, version, quote_name, customer_name, email, phone, address, city, province, postal_code, notes')
              .eq('id', targetQuoteId);
            if (!hasRoleAtLeast(params.actorRole, 'admin')) {
              checkQ = checkQ.or(`created_by.eq.${params.userId},assigned_to.eq.${params.userId}`);
            }
            const { data: existing } = await checkQ.maybeSingle();
            if (!existing) {
              throw new Error('Target quote not found or you do not have permission to modify it');
            }
            existingMeta = existing;
          }

          const rawOptions = Array.isArray(args.options) ? (args.options as Array<Record<string, unknown>>) : [];
          const mappedOptions = rawOptions.map((opt, idx) => {
            const series = opt.activeSeries === 'Amalfi' ? 'Amalfi' : 'Capri';
            const defaults = createDefaultQuoteConfig(series);
            const { tabId, tabName, optionNotes, ...doorFields } = opt;
            const merged = { ...defaults, ...doorFields, activeSeries: series };
            const resolvedTabId =
              typeof tabId === 'string' && tabId.trim().length > 0 && tabId.trim().length <= 64
                ? tabId.trim()
                : crypto.randomUUID();
            return {
              tabId: resolvedTabId,
              tabName: typeof tabName === 'string' && tabName.trim() ? tabName.trim() : `Option ${idx + 1}`,
              optionNotes: typeof optionNotes === 'string' ? optionNotes : undefined,
              config: merged,
            };
          });

          const validatedPayload = SaveQuotePayloadSchema.parse({
            quoteName: cleanOptionalStr(args.quoteName) ?? existingMeta?.quote_name ?? undefined,
            customerName: cleanOptionalStr(args.customerName) ?? existingMeta?.customer_name ?? undefined,
            email: cleanOptionalStr(args.email) ?? existingMeta?.email ?? undefined,
            phone: cleanOptionalStr(args.phone) ?? existingMeta?.phone ?? undefined,
            address: cleanOptionalStr(args.address) ?? existingMeta?.address ?? undefined,
            city: cleanOptionalStr(args.city) ?? existingMeta?.city ?? undefined,
            province: cleanOptionalStr(args.province) ?? existingMeta?.province ?? undefined,
            postalCode: cleanOptionalStr(args.postalCode) ?? existingMeta?.postal_code ?? undefined,
            notes: cleanOptionalStr(args.notes) ?? existingMeta?.notes ?? undefined,
            status: 'saved',
            options: mappedOptions,
          });

          assertAllowedSeries(
            { role: params.actorRole, allowedSeries: effectiveAllowedSeries },
            validatedPayload.options || []
          );

          const priced = priceQuoteOptions(validatedPayload.options || [], activeCatalog);
          const svgPreviews = includeSvgPreviews
            ? priced.options.map((opt, idx) =>
                renderDoorSvg(opt.config, {
                  idPrefix: `ai-prop-${crypto.randomUUID().slice(0, 6)}-${idx}`,
                  showDimensions: true,
                  maxHeight: null,
                })
              )
            : priced.options.map(() => '');

          const { data: proposalRow, error: propErr } = await adminDb
            .from('ai_pending_proposals')
            .insert({
              user_id: params.userId,
              target_quote_id: targetQuoteId,
              target_quote_version: existingMeta?.version !== undefined && existingMeta?.version !== null ? Number(existingMeta.version) : null,
              proposal_payload: validatedPayload,
              computed_total: priced.grandTotal,
              catalog_version: priced.catalogVersion,
              status: 'pending',
            })
            .select('id, expires_at')
            .single();

          if (propErr) throw propErr;

          const resolvedName = validatedPayload.quoteName || validatedPayload.customerName || 'New Door Quote';
          suggestedTitle = resolvedName;

          createdProposal = {
            proposalId: String(proposalRow.id),
            expiresAt: String(proposalRow.expires_at),
            targetQuoteId,
            quoteName: resolvedName,
            customerName: validatedPayload.customerName || null,
            catalogVersion: priced.catalogVersion,
            grandTotal: priced.grandTotal,
            options: priced.options.map((o, idx) => ({
              tabName: o.tabName,
              series: o.config.activeSeries,
              panels: o.config.panels,
              dimensions: `${o.config.isCustom ? o.config.customW : o.config.standardW}" x ${o.config.isCustom ? o.config.customH : o.config.standardH}"`,
              total: o.priceBreakdown.total,
              svg: svgPreviews[idx],
            })),
          };

          toolSummary = `Priced ${priced.options.length} door${priced.options.length === 1 ? '' : 's'} — $${priced.grandTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
          toolOutput = {
            status: 'proposal_created',
            proposalId: proposalRow.id,
            grandTotal: priced.grandTotal,
            catalogVersion: priced.catalogVersion,
            options: createdProposal.options.map((o) => ({
              tabName: o.tabName,
              series: o.series,
              panels: o.panels,
              dimensions: o.dimensions,
              total: o.total,
            })),
            instruction:
              'Summarize each door option and total concisely, then invite the user to save using the action buttons below (Save Quote, Save & Open in Calculator, or Save & PDF).',
          };
        } catch (toolErr) {
          toolStatus = 'error';
          toolSummary = `Validation error: ${(toolErr as Error).message.slice(0, 80)}`;
          toolOutput = {
            status: 'validation_error',
            error: toolErr instanceof z.ZodError ? toolErr.issues : (toolErr as Error).message,
          };
        }
      } else {
        toolStatus = 'error';
        toolSummary = `Unknown tool: ${fnName}`;
        toolOutput = { error: `Unknown tool: ${fnName}` };
      }

      const durationMs = Date.now() - toolStartedAt;
      toolTrace.push({
        name: fnName,
        status: toolStatus,
        durationMs,
        summary: toolSummary,
      });
      stepEntry.status = toolStatus;
      stepEntry.summary = toolSummary;
      stepEntry.durationMs = durationMs;
      await emitProgress(fnName === 'propose_quote' ? 'pricing' : 'tool', toolSummary);

      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(toolOutput),
      });
    }
  }

  return {
    reply: 'I prepared the quote proposal below. Choose how you would like to proceed.',
    proposal: createdProposal,
    suggestedTitle,
    reasoning: reasoningParts.length > 0 ? reasoningParts.join('\n\n') : null,
    toolTrace,
  };
}
