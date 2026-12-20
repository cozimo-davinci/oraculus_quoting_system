-- Stage 5: profiles.full_name, quote ownership (created_by / assigned_to),
-- read-only prior assignees (quote_participants), restricted user picker RPC,
-- atomic reassign_quote RPC, co-editor series drift check, and Dashboard filter indexes.

-- 1. Add nullable full_name on profiles (RLS remains locked)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS full_name text NULL;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_full_name_len_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_full_name_len_check
  CHECK (full_name IS NULL OR char_length(full_name) <= 120);

-- 2. Add created_by & assigned_to on quotes, backfilled from user_id
ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS assigned_to uuid REFERENCES auth.users(id);

UPDATE public.quotes
SET created_by = COALESCE(created_by, user_id),
    assigned_to = COALESCE(assigned_to, user_id)
WHERE created_by IS NULL OR assigned_to IS NULL;

ALTER TABLE public.quotes
  ALTER COLUMN created_by SET NOT NULL,
  ALTER COLUMN assigned_to SET NOT NULL;

-- 3. Stored generated short_id (first 8 hex chars of uuid) for fast server-side #ID search
ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS short_id text
  GENERATED ALWAYS AS (lower(left(id::text, 8))) STORED;

-- 4. Prior assignees table (read-only SELECT access)
CREATE TABLE IF NOT EXISTS public.quote_participants (
  quote_id uuid NOT NULL REFERENCES public.quotes(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (quote_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_quote_participants_user_quote
  ON public.quote_participants (user_id, quote_id);

ALTER TABLE public.quote_participants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS quote_participants_select_own_or_admin ON public.quote_participants;
CREATE POLICY quote_participants_select_own_or_admin
  ON public.quote_participants
  FOR SELECT
  USING (user_id = auth.uid() OR is_admin_or_above());

-- 5. Composite indexes for server-side Dashboard filters
CREATE INDEX IF NOT EXISTS idx_quotes_created_by_updated_at ON public.quotes (created_by, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotes_assigned_to_updated_at ON public.quotes (assigned_to, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotes_status_updated_at ON public.quotes (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotes_series_updated_at ON public.quotes (series, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotes_created_at ON public.quotes (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotes_short_id ON public.quotes (short_id);

-- 6. Keep created_by / assigned_to defaulted on INSERT and protected on direct UPDATE
CREATE OR REPLACE FUNCTION public.tg_quotes_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.created_at := COALESCE(NEW.created_at, clock_timestamp());
  NEW.updated_at := clock_timestamp();
  NEW.version := COALESCE(NEW.version, 1);
  NEW.created_by := COALESCE(NEW.created_by, NEW.user_id);
  NEW.assigned_to := COALESCE(NEW.assigned_to, NEW.user_id);
  IF NEW.series IS NOT NULL THEN
    NEW.config := jsonb_set(COALESCE(NEW.config, '{}'::jsonb), '{activeSeries}', to_jsonb(NEW.series), true);
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.tg_quotes_before_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_allow_reassign boolean := current_setting('app.allow_quote_reassign', true) = 'true';
BEGIN
  IF NOT v_allow_reassign THEN
    NEW.created_by := OLD.created_by;
    NEW.assigned_to := OLD.assigned_to;
  END IF;
  IF OLD.updated_at IS NOT NULL AND v_now <= OLD.updated_at THEN
    v_now := OLD.updated_at + interval '1 microsecond';
  END IF;
  NEW.updated_at := v_now;
  NEW.version := COALESCE(OLD.version, 1) + 1;
  IF NEW.series IS NOT NULL THEN
    NEW.config := jsonb_set(COALESCE(NEW.config, '{}'::jsonb), '{activeSeries}', to_jsonb(NEW.series), true);
  END IF;
  RETURN NEW;
END;
$$;

-- 7. Update public.quotes RLS policies (creator + assignee edit; prior assignee read-only; creator/admin delete)
DROP POLICY IF EXISTS quotes_user_manage_own ON public.quotes;
DROP POLICY IF EXISTS quotes_user_select ON public.quotes;
DROP POLICY IF EXISTS quotes_user_insert ON public.quotes;
DROP POLICY IF EXISTS quotes_user_update ON public.quotes;
DROP POLICY IF EXISTS quotes_user_delete ON public.quotes;

CREATE POLICY quotes_user_select
  ON public.quotes
  FOR SELECT
  USING (
    created_by = auth.uid()
    OR assigned_to = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.quote_participants qp
      WHERE qp.quote_id = quotes.id AND qp.user_id = auth.uid()
    )
  );

CREATE POLICY quotes_user_insert
  ON public.quotes
  FOR INSERT
  WITH CHECK (
    auth.uid() = user_id
    AND auth.uid() = COALESCE(created_by, user_id)
  );

CREATE POLICY quotes_user_update
  ON public.quotes
  FOR UPDATE
  USING (created_by = auth.uid() OR assigned_to = auth.uid())
  WITH CHECK (created_by = auth.uid() OR assigned_to = auth.uid());

CREATE POLICY quotes_user_delete
  ON public.quotes
  FOR DELETE
  USING (created_by = auth.uid());

-- 8. Tighten ai_messages user policy to also require parent conversation ownership (AI chats remain private)
DROP POLICY IF EXISTS ai_messages_user_own ON public.ai_messages;
CREATE POLICY ai_messages_user_own
  ON public.ai_messages
  FOR ALL
  USING (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.ai_conversations c
      WHERE c.id = ai_messages.conversation_id AND c.user_id = auth.uid()
    )
  )
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.ai_conversations c
      WHERE c.id = ai_messages.conversation_id AND c.user_id = auth.uid()
    )
  );

-- 9. Restricted user picker RPC (returns ONLY id & full_name, never role/email/allowed_series)
CREATE OR REPLACE FUNCTION public.list_assignable_users(
  p_actor_id uuid,
  p_required_series text[] DEFAULT ARRAY[]::text[]
)
RETURNS TABLE (id uuid, full_name text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_company uuid;
BEGIN
  SELECT p.company_id INTO v_actor_company
  FROM public.profiles p
  WHERE p.id = p_actor_id;

  RETURN QUERY
  SELECT p.id, p.full_name
  FROM public.profiles p
  WHERE (v_actor_company IS NULL OR p.company_id IS NULL OR p.company_id = v_actor_company)
    AND (
      COALESCE(array_length(p_required_series, 1), 0) = 0
      OR lower(COALESCE(p.role, 'user')) = 'sysadmin'
      OR p.allowed_series @> p_required_series
    )
  ORDER BY COALESCE(NULLIF(btrim(p.full_name), ''), 'zzz') ASC, p.id ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.list_assignable_users(uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_assignable_users(uuid, text[]) TO service_role;

-- 10. Atomic reassign_quote RPC (checks live target profile, series union, company scope, records prior assignee)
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
  v_quote public.quotes%ROWTYPE;
  v_is_admin boolean := lower(COALESCE(p_actor_role, 'user')) IN ('admin', 'sysadmin');
  v_actor_company uuid;
  v_target public.profiles%ROWTYPE;
  v_required_series text[];
  v_updated public.quotes%ROWTYPE;
BEGIN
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

  SELECT company_id INTO v_actor_company FROM public.profiles WHERE id = p_actor_id;
  SELECT * INTO v_target FROM public.profiles WHERE id = p_target_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target user not found.' USING ERRCODE = 'P0002', DETAIL = 'TARGET_NOT_FOUND';
  END IF;

  IF NOT (v_actor_company IS NULL OR v_target.company_id IS NULL OR v_target.company_id = v_actor_company) THEN
    RAISE EXCEPTION 'Target user is outside your organization.' USING ERRCODE = '42501', DETAIL = 'COMPANY_MISMATCH';
  END IF;

  -- Union of all options' activeSeries (or fallback to quote.series for legacy single-config rows)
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

  -- Preserve prior assignee as read-only participant (if not already the creator)
  IF v_quote.assigned_to <> v_quote.created_by THEN
    INSERT INTO public.quote_participants (quote_id, user_id)
    VALUES (p_quote_id, v_quote.assigned_to)
    ON CONFLICT (quote_id, user_id) DO NOTHING;
  END IF;

  -- Remove new assignee from read-only participants if returning
  DELETE FROM public.quote_participants
  WHERE quote_id = p_quote_id AND user_id = p_target_user_id;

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
    'changed', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reassign_quote(uuid, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reassign_quote(uuid, text, uuid, uuid) TO service_role;

-- 11. Update copy_line_item_to_quotes RPC for created_by/assigned_to + co-editor series drift check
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
  v_is_admin boolean := lower(COALESCE(p_actor_role, 'user')) IN ('admin', 'sysadmin');
  v_is_sysadmin boolean := lower(COALESCE(p_actor_role, 'user')) = 'sysadmin';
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

  FOR v_qid IN
    SELECT DISTINCT qid FROM unnest(p_target_quote_ids) AS t(qid) ORDER BY qid ASC
  LOOP
    BEGIN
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

      IF NOT v_is_sysadmin AND p_option_series IS NOT NULL AND NOT (p_option_series = ANY(COALESCE(p_actor_allowed_series, ARRAY[]::text[]))) THEN
        v_failed := v_failed || jsonb_build_array(jsonb_build_object(
          'quoteId', v_qid,
          'quoteName', v_row.quote_name,
          'code', 'SERIES_RESTRICTED',
          'message', format('Your account cannot quote the %s series.', p_option_series)
        ));
        CONTINUE;
      END IF;

      -- Co-editor series drift guard: assigned_to must also support p_option_series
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
