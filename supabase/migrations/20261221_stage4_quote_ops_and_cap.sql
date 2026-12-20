-- Stage 4: Unified 100-item cap, stored option_count, scoped mutation idempotency cache,
-- and atomic multi-quote copy RPC (`copy_line_item_to_quotes`).

-- 1. Enforce max 100 options on non-null JSONB arrays (legacy rows may have NULL options + single config)
ALTER TABLE public.quotes
  DROP CONSTRAINT IF EXISTS quotes_options_max_100_check;

ALTER TABLE public.quotes
  ADD CONSTRAINT quotes_options_max_100_check
  CHECK (options IS NULL OR (jsonb_typeof(options) = 'array' AND jsonb_array_length(options) <= 100));

-- 2. Stored generated option_count so paginated GET /api/quotes never selects the full `options` JSONB payload
ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS option_count integer
  GENERATED ALWAYS AS (
    CASE
      WHEN options IS NOT NULL AND jsonb_typeof(options) = 'array' THEN jsonb_array_length(options)
      ELSE 1
    END
  ) STORED;

-- 3. Scoped idempotency cache for quote duplicate & cross-quote copy mutations (no single-quote FK)
CREATE TABLE IF NOT EXISTS public.mutation_idempotency_keys (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (char_length(scope) BETWEEN 1 AND 128),
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 128),
  request_hash text NOT NULL,
  response_status integer NOT NULL DEFAULT 200,
  response_body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  PRIMARY KEY (user_id, scope, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_mutation_idempotency_keys_expires_at
  ON public.mutation_idempotency_keys (expires_at);

ALTER TABLE public.mutation_idempotency_keys ENABLE ROW LEVEL SECURITY;

-- 4. Atomic multi-quote copy RPC (locks target rows in sorted id order with NOWAIT, returns partial success)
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

  -- Process deduplicated target quotes in deterministic ascending UUID order to avoid deadlocks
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

      -- Shared writability seam (extended in Stage 5 for created_by/assigned_to and Stage 6 for quote_locks)
      IF NOT v_is_admin AND v_row.user_id <> p_actor_id THEN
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

      IF v_row.options IS NOT NULL AND jsonb_typeof(v_row.options) = 'array' THEN
        v_existing_options := v_row.options;
      ELSE
        -- Promote legacy single-config row safely before appending/inserting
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

      -- 1-based insert position; NULL appends at the end (v_len + 1)
      IF p_insert_position IS NULL THEN
        v_pos := v_len + 1;
      ELSE
        v_pos := LEAST(GREATEST(p_insert_position, 1), v_len + 1);
      END IF;

      v_new_tab_id := gen_random_uuid()::text;
      v_cloned_option := jsonb_set(p_new_option, '{tabId}', to_jsonb(v_new_tab_id), true);

      -- Reassemble JSONB array inserting v_cloned_option at 1-based v_pos (shifting existing items down)
      SELECT COALESCE(jsonb_agg(elem ORDER BY sort_idx, tie_break), '[]'::jsonb)
      INTO v_new_options
      FROM (
        SELECT ord::integer AS sort_idx, 1 AS tie_break, val AS elem
        FROM jsonb_array_elements(v_existing_options) WITH ORDINALITY AS e(val, ord)
        UNION ALL
        SELECT v_pos AS sort_idx, 0 AS tie_break, v_cloned_option AS elem
      ) combined;

      -- Preserve authoritative sum when every existing item carries priceBreakdown.total; otherwise increment legacy total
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
