-- Oraculus Internal Team Chat, Revocable Quote Read-Shares, Hybrid Inbox & Email-Ready Outbox
-- Additive-only migration adhering to Supabase Postgres best practices.

-- ============================================================================
-- 1. Account deactivation timestamp on profiles (closes 60-min JWT zombie window)
-- ============================================================================
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS disabled_at timestamptz NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_active
  ON public.profiles (id)
  WHERE disabled_at IS NULL;

-- Exclude deactivated users from Assignee dropdowns
CREATE OR REPLACE FUNCTION public.list_assignable_users(
  p_actor_id uuid,
  p_required_series text[] DEFAULT ARRAY[]::text[]
)
RETURNS TABLE(id uuid, full_name text)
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
  WHERE p.disabled_at IS NULL
    AND (v_actor_company IS NULL OR p.company_id IS NULL OR p.company_id = v_actor_company)
    AND (
      COALESCE(array_length(p_required_series, 1), 0) = 0
      OR lower(COALESCE(p.role, 'user')) = 'sysadmin'
      OR p.allowed_series @> p_required_series
    )
  ORDER BY COALESCE(NULLIF(btrim(p.full_name), ''), 'zzz') ASC, p.id ASC;
END;
$$;

-- Active user directory for Team Chat DM pickers, Group member pickers, and @mentions
CREATE OR REPLACE FUNCTION public.list_chat_directory(p_actor_id uuid)
RETURNS TABLE(
  id uuid,
  email text,
  full_name text,
  role text,
  allowed_series text[],
  is_active boolean
)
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
  SELECT
    p.id,
    COALESCE(u.email, '')::text AS email,
    p.full_name,
    COALESCE(p.role, 'user')::text AS role,
    COALESCE(p.allowed_series, ARRAY['Capri', 'Amalfi']::text[]) AS allowed_series,
    (p.disabled_at IS NULL AND (u.banned_until IS NULL OR u.banned_until <= now())) AS is_active
  FROM public.profiles p
  LEFT JOIN auth.users u ON u.id = p.id
  WHERE (v_actor_company IS NULL OR p.company_id IS NULL OR p.company_id = v_actor_company)
  ORDER BY COALESCE(NULLIF(btrim(p.full_name), ''), COALESCE(u.email, 'zzz')) ASC, p.id ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.list_chat_directory(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_chat_directory(uuid) TO service_role;

-- ============================================================================
-- 2. Internal Team Chat tables (separate entity from Support Chat)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.chat_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (type IN ('dm', 'group')),
  name text NULL CHECK (name IS NULL OR char_length(btrim(name)) BETWEEN 1 AND 80),
  dm_pair_key text NULL,
  created_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  company_id uuid NULL,
  last_seq bigint NOT NULL DEFAULT 0,
  last_message_at timestamptz NULL,
  last_message_preview text NOT NULL DEFAULT '',
  last_sender_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  last_sender_name text NULL,
  archived_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Atomic DM deduplication per user pair
CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_rooms_dm_pair_unique
  ON public.chat_rooms (dm_pair_key)
  WHERE type = 'dm' AND dm_pair_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_chat_rooms_last_msg
  ON public.chat_rooms (COALESCE(last_message_at, created_at) DESC);

CREATE TABLE IF NOT EXISTS public.chat_room_members (
  room_id uuid NOT NULL REFERENCES public.chat_rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  member_role text NOT NULL DEFAULT 'member' CHECK (member_role IN ('owner', 'member')),
  added_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz NULL,
  last_read_at timestamptz NOT NULL DEFAULT '1970-01-01T00:00:00Z',
  last_read_seq bigint NOT NULL DEFAULT 0,
  muted_until timestamptz NULL,
  PRIMARY KEY (room_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_room_members_user_active
  ON public.chat_room_members (user_id, room_id)
  WHERE left_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_chat_room_members_room_active
  ON public.chat_room_members (room_id, joined_at ASC)
  WHERE left_at IS NULL;

CREATE TABLE IF NOT EXISTS public.chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.chat_rooms(id) ON DELETE CASCADE,
  seq bigint NOT NULL DEFAULT 0,
  sender_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  sender_name_snapshot text NOT NULL DEFAULT 'Former User',
  sender_role_snapshot text NOT NULL DEFAULT 'user' CHECK (sender_role_snapshot IN ('user', 'admin', 'sysadmin')),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) BETWEEN 0 AND 4000),
  reply_to_id uuid NULL REFERENCES public.chat_messages(id) ON DELETE SET NULL,
  quote_id uuid NULL REFERENCES public.quotes(id) ON DELETE SET NULL,
  quote_share_id uuid NULL,
  mentioned_user_ids uuid[] NOT NULL DEFAULT '{}',
  extracted_links text[] NOT NULL DEFAULT '{}',
  has_media boolean NOT NULL DEFAULT false,
  transcript_text text NULL,
  search_vector tsvector GENERATED ALWAYS AS (
    to_tsvector('simple', coalesce(body, '') || ' ' || coalesce(transcript_text, ''))
  ) STORED,
  edited_at timestamptz NULL,
  deleted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_room_seq
  ON public.chat_messages (room_id, seq DESC);

CREATE INDEX IF NOT EXISTS idx_chat_messages_room_created
  ON public.chat_messages (room_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_chat_messages_sender
  ON public.chat_messages (sender_id)
  WHERE sender_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_chat_messages_search_vector
  ON public.chat_messages USING GIN (search_vector);

CREATE INDEX IF NOT EXISTS idx_chat_messages_room_media
  ON public.chat_messages (room_id, created_at DESC)
  WHERE deleted_at IS NULL AND (has_media = true OR cardinality(extracted_links) > 0 OR quote_id IS NOT NULL);

-- Assign monotonic per-room sequence number and synchronize room summary on insert
CREATE OR REPLACE FUNCTION public.tg_chat_messages_assign_seq_and_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_next_seq bigint;
  v_preview text;
BEGIN
  v_preview := left(
    CASE
      WHEN length(trim(coalesce(NEW.body, ''))) > 0 THEN trim(NEW.body)
      WHEN NEW.quote_id IS NOT NULL THEN '[Shared Quote]'
      WHEN NEW.has_media THEN '[Attachment]'
      ELSE ''
    END,
    160
  );

  UPDATE public.chat_rooms
  SET last_seq = last_seq + 1,
      last_message_at = GREATEST(COALESCE(last_message_at, NEW.created_at), NEW.created_at),
      last_message_preview = v_preview,
      last_sender_id = NEW.sender_id,
      last_sender_name = NEW.sender_name_snapshot,
      updated_at = now()
  WHERE id = NEW.room_id
  RETURNING last_seq INTO v_next_seq;

  NEW.seq := COALESCE(v_next_seq, 1);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_chat_messages_assign_seq_and_sync ON public.chat_messages;
CREATE TRIGGER trg_chat_messages_assign_seq_and_sync
  BEFORE INSERT ON public.chat_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_chat_messages_assign_seq_and_sync();

-- R2-backed Team Chat attachments (metadata in Postgres, blobs in Cloudflare R2)
CREATE TABLE IF NOT EXISTS public.chat_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.chat_rooms(id) ON DELETE CASCADE,
  uploader_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  message_id uuid NULL REFERENCES public.chat_messages(id) ON DELETE SET NULL,
  storage_key text NOT NULL UNIQUE,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('image', 'pdf', 'file', 'audio')),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  duration_sec numeric(6,2) NULL,
  transcript_text text NULL,
  detected_lang text NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'attached', 'deleted')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chat_attachments_message
  ON public.chat_attachments (message_id)
  WHERE message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_chat_attachments_room_attached
  ON public.chat_attachments (room_id, created_at DESC)
  WHERE status = 'attached';

CREATE INDEX IF NOT EXISTS idx_chat_attachments_gc
  ON public.chat_attachments (status, created_at ASC)
  WHERE status IN ('pending', 'deleted');

CREATE INDEX IF NOT EXISTS idx_chat_attachments_uploader_daily
  ON public.chat_attachments (uploader_id, created_at DESC)
  WHERE uploader_id IS NOT NULL;

-- On-demand 76-language translation cache for Team Chat messages
CREATE TABLE IF NOT EXISTS public.chat_message_translations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.chat_messages(id) ON DELETE CASCADE,
  target_lang text NOT NULL CHECK (char_length(target_lang) BETWEEN 2 AND 16),
  source_version text NOT NULL,
  source_lang text NULL,
  translated_text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id, target_lang, source_version)
);

CREATE INDEX IF NOT EXISTS idx_chat_translations_msg
  ON public.chat_message_translations (message_id);

-- ============================================================================
-- 3. Isolated Revocable Read-Only Quote Shares (never overloads quote_participants)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.quote_read_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES public.quotes(id) ON DELETE CASCADE,
  scope_type text NOT NULL CHECK (scope_type IN ('user', 'room')),
  grantee_user_id uuid NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  room_id uuid NULL REFERENCES public.chat_rooms(id) ON DELETE CASCADE,
  message_id uuid NULL REFERENCES public.chat_messages(id) ON DELETE SET NULL,
  granted_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  granted_by_name_snapshot text NOT NULL DEFAULT 'Teammate',
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz NULL,
  revoked_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  CHECK (
    (scope_type = 'user' AND grantee_user_id IS NOT NULL)
    OR (scope_type = 'room' AND room_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_quote_read_shares_active_user
  ON public.quote_read_shares (quote_id, grantee_user_id)
  WHERE scope_type = 'user' AND revoked_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_quote_read_shares_active_room
  ON public.quote_read_shares (quote_id, room_id)
  WHERE scope_type = 'room' AND revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_quote_read_shares_quote
  ON public.quote_read_shares (quote_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_quote_read_shares_grantee
  ON public.quote_read_shares (grantee_user_id)
  WHERE revoked_at IS NULL AND grantee_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_quote_read_shares_room
  ON public.quote_read_shares (room_id)
  WHERE revoked_at IS NULL AND room_id IS NOT NULL;

-- Link chat_messages.quote_share_id FK now that quote_read_shares exists
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chat_messages_quote_share_id_fkey'
  ) THEN
    ALTER TABLE public.chat_messages
      ADD CONSTRAINT chat_messages_quote_share_id_fkey
      FOREIGN KEY (quote_share_id) REFERENCES public.quote_read_shares(id) ON DELETE SET NULL;
  END IF;
END $$;

-- Helper function: checks whether a user currently holds an active revocable read-only share
-- (either granted directly to the user or granted to a room where the user is an active member)
CREATE OR REPLACE FUNCTION public.has_active_quote_read_share(p_quote_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.quote_read_shares s
    WHERE s.quote_id = p_quote_id
      AND s.revoked_at IS NULL
      AND (
        (s.scope_type = 'user' AND s.grantee_user_id = p_user_id)
        OR (
          s.scope_type = 'room'
          AND EXISTS (
            SELECT 1
            FROM public.chat_room_members m
            WHERE m.room_id = s.room_id
              AND m.user_id = p_user_id
              AND m.left_at IS NULL
          )
        )
      )
  );
$$;

-- Extend quotes_select RLS to include active revocable read shares
DROP POLICY IF EXISTS quotes_select ON public.quotes;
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
    OR public.has_active_quote_read_share(quotes.id, (SELECT auth.uid()))
  );

-- Extend quote_presence_heartbeat and quote_lock_action to allow read-only presence for active chat share holders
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
  v_disabled_at timestamptz;
  v_is_admin boolean := false;
  v_can_edit boolean := false;
  v_can_view boolean := false;
  v_lock public.quote_locks%ROWTYPE;
BEGIN
  SELECT p.role, p.disabled_at INTO v_live_role, v_disabled_at FROM public.profiles p WHERE p.id = p_actor_id;
  IF NOT FOUND OR v_disabled_at IS NOT NULL THEN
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
  v_can_view := v_can_edit
    OR EXISTS (
      SELECT 1 FROM public.quote_participants qp
      WHERE qp.quote_id = p_quote_id AND qp.user_id = p_actor_id
    )
    OR public.has_active_quote_read_share(p_quote_id, p_actor_id);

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
  v_disabled_at timestamptz;
  v_is_admin boolean := false;
  v_can_edit boolean := false;
  v_can_view boolean := false;
  v_lock public.quote_locks%ROWTYPE;
  v_cancelled_conv_id uuid := NULL;
  v_cancelled_run_id text := NULL;
  v_req_eligible boolean := false;
  v_payload jsonb;
BEGIN
  SELECT p.role, p.disabled_at INTO v_live_role, v_disabled_at FROM public.profiles p WHERE p.id = p_actor_id;
  IF NOT FOUND OR v_disabled_at IS NOT NULL THEN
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
  v_can_view := v_can_edit
    OR EXISTS (
      SELECT 1 FROM public.quote_participants qp
      WHERE qp.quote_id = p_quote_id AND qp.user_id = p_actor_id
    )
    OR public.has_active_quote_read_share(p_quote_id, p_actor_id);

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

-- ============================================================================
-- 4. Hybrid Internal Inbox (Personal Notifications + Global Activity + Preferences + Email Outbox)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.user_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  actor_user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_name_snapshot text NULL,
  category text NOT NULL CHECK (category IN (
    'mention',
    'dm',
    'support',
    'quote_assigned',
    'quote_updated',
    'quote_pdf',
    'quote_shared',
    'account_access',
    'system'
  )),
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  deep_link text NULL,
  entity_type text NULL,
  entity_id text NULL,
  coalesce_key text NULL,
  event_count integer NOT NULL DEFAULT 1,
  counts_toward_badge boolean NOT NULL DEFAULT true,
  read_at timestamptz NULL,
  archived_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_notifications_recipient_feed
  ON public.user_notifications (recipient_user_id, created_at DESC)
  WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_user_notifications_unread_badge
  ON public.user_notifications (recipient_user_id)
  WHERE read_at IS NULL AND archived_at IS NULL AND counts_toward_badge = true;

CREATE INDEX IF NOT EXISTS idx_user_notifications_coalesce
  ON public.user_notifications (recipient_user_id, coalesce_key, updated_at DESC)
  WHERE read_at IS NULL AND archived_at IS NULL AND coalesce_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_user_notifications_created_prune
  ON public.user_notifications (created_at ASC);

-- Global activity feed: write once, evaluate live against caller's role & allowed_series
CREATE TABLE IF NOT EXISTS public.activity_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  audience text NOT NULL CHECK (audience IN ('all', 'admin')),
  series_key text NULL CHECK (series_key IS NULL OR series_key IN ('Capri', 'Amalfi')),
  category text NOT NULL CHECK (category IN (
    'vault_updated',
    'announcement',
    'quote_created',
    'quote_updated',
    'quote_assigned',
    'quote_pdf',
    'quote_shared',
    'user_created',
    'user_updated',
    'user_disabled'
  )),
  actor_user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_name_snapshot text NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  deep_link text NULL,
  entity_type text NULL,
  entity_id text NULL,
  company_id uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_activity_events_created
  ON public.activity_events (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_activity_events_audience_created
  ON public.activity_events (audience, created_at DESC);

-- Per-user Inbox watermarks & offline email digest latch
CREATE TABLE IF NOT EXISTS public.user_inbox_state (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  global_last_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_active_at timestamptz NOT NULL DEFAULT now(),
  last_digest_sent_at timestamptz NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_inbox_state_offline
  ON public.user_inbox_state (last_seen_active_at ASC);

-- Per-user notification preferences (managed in /profile/notifications)
CREATE TABLE IF NOT EXISTS public.user_notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  in_app_mentions boolean NOT NULL DEFAULT true,
  in_app_dms boolean NOT NULL DEFAULT true,
  in_app_quote_events boolean NOT NULL DEFAULT true,
  in_app_account_events boolean NOT NULL DEFAULT true,
  in_app_global_updates boolean NOT NULL DEFAULT true,
  email_enabled boolean NOT NULL DEFAULT true,
  email_mentions boolean NOT NULL DEFAULT true,
  email_dms boolean NOT NULL DEFAULT true,
  email_quote_events boolean NOT NULL DEFAULT true,
  email_account_events boolean NOT NULL DEFAULT true,
  email_global_updates boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Email-ready batched digest outbox (1 batched email per >= 30 min offline stretch)
CREATE TABLE IF NOT EXISTS public.notification_email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  batch_key text NOT NULL UNIQUE,
  eligible_at timestamptz NOT NULL,
  notification_count integer NOT NULL DEFAULT 0,
  summary_payload jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending',
    'claimed',
    'sent',
    'failed_retryable',
    'dead_letter',
    'skipped_provider_disabled'
  )),
  attempts integer NOT NULL DEFAULT 0,
  last_error text NULL,
  sent_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_outbox_status_eligible
  ON public.notification_email_outbox (status, eligible_at ASC);

CREATE INDEX IF NOT EXISTS idx_email_outbox_prune
  ON public.notification_email_outbox (created_at ASC)
  WHERE status IN ('sent', 'skipped_provider_disabled');

-- ============================================================================
-- 5. Enable RLS on all new tables (defense-in-depth alongside Worker BFF)
-- ============================================================================
ALTER TABLE public.chat_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_room_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_message_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quote_read_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_inbox_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_email_outbox ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_notifications_select_self ON public.user_notifications;
CREATE POLICY user_notifications_select_self ON public.user_notifications
  FOR SELECT TO authenticated
  USING (recipient_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS user_inbox_state_select_self ON public.user_inbox_state;
CREATE POLICY user_inbox_state_select_self ON public.user_inbox_state
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS user_notification_prefs_select_self ON public.user_notification_preferences;
CREATE POLICY user_notification_prefs_select_self ON public.user_notification_preferences
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS activity_events_select_scoped ON public.activity_events;
CREATE POLICY activity_events_select_scoped ON public.activity_events
  FOR SELECT TO authenticated
  USING (
    public.is_admin_or_above()
    OR (
      audience = 'all'
      AND (
        series_key IS NULL
        OR EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = (SELECT auth.uid())
            AND (lower(COALESCE(p.role, 'user')) = 'sysadmin' OR p.allowed_series @> ARRAY[activity_events.series_key])
        )
      )
    )
  );

-- ============================================================================
-- 6. Atomic Postgres RPCs for DMs, Group Succession, Coalesced Notifications, Outbox & Pruning
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_or_create_dm_room(
  p_user_a uuid,
  p_user_b uuid,
  p_company_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pair_key text;
  v_room_id uuid;
BEGIN
  IF p_user_a IS NULL OR p_user_b IS NULL OR p_user_a = p_user_b THEN
    RAISE EXCEPTION 'DM requires two distinct users.' USING ERRCODE = '22023';
  END IF;

  v_pair_key := LEAST(p_user_a::text, p_user_b::text) || ':' || GREATEST(p_user_a::text, p_user_b::text);

  INSERT INTO public.chat_rooms (type, dm_pair_key, created_by, company_id)
  VALUES ('dm', v_pair_key, p_user_a, p_company_id)
  ON CONFLICT (dm_pair_key) WHERE (type = 'dm' AND dm_pair_key IS NOT NULL)
  DO UPDATE SET updated_at = public.chat_rooms.updated_at
  RETURNING id INTO v_room_id;

  INSERT INTO public.chat_room_members (room_id, user_id, member_role, added_by, left_at)
  VALUES
    (v_room_id, p_user_a, 'member', p_user_a, NULL),
    (v_room_id, p_user_b, 'member', p_user_a, NULL)
  ON CONFLICT (room_id, user_id)
  DO UPDATE SET left_at = NULL;

  RETURN v_room_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_or_create_dm_room(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_dm_room(uuid, uuid, uuid) TO service_role;

-- Deterministic group ownership succession (auto-promotes earliest active member if no active owner remains)
CREATE OR REPLACE FUNCTION public.promote_group_owner_if_needed(p_room_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_room_type text;
  v_existing_owner uuid;
  v_next_owner uuid;
BEGIN
  SELECT type INTO v_room_type FROM public.chat_rooms WHERE id = p_room_id;
  IF v_room_type IS DISTINCT FROM 'group' THEN
    RETURN NULL;
  END IF;

  SELECT user_id INTO v_existing_owner
  FROM public.chat_room_members
  WHERE room_id = p_room_id AND left_at IS NULL AND member_role = 'owner'
  LIMIT 1;

  IF v_existing_owner IS NOT NULL THEN
    RETURN v_existing_owner;
  END IF;

  SELECT m.user_id INTO v_next_owner
  FROM public.chat_room_members m
  JOIN public.profiles p ON p.id = m.user_id AND p.disabled_at IS NULL
  WHERE m.room_id = p_room_id AND m.left_at IS NULL
  ORDER BY
    CASE WHEN lower(COALESCE(p.role, 'user')) IN ('sysadmin', 'admin') THEN 0 ELSE 1 END ASC,
    m.joined_at ASC,
    m.user_id ASC
  LIMIT 1;

  IF v_next_owner IS NOT NULL THEN
    UPDATE public.chat_room_members
    SET member_role = 'owner'
    WHERE room_id = p_room_id AND user_id = v_next_owner;
  END IF;

  RETURN v_next_owner;
END;
$$;

REVOKE ALL ON FUNCTION public.promote_group_owner_if_needed(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.promote_group_owner_if_needed(uuid) TO service_role;

-- Coalesced personal notification insert (merges duplicate unread quote/chat alerts within 10 minutes)
CREATE OR REPLACE FUNCTION public.upsert_coalesced_notification(
  p_recipient_user_id uuid,
  p_actor_user_id uuid,
  p_actor_name text,
  p_category text,
  p_title text,
  p_body text,
  p_deep_link text,
  p_entity_type text,
  p_entity_id text,
  p_coalesce_key text DEFAULT NULL,
  p_counts_toward_badge boolean DEFAULT true,
  p_coalesce_window_seconds integer DEFAULT 600
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_existing_id uuid;
  v_new_id uuid;
BEGIN
  IF p_coalesce_key IS NOT NULL AND length(btrim(p_coalesce_key)) > 0 THEN
    SELECT id INTO v_existing_id
    FROM public.user_notifications
    WHERE recipient_user_id = p_recipient_user_id
      AND coalesce_key = p_coalesce_key
      AND read_at IS NULL
      AND archived_at IS NULL
      AND updated_at >= v_now - make_interval(secs => GREATEST(60, COALESCE(p_coalesce_window_seconds, 600)))
    ORDER BY updated_at DESC
    LIMIT 1
    FOR UPDATE;

    IF v_existing_id IS NOT NULL THEN
      UPDATE public.user_notifications
      SET title = p_title,
          body = p_body,
          deep_link = COALESCE(p_deep_link, deep_link),
          actor_user_id = COALESCE(p_actor_user_id, actor_user_id),
          actor_name_snapshot = COALESCE(p_actor_name, actor_name_snapshot),
          event_count = event_count + 1,
          updated_at = v_now
      WHERE id = v_existing_id;
      RETURN v_existing_id;
    END IF;
  END IF;

  INSERT INTO public.user_notifications (
    recipient_user_id,
    actor_user_id,
    actor_name_snapshot,
    category,
    title,
    body,
    deep_link,
    entity_type,
    entity_id,
    coalesce_key,
    counts_toward_badge,
    created_at,
    updated_at
  )
  VALUES (
    p_recipient_user_id,
    p_actor_user_id,
    p_actor_name,
    p_category,
    p_title,
    COALESCE(p_body, ''),
    p_deep_link,
    p_entity_type,
    p_entity_id,
    p_coalesce_key,
    COALESCE(p_counts_toward_badge, true),
    v_now,
    v_now
  )
  RETURNING id INTO v_new_id;

  RETURN v_new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_coalesced_notification(uuid, uuid, text, text, text, text, text, text, text, text, boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_coalesced_notification(uuid, uuid, text, text, text, text, text, text, text, text, boolean, integer) TO service_role;

-- Claim eligible offline users (>= 30 min inactive) for strictly 1 batched digest per offline stretch
CREATE OR REPLACE FUNCTION public.claim_offline_email_digests(
  p_inactivity_minutes integer DEFAULT 30,
  p_limit integer DEFAULT 50,
  p_provider_enabled boolean DEFAULT false
)
RETURNS TABLE(
  outbox_id uuid,
  user_id uuid,
  notification_count integer,
  summary_payload jsonb,
  status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_cutoff timestamptz := v_now - make_interval(mins => GREATEST(5, COALESCE(p_inactivity_minutes, 30)));
  v_rec RECORD;
  v_items jsonb;
  v_count integer;
  v_batch_key text;
  v_outbox_id uuid;
  v_status text;
BEGIN
  FOR v_rec IN
    SELECT s.user_id, s.last_seen_active_at, s.last_digest_sent_at,
           COALESCE(pref.email_enabled, true) AS email_enabled,
           COALESCE(pref.email_mentions, true) AS email_mentions,
           COALESCE(pref.email_dms, true) AS email_dms,
           COALESCE(pref.email_quote_events, true) AS email_quote_events,
           COALESCE(pref.email_account_events, true) AS email_account_events
    FROM public.user_inbox_state s
    JOIN public.profiles p ON p.id = s.user_id AND p.disabled_at IS NULL
    LEFT JOIN public.user_notification_preferences pref ON pref.user_id = s.user_id
    WHERE s.last_seen_active_at <= v_cutoff
      AND (s.last_digest_sent_at IS NULL OR s.last_digest_sent_at < s.last_seen_active_at)
      AND COALESCE(pref.email_enabled, true) = true
    ORDER BY s.last_seen_active_at ASC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200))
    FOR UPDATE OF s SKIP LOCKED
  LOOP
    SELECT
      COUNT(*)::int,
      COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', sub.id,
            'category', sub.category,
            'title', sub.title,
            'body', left(sub.body, 160),
            'deepLink', sub.deep_link,
            'createdAt', sub.created_at
          )
          ORDER BY sub.created_at DESC
        ),
        '[]'::jsonb
      )
    INTO v_count, v_items
    FROM (
      SELECT n.id, n.category, n.title, n.body, n.deep_link, n.created_at
      FROM public.user_notifications n
      WHERE n.recipient_user_id = v_rec.user_id
        AND n.read_at IS NULL
        AND n.archived_at IS NULL
        AND n.created_at >= COALESCE(v_rec.last_digest_sent_at, '1970-01-01T00:00:00Z'::timestamptz)
        AND (
          (n.category = 'mention' AND v_rec.email_mentions)
          OR (n.category IN ('dm', 'support') AND v_rec.email_dms)
          OR (n.category IN ('quote_assigned', 'quote_updated', 'quote_pdf', 'quote_shared') AND v_rec.email_quote_events)
          OR (n.category IN ('account_access', 'system') AND v_rec.email_account_events)
        )
      ORDER BY n.created_at DESC
      LIMIT 25
    ) sub;

    IF v_count > 0 THEN
      v_batch_key := v_rec.user_id::text || ':' || to_char(v_rec.last_seen_active_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS');
      v_status := CASE WHEN p_provider_enabled THEN 'claimed' ELSE 'skipped_provider_disabled' END;

      INSERT INTO public.notification_email_outbox (
        user_id,
        batch_key,
        eligible_at,
        notification_count,
        summary_payload,
        status,
        attempts
      )
      VALUES (
        v_rec.user_id,
        v_batch_key,
        v_now,
        v_count,
        v_items,
        v_status,
        CASE WHEN p_provider_enabled THEN 1 ELSE 0 END
      )
      ON CONFLICT (batch_key) DO NOTHING
      RETURNING id INTO v_outbox_id;

      -- Latch this offline stretch so at most 1 digest fires until the user becomes active again
      UPDATE public.user_inbox_state
      SET last_digest_sent_at = v_now,
          updated_at = v_now
      WHERE user_inbox_state.user_id = v_rec.user_id;

      IF v_outbox_id IS NOT NULL THEN
        outbox_id := v_outbox_id;
        user_id := v_rec.user_id;
        notification_count := v_count;
        summary_payload := v_items;
        status := v_status;
        RETURN NEXT;
      END IF;
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_offline_email_digests(integer, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_offline_email_digests(integer, integer, boolean) TO service_role;

-- Extend prune_stale_runtime_data() with 90-day notification/activity retention & 14-day outbox cleanup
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
  v_old_notifications integer := 0;
  v_old_activity integer := 0;
  v_old_outbox integer := 0;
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

  WITH del AS (
    DELETE FROM public.user_notifications
    WHERE id IN (
      SELECT id FROM public.user_notifications
      WHERE created_at < v_now - interval '90 days'
      LIMIT 1000
    )
    RETURNING 1
  )
  SELECT COUNT(*)::int INTO v_old_notifications FROM del;

  WITH del AS (
    DELETE FROM public.activity_events
    WHERE id IN (
      SELECT id FROM public.activity_events
      WHERE created_at < v_now - interval '90 days'
      LIMIT 1000
    )
    RETURNING 1
  )
  SELECT COUNT(*)::int INTO v_old_activity FROM del;

  WITH del AS (
    DELETE FROM public.notification_email_outbox
    WHERE id IN (
      SELECT id FROM public.notification_email_outbox
      WHERE status IN ('sent', 'skipped_provider_disabled')
        AND created_at < v_now - interval '14 days'
      LIMIT 500
    )
    RETURNING 1
  )
  SELECT COUNT(*)::int INTO v_old_outbox FROM del;

  RETURN jsonb_build_object(
    'expiredIdempotencyKeysRemoved', v_quote_idem + v_mut_idem,
    'expiredProposalsRemoved', v_proposals,
    'expiredLocksRemoved', v_locks,
    'stalePresenceRemoved', v_presence,
    'staleRecentVisitsRemoved', v_recent_visits,
    'zombieConversationsRecovered', v_zombie_convs,
    'stuckConfirmingRecovered', v_stuck_confirming,
    'oldNotificationsRemoved', v_old_notifications,
    'oldActivityEventsRemoved', v_old_activity,
    'oldEmailOutboxRemoved', v_old_outbox
  );
END;
$$;
