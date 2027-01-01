-- Oraculus Chat, Quote Read-Shares & Hybrid Inbox Hardening Migration
-- Addresses all SQL/RLS/RPC/Performance Blockers & Majors from the 4-lens Goldfish Audit.

-- ============================================================================
-- 1. Active account helper + tighten RLS policies against deactivated JWTs (B4)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.is_active_account()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = (SELECT auth.uid())
      AND p.disabled_at IS NULL
  );
$$;

REVOKE ALL ON FUNCTION public.is_active_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_account() TO authenticated, service_role;

-- Bind has_active_quote_read_share to auth.uid() for non-service callers (closes B4 oracle)
CREATE OR REPLACE FUNCTION public.has_active_quote_read_share(p_quote_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NOT NULL AND p_user_id IS DISTINCT FROM v_uid AND NOT public.is_admin_or_above() THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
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
END;
$$;

REVOKE ALL ON FUNCTION public.has_active_quote_read_share(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_active_quote_read_share(uuid, uuid) TO authenticated, service_role;

-- Explicit REVOKE/GRANT on all SECURITY DEFINER operational RPCs (B4)
REVOKE ALL ON FUNCTION public.list_assignable_users(uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_assignable_users(uuid, text[]) TO service_role;

REVOKE ALL ON FUNCTION public.quote_presence_heartbeat(uuid, uuid, text, text, boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_presence_heartbeat(uuid, uuid, text, text, boolean, integer) TO service_role;

REVOKE ALL ON FUNCTION public.quote_lock_action(uuid, uuid, text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_lock_action(uuid, uuid, text, text, text, integer) TO service_role;

REVOKE ALL ON FUNCTION public.prune_stale_runtime_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_stale_runtime_data() TO service_role;

-- Add is_active_account() to authenticated RLS policies (closes 60-min soft-ban PostgREST window)
DROP POLICY IF EXISTS quotes_select ON public.quotes;
CREATE POLICY quotes_select ON public.quotes
  FOR SELECT TO authenticated
  USING (
    public.is_active_account()
    AND (
      public.is_admin_or_above()
      OR created_by = (SELECT auth.uid())
      OR assigned_to = (SELECT auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.quote_participants qp
        WHERE qp.quote_id = quotes.id AND qp.user_id = (SELECT auth.uid())
      )
      OR public.has_active_quote_read_share(quotes.id, (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS user_notifications_select_self ON public.user_notifications;
CREATE POLICY user_notifications_select_self ON public.user_notifications
  FOR SELECT TO authenticated
  USING (public.is_active_account() AND recipient_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS user_inbox_state_select_self ON public.user_inbox_state;
CREATE POLICY user_inbox_state_select_self ON public.user_inbox_state
  FOR SELECT TO authenticated
  USING (public.is_active_account() AND user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS user_notification_prefs_select_self ON public.user_notification_preferences;
CREATE POLICY user_notification_prefs_select_self ON public.user_notification_preferences
  FOR SELECT TO authenticated
  USING (public.is_active_account() AND user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS activity_events_select_scoped ON public.activity_events;
CREATE POLICY activity_events_select_scoped ON public.activity_events
  FOR SELECT TO authenticated
  USING (
    public.is_active_account()
    AND (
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
    )
  );

-- ============================================================================
-- 2. Attachment state machine ('pending' -> 'uploaded' -> 'attached' -> 'deleted' -> 'deleting') (B5)
-- ============================================================================
ALTER TABLE public.chat_attachments
  DROP CONSTRAINT IF EXISTS chat_attachments_status_check;

ALTER TABLE public.chat_attachments
  ADD CONSTRAINT chat_attachments_status_check
  CHECK (status IN ('pending', 'uploaded', 'attached', 'deleted', 'deleting'));

DROP INDEX IF EXISTS public.idx_chat_attachments_gc;
CREATE INDEX IF NOT EXISTS idx_chat_attachments_gc
  ON public.chat_attachments (status, created_at ASC)
  WHERE status IN ('pending', 'uploaded', 'deleted', 'deleting');

-- Atomic R2 orphan claim RPC (closes B5/B6 TOCTOU race in keepalive.ts)
CREATE OR REPLACE FUNCTION public.claim_orphan_chat_attachments(
  p_older_than_hours integer DEFAULT 2,
  p_limit integer DEFAULT 100
)
RETURNS TABLE(id uuid, storage_key text, size_bytes bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cutoff timestamptz := now() - make_interval(hours => GREATEST(1, COALESCE(p_older_than_hours, 2)));
BEGIN
  RETURN QUERY
  WITH picked AS (
    SELECT a.id
    FROM public.chat_attachments a
    WHERE a.status IN ('deleted', 'deleting')
       OR (a.status IN ('pending', 'uploaded') AND a.created_at < v_cutoff)
    ORDER BY a.created_at ASC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 100), 200))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.chat_attachments a
  SET status = 'deleting'
  FROM picked
  WHERE a.id = picked.id
  RETURNING a.id, a.storage_key, a.size_bytes;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_orphan_chat_attachments(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_orphan_chat_attachments(integer, integer) TO service_role;

-- ============================================================================
-- 3. Keep chat_rooms.last_message_preview synchronized on edit & delete (B7)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tg_chat_messages_sync_on_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_latest RECORD;
BEGIN
  IF NEW.body IS NOT DISTINCT FROM OLD.body AND NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at THEN
    RETURN NEW;
  END IF;

  -- Lock the room row and only recompute if this message was at or near the tip
  PERFORM 1 FROM public.chat_rooms WHERE id = NEW.room_id FOR UPDATE;

  SELECT m.seq, m.body, m.quote_id, m.has_media, m.sender_id, m.sender_name_snapshot, m.created_at
  INTO v_latest
  FROM public.chat_messages m
  WHERE m.room_id = NEW.room_id
    AND m.deleted_at IS NULL
  ORDER BY m.seq DESC
  LIMIT 1;

  IF FOUND THEN
    UPDATE public.chat_rooms
    SET last_message_preview = left(
          CASE
            WHEN length(trim(coalesce(v_latest.body, ''))) > 0 THEN trim(v_latest.body)
            WHEN v_latest.quote_id IS NOT NULL THEN '[Shared Quote]'
            WHEN v_latest.has_media THEN '[Attachment]'
            ELSE ''
          END,
          160
        ),
        last_sender_id = v_latest.sender_id,
        last_sender_name = v_latest.sender_name_snapshot,
        last_message_at = v_latest.created_at,
        updated_at = now()
    WHERE id = NEW.room_id;
  ELSE
    UPDATE public.chat_rooms
    SET last_message_preview = 'Message deleted',
        updated_at = now()
    WHERE id = NEW.room_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_chat_messages_sync_on_update ON public.chat_messages;
CREATE TRIGGER trg_chat_messages_sync_on_update
  AFTER UPDATE OF body, deleted_at ON public.chat_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_chat_messages_sync_on_update();

-- ============================================================================
-- 4. Single-query unread counts RPC (fixes M1 N+1, 30-room cap, archived rooms, NULL sender_id)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_chat_unread_counts(
  p_user_id uuid,
  p_exclude_muted boolean DEFAULT false
)
RETURNS TABLE(room_id uuid, unread_count integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    m.room_id,
    COUNT(msg.id)::int AS unread_count
  FROM public.chat_room_members m
  JOIN public.chat_rooms r ON r.id = m.room_id AND r.archived_at IS NULL
  LEFT JOIN public.chat_messages msg
    ON msg.room_id = m.room_id
   AND msg.seq > m.last_read_seq
   AND msg.deleted_at IS NULL
   AND msg.sender_id IS DISTINCT FROM p_user_id
  WHERE m.user_id = p_user_id
    AND m.left_at IS NULL
    AND (NOT p_exclude_muted OR m.muted_until IS NULL OR m.muted_until <= now())
  GROUP BY m.room_id;
$$;

REVOKE ALL ON FUNCTION public.get_chat_unread_counts(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_chat_unread_counts(uuid, boolean) TO service_role;

-- ============================================================================
-- 5. Group ownership locking, atomic transfer, and auto-archiving empty groups (M5 / N4)
-- ============================================================================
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
  v_active_count integer;
BEGIN
  SELECT type INTO v_room_type FROM public.chat_rooms WHERE id = p_room_id FOR UPDATE;
  IF v_room_type IS DISTINCT FROM 'group' THEN
    RETURN NULL;
  END IF;

  SELECT COUNT(*)::int INTO v_active_count
  FROM public.chat_room_members
  WHERE room_id = p_room_id AND left_at IS NULL;

  IF v_active_count = 0 THEN
    UPDATE public.chat_rooms
    SET archived_at = COALESCE(archived_at, now()),
        updated_at = now()
    WHERE id = p_room_id;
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

CREATE OR REPLACE FUNCTION public.transfer_chat_group_owner(
  p_room_id uuid,
  p_new_owner_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_room_type text;
BEGIN
  SELECT type INTO v_room_type FROM public.chat_rooms WHERE id = p_room_id FOR UPDATE;
  IF v_room_type IS DISTINCT FROM 'group' THEN
    RETURN false;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.chat_room_members
    WHERE room_id = p_room_id AND user_id = p_new_owner_id AND left_at IS NULL
  ) THEN
    RETURN false;
  END IF;

  UPDATE public.chat_room_members
  SET member_role = 'member'
  WHERE room_id = p_room_id AND member_role = 'owner';

  UPDATE public.chat_room_members
  SET member_role = 'owner'
  WHERE room_id = p_room_id AND user_id = p_new_owner_id;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.transfer_chat_group_owner(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_chat_group_owner(uuid, uuid) TO service_role;

-- ============================================================================
-- 6. Hardened coalesced notification upsert + batch RPC + updated_at feed index (M1, M3, N2)
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_user_notifications_recipient_updated
  ON public.user_notifications (recipient_user_id, updated_at DESC)
  WHERE archived_at IS NULL;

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
    PERFORM pg_advisory_xact_lock(hashtextextended(p_recipient_user_id::text || ':' || p_coalesce_key, 7001));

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
          counts_toward_badge = counts_toward_badge OR COALESCE(p_counts_toward_badge, true),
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

CREATE OR REPLACE FUNCTION public.upsert_coalesced_notifications_batch(p_items jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_elem jsonb;
  v_count integer := 0;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RETURN 0;
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    PERFORM public.upsert_coalesced_notification(
      (v_elem->>'recipientUserId')::uuid,
      NULLIF(v_elem->>'actorUserId', '')::uuid,
      NULLIF(v_elem->>'actorName', ''),
      v_elem->>'category',
      v_elem->>'title',
      COALESCE(v_elem->>'body', ''),
      NULLIF(v_elem->>'deepLink', ''),
      NULLIF(v_elem->>'entityType', ''),
      NULLIF(v_elem->>'entityId', ''),
      NULLIF(v_elem->>'coalesceKey', ''),
      COALESCE((v_elem->>'countsTowardBadge')::boolean, true),
      COALESCE((v_elem->>'coalesceWindowSeconds')::integer, 600)
    );
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_coalesced_notifications_batch(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_coalesced_notifications_batch(jsonb) TO service_role;

-- ============================================================================
-- 7. Fix claim_offline_email_digests starvation, coalesced updated_at & never-active users (B8, M3)
-- ============================================================================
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
  -- Seed missing user_inbox_state rows for active users who have unread notifications before first login
  INSERT INTO public.user_inbox_state (user_id, global_last_seen_at, last_seen_active_at, updated_at)
  SELECT DISTINCT p.id, COALESCE(p.created_at, v_now - interval '1 hour'), COALESCE(p.created_at, v_now - interval '1 hour'), v_now
  FROM public.profiles p
  JOIN public.user_notifications n
    ON n.recipient_user_id = p.id AND n.read_at IS NULL AND n.archived_at IS NULL
  LEFT JOIN public.user_inbox_state s ON s.user_id = p.id
  WHERE p.disabled_at IS NULL AND s.user_id IS NULL
  ON CONFLICT (user_id) DO NOTHING;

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
      AND EXISTS (
        SELECT 1
        FROM public.user_notifications n
        WHERE n.recipient_user_id = s.user_id
          AND n.read_at IS NULL
          AND n.archived_at IS NULL
          AND n.updated_at >= COALESCE(s.last_digest_sent_at, '1970-01-01T00:00:00Z'::timestamptz)
          AND (
            (n.category = 'mention' AND COALESCE(pref.email_mentions, true))
            OR (n.category IN ('dm', 'support') AND COALESCE(pref.email_dms, true))
            OR (n.category IN ('quote_assigned', 'quote_updated', 'quote_pdf', 'quote_shared') AND COALESCE(pref.email_quote_events, true))
            OR (n.category IN ('account_access', 'system') AND COALESCE(pref.email_account_events, true))
          )
      )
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
            'updatedAt', sub.updated_at
          )
          ORDER BY sub.updated_at DESC
        ),
        '[]'::jsonb
      )
    INTO v_count, v_items
    FROM (
      SELECT n.id, n.category, n.title, n.body, n.deep_link, n.updated_at
      FROM public.user_notifications n
      WHERE n.recipient_user_id = v_rec.user_id
        AND n.read_at IS NULL
        AND n.archived_at IS NULL
        AND n.updated_at >= COALESCE(v_rec.last_digest_sent_at, '1970-01-01T00:00:00Z'::timestamptz)
        AND (
          (n.category = 'mention' AND v_rec.email_mentions)
          OR (n.category IN ('dm', 'support') AND v_rec.email_dms)
          OR (n.category IN ('quote_assigned', 'quote_updated', 'quote_pdf', 'quote_shared') AND v_rec.email_quote_events)
          OR (n.category IN ('account_access', 'system') AND v_rec.email_account_events)
        )
      ORDER BY n.updated_at DESC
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

-- ============================================================================
-- 8. Block demoted read-only users from renewing stale edit locks (M11)
-- ============================================================================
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
        AND p_wants_lock
        AND v_can_edit THEN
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
