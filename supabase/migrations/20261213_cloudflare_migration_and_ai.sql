-- Migration: Cloudflare DB-Only Quotes, Postgres Drafts, Catalog Versioning, and Phase 2 AI Tables
-- Safe, additive migration preserving existing quotes and RLS policies.
-- NOTE: public.product_series RLS is intentionally NOT modified here; review and enable separately if needed.

-- 1. Extend public.quotes for DB-only quotes, Postgres drafts, and catalog version delta tracking
ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'saved' CHECK (status IN ('draft', 'saved')),
  ADD COLUMN IF NOT EXISTS catalog_version text NOT NULL DEFAULT '2026.1',
  ADD COLUMN IF NOT EXISTS saved_total numeric(12, 2);

-- Backfill saved_total from existing total where null
UPDATE public.quotes
SET saved_total = total
WHERE saved_total IS NULL AND total IS NOT NULL;

-- Helpful index for admin-all pagination and user draft lookups
CREATE INDEX IF NOT EXISTS idx_quotes_status_updated ON public.quotes (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotes_user_status_updated ON public.quotes (user_id, status, updated_at DESC);

-- 2. Phase 2: Server-side Pending Proposals (enforces deterministic user confirmation before DB mutation)
CREATE TABLE IF NOT EXISTS public.ai_pending_proposals (
  id uuid PRIMARY KEY DEFAULT extensions.uuid_generate_v4(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  target_quote_id uuid NULL REFERENCES public.quotes(id) ON DELETE SET NULL,
  proposal_payload jsonb NOT NULL,
  computed_total numeric(12, 2) NOT NULL,
  catalog_version text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'expired', 'cancelled')),
  confirmed_mode text NULL CHECK (confirmed_mode IN ('link', 'pdf')),
  result_quote_id uuid NULL REFERENCES public.quotes(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 minutes'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_proposals_user_status ON public.ai_pending_proposals (user_id, status, expires_at DESC);

ALTER TABLE public.ai_pending_proposals ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ai_pending_proposals' AND policyname = 'ai_proposals_user_own'
  ) THEN
    CREATE POLICY ai_proposals_user_own ON public.ai_pending_proposals
      FOR ALL TO authenticated
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ai_pending_proposals' AND policyname = 'ai_proposals_admin_all'
  ) THEN
    CREATE POLICY ai_proposals_admin_all ON public.ai_pending_proposals
      FOR ALL TO authenticated
      USING (public.get_user_role() = 'admin')
      WITH CHECK (public.get_user_role() = 'admin');
  END IF;
END $$;

-- 3. Phase 2: Immutable AI Quoting Audit Log
CREATE TABLE IF NOT EXISTS public.ai_audit_logs (
  id uuid PRIMARY KEY DEFAULT extensions.uuid_generate_v4(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  actor_role text NOT NULL,
  action text NOT NULL,
  input_source text NOT NULL DEFAULT 'text' CHECK (input_source IN ('text', 'voice')),
  proposal_id uuid NULL REFERENCES public.ai_pending_proposals(id) ON DELETE SET NULL,
  quote_id uuid NULL REFERENCES public.quotes(id) ON DELETE SET NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_audit_user_created ON public.ai_audit_logs (user_id, created_at DESC);

ALTER TABLE public.ai_audit_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ai_audit_logs' AND policyname = 'ai_audit_user_select_insert'
  ) THEN
    CREATE POLICY ai_audit_user_select_insert ON public.ai_audit_logs
      FOR ALL TO authenticated
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ai_audit_logs' AND policyname = 'ai_audit_admin_all'
  ) THEN
    CREATE POLICY ai_audit_admin_all ON public.ai_audit_logs
      FOR ALL TO authenticated
      USING (public.get_user_role() = 'admin')
      WITH CHECK (public.get_user_role() = 'admin');
  END IF;
END $$;
