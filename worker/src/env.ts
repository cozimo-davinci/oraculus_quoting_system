import type { ActorContext, UserRole } from '@sliding-doors/shared';

export interface QuoteWorkflowParams {
  conversationId: string;
  userId: string;
  actorRole: UserRole;
  runId: string;
  targetQuoteId?: string | null;
}

export interface RateLimitBinding {
  limit: (options: { key: string }) => Promise<{ success: boolean }>;
}

export interface Env {
  ASSETS: Fetcher;
  AUTH_RATE_LIMITER?: RateLimitBinding;
  PDF_RATE_LIMITER?: RateLimitBinding;
  AI_RATE_LIMITER?: RateLimitBinding;
  ADDRESS_RATE_LIMITER?: RateLimitBinding;
  API_RATE_LIMITER?: RateLimitBinding;
  API_READ_RATE_LIMITER?: RateLimitBinding;
  PRESENCE_RATE_LIMITER?: RateLimitBinding;
  CHAT_RATE_LIMITER?: RateLimitBinding;
  CHAT_READ_RATE_LIMITER?: RateLimitBinding;
  CHAT_MEDIA_BUCKET?: R2Bucket;
  REALTIME_HUB?: DurableObjectNamespace;
  AI?: {
    run: (model: string, input: Record<string, unknown>) => Promise<Record<string, unknown>>;
  };
  QUOTE_AGENT_WORKFLOW?: Workflow<QuoteWorkflowParams>;

  // Secrets (configured via `wrangler secret put` or `.dev.vars`)
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  SUPABASE_SECRET_KEY: string;
  GOOGLE_PLACES_API_KEY?: string;
  CF_ACCOUNT_ID?: string;
  CF_BROWSER_RUN_TOKEN?: string;
  GROQ_API_KEY?: string;

  // Non-secret vars
  AI_PROVIDER?: string;
  WORKERS_AI_MODEL?: string;
  WORKERS_AI_FALLBACK_MODEL?: string;
  GROQ_MODEL?: string;
  APP_ORIGIN?: string;
  ALLOWED_ORIGINS?: string;
  SUPPORT_MAX_UPLOAD_BYTES?: string;
  EMAIL_OUTBOX_LIVE?: string;
}

export interface VerifiedJwtClaims {
  userId: string;
  email?: string;
}

export type AppVariables = {
  requestId: string;
  actor?: ActorContext;
  verifiedJwt?: VerifiedJwtClaims | 'invalid' | 'fallback';
};

export interface StructuredLogPayload {
  requestId: string;
  event: string;
  actorUserId?: string;
  actorRole?: string;
  [key: string]: unknown;
}

export function logJson(level: 'info' | 'warn' | 'error', payload: StructuredLogPayload): void {
  const entry = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    ...payload,
  });
  if (level === 'error') console.error(entry);
  else if (level === 'warn') console.warn(entry);
  else console.log(entry);
}
