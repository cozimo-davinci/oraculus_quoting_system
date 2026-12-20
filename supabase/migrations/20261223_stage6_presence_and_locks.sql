-- Stage 6: Presence & Exclusive-Editor Locking (Simplified)
-- UNLOGGED tables keep heartbeat churn off WAL and separate from `public.quotes`
-- so heartbeats NEVER trigger `trg_quotes_before_update` or bump `quotes.version`.
-- A global monotonic `quote_lock_epoch_seq` ensures `lock_epoch` never resets across releases/expiries.

-- 1. Monotonic lock epoch sequence
CREATE SEQUENCE IF NOT EXISTS public.quote_lock_epoch_seq
  AS bigint
  START WITH 1
  INCREMENT BY 1;

-- 2. UNLOGGED exclusive-editor / AI-run lock table
CREATE UNLOGGED TABLE IF NOT EXISTS public.quote_locks (
  quote_id uuid PRIMARY KEY REFERENCES public.quotes(id) ON DELETE CASCADE,
  holder_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  holder_session_id text NOT NULL,
  holder_type text NOT NULL CHECK (holder_type IN ('human', 'ai')),
  conversation_id uuid NULL REFERENCES public.ai_conversations(id) ON DELETE SET NULL,
  lock_epoch bigint NOT NULL DEFAULT nextval('public.quote_lock_epoch_seq'),
  acquired_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  takeover_requested_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  takeover_requested_session_id text NULL,
  takeover_requested_at timestamptz NULL
);

CREATE INDEX IF NOT EXISTS idx_quote_locks_expires_at
  ON public.quote_locks (expires_at);

CREATE INDEX IF NOT EXISTS idx_quote_locks_conversation_id
  ON public.quote_locks (conversation_id)
  WHERE conversation_id IS NOT NULL;

ALTER TABLE public.quote_locks ENABLE ROW LEVEL SECURITY;

-- 3. UNLOGGED quote presence table (who is currently viewing/editing)
CREATE UNLOGGED TABLE IF NOT EXISTS public.quote_presence (
  quote_id uuid NOT NULL REFERENCES public.quotes(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  session_id text NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (quote_id, user_id, session_id)
);

CREATE INDEX IF NOT EXISTS idx_quote_presence_quote_seen
  ON public.quote_presence (quote_id, last_seen_at DESC);

ALTER TABLE public.quote_presence ENABLE ROW LEVEL SECURITY;

-- 4. Internal helper to clean stale locks (expired, dead AI runs) and resolve lazy 1-min auto-takeover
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
BEGIN
  SELECT * INTO v_lock
  FROM public.quote_locks
  WHERE quote_id = p_quote_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- Check stale AI lock (expired OR linked conversation is no longer running this run_id)
  IF v_lock.holder_type = 'ai' THEN
    IF v_lock.expires_at <= p_now THEN
      DELETE FROM public.quote_locks WHERE quote_id = p_quote_id;
      RETURN NULL;
    END IF;
    IF v_lock.conversation_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.ai_conversations c
        WHERE c.id = v_lock.conversation_id
          AND c.status = 'running'
          AND c.active_run_id = v_lock.holder_session_id
      ) INTO v_ai_still_running;

      IF NOT v_ai_still_running THEN
        DELETE FROM public.quote_locks WHERE quote_id = p_quote_id;
        RETURN NULL;
      END IF;
    END IF;
    RETURN v_lock;
  END IF;

  -- Human lock TTL expiry
  IF v_lock.expires_at <= p_now THEN
    DELETE FROM public.quote_locks WHERE quote_id = p_quote_id;
    RETURN NULL;
  END IF;

  -- Lazy 1-minute auto-succeed takeover (DB clock authority)
  IF v_lock.takeover_requested_by IS NOT NULL
     AND v_lock.takeover_requested_at IS NOT NULL
     AND v_lock.takeover_requested_at + interval '60 seconds' <= p_now THEN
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

  RETURN v_lock;
END;
$$;

REVOKE ALL ON FUNCTION public._resolve_quote_lock_state(uuid, timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._resolve_quote_lock_state(uuid, timestamptz, integer) TO service_role;

-- 5. Internal helper to format lock + viewers JSONB response (display names ONLY, never emails/roles)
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

    v_lock_json := jsonb_build_object(
      'quoteId', p_lock.quote_id,
      'holderUserId', p_lock.holder_user_id,
      'holderName', v_holder_name,
      'holderSessionId', p_lock.holder_session_id,
      'holderType', p_lock.holder_type,
      'conversationId', p_lock.conversation_id,
      'lockEpoch', p_lock.lock_epoch,
      'acquiredAt', p_lock.acquired_at,
      'expiresAt', p_lock.expires_at,
      'takeoverRequestedBy', p_lock.takeover_requested_by,
      'takeoverRequestedName', v_requester_name,
      'takeoverRequestedSessionId', p_lock.takeover_requested_session_id,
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

-- 6. Combined presence heartbeat + viewer list + lock acquire/renew + lazy takeover completion RPC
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
  v_is_admin boolean := lower(COALESCE(p_actor_role, 'user')) IN ('admin', 'sysadmin');
  v_can_edit boolean := false;
  v_can_view boolean := false;
  v_lock public.quote_locks%ROWTYPE;
BEGIN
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

  -- Upsert caller presence & prune stale presence rows for this quote
  INSERT INTO public.quote_presence (quote_id, user_id, session_id, last_seen_at)
  VALUES (p_quote_id, p_actor_id, p_session_id, v_now)
  ON CONFLICT (quote_id, user_id, session_id)
  DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at;

  DELETE FROM public.quote_presence
  WHERE quote_id = p_quote_id AND last_seen_at < v_now - interval '75 seconds';

  v_lock := public._resolve_quote_lock_state(p_quote_id, v_now, v_ttl);

  -- If current holder lost edit permission (e.g. reassigned while open), release their lock
  IF v_lock.quote_id IS NOT NULL
     AND v_lock.holder_type = 'human'
     AND v_lock.holder_user_id = p_actor_id
     AND v_lock.holder_session_id = p_session_id
     AND NOT v_can_edit THEN
    DELETE FROM public.quote_locks WHERE quote_id = p_quote_id;
    v_lock := NULL;
  END IF;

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
        AND v_lock.holder_session_id = p_session_id THEN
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

-- 7. Explicit lock actions: leave | release | request_takeover | approve_takeover | deny_takeover | force_takeover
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
  v_is_admin boolean := lower(COALESCE(p_actor_role, 'user')) IN ('admin', 'sysadmin');
  v_can_edit boolean := false;
  v_can_view boolean := false;
  v_lock public.quote_locks%ROWTYPE;
  v_cancelled_conv_id uuid := NULL;
  v_cancelled_run_id text := NULL;
  v_payload jsonb;
BEGIN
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

  IF p_action <> 'leave' AND NOT v_can_edit THEN
    RAISE EXCEPTION 'You have read-only access to this quote.' USING ERRCODE = '42501', DETAIL = 'READ_ONLY';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_quote_id::text, 6001));

  v_lock := public._resolve_quote_lock_state(p_quote_id, v_now, v_ttl);

  IF p_action = 'leave' THEN
    DELETE FROM public.quote_presence
    WHERE quote_id = p_quote_id AND user_id = p_actor_id AND session_id = p_session_id;

    IF v_lock.quote_id IS NOT NULL
       AND v_lock.holder_type = 'human'
       AND v_lock.holder_user_id = p_actor_id
       AND v_lock.holder_session_id = p_session_id THEN
      IF v_lock.takeover_requested_by IS NOT NULL THEN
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
      IF v_lock.takeover_requested_by IS NOT NULL THEN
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
      -- Same user in another tab: transfer immediately without 60s wait
      UPDATE public.quote_locks
      SET holder_session_id = p_session_id,
          lock_epoch = nextval('public.quote_lock_epoch_seq'),
          acquired_at = v_now,
          expires_at = v_now + make_interval(secs => v_ttl),
          takeover_requested_by = NULL,
          takeover_requested_session_id = NULL,
          takeover_requested_at = NULL
      WHERE quote_id = p_quote_id
      RETURNING * INTO v_lock;
    ELSIF v_lock.holder_type = 'ai' THEN
      -- Displace Dalibor AI lock immediately & cancel active AI run atomically
      v_cancelled_conv_id := v_lock.conversation_id;
      v_cancelled_run_id := v_lock.holder_session_id;
      IF v_cancelled_conv_id IS NOT NULL THEN
        UPDATE public.ai_conversations
        SET status = 'idle',
            active_run_id = NULL,
            progress = NULL,
            last_error = NULL,
            updated_at = v_now
        WHERE id = v_cancelled_conv_id
          AND active_run_id = v_cancelled_run_id;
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
      -- Held by another human: set takeover request (do not reset clock if same requester already waiting)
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
            last_error = NULL,
            updated_at = v_now
        WHERE id = v_cancelled_conv_id
          AND active_run_id = v_cancelled_run_id;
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

-- 8. AI-run lock acquire / refresh / release RPCs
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

  PERFORM pg_advisory_xact_lock(hashtextextended(p_quote_id::text, 6001));

  v_lock := public._resolve_quote_lock_state(p_quote_id, v_now, 60);

  -- Block AI if another human (or another AI run) actively holds the lock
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

  -- If this same AI run already holds it, refresh TTL without bumping epoch; otherwise acquire with new epoch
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
  v_deleted integer := 0;
BEGIN
  IF p_quote_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_quote_id::text, 6001));
    DELETE FROM public.quote_locks
    WHERE quote_id = p_quote_id
      AND holder_type = 'ai'
      AND (p_run_id IS NULL OR holder_session_id = p_run_id);
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RETURN v_deleted;
  END IF;

  IF p_conversation_id IS NOT NULL THEN
    DELETE FROM public.quote_locks
    WHERE conversation_id = p_conversation_id
      AND holder_type = 'ai'
      AND (p_run_id IS NULL OR holder_session_id = p_run_id);
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RETURN v_deleted;
  END IF;

  RETURN 0;
END;
$$;

REVOKE ALL ON FUNCTION public.quote_ai_lock_release(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_ai_lock_release(uuid, uuid, text) TO service_role;

-- 9. Fencing check RPC called before PUT/PATCH /api/quotes/:id
CREATE OR REPLACE FUNCTION public.check_quote_write_lock(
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
  v_lock public.quote_locks%ROWTYPE;
  v_holder_name text := NULL;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_quote_id::text, 6001));

  v_lock := public._resolve_quote_lock_state(p_quote_id, v_now, 60);

  IF v_lock.quote_id IS NULL THEN
    RETURN jsonb_build_object('allowed', true, 'lockEpoch', NULL);
  END IF;

  SELECT NULLIF(btrim(p.full_name), '') INTO v_holder_name
  FROM public.profiles p WHERE p.id = v_lock.holder_user_id;

  IF v_lock.holder_type = 'ai' THEN
    IF p_session_id IS NOT NULL AND v_lock.holder_session_id = p_session_id THEN
      RETURN jsonb_build_object('allowed', true, 'lockEpoch', v_lock.lock_epoch);
    END IF;
    RETURN jsonb_build_object(
      'allowed', false,
      'code', 'LOCKED',
      'holderType', 'ai',
      'holderName', 'Dalibor',
      'lockEpoch', v_lock.lock_epoch,
      'conversationId', v_lock.conversation_id,
      'isSameUserOtherTab', false
    );
  END IF;

  -- Active human lock: different user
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

  -- Same user, different browser tab
  IF p_session_id IS NOT NULL AND v_lock.holder_session_id <> p_session_id THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'code', 'LOCKED',
      'holderType', 'human',
      'holderName', v_holder_name,
      'lockEpoch', v_lock.lock_epoch,
      'isSameUserOtherTab', true
    );
  END IF;

  -- Monotonic fencing token check (stale displaced editor attempting late write)
  IF p_lock_epoch IS NOT NULL AND p_lock_epoch < v_lock.lock_epoch THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'code', 'LOCKED',
      'holderType', 'human',
      'holderName', v_holder_name,
      'lockEpoch', v_lock.lock_epoch,
      'isSameUserOtherTab', false
    );
  END IF;

  RETURN jsonb_build_object('allowed', true, 'lockEpoch', v_lock.lock_epoch);
END;
$$;

REVOKE ALL ON FUNCTION public.check_quote_write_lock(uuid, uuid, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_quote_write_lock(uuid, uuid, text, bigint) TO service_role;

-- 10. Update copy_line_item_to_quotes to respect active quote_locks (human other-user or AI locks)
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

      -- Check active exclusive-editor or AI lock on target quote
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
