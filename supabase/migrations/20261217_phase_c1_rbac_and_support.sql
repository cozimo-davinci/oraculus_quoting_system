-- Phase C1 Step 1 (Zero-Downtime): 3-Tier RBAC (sysadmin > admin > user), allowed_series, and 1-Table Support Chat
-- CRITICAL: Do NOT promote any user to 'sysadmin' in this migration.
-- Promotion happens in Step 3 AFTER Worker + Frontend with 3-tier RBAC are deployed and verified.

-- 1. Extend public.profiles role CHECK & add allowed_series
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_role_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check CHECK (role IN ('user', 'admin', 'sysadmin'));

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS allowed_series text[] NOT NULL DEFAULT ARRAY['Capri', 'Amalfi'];

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_allowed_series_nonempty;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_allowed_series_nonempty CHECK (cardinality(allowed_series) >= 1);

-- 2. Role hierarchy SQL helpers
CREATE OR REPLACE FUNCTION public.is_admin_or_above()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT public.get_user_role() IN ('admin', 'sysadmin');
$$;

CREATE OR REPLACE FUNCTION public.is_sysadmin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT public.get_user_role() = 'sysadmin';
$$;

GRANT EXECUTE ON FUNCTION public.get_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin_or_above() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_sysadmin() TO authenticated;

-- 3. Lock down public.profiles RLS (prevent client self-escalation of role or allowed_series)
DROP POLICY IF EXISTS profiles_self_select ON public.profiles;
DROP POLICY IF EXISTS profiles_self_update ON public.profiles;
DROP POLICY IF EXISTS profiles_admin_manage ON public.profiles;
DROP POLICY IF EXISTS profiles_select_self_or_admin ON public.profiles;

CREATE POLICY profiles_select_self_or_admin ON public.profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = id OR public.is_admin_or_above());

-- 4. Update existing admin RLS policies across all tables to public.is_admin_or_above()
DROP POLICY IF EXISTS quotes_admin_manage ON public.quotes;
CREATE POLICY quotes_admin_manage ON public.quotes
  FOR ALL TO authenticated
  USING (public.is_admin_or_above())
  WITH CHECK (public.is_admin_or_above());

DROP POLICY IF EXISTS ai_proposals_admin_all ON public.ai_pending_proposals;
CREATE POLICY ai_proposals_admin_all ON public.ai_pending_proposals
  FOR ALL TO authenticated
  USING (public.is_admin_or_above())
  WITH CHECK (public.is_admin_or_above());

DROP POLICY IF EXISTS ai_audit_admin_all ON public.ai_audit_logs;
CREATE POLICY ai_audit_admin_all ON public.ai_audit_logs
  FOR ALL TO authenticated
  USING (public.is_admin_or_above())
  WITH CHECK (public.is_admin_or_above());

DROP POLICY IF EXISTS ai_conversations_admin_all ON public.ai_conversations;
CREATE POLICY ai_conversations_admin_all ON public.ai_conversations
  FOR ALL TO authenticated
  USING (public.is_admin_or_above())
  WITH CHECK (public.is_admin_or_above());

DROP POLICY IF EXISTS ai_messages_admin_all ON public.ai_messages;
CREATE POLICY ai_messages_admin_all ON public.ai_messages
  FOR ALL TO authenticated
  USING (public.is_admin_or_above())
  WITH CHECK (public.is_admin_or_above());

DROP POLICY IF EXISTS companies_admin_manage ON public.companies;
CREATE POLICY companies_admin_manage ON public.companies
  FOR ALL TO authenticated
  USING (public.is_admin_or_above())
  WITH CHECK (public.is_admin_or_above());

-- Update catalog table policies so sysadmin has full read/write parity
DROP POLICY IF EXISTS product_series_admin_modify ON public.product_series;
CREATE POLICY product_series_admin_modify ON public.product_series
  FOR ALL TO authenticated
  USING (public.is_admin_or_above())
  WITH CHECK (public.is_admin_or_above());

DROP POLICY IF EXISTS product_series_select_authenticated ON public.product_series;
CREATE POLICY product_series_select_authenticated ON public.product_series
  FOR SELECT TO authenticated
  USING (public.get_user_role() IN ('user', 'admin', 'sysadmin'));

DROP POLICY IF EXISTS prices_admin_modify ON public.custom_door_prices;
CREATE POLICY prices_admin_modify ON public.custom_door_prices
  FOR ALL TO authenticated
  USING (public.is_admin_or_above())
  WITH CHECK (public.is_admin_or_above());

DROP POLICY IF EXISTS prices_select_for_users_and_admins ON public.custom_door_prices;
CREATE POLICY prices_select_for_users_and_admins ON public.custom_door_prices
  FOR SELECT TO authenticated
  USING (public.get_user_role() IN ('user', 'admin', 'sysadmin'));

DROP POLICY IF EXISTS prices_admin_modify ON public.price_components;
CREATE POLICY prices_admin_modify ON public.price_components
  FOR ALL TO authenticated
  USING (public.is_admin_or_above())
  WITH CHECK (public.is_admin_or_above());

DROP POLICY IF EXISTS prices_select_for_users_and_admins ON public.price_components;
CREATE POLICY prices_select_for_users_and_admins ON public.price_components
  FOR SELECT TO authenticated
  USING (public.get_user_role() IN ('user', 'admin', 'sysadmin'));

DROP POLICY IF EXISTS prices_admin_modify ON public.sidelite_prices;
CREATE POLICY prices_admin_modify ON public.sidelite_prices
  FOR ALL TO authenticated
  USING (public.is_admin_or_above())
  WITH CHECK (public.is_admin_or_above());

DROP POLICY IF EXISTS prices_select_for_users_and_admins ON public.sidelite_prices;
CREATE POLICY prices_select_for_users_and_admins ON public.sidelite_prices
  FOR SELECT TO authenticated
  USING (public.get_user_role() IN ('user', 'admin', 'sysadmin'));

DROP POLICY IF EXISTS prices_admin_modify ON public.standard_door_sizes;
CREATE POLICY prices_admin_modify ON public.standard_door_sizes
  FOR ALL TO authenticated
  USING (public.is_admin_or_above())
  WITH CHECK (public.is_admin_or_above());

DROP POLICY IF EXISTS prices_select_for_users_and_admins ON public.standard_door_sizes;
CREATE POLICY prices_select_for_users_and_admins ON public.standard_door_sizes
  FOR SELECT TO authenticated
  USING (public.get_user_role() IN ('user', 'admin', 'sysadmin'));

DROP POLICY IF EXISTS prices_admin_modify ON public.transom_prices;
CREATE POLICY prices_admin_modify ON public.transom_prices
  FOR ALL TO authenticated
  USING (public.is_admin_or_above())
  WITH CHECK (public.is_admin_or_above());

DROP POLICY IF EXISTS prices_select_for_users_and_admins ON public.transom_prices;
CREATE POLICY prices_select_for_users_and_admins ON public.transom_prices
  FOR SELECT TO authenticated
  USING (public.get_user_role() IN ('user', 'admin', 'sysadmin'));

-- 5. Single-table internal support chat (one flat thread per user <-> sysadmin)
CREATE TABLE IF NOT EXISTS public.support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sender_role text NOT NULL CHECK (sender_role IN ('user', 'admin', 'sysadmin')),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  read_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_support_messages_thread_created
  ON public.support_messages (thread_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_messages_unread
  ON public.support_messages (thread_user_id)
  WHERE read_at IS NULL;

ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY;

-- Restrict authenticated UPDATE strictly to the read_at column (never body/sender_role/thread_user_id)
REVOKE UPDATE ON public.support_messages FROM authenticated;
GRANT UPDATE (read_at) ON public.support_messages TO authenticated;

DROP POLICY IF EXISTS support_messages_select ON public.support_messages;
CREATE POLICY support_messages_select ON public.support_messages
  FOR SELECT TO authenticated
  USING (thread_user_id = auth.uid() OR public.is_sysadmin());

DROP POLICY IF EXISTS support_messages_insert ON public.support_messages;
CREATE POLICY support_messages_insert ON public.support_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND sender_role = public.get_user_role()
    AND (thread_user_id = auth.uid() OR public.is_sysadmin())
  );

DROP POLICY IF EXISTS support_messages_update_read ON public.support_messages;
CREATE POLICY support_messages_update_read ON public.support_messages
  FOR UPDATE TO authenticated
  USING (
    sender_id <> auth.uid()
    AND (thread_user_id = auth.uid() OR public.is_sysadmin())
  )
  WITH CHECK (
    sender_id <> auth.uid()
    AND (thread_user_id = auth.uid() OR public.is_sysadmin())
  );
