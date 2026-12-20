-- Wave 1A: Platform Upgrade v3 Security, Locking, Concurrency & Postgres Advisor Hardening
-- Fixes: B1 (uuid=text AI lock crash), B2 (voice GC SQL RPC), B3 (live role/series checks),
--        B4 (authz in AI lock & write lock RPCs), B5 (fail-closed lock fencing + strip sessionIds),
--        B6 (atomic update_quote_fenced / delete_quote_fenced + copy advisory lock),
--        B8 (ON DELETE CASCADE on quote_locks.conversation_id), B9 (reassign revokes stale lock),
--        B10 (confirming_started_at + zombie run cleanup), B11 (quotes_user_insert + immutable ai_audit_logs),
--        M3 (pin search_path, revoke anon/PUBLIC, product_vault_docs RLS), M5 (takeover ghost/clobber fixes),
--        M6 (atomic idempotency claim status), M7 (ai_messages.run_id dedup + ai_lock_release),
--        M9 (batched prune_stale_runtime_data RPC), N1 (drop duplicate index, FK indexes, initplan RLS, domain check).

-- ── 1. Pin search_path & lock down SECURITY DEFINER helper functions (M3) ─────────────

CREATE OR REPLACE FUNCTION public.get_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = (SELECT auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.is_admin_or_above()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.get_user_role(), 'user') IN ('admin', 'sysadmin');
$$;

CREATE OR REPLACE FUNCTION public.is_sysadmin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.get_user_role(), 'user') = 'sysadmin';
$$;

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, role, created_at)
  VALUES (NEW.id, 'user', now())
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_admin_or_above() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_sysadmin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_user_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin_or_above() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_sysadmin() TO authenticated, service_role;

-- ── 2. Schema, Foreign Key, Idempotency & Index Hardening ──────────────────────────────

-- B8: Cascade delete AI lock when conversation is deleted
ALTER TABLE public.quote_locks
  DROP CONSTRAINT IF EXISTS quote_locks_conversation_id_fkey;

ALTER TABLE public.quote_locks
  ADD CONSTRAINT quote_locks_conversation_id_fkey
  FOREIGN KEY (conversation_id)
  REFERENCES public.ai_conversations(id)
  ON DELETE CASCADE;

-- M7: Deduplicate assistant replies across Cloudflare Workflow step retries
ALTER TABLE public.ai_messages
  ADD COLUMN IF NOT EXISTS run_id uuid NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_ai_messages_conv_run_assistant
  ON public.ai_messages (conversation_id, run_id)
  WHERE role = 'assistant' AND run_id IS NOT NULL;

-- B10: Track confirming claim start time so crashed workers cannot wedge proposals forever
ALTER TABLE public.ai_pending_proposals
  ADD COLUMN IF NOT EXISTS confirming_started_at timestamptz NULL;

-- M6: Atomic in-progress claim support on idempotency key tables
ALTER TABLE public.quote_idempotency_keys
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'completed';

ALTER TABLE public.quote_idempotency_keys
  DROP CONSTRAINT IF EXISTS quote_idempotency_keys_status_check;

ALTER TABLE public.quote_idempotency_keys
  ADD CONSTRAINT quote_idempotency_keys_status_check
  CHECK (status IN ('in_progress', 'completed'));

ALTER TABLE public.mutation_idempotency_keys
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'completed';

ALTER TABLE public.mutation_idempotency_keys
  DROP CONSTRAINT IF EXISTS mutation_idempotency_keys_status_check;

ALTER TABLE public.mutation_idempotency_keys
  ADD CONSTRAINT mutation_idempotency_keys_status_check
  CHECK (status IN ('in_progress', 'completed'));

-- N1: Enforce valid allowed_series domain on profiles
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_allowed_series_domain_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_allowed_series_domain_check
  CHECK (allowed_series <@ ARRAY['Capri', 'Amalfi']::text[]);

-- N1: Drop duplicate status+updated_at index and optimize short_id prefix index
DROP INDEX IF EXISTS public.idx_quotes_status_updated_at;
DROP INDEX IF EXISTS public.idx_quotes_short_id;

CREATE INDEX IF NOT EXISTS idx_quotes_short_id_prefix
  ON public.quotes (short_id text_pattern_ops);

-- N1: Covering indexes for unindexed foreign keys flagged by Supabase Advisor 0001
CREATE INDEX IF NOT EXISTS idx_ai_audit_logs_proposal_id ON public.ai_audit_logs (proposal_id) WHERE proposal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_audit_logs_quote_id ON public.ai_audit_logs (quote_id) WHERE quote_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_conversations_quote_id ON public.ai_conversations (quote_id) WHERE quote_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_messages_proposal_id ON public.ai_messages (proposal_id) WHERE proposal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_messages_user_id ON public.ai_messages (user_id);
CREATE INDEX IF NOT EXISTS idx_ai_pending_proposals_result_quote_id ON public.ai_pending_proposals (result_quote_id) WHERE result_quote_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_pending_proposals_target_quote_id ON public.ai_pending_proposals (target_quote_id) WHERE target_quote_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_catalog_revisions_updated_by ON public.catalog_revisions (updated_by) WHERE updated_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_product_vault_docs_updated_by ON public.product_vault_docs (updated_by) WHERE updated_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_profiles_company_id ON public.profiles (company_id) WHERE company_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_quote_idempotency_keys_quote_id ON public.quote_idempotency_keys (quote_id);
CREATE INDEX IF NOT EXISTS idx_quote_locks_holder_user_id ON public.quote_locks (holder_user_id);
CREATE INDEX IF NOT EXISTS idx_quote_locks_takeover_requested_by ON public.quote_locks (takeover_requested_by) WHERE takeover_requested_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_quote_presence_user_id ON public.quote_presence (user_id);
CREATE INDEX IF NOT EXISTS idx_support_messages_sender_id ON public.support_messages (sender_id);

-- ── 3. RLS Consolidation, InitPlan Optimization & Security Fixes (B11, M3, N1) ─────────

-- quotes: 4 consolidated TO authenticated policies using (SELECT auth.uid())
DROP POLICY IF EXISTS quotes_admin_manage ON public.quotes;
DROP POLICY IF EXISTS quotes_user_select ON public.quotes;
DROP POLICY IF EXISTS quotes_user_insert ON public.quotes;
DROP POLICY IF EXISTS quotes_user_update ON public.quotes;
DROP POLICY IF EXISTS quotes_user_delete ON public.quotes;
DROP POLICY IF EXISTS quotes_select ON public.quotes;
DROP POLICY IF EXISTS quotes_insert ON public.quotes;
DROP POLICY IF EXISTS quotes_update ON public.quotes;
DROP POLICY IF EXISTS quotes_delete ON public.quotes;

CREATE POLICY quotes_select ON public.quotes
  FOR SELECT TO authenticated
  USING (
    public.is_admin_or_above()
    OR created_by = (SELECT auth.uid())
    OR assigned_to = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.quote_participants qp
      WHERE qp.quote_id = quotes.id AND qp.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY quotes_insert ON public.quotes
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin_or_above()
    OR (
      (SELECT auth.uid()) = user_id
      AND (SELECT auth.uid()) = COALESCE(created_by, user_id)
      AND (SELECT auth.uid()) = COALESCE(assigned_to, user_id)
    )
  );

CREATE POLICY quotes_update ON public.quotes
  FOR UPDATE TO authenticated
  USING (
    public.is_admin_or_above()
    OR created_by = (SELECT auth.uid())
    OR assigned_to = (SELECT auth.uid())
  )
  WITH CHECK (
    public.is_admin_or_above()
    OR created_by = (SELECT auth.uid())
    OR assigned_to = (SELECT auth.uid())
  );

CREATE POLICY quotes_delete ON public.quotes
  FOR DELETE TO authenticated
  USING (
    public.is_admin_or_above()
    OR created_by = (SELECT auth.uid())
  );

-- quote_participants
DROP POLICY IF EXISTS quote_participants_select_own_or_admin ON public.quote_participants;
CREATE POLICY quote_participants_select_own_or_admin ON public.quote_participants
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.is_admin_or_above());

-- profiles
DROP POLICY IF EXISTS profiles_select_self_or_admin ON public.profiles;
CREATE POLICY profiles_select_self_or_admin ON public.profiles
  FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()) OR public.is_admin_or_above());

-- ai_audit_logs: immutable for authenticated users (SELECT + INSERT only, no UPDATE/DELETE)
DROP POLICY IF EXISTS ai_audit_admin_all ON public.ai_audit_logs;
DROP POLICY IF EXISTS ai_audit_user_select_insert ON public.ai_audit_logs;
DROP POLICY IF EXISTS ai_audit_select ON public.ai_audit_logs;
DROP POLICY IF EXISTS ai_audit_insert ON public.ai_audit_logs;

CREATE POLICY ai_audit_select ON public.ai_audit_logs
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.is_admin_or_above());

CREATE POLICY ai_audit_insert ON public.ai_audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

REVOKE UPDATE, DELETE ON public.ai_audit_logs FROM authenticated, anon;

-- ai_conversations: private to owner for writes; owner or admin for SELECT
DROP POLICY IF EXISTS ai_conversations_admin_all ON public.ai_conversations;
DROP POLICY IF EXISTS ai_conversations_user_own ON public.ai_conversations;
DROP POLICY IF EXISTS ai_conversations_select ON public.ai_conversations;
DROP POLICY IF EXISTS ai_conversations_insert ON public.ai_conversations;
DROP POLICY IF EXISTS ai_conversations_update ON public.ai_conversations;
DROP POLICY IF EXISTS ai_conversations_delete ON public.ai_conversations;

CREATE POLICY ai_conversations_select ON public.ai_conversations
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.is_admin_or_above());

CREATE POLICY ai_conversations_insert ON public.ai_conversations
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY ai_conversations_update ON public.ai_conversations
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY ai_conversations_delete ON public.ai_conversations
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- ai_messages: private to owner + parent conversation ownership for writes; owner or admin for SELECT
DROP POLICY IF EXISTS ai_messages_admin_all ON public.ai_messages;
DROP POLICY IF EXISTS ai_messages_user_own ON public.ai_messages;
DROP POLICY IF EXISTS ai_messages_select ON public.ai_messages;
DROP POLICY IF EXISTS ai_messages_insert ON public.ai_messages;
DROP POLICY IF EXISTS ai_messages_update ON public.ai_messages;
DROP POLICY IF EXISTS ai_messages_delete ON public.ai_messages;

CREATE POLICY ai_messages_select ON public.ai_messages
  FOR SELECT TO authenticated
  USING (
    public.is_admin_or_above()
    OR (
      user_id = (SELECT auth.uid())
      AND EXISTS (
        SELECT 1 FROM public.ai_conversations c
        WHERE c.id = ai_messages.conversation_id AND c.user_id = (SELECT auth.uid())
      )
    )
  );

CREATE POLICY ai_messages_insert ON public.ai_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.ai_conversations c
      WHERE c.id = ai_messages.conversation_id AND c.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY ai_messages_update ON public.ai_messages
  FOR UPDATE TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.ai_conversations c
      WHERE c.id = ai_messages.conversation_id AND c.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.ai_conversations c
      WHERE c.id = ai_messages.conversation_id AND c.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY ai_messages_delete ON public.ai_messages
  FOR DELETE TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.ai_conversations c
      WHERE c.id = ai_messages.conversation_id AND c.user_id = (SELECT auth.uid())
    )
  );

-- ai_pending_proposals: consolidated policies using (SELECT auth.uid())
DROP POLICY IF EXISTS ai_proposals_admin_all ON public.ai_pending_proposals;
DROP POLICY IF EXISTS ai_proposals_user_own ON public.ai_pending_proposals;
DROP POLICY IF EXISTS ai_proposals_select ON public.ai_pending_proposals;
DROP POLICY IF EXISTS ai_proposals_insert ON public.ai_pending_proposals;
DROP POLICY IF EXISTS ai_proposals_update ON public.ai_pending_proposals;
DROP POLICY IF EXISTS ai_proposals_delete ON public.ai_pending_proposals;

CREATE POLICY ai_proposals_select ON public.ai_pending_proposals
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.is_admin_or_above());

CREATE POLICY ai_proposals_insert ON public.ai_pending_proposals
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) OR public.is_admin_or_above());

CREATE POLICY ai_proposals_update ON public.ai_pending_proposals
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.is_admin_or_above())
  WITH CHECK (user_id = (SELECT auth.uid()) OR public.is_admin_or_above());

CREATE POLICY ai_proposals_delete ON public.ai_pending_proposals
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.is_admin_or_above());

-- support_messages: initplan optimization
DROP POLICY IF EXISTS support_messages_select ON public.support_messages;
DROP POLICY IF EXISTS support_messages_insert ON public.support_messages;
DROP POLICY IF EXISTS support_messages_update_read ON public.support_messages;

CREATE POLICY support_messages_select ON public.support_messages
  FOR SELECT TO authenticated
  USING (thread_user_id = (SELECT auth.uid()) OR public.is_sysadmin());

CREATE POLICY support_messages_insert ON public.support_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = (SELECT auth.uid())
    AND sender_role = public.get_user_role()
    AND (thread_user_id = (SELECT auth.uid()) OR public.is_sysadmin())
  );

CREATE POLICY support_messages_update_read ON public.support_messages
  FOR UPDATE TO authenticated
  USING (sender_id <> (SELECT auth.uid()) AND (thread_user_id = (SELECT auth.uid()) OR public.is_sysadmin()))
  WITH CHECK (sender_id <> (SELECT auth.uid()) AND (thread_user_id = (SELECT auth.uid()) OR public.is_sysadmin()));

-- companies: eliminate overlapping FOR ALL + FOR SELECT
DROP POLICY IF EXISTS companies_admin_manage ON public.companies;
DROP POLICY IF EXISTS companies_belongs_select ON public.companies;
DROP POLICY IF EXISTS companies_select ON public.companies;
DROP POLICY IF EXISTS companies_admin_insert ON public.companies;
DROP POLICY IF EXISTS companies_admin_update ON public.companies;
DROP POLICY IF EXISTS companies_admin_delete ON public.companies;

CREATE POLICY companies_select ON public.companies
  FOR SELECT TO authenticated
  USING (
    public.is_admin_or_above()
    OR id = (SELECT p.company_id FROM public.profiles p WHERE p.id = (SELECT auth.uid()))
  );

CREATE POLICY companies_admin_insert ON public.companies
  FOR INSERT TO authenticated WITH CHECK (public.is_admin_or_above());
CREATE POLICY companies_admin_update ON public.companies
  FOR UPDATE TO authenticated USING (public.is_admin_or_above()) WITH CHECK (public.is_admin_or_above());
CREATE POLICY companies_admin_delete ON public.companies
  FOR DELETE TO authenticated USING (public.is_admin_or_above());

-- catalog_revisions: separate SELECT from sysadmin writes
DROP POLICY IF EXISTS catalog_revisions_select ON public.catalog_revisions;
DROP POLICY IF EXISTS catalog_revisions_sysadmin_write ON public.catalog_revisions;
DROP POLICY IF EXISTS catalog_revisions_sysadmin_insert ON public.catalog_revisions;
DROP POLICY IF EXISTS catalog_revisions_sysadmin_update ON public.catalog_revisions;
DROP POLICY IF EXISTS catalog_revisions_sysadmin_delete ON public.catalog_revisions;

CREATE POLICY catalog_revisions_select ON public.catalog_revisions
  FOR SELECT TO authenticated
  USING (status = 'published' OR public.is_sysadmin());
CREATE POLICY catalog_revisions_sysadmin_insert ON public.catalog_revisions
  FOR INSERT TO authenticated WITH CHECK (public.is_sysadmin());
CREATE POLICY catalog_revisions_sysadmin_update ON public.catalog_revisions
  FOR UPDATE TO authenticated USING (public.is_sysadmin()) WITH CHECK (public.is_sysadmin());
CREATE POLICY catalog_revisions_sysadmin_delete ON public.catalog_revisions
  FOR DELETE TO authenticated USING (public.is_sysadmin());

-- product_vault_docs: enforce allowed_series on SELECT & separate sysadmin writes (M3)
DROP POLICY IF EXISTS product_vault_docs_select ON public.product_vault_docs;
DROP POLICY IF EXISTS product_vault_docs_sysadmin_write ON public.product_vault_docs;
DROP POLICY IF EXISTS product_vault_docs_sysadmin_insert ON public.product_vault_docs;
DROP POLICY IF EXISTS product_vault_docs_sysadmin_update ON public.product_vault_docs;
DROP POLICY IF EXISTS product_vault_docs_sysadmin_delete ON public.product_vault_docs;

CREATE POLICY product_vault_docs_select ON public.product_vault_docs
  FOR SELECT TO authenticated
  USING (
    public.is_sysadmin()
    OR series = ANY(COALESCE((SELECT p.allowed_series FROM public.profiles p WHERE p.id = (SELECT auth.uid())), ARRAY[]::text[]))
  );
CREATE POLICY product_vault_docs_sysadmin_insert ON public.product_vault_docs
  FOR INSERT TO authenticated WITH CHECK (public.is_sysadmin());
CREATE POLICY product_vault_docs_sysadmin_update ON public.product_vault_docs
  FOR UPDATE TO authenticated USING (public.is_sysadmin()) WITH CHECK (public.is_sysadmin());
CREATE POLICY product_vault_docs_sysadmin_delete ON public.product_vault_docs
  FOR DELETE TO authenticated USING (public.is_sysadmin());

-- Legacy catalog tables: split FOR ALL into INSERT/UPDATE/DELETE to remove multiple_permissive_policies warnings
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['custom_door_prices', 'price_components', 'sidelite_prices', 'standard_door_sizes', 'transom_prices']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS prices_admin_modify ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS prices_admin_insert ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS prices_admin_update ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS prices_admin_delete ON public.%I', t);
    EXECUTE format('CREATE POLICY prices_admin_insert ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_admin_or_above())', t);
    EXECUTE format('CREATE POLICY prices_admin_update ON public.%I FOR UPDATE TO authenticated USING (public.is_admin_or_above()) WITH CHECK (public.is_admin_or_above())', t);
    EXECUTE format('CREATE POLICY prices_admin_delete ON public.%I FOR DELETE TO authenticated USING (public.is_admin_or_above())', t);
  END LOOP;
END
$$;

DROP POLICY IF EXISTS product_series_admin_modify ON public.product_series;
DROP POLICY IF EXISTS product_series_admin_insert ON public.product_series;
DROP POLICY IF EXISTS product_series_admin_update ON public.product_series;
DROP POLICY IF EXISTS product_series_admin_delete ON public.product_series;
CREATE POLICY product_series_admin_insert ON public.product_series
  FOR INSERT TO authenticated WITH CHECK (public.is_admin_or_above());
CREATE POLICY product_series_admin_update ON public.product_series
  FOR UPDATE TO authenticated USING (public.is_admin_or_above()) WITH CHECK (public.is_admin_or_above());
CREATE POLICY product_series_admin_delete ON public.product_series
  FOR DELETE TO authenticated USING (public.is_admin_or_above());

-- ── 4. Hardened Lock, Presence, AI Lock & Atomic Fenced Write RPCs ─────────────────────

CREATE OR REPLACE FUNCTION public._user_can_edit_quote(
  p_quote_id uuid,
  p_user_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.quotes q
    JOIN public.profiles p ON p.id = p_user_id
    WHERE q.id = p_quote_id
      AND (
        lower(COALESCE(p.role, 'user')) IN ('admin', 'sysadmin')
        OR q.created_by = p_user_id
        OR q.assigned_to = p_user_id
      )
  );
$$;

REVOKE ALL ON FUNCTION public._user_can_edit_quote(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._user_can_edit_quote(uuid, uuid) TO service_role;

-- B1 + B8 + B9 + M5: Fix uuid::text cast, null-conversation AI lock, live holder/requester edit rights & presence check
CREATE OR REPLACE FUNCTION public._resolve_quote_lock_state(
  p_quote_id uuid,
  p_now timestamptz,
  p_ttl_seconds integer DEFAULT 60
)
RETURNS public.quote_locks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lock public.quote_locks%ROWTYPE;
  v_ttl integer := LEAST(GREATEST(COALESCE(p_ttl_seconds, 60), 15), 600);
  v_ai_still_running boolean;
  v_req_can_edit boolean;
  v_req_present boolean;
BEGIN
  SELECT * INTO v_lock
  FROM public.quote_locks
  WHERE quote_id = p_quote_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- AI lock liveness (B1: cast active_run_id::text; B8: null conversation_id is stale)
  IF v_lock.holder_type = 'ai' THEN
    IF v_lock.expires_at <= p_now OR v_lock.conversation_id IS NULL THEN
      DELETE FROM public.quote_locks WHERE quote_id = p_quote_id;
      RETURN NULL;
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.ai_conversations c
      WHERE c.id = v_lock.conversation_id
        AND c.status = 'running'
        AND c.active_run_id::text = v_lock.holder_session_id
    ) INTO v_ai_still_running;

    IF NOT v_ai_still_running OR NOT public._user_can_edit_quote(p_quote_id, v_lock.holder_user_id) THEN
      DELETE FROM public.quote_locks WHERE quote_id = p_quote_id;
      RETURN NULL;
    END IF;

    RETURN v_lock;
  END IF;

  -- Human lock TTL expiry or demoted holder (B9)
  IF v_lock.expires_at <= p_now OR NOT public._user_can_edit_quote(p_quote_id, v_lock.holder_user_id) THEN
    DELETE FROM public.quote_locks WHERE quote_id = p_quote_id;
    RETURN NULL;
  END IF;

  -- Lazy 1-minute auto-succeed takeover (only if requester still has edit permission AND active presence)
  IF v_lock.takeover_requested_by IS NOT NULL
     AND v_lock.takeover_requested_at IS NOT NULL THEN
    v_req_can_edit := public._user_can_edit_quote(p_quote_id, v_lock.takeover_requested_by);
    SELECT EXISTS (
      SELECT 1 FROM public.quote_presence qp
      WHERE qp.quote_id = p_quote_id
        AND qp.user_id = v_lock.takeover_requested_by
        AND (v_lock.takeover_requested_session_id IS NULL OR qp.session_id = v_lock.takeover_requested_session_id)
        AND qp.last_seen_at >= p_now - interval '75 seconds'
    ) INTO v_req_present;

    IF NOT v_req_can_edit OR NOT v_req_present THEN
      UPDATE public.quote_locks
      SET takeover_requested_by = NULL,
          takeover_requested_session_id = NULL,
          takeover_requested_at = NULL
      WHERE quote_id = p_quote_id
      RETURNING * INTO v_lock;
    ELSIF v_lock.takeover_requested_at + interval '60 seconds' <= p_now THEN
      UPDATE public.quote_locks
      SET holder_user_id = v_lock.takeover_requested_by,
          holder_session_id = COALESCE(NULLIF(v_lock.takeover_requested_session_id, ''), gen_random_uuid()::text),
          holder_type = 'human',
          conversation_id = NULL,
          lock_epoch = nextval('public.quote_lock_epoch_seq'),
          acquired_at = p_now,
          expires_at = p_now + make_interval(secs => v_ttl),
          takeover_requested_by = NULL,
          takeover_requested_session_id = NULL,
          takeover_requested_at = NULL
      WHERE quote_id = p_quote_id
      RETURNING * INTO v_lock;
    END IF;
  END IF;

  RETURN v_lock;
END;
$$;

REVOKE ALL ON FUNCTION public._resolve_quote_lock_state(uuid, timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._resolve_quote_lock_state(uuid, timestamptz, integer) TO service_role;

-- B4 + B5: Strip raw holderSessionId / takeoverRequestedSessionId and hide other users' conversationId
CREATE OR REPLACE FUNCTION public._build_quote_presence_payload(
  p_quote_id uuid,
  p_actor_id uuid,
  p_session_id text,
  p_can_edit boolean,
  p_lock public.quote_locks,
  p_now timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_viewers jsonb;
  v_holder_name text := NULL;
  v_requester_name text := NULL;
  v_lock_json jsonb := NULL;
  v_is_holder boolean := false;
  v_is_same_user_other_tab boolean := false;
  v_is_takeover_requester boolean := false;
BEGIN
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'userId', sub.user_id,
        'fullName', sub.full_name,
        'sessionCount', sub.session_count,
        'lastSeenAt', sub.last_seen_at,
        'isSelf', sub.user_id = p_actor_id
      )
      ORDER BY (sub.user_id = p_actor_id) DESC, sub.last_seen_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_viewers
  FROM (
    SELECT qp.user_id,
           NULLIF(btrim(p.full_name), '') AS full_name,
           COUNT(*)::int AS session_count,
           MAX(qp.last_seen_at) AS last_seen_at
    FROM public.quote_presence qp
    LEFT JOIN public.profiles p ON p.id = qp.user_id
    WHERE qp.quote_id = p_quote_id
      AND qp.last_seen_at >= p_now - interval '75 seconds'
    GROUP BY qp.user_id, p.full_name
  ) sub;

  IF p_lock.quote_id IS NOT NULL THEN
    SELECT NULLIF(btrim(p.full_name), '') INTO v_holder_name
    FROM public.profiles p WHERE p.id = p_lock.holder_user_id;

    IF p_lock.takeover_requested_by IS NOT NULL THEN
      SELECT NULLIF(btrim(p.full_name), '') INTO v_requester_name
      FROM public.profiles p WHERE p.id = p_lock.takeover_requested_by;
    END IF;

    v_is_holder :=
      p_lock.holder_type = 'human'
      AND p_lock.holder_user_id = p_actor_id
      AND p_lock.holder_session_id = p_session_id;

    v_is_same_user_other_tab :=
      p_lock.holder_type = 'human'
      AND p_lock.holder_user_id = p_actor_id
      AND p_lock.holder_session_id <> p_session_id;

    v_is_takeover_requester :=
      p_lock.takeover_requested_by = p_actor_id
      AND p_lock.takeover_requested_session_id = p_session_id;

    v_lock_json := jsonb_build_object(
      'quoteId', p_lock.quote_id,
      'holderUserId', p_lock.holder_user_id,
      'holderName', v_holder_name,
      'holderType', p_lock.holder_type,
      'conversationId', CASE WHEN p_lock.holder_user_id = p_actor_id THEN p_lock.conversation_id ELSE NULL END,
      'lockEpoch', p_lock.lock_epoch,
      'acquiredAt', p_lock.acquired_at,
      'expiresAt', p_lock.expires_at,
      'takeoverRequestedBy', p_lock.takeover_requested_by,
      'takeoverRequestedName', v_requester_name,
      'isTakeoverRequester', v_is_takeover_requester,
      'takeoverRequestedAt', p_lock.takeover_requested_at,
      'takeoverAutoApproveAt',
        CASE
          WHEN p_lock.takeover_requested_at IS NOT NULL THEN p_lock.takeover_requested_at + interval '60 seconds'
          ELSE NULL
        END
    );
  END IF;

  RETURN jsonb_build_object(
    'serverNow', p_now,
    'canEdit', p_can_edit,
    'isHolder', v_is_holder,
    'isSameUserOtherTab', v_is_same_user_other_tab,
    'lock', v_lock_json,
    'viewers', v_viewers
  );
END;
$$;

REVOKE ALL ON FUNCTION public._build_quote_presence_payload(uuid, uuid, text, boolean, public.quote_locks, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._build_quote_presence_payload(uuid, uuid, text, boolean, public.quote_locks, timestamptz) TO service_role;

-- B3 + N3: Read live role from profiles; respect p_wants_lock on renew
CREATE OR REPLACE FUNCTION public.quote_presence_heartbeat(
  p_quote_id uuid,
  p_actor_id uuid,
  p_actor_role text,
  p_session_id text,
  p_wants_lock boolean DEFAULT true,
  p_ttl_seconds integer DEFAULT 60
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_ttl integer := LEAST(GREATEST(COALESCE(p_ttl_seconds, 60), 15), 300);
  v_quote RECORD;
  v_live_role text;
  v_is_admin boolean := false;
  v_can_edit boolean := false;
  v_can_view boolean := false;
  v_lock public.quote_locks%ROWTYPE;
BEGIN
  SELECT p.role INTO v_live_role FROM public.profiles p WHERE p.id = p_actor_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found.' USING ERRCODE = '42501', DETAIL = 'FORBIDDEN';
  END IF;
  v_is_admin := lower(COALESCE(v_live_role, 'user')) IN ('admin', 'sysadmin');

  SELECT id, created_by, assigned_to INTO v_quote
  FROM public.quotes
  WHERE id = p_quote_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quote not found.' USING ERRCODE = 'P0002', DETAIL = 'NOT_FOUND';
  END IF;

  v_can_edit := v_is_admin OR v_quote.created_by = p_actor_id OR v_quote.assigned_to = p_actor_id;
  v_can_view := v_can_edit OR EXISTS (
    SELECT 1 FROM public.quote_participants qp
    WHERE qp.quote_id = p_quote_id AND qp.user_id = p_actor_id
  );

  IF NOT v_can_view THEN
    RAISE EXCEPTION 'Access forbidden.' USING ERRCODE = '42501', DETAIL = 'FORBIDDEN';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_quote_id::text, 6001));

  INSERT INTO public.quote_presence (quote_id, user_id, session_id, last_seen_at)
  VALUES (p_quote_id, p_actor_id, p_session_id, v_now)
  ON CONFLICT (quote_id, user_id, session_id)
  DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at;

  DELETE FROM public.quote_presence
  WHERE quote_id = p_quote_id AND last_seen_at < v_now - interval '75 seconds';

  v_lock := public._resolve_quote_lock_state(p_quote_id, v_now, v_ttl);

  IF v_lock.quote_id IS NULL THEN
    IF p_wants_lock AND v_can_edit THEN
      INSERT INTO public.quote_locks (
        quote_id, holder_user_id, holder_session_id, holder_type,
        conversation_id, lock_epoch, acquired_at, expires_at
      )
      VALUES (
        p_quote_id, p_actor_id, p_session_id, 'human',
        NULL, nextval('public.quote_lock_epoch_seq'), v_now, v_now + make_interval(secs => v_ttl)
      )
      RETURNING * INTO v_lock;
    END IF;
  ELSIF v_lock.holder_type = 'human'
        AND v_lock.holder_user_id = p_actor_id
        AND v_lock.holder_session_id = p_session_id
        AND p_wants_lock THEN
    UPDATE public.quote_locks
    SET expires_at = v_now + make_interval(secs => v_ttl)
    WHERE quote_id = p_quote_id
    RETURNING * INTO v_lock;
  END IF;

  RETURN public._build_quote_presence_payload(p_quote_id, p_actor_id, p_session_id, v_can_edit, v_lock, v_now);
END;
$$;

REVOKE ALL ON FUNCTION public.quote_presence_heartbeat(uuid, uuid, text, text, boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_presence_heartbeat(uuid, uuid, text, text, boolean, integer) TO service_role;

-- B1 + B3 + B9 + M5 + N3: Hardened quote_lock_action
CREATE OR REPLACE FUNCTION public.quote_lock_action(
  p_quote_id uuid,
  p_actor_id uuid,
  p_actor_role text,
  p_session_id text,
  p_action text,
  p_ttl_seconds integer DEFAULT 60
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_ttl integer := LEAST(GREATEST(COALESCE(p_ttl_seconds, 60), 15), 300);
  v_quote RECORD;
  v_live_role text;
  v_is_admin boolean := false;
  v_can_edit boolean := false;
  v_can_view boolean := false;
  v_lock public.quote_locks%ROWTYPE;
  v_cancelled_conv_id uuid := NULL;
  v_cancelled_run_id text := NULL;
  v_req_eligible boolean := false;
  v_payload jsonb;
BEGIN
  SELECT p.role INTO v_live_role FROM public.profiles p WHERE p.id = p_actor_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found.' USING ERRCODE = '42501', DETAIL = 'FORBIDDEN';
  END IF;
  v_is_admin := lower(COALESCE(v_live_role, 'user')) IN ('admin', 'sysadmin');

  SELECT id, created_by, assigned_to INTO v_quote
  FROM public.quotes
  WHERE id = p_quote_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quote not found.' USING ERRCODE = 'P0002', DETAIL = 'NOT_FOUND';
  END IF;

  v_can_edit := v_is_admin OR v_quote.created_by = p_actor_id OR v_quote.assigned_to = p_actor_id;
  v_can_view := v_can_edit OR EXISTS (
    SELECT 1 FROM public.quote_participants qp
    WHERE qp.quote_id = p_quote_id AND qp.user_id = p_actor_id
  );

  IF NOT v_can_view THEN
    RAISE EXCEPTION 'Access forbidden.' USING ERRCODE = '42501', DETAIL = 'FORBIDDEN';
  END IF;

  IF p_action NOT IN ('leave', 'release') AND NOT v_can_edit THEN
    RAISE EXCEPTION 'You have read-only access to this quote.' USING ERRCODE = '42501', DETAIL = 'READ_ONLY';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_quote_id::text, 6001));

  v_lock := public._resolve_quote_lock_state(p_quote_id, v_now, v_ttl);

  IF p_action = 'leave' THEN
    DELETE FROM public.quote_presence
    WHERE quote_id = p_quote_id AND user_id = p_actor_id AND session_id = p_session_id;

    -- M5: Clear own pending takeover request if the departing session had requested one
    IF v_lock.quote_id IS NOT NULL
       AND v_lock.takeover_requested_by = p_actor_id
       AND v_lock.takeover_requested_session_id = p_session_id THEN
      UPDATE public.quote_locks
      SET takeover_requested_by = NULL,
          takeover_requested_session_id = NULL,
          takeover_requested_at = NULL
      WHERE quote_id = p_quote_id
      RETURNING * INTO v_lock;
    END IF;

    IF v_lock.quote_id IS NOT NULL
       AND v_lock.holder_type = 'human'
       AND v_lock.holder_user_id = p_actor_id
       AND v_lock.holder_session_id = p_session_id THEN
      v_req_eligible :=
        v_lock.takeover_requested_by IS NOT NULL
        AND public._user_can_edit_quote(p_quote_id, v_lock.takeover_requested_by)
        AND EXISTS (
          SELECT 1 FROM public.quote_presence qp
          WHERE qp.quote_id = p_quote_id
            AND qp.user_id = v_lock.takeover_requested_by
            AND (v_lock.takeover_requested_session_id IS NULL OR qp.session_id = v_lock.takeover_requested_session_id)
            AND qp.last_seen_at >= v_now - interval '75 seconds'
        );

      IF v_req_eligible THEN
        UPDATE public.quote_locks
        SET holder_user_id = v_lock.takeover_requested_by,
            holder_session_id = COALESCE(NULLIF(v_lock.takeover_requested_session_id, ''), gen_random_uuid()::text),
            holder_type = 'human',
            conversation_id = NULL,
            lock_epoch = nextval('public.quote_lock_epoch_seq'),
            acquired_at = v_now,
            expires_at = v_now + make_interval(secs => v_ttl),
            takeover_requested_by = NULL,
            takeover_requested_session_id = NULL,
            takeover_requested_at = NULL
        WHERE quote_id = p_quote_id
        RETURNING * INTO v_lock;
      ELSE
        DELETE FROM public.quote_locks WHERE quote_id = p_quote_id;
        v_lock := NULL;
      END IF;
    END IF;

  ELSIF p_action = 'release' THEN
    IF v_lock.quote_id IS NOT NULL
       AND v_lock.holder_type = 'human'
       AND v_lock.holder_user_id = p_actor_id
       AND v_lock.holder_session_id = p_session_id THEN
      v_req_eligible :=
        v_lock.takeover_requested_by IS NOT NULL
        AND public._user_can_edit_quote(p_quote_id, v_lock.takeover_requested_by)
        AND EXISTS (
          SELECT 1 FROM public.quote_presence qp
          WHERE qp.quote_id = p_quote_id
            AND qp.user_id = v_lock.takeover_requested_by
            AND (v_lock.takeover_requested_session_id IS NULL OR qp.session_id = v_lock.takeover_requested_session_id)
            AND qp.last_seen_at >= v_now - interval '75 seconds'
        );

      IF v_req_eligible THEN
        UPDATE public.quote_locks
        SET holder_user_id = v_lock.takeover_requested_by,
            holder_session_id = COALESCE(NULLIF(v_lock.takeover_requested_session_id, ''), gen_random_uuid()::text),
            holder_type = 'human',
            conversation_id = NULL,
            lock_epoch = nextval('public.quote_lock_epoch_seq'),
            acquired_at = v_now,
            expires_at = v_now + make_interval(secs => v_ttl),
            takeover_requested_by = NULL,
            takeover_requested_session_id = NULL,
            takeover_requested_at = NULL
        WHERE quote_id = p_quote_id
        RETURNING * INTO v_lock;
      ELSE
        DELETE FROM public.quote_locks WHERE quote_id = p_quote_id;
        v_lock := NULL;
      END IF;
    END IF;

  ELSIF p_action = 'request_takeover' THEN
    -- Ensure caller presence row exists so subsequent promotion checks see them
    INSERT INTO public.quote_presence (quote_id, user_id, session_id, last_seen_at)
    VALUES (p_quote_id, p_actor_id, p_session_id, v_now)
    ON CONFLICT (quote_id, user_id, session_id)
    DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at;

    IF v_lock.quote_id IS NULL THEN
      INSERT INTO public.quote_locks (
        quote_id, holder_user_id, holder_session_id, holder_type,
        conversation_id, lock_epoch, acquired_at, expires_at
      )
      VALUES (
        p_quote_id, p_actor_id, p_session_id, 'human',
        NULL, nextval('public.quote_lock_epoch_seq'), v_now, v_now + make_interval(secs => v_ttl)
      )
      RETURNING * INTO v_lock;
    ELSIF v_lock.holder_type = 'human' AND v_lock.holder_user_id = p_actor_id AND v_lock.holder_session_id = p_session_id THEN
      UPDATE public.quote_locks
      SET expires_at = v_now + make_interval(secs => v_ttl)
      WHERE quote_id = p_quote_id
      RETURNING * INTO v_lock;
    ELSIF v_lock.holder_type = 'human' AND v_lock.holder_user_id = p_actor_id THEN
      -- M5: Same user other tab -> transfer immediately while PRESERVING any other user's pending takeover
      UPDATE public.quote_locks
      SET holder_session_id = p_session_id,
          lock_epoch = nextval('public.quote_lock_epoch_seq'),
          acquired_at = v_now,
          expires_at = v_now + make_interval(secs => v_ttl)
      WHERE quote_id = p_quote_id
      RETURNING * INTO v_lock;
    ELSIF v_lock.holder_type = 'ai' THEN
      v_cancelled_conv_id := v_lock.conversation_id;
      v_cancelled_run_id := v_lock.holder_session_id;
      IF v_cancelled_conv_id IS NOT NULL THEN
        UPDATE public.ai_conversations
        SET status = 'idle',
            active_run_id = NULL,
            progress = NULL,
            last_error = 'Cancelled because edit control was taken over.',
            updated_at = v_now
        WHERE id = v_cancelled_conv_id
          AND active_run_id::text = v_cancelled_run_id;
      END IF;
      UPDATE public.quote_locks
      SET holder_user_id = p_actor_id,
          holder_session_id = p_session_id,
          holder_type = 'human',
          conversation_id = NULL,
          lock_epoch = nextval('public.quote_lock_epoch_seq'),
          acquired_at = v_now,
          expires_at = v_now + make_interval(secs => v_ttl),
          takeover_requested_by = NULL,
          takeover_requested_session_id = NULL,
          takeover_requested_at = NULL
      WHERE quote_id = p_quote_id
      RETURNING * INTO v_lock;
    ELSE
      -- M5: Do not clobber another active requester's pending takeover
      IF v_lock.takeover_requested_by IS NOT NULL
         AND (v_lock.takeover_requested_by <> p_actor_id OR v_lock.takeover_requested_session_id IS DISTINCT FROM p_session_id) THEN
        RAISE EXCEPTION 'Another teammate already has a pending takeover request on this quote.'
          USING ERRCODE = 'P0001', DETAIL = 'TAKEOVER_PENDING';
      END IF;

      IF v_lock.takeover_requested_by IS DISTINCT FROM p_actor_id
         OR v_lock.takeover_requested_session_id IS DISTINCT FROM p_session_id THEN
        UPDATE public.quote_locks
        SET takeover_requested_by = p_actor_id,
            takeover_requested_session_id = p_session_id,
            takeover_requested_at = v_now
        WHERE quote_id = p_quote_id
        RETURNING * INTO v_lock;
      END IF;
    END IF;

  ELSIF p_action = 'approve_takeover' THEN
    IF v_lock.quote_id IS NOT NULL
       AND v_lock.holder_type = 'human'
       AND v_lock.holder_user_id = p_actor_id
       AND v_lock.holder_session_id = p_session_id
       AND v_lock.takeover_requested_by IS NOT NULL THEN
      v_req_eligible :=
        public._user_can_edit_quote(p_quote_id, v_lock.takeover_requested_by)
        AND EXISTS (
          SELECT 1 FROM public.quote_presence qp
          WHERE qp.quote_id = p_quote_id
            AND qp.user_id = v_lock.takeover_requested_by
            AND (v_lock.takeover_requested_session_id IS NULL OR qp.session_id = v_lock.takeover_requested_session_id)
            AND qp.last_seen_at >= v_now - interval '75 seconds'
        );

      IF v_req_eligible THEN
        UPDATE public.quote_locks
        SET holder_user_id = v_lock.takeover_requested_by,
            holder_session_id = COALESCE(NULLIF(v_lock.takeover_requested_session_id, ''), gen_random_uuid()::text),
            holder_type = 'human',
            conversation_id = NULL,
            lock_epoch = nextval('public.quote_lock_epoch_seq'),
            acquired_at = v_now,
            expires_at = v_now + make_interval(secs => v_ttl),
            takeover_requested_by = NULL,
            takeover_requested_session_id = NULL,
            takeover_requested_at = NULL
        WHERE quote_id = p_quote_id
        RETURNING * INTO v_lock;
      ELSE
        UPDATE public.quote_locks
        SET takeover_requested_by = NULL,
            takeover_requested_session_id = NULL,
            takeover_requested_at = NULL
        WHERE quote_id = p_quote_id
        RETURNING * INTO v_lock;
      END IF;
    END IF;

  ELSIF p_action = 'deny_takeover' THEN
    IF v_lock.quote_id IS NOT NULL
       AND v_lock.holder_type = 'human'
       AND v_lock.holder_user_id = p_actor_id
       AND v_lock.holder_session_id = p_session_id THEN
      UPDATE public.quote_locks
      SET takeover_requested_by = NULL,
          takeover_requested_session_id = NULL,
          takeover_requested_at = NULL
      WHERE quote_id = p_quote_id
      RETURNING * INTO v_lock;
    END IF;

  ELSIF p_action = 'force_takeover' THEN
    IF v_lock.quote_id IS NOT NULL
       AND v_lock.holder_type = 'human'
       AND v_lock.holder_user_id <> p_actor_id
       AND NOT v_is_admin THEN
      RAISE EXCEPTION 'Only Admins and SysAdmins can force-takeover another user immediately.'
        USING ERRCODE = '42501', DETAIL = 'ADMIN_REQUIRED';
    END IF;

    IF v_lock.quote_id IS NOT NULL AND v_lock.holder_type = 'ai' THEN
      v_cancelled_conv_id := v_lock.conversation_id;
      v_cancelled_run_id := v_lock.holder_session_id;
      IF v_cancelled_conv_id IS NOT NULL THEN
        UPDATE public.ai_conversations
        SET status = 'idle',
            active_run_id = NULL,
            progress = NULL,
            last_error = 'Cancelled because edit control was taken over.',
            updated_at = v_now
        WHERE id = v_cancelled_conv_id
          AND active_run_id::text = v_cancelled_run_id;
      END IF;
    END IF;

    INSERT INTO public.quote_locks (
      quote_id, holder_user_id, holder_session_id, holder_type,
      conversation_id, lock_epoch, acquired_at, expires_at,
      takeover_requested_by, takeover_requested_session_id, takeover_requested_at
    )
    VALUES (
      p_quote_id, p_actor_id, p_session_id, 'human',
      NULL, nextval('public.quote_lock_epoch_seq'), v_now, v_now + make_interval(secs => v_ttl),
      NULL, NULL, NULL
    )
    ON CONFLICT (quote_id)
    DO UPDATE SET
      holder_user_id = EXCLUDED.holder_user_id,
      holder_session_id = EXCLUDED.holder_session_id,
      holder_type = 'human',
      conversation_id = NULL,
      lock_epoch = nextval('public.quote_lock_epoch_seq'),
      acquired_at = EXCLUDED.acquired_at,
      expires_at = EXCLUDED.expires_at,
      takeover_requested_by = NULL,
      takeover_requested_session_id = NULL,
      takeover_requested_at = NULL
    RETURNING * INTO v_lock;

  ELSE
    RAISE EXCEPTION 'Unsupported lock action: %', p_action USING ERRCODE = '22023';
  END IF;

  v_payload := public._build_quote_presence_payload(p_quote_id, p_actor_id, p_session_id, v_can_edit, v_lock, v_now);
  RETURN v_payload || jsonb_build_object(
    'cancelledConversationId', v_cancelled_conv_id,
    'cancelledRunId', v_cancelled_run_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.quote_lock_action(uuid, uuid, text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_lock_action(uuid, uuid, text, text, text, integer) TO service_role;

-- B4: Enforce live quote edit authorization inside quote_ai_lock_acquire
CREATE OR REPLACE FUNCTION public.quote_ai_lock_acquire(
  p_quote_id uuid,
  p_actor_id uuid,
  p_conversation_id uuid,
  p_run_id text,
  p_ttl_seconds integer DEFAULT 300
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_ttl integer := LEAST(GREATEST(COALESCE(p_ttl_seconds, 300), 60), 600);
  v_lock public.quote_locks%ROWTYPE;
  v_holder_name text := NULL;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.quotes WHERE id = p_quote_id) THEN
    RETURN jsonb_build_object('acquired', false, 'code', 'NOT_FOUND');
  END IF;

  IF NOT public._user_can_edit_quote(p_quote_id, p_actor_id) THEN
    RETURN jsonb_build_object('acquired', false, 'code', 'FORBIDDEN');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_quote_id::text, 6001));

  v_lock := public._resolve_quote_lock_state(p_quote_id, v_now, 60);

  IF v_lock.quote_id IS NOT NULL THEN
    IF v_lock.holder_type = 'ai' AND v_lock.holder_session_id <> p_run_id THEN
      RETURN jsonb_build_object(
        'acquired', false,
        'code', 'LOCKED',
        'holderType', 'ai',
        'lockEpoch', v_lock.lock_epoch
      );
    END IF;
    IF v_lock.holder_type = 'human' AND v_lock.holder_user_id <> p_actor_id THEN
      SELECT NULLIF(btrim(p.full_name), '') INTO v_holder_name
      FROM public.profiles p WHERE p.id = v_lock.holder_user_id;
      RETURN jsonb_build_object(
        'acquired', false,
        'code', 'LOCKED',
        'holderType', 'human',
        'holderName', v_holder_name,
        'lockEpoch', v_lock.lock_epoch
      );
    END IF;
  END IF;

  IF v_lock.quote_id IS NOT NULL AND v_lock.holder_type = 'ai' AND v_lock.holder_session_id = p_run_id THEN
    UPDATE public.quote_locks
    SET expires_at = v_now + make_interval(secs => v_ttl)
    WHERE quote_id = p_quote_id
    RETURNING * INTO v_lock;
  ELSE
    INSERT INTO public.quote_locks (
      quote_id, holder_user_id, holder_session_id, holder_type,
      conversation_id, lock_epoch, acquired_at, expires_at,
      takeover_requested_by, takeover_requested_session_id, takeover_requested_at
    )
    VALUES (
      p_quote_id, p_actor_id, p_run_id, 'ai',
      p_conversation_id, nextval('public.quote_lock_epoch_seq'), v_now, v_now + make_interval(secs => v_ttl),
      NULL, NULL, NULL
    )
    ON CONFLICT (quote_id)
    DO UPDATE SET
      holder_user_id = EXCLUDED.holder_user_id,
      holder_session_id = EXCLUDED.holder_session_id,
      holder_type = 'ai',
      conversation_id = EXCLUDED.conversation_id,
      lock_epoch = nextval('public.quote_lock_epoch_seq'),
      acquired_at = EXCLUDED.acquired_at,
      expires_at = EXCLUDED.expires_at,
      takeover_requested_by = NULL,
      takeover_requested_session_id = NULL,
      takeover_requested_at = NULL
    RETURNING * INTO v_lock;
  END IF;

  RETURN jsonb_build_object('acquired', true, 'lockEpoch', v_lock.lock_epoch);
END;
$$;

REVOKE ALL ON FUNCTION public.quote_ai_lock_acquire(uuid, uuid, uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_ai_lock_acquire(uuid, uuid, uuid, text, integer) TO service_role;

-- M7: Release AI locks matching quote_id OR conversation_id under per-quote advisory locks
CREATE OR REPLACE FUNCTION public.quote_ai_lock_release(
  p_quote_id uuid DEFAULT NULL,
  p_conversation_id uuid DEFAULT NULL,
  p_run_id text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_qid uuid;
  v_deleted integer := 0;
  v_row_count integer := 0;
BEGIN
  FOR v_qid IN
    SELECT DISTINCT ql.quote_id
    FROM public.quote_locks ql
    WHERE ql.holder_type = 'ai'
      AND (
        (p_quote_id IS NOT NULL AND ql.quote_id = p_quote_id)
        OR (p_conversation_id IS NOT NULL AND ql.conversation_id = p_conversation_id)
      )
      AND (p_run_id IS NULL OR ql.holder_session_id = p_run_id)
    ORDER BY ql.quote_id ASC
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_qid::text, 6001));
    DELETE FROM public.quote_locks
    WHERE quote_id = v_qid
      AND holder_type = 'ai'
      AND (p_run_id IS NULL OR holder_session_id = p_run_id);
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    v_deleted := v_deleted + v_row_count;
  END LOOP;

  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.quote_ai_lock_release(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_ai_lock_release(uuid, uuid, text) TO service_role;

-- B4 + B5: Authorization-checked, fail-closed write lock verifier
DROP FUNCTION IF EXISTS public.check_quote_write_lock(uuid, uuid, text, bigint);

CREATE OR REPLACE FUNCTION public.check_quote_write_lock(
  p_quote_id uuid,
  p_actor_id uuid,
  p_session_id text DEFAULT NULL,
  p_lock_epoch bigint DEFAULT NULL,
  p_require_session_when_locked boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_lock public.quote_locks%ROWTYPE;
  v_holder_name text := NULL;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.quotes WHERE id = p_quote_id) THEN
    RETURN jsonb_build_object('allowed', false, 'code', 'NOT_FOUND');
  END IF;

  IF NOT public._user_can_edit_quote(p_quote_id, p_actor_id) THEN
    RETURN jsonb_build_object('allowed', false, 'code', 'FORBIDDEN');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_quote_id::text, 6001));

  v_lock := public._resolve_quote_lock_state(p_quote_id, v_now, 60);

  IF v_lock.quote_id IS NULL THEN
    RETURN jsonb_build_object('allowed', true, 'lockEpoch', NULL);
  END IF;

  SELECT NULLIF(btrim(p.full_name), '') INTO v_holder_name
  FROM public.profiles p WHERE p.id = v_lock.holder_user_id;

  -- B5: HTTP writes are unconditionally blocked while Dalibor AI holds the lock
  IF v_lock.holder_type = 'ai' THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'code', 'LOCKED',
      'holderType', 'ai',
      'holderName', 'Dalibor',
      'lockEpoch', v_lock.lock_epoch,
      'conversationId', CASE WHEN v_lock.holder_user_id = p_actor_id THEN v_lock.conversation_id ELSE NULL END,
      'isSameUserOtherTab', false
    );
  END IF;

  IF v_lock.holder_user_id <> p_actor_id THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'code', 'LOCKED',
      'holderType', 'human',
      'holderName', v_holder_name,
      'lockEpoch', v_lock.lock_epoch,
      'isSameUserOtherTab', false
    );
  END IF;

  -- Fail closed when an active human lock exists for this user
  IF p_require_session_when_locked THEN
    IF p_session_id IS NULL OR v_lock.holder_session_id <> p_session_id THEN
      RETURN jsonb_build_object(
        'allowed', false,
        'code', 'LOCKED',
        'holderType', 'human',
        'holderName', v_holder_name,
        'lockEpoch', v_lock.lock_epoch,
        'isSameUserOtherTab', true
      );
    END IF;

    IF p_lock_epoch IS NULL OR p_lock_epoch <> v_lock.lock_epoch THEN
      RETURN jsonb_build_object(
        'allowed', false,
        'code', 'LOCKED',
        'holderType', 'human',
        'holderName', v_holder_name,
        'lockEpoch', v_lock.lock_epoch,
        'isSameUserOtherTab', false
      );
    END IF;
  END IF;

  RETURN jsonb_build_object('allowed', true, 'lockEpoch', v_lock.lock_epoch);
END;
$$;

REVOKE ALL ON FUNCTION public.check_quote_write_lock(uuid, uuid, text, bigint, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_quote_write_lock(uuid, uuid, text, bigint, boolean) TO service_role;

-- B6 + M11: Atomic fenced UPDATE RPC (eliminates lock-to-write TOCTOU and collapses 4 round-trips into 1)
CREATE OR REPLACE FUNCTION public.update_quote_fenced(
  p_quote_id uuid,
  p_actor_id uuid,
  p_update_fields jsonb,
  p_expected_version integer DEFAULT NULL,
  p_expected_updated_at timestamptz DEFAULT NULL,
  p_session_id text DEFAULT NULL,
  p_lock_epoch bigint DEFAULT NULL,
  p_required_series text[] DEFAULT ARRAY[]::text[],
  p_require_session_when_locked boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_quote public.quotes%ROWTYPE;
  v_actor_role text;
  v_actor_series text[];
  v_assignee_role text;
  v_assignee_series text[];
  v_is_admin boolean := false;
  v_is_sysadmin boolean := false;
  v_lock public.quote_locks%ROWTYPE;
  v_holder_name text := NULL;
  v_updated public.quotes%ROWTYPE;
BEGIN
  SELECT p.role, p.allowed_series INTO v_actor_role, v_actor_series
  FROM public.profiles p WHERE p.id = p_actor_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 403, 'code', 'FORBIDDEN', 'error', 'Account not found.');
  END IF;

  v_is_admin := lower(COALESCE(v_actor_role, 'user')) IN ('admin', 'sysadmin');
  v_is_sysadmin := lower(COALESCE(v_actor_role, 'user')) = 'sysadmin';

  PERFORM pg_advisory_xact_lock(hashtextextended(p_quote_id::text, 6001));

  SELECT * INTO v_quote
  FROM public.quotes
  WHERE id = p_quote_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 404, 'code', 'NOT_FOUND', 'error', 'Quote not found.');
  END IF;

  IF NOT v_is_admin AND v_quote.created_by <> p_actor_id AND v_quote.assigned_to <> p_actor_id THEN
    RETURN jsonb_build_object('status', 403, 'code', 'FORBIDDEN', 'error', 'You have read-only access to this quote.');
  END IF;

  -- Check exclusive lock atomically under the same advisory lock
  v_lock := public._resolve_quote_lock_state(p_quote_id, v_now, 60);
  IF v_lock.quote_id IS NOT NULL THEN
    SELECT NULLIF(btrim(p.full_name), '') INTO v_holder_name
    FROM public.profiles p WHERE p.id = v_lock.holder_user_id;

    IF v_lock.holder_type = 'ai' THEN
      RETURN jsonb_build_object(
        'status', 423,
        'code', 'LOCKED',
        'holderType', 'ai',
        'holderName', 'Dalibor',
        'lockEpoch', v_lock.lock_epoch,
        'conversationId', CASE WHEN v_lock.holder_user_id = p_actor_id THEN v_lock.conversation_id ELSE NULL END,
        'isSameUserOtherTab', false,
        'error', 'Dalibor is currently working on this quote. Wait for it to finish or cancel the run to take over.'
      );
    END IF;

    IF v_lock.holder_user_id <> p_actor_id THEN
      RETURN jsonb_build_object(
        'status', 423,
        'code', 'LOCKED',
        'holderType', 'human',
        'holderName', v_holder_name,
        'lockEpoch', v_lock.lock_epoch,
        'isSameUserOtherTab', false,
        'error', format('%s currently has exclusive edit control of this quote.', COALESCE(v_holder_name, 'Another teammate'))
      );
    END IF;

    IF p_require_session_when_locked THEN
      IF p_session_id IS NULL OR v_lock.holder_session_id <> p_session_id THEN
        RETURN jsonb_build_object(
          'status', 423,
          'code', 'LOCKED',
          'holderType', 'human',
          'holderName', v_holder_name,
          'lockEpoch', v_lock.lock_epoch,
          'isSameUserOtherTab', true,
          'error', 'This quote is being edited in another browser tab. Take over here before saving.'
        );
      END IF;
      IF p_lock_epoch IS NULL OR p_lock_epoch <> v_lock.lock_epoch THEN
        RETURN jsonb_build_object(
          'status', 423,
          'code', 'LOCKED',
          'holderType', 'human',
          'holderName', v_holder_name,
          'lockEpoch', v_lock.lock_epoch,
          'isSameUserOtherTab', false,
          'error', 'Your edit lock expired or was transferred. Reload or save a copy.'
        );
      END IF;
    END IF;
  END IF;

  -- Live series access checks (actor + co-editor assignee drift)
  IF COALESCE(array_length(p_required_series, 1), 0) > 0 THEN
    IF NOT v_is_sysadmin AND NOT (COALESCE(v_actor_series, ARRAY[]::text[]) @> p_required_series) THEN
      RETURN jsonb_build_object(
        'status', 403,
        'code', 'SERIES_FORBIDDEN',
        'error', 'Your account does not have access to one or more door series in this quote.'
      );
    END IF;

    IF v_quote.assigned_to IS NOT NULL AND v_quote.assigned_to <> p_actor_id THEN
      SELECT p.role, p.allowed_series INTO v_assignee_role, v_assignee_series
      FROM public.profiles p WHERE p.id = v_quote.assigned_to;

      IF lower(COALESCE(v_assignee_role, 'user')) <> 'sysadmin'
         AND NOT (COALESCE(v_assignee_series, ARRAY[]::text[]) @> p_required_series) THEN
        RETURN jsonb_build_object(
          'status', 403,
          'code', 'ASSIGNEE_SERIES_FORBIDDEN',
          'error', 'Cannot save: the currently assigned user does not have access to all door series in this quote. Reassign the quote first.'
        );
      END IF;
    END IF;
  END IF;

  -- Optimistic version / timestamp check
  IF p_expected_version IS NOT NULL AND COALESCE(v_quote.version, 1) <> p_expected_version THEN
    RETURN jsonb_build_object(
      'status', 409,
      'code', 'CONFLICT',
      'currentVersion', v_quote.version,
      'currentUpdatedAt', v_quote.updated_at,
      'error', 'Quote was modified in another session. Reload to get the latest version before saving.'
    );
  ELSIF p_expected_version IS NULL AND p_expected_updated_at IS NOT NULL
        AND date_trunc('milliseconds', v_quote.updated_at) <> date_trunc('milliseconds', p_expected_updated_at) THEN
    RETURN jsonb_build_object(
      'status', 409,
      'code', 'CONFLICT',
      'currentVersion', v_quote.version,
      'currentUpdatedAt', v_quote.updated_at,
      'error', 'Quote was modified in another session. Reload to get the latest version before saving.'
    );
  END IF;

  UPDATE public.quotes
  SET
    series = CASE WHEN p_update_fields ? 'series' THEN p_update_fields->>'series' ELSE series END,
    status = CASE WHEN p_update_fields ? 'status' THEN p_update_fields->>'status' ELSE status END,
    quote_name = CASE WHEN p_update_fields ? 'quote_name' THEN p_update_fields->>'quote_name' ELSE quote_name END,
    customer_name = CASE WHEN p_update_fields ? 'customer_name' THEN p_update_fields->>'customer_name' ELSE customer_name END,
    email = CASE WHEN p_update_fields ? 'email' THEN p_update_fields->>'email' ELSE email END,
    phone = CASE WHEN p_update_fields ? 'phone' THEN p_update_fields->>'phone' ELSE phone END,
    address = CASE WHEN p_update_fields ? 'address' THEN p_update_fields->>'address' ELSE address END,
    city = CASE WHEN p_update_fields ? 'city' THEN p_update_fields->>'city' ELSE city END,
    province = CASE WHEN p_update_fields ? 'province' THEN p_update_fields->>'province' ELSE province END,
    postal_code = CASE WHEN p_update_fields ? 'postal_code' THEN p_update_fields->>'postal_code' ELSE postal_code END,
    notes = CASE WHEN p_update_fields ? 'notes' THEN p_update_fields->>'notes' ELSE notes END,
    config = CASE WHEN p_update_fields ? 'config' THEN p_update_fields->'config' ELSE config END,
    options = CASE WHEN p_update_fields ? 'options' THEN p_update_fields->'options' ELSE options END,
    total = CASE WHEN p_update_fields ? 'total' THEN (p_update_fields->>'total')::numeric ELSE total END,
    saved_total = CASE WHEN p_update_fields ? 'saved_total' THEN (p_update_fields->>'saved_total')::numeric ELSE saved_total END,
    catalog_version = CASE WHEN p_update_fields ? 'catalog_version' THEN p_update_fields->>'catalog_version' ELSE catalog_version END
  WHERE id = p_quote_id
  RETURNING * INTO v_updated;

  RETURN jsonb_build_object(
    'status', 200,
    'quote', jsonb_build_object(
      'id', v_updated.id,
      'user_id', v_updated.user_id,
      'created_by', v_updated.created_by,
      'assigned_to', v_updated.assigned_to,
      'series', v_updated.series,
      'status', v_updated.status,
      'quote_name', v_updated.quote_name,
      'customer_name', v_updated.customer_name,
      'email', v_updated.email,
      'phone', v_updated.phone,
      'address', v_updated.address,
      'city', v_updated.city,
      'province', v_updated.province,
      'postal_code', v_updated.postal_code,
      'notes', v_updated.notes,
      'total', v_updated.total,
      'saved_total', v_updated.saved_total,
      'catalog_version', v_updated.catalog_version,
      'version', v_updated.version,
      'option_count', v_updated.option_count,
      'created_at', v_updated.created_at,
      'updated_at', v_updated.updated_at
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_quote_fenced(uuid, uuid, jsonb, integer, timestamptz, text, bigint, text[], boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_quote_fenced(uuid, uuid, jsonb, integer, timestamptz, text, bigint, text[], boolean) TO service_role;

-- B6: Atomic fenced DELETE RPC (enforces creator/admin delete permission + exclusive lock)
CREATE OR REPLACE FUNCTION public.delete_quote_fenced(
  p_quote_id uuid,
  p_actor_id uuid,
  p_session_id text DEFAULT NULL,
  p_lock_epoch bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_quote public.quotes%ROWTYPE;
  v_actor_role text;
  v_is_admin boolean := false;
  v_lock public.quote_locks%ROWTYPE;
  v_holder_name text := NULL;
BEGIN
  SELECT p.role INTO v_actor_role FROM public.profiles p WHERE p.id = p_actor_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 403, 'code', 'FORBIDDEN', 'error', 'Account not found.');
  END IF;
  v_is_admin := lower(COALESCE(v_actor_role, 'user')) IN ('admin', 'sysadmin');

  PERFORM pg_advisory_xact_lock(hashtextextended(p_quote_id::text, 6001));

  SELECT * INTO v_quote FROM public.quotes WHERE id = p_quote_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 404, 'code', 'NOT_FOUND', 'error', 'Quote not found.');
  END IF;

  IF NOT v_is_admin AND v_quote.created_by <> p_actor_id THEN
    RETURN jsonb_build_object('status', 403, 'code', 'FORBIDDEN', 'error', 'Only the quote creator or an admin can delete this quote.');
  END IF;

  v_lock := public._resolve_quote_lock_state(p_quote_id, v_now, 60);
  IF v_lock.quote_id IS NOT NULL THEN
    SELECT NULLIF(btrim(p.full_name), '') INTO v_holder_name
    FROM public.profiles p WHERE p.id = v_lock.holder_user_id;

    IF v_lock.holder_type = 'ai' THEN
      RETURN jsonb_build_object(
        'status', 423,
        'code', 'LOCKED',
        'holderType', 'ai',
        'holderName', 'Dalibor',
        'lockEpoch', v_lock.lock_epoch,
        'isSameUserOtherTab', false,
        'error', 'Dalibor is currently working on this quote. Cancel the run before deleting.'
      );
    END IF;

    IF v_lock.holder_user_id <> p_actor_id THEN
      RETURN jsonb_build_object(
        'status', 423,
        'code', 'LOCKED',
        'holderType', 'human',
        'holderName', v_holder_name,
        'lockEpoch', v_lock.lock_epoch,
        'isSameUserOtherTab', false,
        'error', format('%s is currently editing this quote.', COALESCE(v_holder_name, 'Another teammate'))
      );
    END IF;

    -- Same user holding an active lock in Calculator: require matching session & epoch when deleting from another tab
    IF p_session_id IS NOT NULL AND v_lock.holder_session_id <> p_session_id THEN
      RETURN jsonb_build_object(
        'status', 423,
        'code', 'LOCKED',
        'holderType', 'human',
        'holderName', v_holder_name,
        'lockEpoch', v_lock.lock_epoch,
        'isSameUserOtherTab', true,
        'error', 'This quote is currently open for editing in another tab.'
      );
    END IF;
    IF p_lock_epoch IS NOT NULL AND p_lock_epoch <> v_lock.lock_epoch THEN
      RETURN jsonb_build_object(
        'status', 423,
        'code', 'LOCKED',
        'holderType', 'human',
        'holderName', v_holder_name,
        'lockEpoch', v_lock.lock_epoch,
        'isSameUserOtherTab', false,
        'error', 'Your edit lock changed. Refresh before deleting.'
      );
    END IF;
  END IF;

  DELETE FROM public.quotes WHERE id = p_quote_id;
  RETURN jsonb_build_object('status', 200, 'deleted', true);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_quote_fenced(uuid, uuid, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_quote_fenced(uuid, uuid, text, bigint) TO service_role;

-- B3 + B9: Update reassign_quote to read live role, acquire advisory lock 6001, and revoke demoted assignee's lock/AI run
CREATE OR REPLACE FUNCTION public.reassign_quote(
  p_actor_id uuid,
  p_actor_role text,
  p_quote_id uuid,
  p_target_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_quote public.quotes%ROWTYPE;
  v_actor_role text;
  v_is_admin boolean := false;
  v_actor_company uuid;
  v_target public.profiles%ROWTYPE;
  v_required_series text[];
  v_updated public.quotes%ROWTYPE;
  v_lock public.quote_locks%ROWTYPE;
  v_cancelled_conv_id uuid := NULL;
  v_cancelled_run_id text := NULL;
  v_old_assignee_is_admin boolean := false;
BEGIN
  SELECT p.role, p.company_id INTO v_actor_role, v_actor_company
  FROM public.profiles p WHERE p.id = p_actor_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found.' USING ERRCODE = '42501', DETAIL = 'FORBIDDEN';
  END IF;
  v_is_admin := lower(COALESCE(v_actor_role, 'user')) IN ('admin', 'sysadmin');

  PERFORM pg_advisory_xact_lock(hashtextextended(p_quote_id::text, 6001));

  SELECT * INTO v_quote
  FROM public.quotes
  WHERE id = p_quote_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quote not found.' USING ERRCODE = 'P0002', DETAIL = 'NOT_FOUND';
  END IF;

  IF NOT v_is_admin AND v_quote.created_by <> p_actor_id AND v_quote.assigned_to <> p_actor_id THEN
    RAISE EXCEPTION 'You do not have permission to reassign this quote.' USING ERRCODE = '42501', DETAIL = 'FORBIDDEN';
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_target_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target user not found.' USING ERRCODE = 'P0002', DETAIL = 'TARGET_NOT_FOUND';
  END IF;

  IF NOT (v_actor_company IS NULL OR v_target.company_id IS NULL OR v_target.company_id = v_actor_company) THEN
    RAISE EXCEPTION 'Target user is outside your organization.' USING ERRCODE = '42501', DETAIL = 'COMPANY_MISMATCH';
  END IF;

  IF v_quote.options IS NOT NULL AND jsonb_typeof(v_quote.options) = 'array' AND jsonb_array_length(v_quote.options) > 0 THEN
    SELECT COALESCE(array_agg(DISTINCT s), ARRAY[]::text[])
    INTO v_required_series
    FROM (
      SELECT COALESCE(NULLIF(elem->'config'->>'activeSeries', ''), v_quote.series, 'Capri') AS s
      FROM jsonb_array_elements(v_quote.options) AS elem
    ) sub;
  ELSE
    v_required_series := ARRAY[COALESCE(NULLIF(v_quote.series, ''), 'Capri')];
  END IF;

  IF lower(COALESCE(v_target.role, 'user')) <> 'sysadmin' AND NOT (v_target.allowed_series @> v_required_series) THEN
    RAISE EXCEPTION 'Selected user does not have access to all door series in this quote.'
      USING ERRCODE = '42501', DETAIL = 'SERIES_RESTRICTED';
  END IF;

  IF v_quote.assigned_to = p_target_user_id THEN
    RETURN jsonb_build_object(
      'quoteId', v_quote.id,
      'createdBy', v_quote.created_by,
      'assignedTo', v_quote.assigned_to,
      'assignedToName', v_target.full_name,
      'version', v_quote.version,
      'updatedAt', v_quote.updated_at,
      'changed', false
    );
  END IF;

  -- Check if prior assignee loses edit permission (not creator and not admin/sysadmin)
  SELECT lower(COALESCE(p.role, 'user')) IN ('admin', 'sysadmin')
  INTO v_old_assignee_is_admin
  FROM public.profiles p WHERE p.id = v_quote.assigned_to;

  IF v_quote.assigned_to <> v_quote.created_by THEN
    INSERT INTO public.quote_participants (quote_id, user_id)
    VALUES (p_quote_id, v_quote.assigned_to)
    ON CONFLICT (quote_id, user_id) DO NOTHING;
  END IF;

  DELETE FROM public.quote_participants
  WHERE quote_id = p_quote_id AND user_id = p_target_user_id;

  -- B9: Revoke any lock or pending takeover held by a demoted prior assignee
  IF v_quote.assigned_to <> v_quote.created_by AND NOT COALESCE(v_old_assignee_is_admin, false) THEN
    v_lock := public._resolve_quote_lock_state(p_quote_id, v_now, 60);
    IF v_lock.quote_id IS NOT NULL THEN
      IF v_lock.holder_user_id = v_quote.assigned_to THEN
        IF v_lock.holder_type = 'ai' AND v_lock.conversation_id IS NOT NULL THEN
          v_cancelled_conv_id := v_lock.conversation_id;
          v_cancelled_run_id := v_lock.holder_session_id;
          UPDATE public.ai_conversations
          SET status = 'idle',
              active_run_id = NULL,
              progress = NULL,
              last_error = 'Cancelled because this quote was reassigned to another teammate.',
              updated_at = v_now
          WHERE id = v_cancelled_conv_id
            AND active_run_id::text = v_cancelled_run_id;
        END IF;
        DELETE FROM public.quote_locks WHERE quote_id = p_quote_id;
      ELSIF v_lock.takeover_requested_by = v_quote.assigned_to THEN
        UPDATE public.quote_locks
        SET takeover_requested_by = NULL,
            takeover_requested_session_id = NULL,
            takeover_requested_at = NULL
        WHERE quote_id = p_quote_id;
      END IF;
    END IF;
  END IF;

  PERFORM set_config('app.allow_quote_reassign', 'true', true);

  UPDATE public.quotes
  SET assigned_to = p_target_user_id
  WHERE id = p_quote_id
  RETURNING * INTO v_updated;

  RETURN jsonb_build_object(
    'quoteId', v_updated.id,
    'createdBy', v_updated.created_by,
    'assignedTo', v_updated.assigned_to,
    'assignedToName', v_target.full_name,
    'version', v_updated.version,
    'updatedAt', v_updated.updated_at,
    'changed', true,
    'cancelledConversationId', v_cancelled_conv_id,
    'cancelledRunId', v_cancelled_run_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reassign_quote(uuid, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reassign_quote(uuid, text, uuid, uuid) TO service_role;

-- B3 + B6: copy_line_item_to_quotes reads live actor profile & acquires advisory lock 6001 per target
CREATE OR REPLACE FUNCTION public.copy_line_item_to_quotes(
  p_actor_id uuid,
  p_actor_role text,
  p_actor_allowed_series text[],
  p_target_quote_ids uuid[],
  p_new_option jsonb,
  p_option_series text,
  p_insert_position integer DEFAULT NULL,
  p_max_options integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_qid uuid;
  v_row public.quotes%ROWTYPE;
  v_lock public.quote_locks%ROWTYPE;
  v_holder_name text;
  v_now timestamptz := now();
  v_live_role text;
  v_live_allowed_series text[];
  v_is_admin boolean := false;
  v_is_sysadmin boolean := false;
  v_assignee_role text;
  v_assignee_series text[];
  v_existing_options jsonb;
  v_len integer;
  v_pos integer;
  v_new_tab_id text;
  v_cloned_option jsonb;
  v_new_options jsonb;
  v_added_total numeric := COALESCE((p_new_option->'priceBreakdown'->>'total')::numeric, 0);
  v_all_have_pb boolean;
  v_new_total numeric;
  v_updated public.quotes%ROWTYPE;
  v_succeeded jsonb := '[]'::jsonb;
  v_failed jsonb := '[]'::jsonb;
  v_cap integer := LEAST(GREATEST(COALESCE(p_max_options, 100), 1), 100);
BEGIN
  IF p_target_quote_ids IS NULL OR array_length(p_target_quote_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('succeeded', v_succeeded, 'failed', v_failed);
  END IF;

  SELECT p.role, p.allowed_series INTO v_live_role, v_live_allowed_series
  FROM public.profiles p WHERE p.id = p_actor_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found.' USING ERRCODE = '42501', DETAIL = 'FORBIDDEN';
  END IF;

  v_is_admin := lower(COALESCE(v_live_role, 'user')) IN ('admin', 'sysadmin');
  v_is_sysadmin := lower(COALESCE(v_live_role, 'user')) = 'sysadmin';

  FOR v_qid IN
    SELECT DISTINCT qid FROM unnest(p_target_quote_ids) AS t(qid) ORDER BY qid ASC
  LOOP
    BEGIN
      PERFORM pg_advisory_xact_lock(hashtextextended(v_qid::text, 6001));

      SELECT * INTO v_row
      FROM public.quotes
      WHERE id = v_qid
      FOR UPDATE NOWAIT;

      IF NOT FOUND THEN
        v_failed := v_failed || jsonb_build_array(jsonb_build_object(
          'quoteId', v_qid,
          'quoteName', NULL,
          'code', 'NOT_FOUND',
          'message', 'Quote not found.'
        ));
        CONTINUE;
      END IF;

      IF NOT v_is_admin AND v_row.created_by <> p_actor_id AND v_row.assigned_to <> p_actor_id THEN
        v_failed := v_failed || jsonb_build_array(jsonb_build_object(
          'quoteId', v_qid,
          'quoteName', NULL,
          'code', 'FORBIDDEN',
          'message', 'You do not have permission to edit this quote.'
        ));
        CONTINUE;
      END IF;

      v_lock := public._resolve_quote_lock_state(v_qid, v_now, 60);
      IF v_lock.quote_id IS NOT NULL THEN
        IF v_lock.holder_type = 'ai' THEN
          v_failed := v_failed || jsonb_build_array(jsonb_build_object(
            'quoteId', v_qid,
            'quoteName', v_row.quote_name,
            'code', 'LOCKED',
            'message', 'Dalibor is currently working on this quote. Retry once it finishes.'
          ));
          CONTINUE;
        ELSIF v_lock.holder_user_id <> p_actor_id THEN
          SELECT NULLIF(btrim(p.full_name), '') INTO v_holder_name
          FROM public.profiles p WHERE p.id = v_lock.holder_user_id;
          v_failed := v_failed || jsonb_build_array(jsonb_build_object(
            'quoteId', v_qid,
            'quoteName', v_row.quote_name,
            'code', 'LOCKED',
            'message', format('Currently being edited by %s.', COALESCE(v_holder_name, 'another teammate'))
          ));
          CONTINUE;
        END IF;
      END IF;

      IF NOT v_is_sysadmin AND p_option_series IS NOT NULL AND NOT (p_option_series = ANY(COALESCE(v_live_allowed_series, ARRAY[]::text[]))) THEN
        v_failed := v_failed || jsonb_build_array(jsonb_build_object(
          'quoteId', v_qid,
          'quoteName', v_row.quote_name,
          'code', 'SERIES_RESTRICTED',
          'message', format('Your account cannot quote the %s series.', p_option_series)
        ));
        CONTINUE;
      END IF;

      IF p_option_series IS NOT NULL AND v_row.assigned_to IS NOT NULL THEN
        SELECT p.role, p.allowed_series INTO v_assignee_role, v_assignee_series
        FROM public.profiles p
        WHERE p.id = v_row.assigned_to;

        IF lower(COALESCE(v_assignee_role, 'user')) <> 'sysadmin'
           AND NOT (p_option_series = ANY(COALESCE(v_assignee_series, ARRAY[]::text[]))) THEN
          v_failed := v_failed || jsonb_build_array(jsonb_build_object(
            'quoteId', v_qid,
            'quoteName', v_row.quote_name,
            'code', 'SERIES_RESTRICTED',
            'message', format('The assigned user cannot quote the %s series. Reassign first.', p_option_series)
          ));
          CONTINUE;
        END IF;
      END IF;

      IF v_row.options IS NOT NULL AND jsonb_typeof(v_row.options) = 'array' THEN
        v_existing_options := v_row.options;
      ELSE
        v_existing_options := jsonb_build_array(jsonb_build_object(
          'tabId', gen_random_uuid()::text,
          'tabName', 'Option 1',
          'config', COALESCE(v_row.config, jsonb_build_object('activeSeries', COALESCE(v_row.series, 'Capri')))
        ));
      END IF;

      v_len := jsonb_array_length(v_existing_options);
      IF v_len >= v_cap THEN
        v_failed := v_failed || jsonb_build_array(jsonb_build_object(
          'quoteId', v_qid,
          'quoteName', v_row.quote_name,
          'code', 'CAP_EXCEEDED',
          'message', format('Quote already has the maximum of %s line items.', v_cap)
        ));
        CONTINUE;
      END IF;

      IF p_insert_position IS NULL THEN
        v_pos := v_len + 1;
      ELSE
        v_pos := LEAST(GREATEST(p_insert_position, 1), v_len + 1);
      END IF;

      v_new_tab_id := gen_random_uuid()::text;
      v_cloned_option := jsonb_set(p_new_option, '{tabId}', to_jsonb(v_new_tab_id), true);

      SELECT COALESCE(jsonb_agg(elem ORDER BY sort_idx, tie_break), '[]'::jsonb)
      INTO v_new_options
      FROM (
        SELECT ord::integer AS sort_idx, 1 AS tie_break, val AS elem
        FROM jsonb_array_elements(v_existing_options) WITH ORDINALITY AS e(val, ord)
        UNION ALL
        SELECT v_pos AS sort_idx, 0 AS tie_break, v_cloned_option AS elem
      ) combined;

      SELECT bool_and((val->'priceBreakdown'->>'total') IS NOT NULL)
      INTO v_all_have_pb
      FROM jsonb_array_elements(v_existing_options) AS e(val);

      IF COALESCE(v_all_have_pb, false) THEN
        SELECT ROUND(COALESCE(SUM((val->'priceBreakdown'->>'total')::numeric), 0), 2)
        INTO v_new_total
        FROM jsonb_array_elements(v_new_options) AS e(val);
      ELSE
        v_new_total := ROUND(COALESCE(v_row.total, 0) + v_added_total, 2);
      END IF;

      UPDATE public.quotes
      SET options = v_new_options,
          total = v_new_total,
          saved_total = v_new_total,
          series = COALESCE((v_new_options->0->'config'->>'activeSeries'), v_row.series)
      WHERE id = v_qid
      RETURNING * INTO v_updated;

      v_succeeded := v_succeeded || jsonb_build_array(jsonb_build_object(
        'quoteId', v_updated.id,
        'quoteName', v_updated.quote_name,
        'version', v_updated.version,
        'total', v_updated.total,
        'optionCount', jsonb_array_length(v_new_options),
        'insertedAt', v_pos,
        'newTabId', v_new_tab_id
      ));

    EXCEPTION
      WHEN lock_not_available THEN
        v_failed := v_failed || jsonb_build_array(jsonb_build_object(
          'quoteId', v_qid,
          'quoteName', NULL,
          'code', 'LOCKED',
          'message', 'Quote is currently being updated. Retry shortly.'
        ));
      WHEN check_violation THEN
        v_failed := v_failed || jsonb_build_array(jsonb_build_object(
          'quoteId', v_qid,
          'quoteName', COALESCE(v_row.quote_name, NULL),
          'code', 'CAP_EXCEEDED',
          'message', format('Quote exceeds maximum of %s line items.', v_cap)
        ));
      WHEN OTHERS THEN
        v_failed := v_failed || jsonb_build_array(jsonb_build_object(
          'quoteId', v_qid,
          'quoteName', COALESCE(v_row.quote_name, NULL),
          'code', 'CONFLICT',
          'message', 'Unable to update this quote right now.'
        ));
    END;
  END LOOP;

  RETURN jsonb_build_object('succeeded', v_succeeded, 'failed', v_failed);
END;
$$;

REVOKE ALL ON FUNCTION public.copy_line_item_to_quotes(uuid, text, text[], uuid[], jsonb, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.copy_line_item_to_quotes(uuid, text, text[], uuid[], jsonb, text, integer, integer) TO service_role;

-- ── 5. Safe Voice Orphan Finder & Batched Runtime Cleanup RPCs (B2, B10, M9) ──────────

CREATE OR REPLACE FUNCTION public.find_unreferenced_voice_paths(
  p_older_than_hours integer DEFAULT 24,
  p_limit integer DEFAULT 100
)
RETURNS TABLE (path text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
  v_hours integer := GREATEST(COALESCE(p_older_than_hours, 24), 1);
  v_lim integer := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200);
BEGIN
  RETURN QUERY
  SELECT o.name::text AS path
  FROM storage.objects o
  LEFT JOIN public.ai_messages m ON m.audio_path = o.name
  WHERE o.bucket_id = 'ai-voice-notes'
    AND o.created_at < now() - make_interval(hours => v_hours)
    AND m.audio_path IS NULL
  ORDER BY o.created_at ASC
  LIMIT v_lim;
END;
$$;

REVOKE ALL ON FUNCTION public.find_unreferenced_voice_paths(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_unreferenced_voice_paths(integer, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.prune_stale_runtime_data()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_quote_idem integer := 0;
  v_mut_idem integer := 0;
  v_proposals integer := 0;
  v_locks integer := 0;
  v_presence integer := 0;
  v_zombie_convs integer := 0;
  v_stuck_confirming integer := 0;
BEGIN
  WITH del AS (
    DELETE FROM public.quote_idempotency_keys
    WHERE ctid IN (
      SELECT ctid FROM public.quote_idempotency_keys
      WHERE expires_at < v_now OR (status = 'in_progress' AND created_at < v_now - interval '5 minutes')
      LIMIT 500
    )
    RETURNING 1
  )
  SELECT COUNT(*)::int INTO v_quote_idem FROM del;

  WITH del AS (
    DELETE FROM public.mutation_idempotency_keys
    WHERE ctid IN (
      SELECT ctid FROM public.mutation_idempotency_keys
      WHERE expires_at < v_now OR (status = 'in_progress' AND created_at < v_now - interval '5 minutes')
      LIMIT 500
    )
    RETURNING 1
  )
  SELECT COUNT(*)::int INTO v_mut_idem FROM del;

  WITH del AS (
    DELETE FROM public.ai_pending_proposals
    WHERE id IN (
      SELECT id FROM public.ai_pending_proposals
      WHERE status IN ('pending', 'expired') AND expires_at < v_now - interval '7 days'
      LIMIT 500
    )
    RETURNING 1
  )
  SELECT COUNT(*)::int INTO v_proposals FROM del;

  DELETE FROM public.quote_locks WHERE expires_at < v_now;
  GET DIAGNOSTICS v_locks = ROW_COUNT;

  DELETE FROM public.quote_presence WHERE last_seen_at < v_now - interval '5 minutes';
  GET DIAGNOSTICS v_presence = ROW_COUNT;

  UPDATE public.ai_conversations
  SET status = 'error',
      active_run_id = NULL,
      progress = NULL,
      last_error = 'Run timed out in background. Please retry.',
      updated_at = v_now
  WHERE status = 'running'
    AND COALESCE(last_heartbeat_at, updated_at) < v_now - interval '10 minutes';
  GET DIAGNOSTICS v_zombie_convs = ROW_COUNT;

  UPDATE public.ai_pending_proposals
  SET status = 'pending',
      confirming_started_at = NULL
  WHERE status = 'confirming'
    AND COALESCE(confirming_started_at, created_at) < v_now - interval '2 minutes';
  GET DIAGNOSTICS v_stuck_confirming = ROW_COUNT;

  RETURN jsonb_build_object(
    'expiredIdempotencyKeysRemoved', v_quote_idem + v_mut_idem,
    'expiredProposalsRemoved', v_proposals,
    'expiredLocksRemoved', v_locks,
    'stalePresenceRemoved', v_presence,
    'zombieConversationsRecovered', v_zombie_convs,
    'stuckConfirmingRecovered', v_stuck_confirming
  );
END;
$$;

REVOKE ALL ON FUNCTION public.prune_stale_runtime_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_stale_runtime_data() TO service_role;
