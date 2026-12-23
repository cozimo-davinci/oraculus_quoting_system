-- Stage 6 UX Upgrade: Persistent Recent Visitors ("Currently Viewing" + "Recently Visited / Left")
-- Keeps quote_presence fast/ephemeral while recording per-quote visitor history (pruned after 30 days).

CREATE TABLE IF NOT EXISTS public.quote_recent_visits (
  quote_id uuid NOT NULL REFERENCES public.quotes(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  last_visited_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz NULL,
  PRIMARY KEY (quote_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_quote_recent_visits_quote_recent
  ON public.quote_recent_visits (quote_id, last_visited_at DESC);

CREATE INDEX IF NOT EXISTS idx_quote_recent_visits_user_id
  ON public.quote_recent_visits (user_id);

CREATE INDEX IF NOT EXISTS idx_quote_recent_visits_last_visited_at
  ON public.quote_recent_visits (last_visited_at);

ALTER TABLE public.quote_recent_visits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.quote_recent_visits FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.quote_recent_visits TO service_role;

-- Update presence payload builder to include recentVisitors (visited within 7 days, not currently active)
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
  v_recent_visitors jsonb;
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

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'userId', rv.user_id,
        'fullName', rv.full_name,
        'lastVisitedAt', rv.last_visited_at,
        'leftAt', rv.left_at
      )
      ORDER BY COALESCE(rv.left_at, rv.last_visited_at) DESC
    ),
    '[]'::jsonb
  )
  INTO v_recent_visitors
  FROM (
    SELECT qrv.user_id,
           NULLIF(btrim(p.full_name), '') AS full_name,
           qrv.last_visited_at,
           qrv.left_at
    FROM public.quote_recent_visits qrv
    LEFT JOIN public.profiles p ON p.id = qrv.user_id
    WHERE qrv.quote_id = p_quote_id
      AND qrv.user_id <> p_actor_id
      AND qrv.last_visited_at >= p_now - interval '7 days'
      AND NOT EXISTS (
        SELECT 1 FROM public.quote_presence qp
        WHERE qp.quote_id = p_quote_id
          AND qp.user_id = qrv.user_id
          AND qp.last_seen_at >= p_now - interval '75 seconds'
      )
    ORDER BY COALESCE(qrv.left_at, qrv.last_visited_at) DESC
    LIMIT 15
  ) rv;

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
    'viewers', v_viewers,
    'recentVisitors', v_recent_visitors
  );
END;
$$;

REVOKE ALL ON FUNCTION public._build_quote_presence_payload(uuid, uuid, text, boolean, public.quote_locks, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._build_quote_presence_payload(uuid, uuid, text, boolean, public.quote_locks, timestamptz) TO service_role;

-- Record recent visit on heartbeat (debounced write: updates only when left_at IS NOT NULL or >30s old)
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

  INSERT INTO public.quote_recent_visits (quote_id, user_id, last_visited_at, left_at)
  VALUES (p_quote_id, p_actor_id, v_now, NULL)
  ON CONFLICT (quote_id, user_id)
  DO UPDATE SET last_visited_at = EXCLUDED.last_visited_at, left_at = NULL
  WHERE public.quote_recent_visits.left_at IS NOT NULL
     OR public.quote_recent_visits.last_visited_at < v_now - interval '30 seconds';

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

-- Stamp left_at in quote_recent_visits on 'leave' when caller has no remaining active tab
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

    -- Stamp left_at once user's last active session for this quote leaves
    IF NOT EXISTS (
      SELECT 1 FROM public.quote_presence qp
      WHERE qp.quote_id = p_quote_id
        AND qp.user_id = p_actor_id
        AND qp.last_seen_at >= v_now - interval '75 seconds'
    ) THEN
      INSERT INTO public.quote_recent_visits (quote_id, user_id, last_visited_at, left_at)
      VALUES (p_quote_id, p_actor_id, v_now, v_now)
      ON CONFLICT (quote_id, user_id)
      DO UPDATE SET last_visited_at = GREATEST(public.quote_recent_visits.last_visited_at, EXCLUDED.last_visited_at),
                    left_at = EXCLUDED.left_at;
    END IF;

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

-- Extend cron pruning RPC to clean quote_recent_visits older than 30 days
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
  v_recent_visits integer := 0;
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

  WITH del AS (
    DELETE FROM public.quote_recent_visits
    WHERE ctid IN (
      SELECT ctid FROM public.quote_recent_visits
      WHERE last_visited_at < v_now - interval '30 days'
      LIMIT 500
    )
    RETURNING 1
  )
  SELECT COUNT(*)::int INTO v_recent_visits FROM del;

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
    'staleRecentVisitsRemoved', v_recent_visits,
    'zombieConversationsRecovered', v_zombie_convs,
    'stuckConfirmingRecovered', v_stuck_confirming
  );
END;
$$;

REVOKE ALL ON FUNCTION public.prune_stale_runtime_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_stale_runtime_data() TO service_role;
