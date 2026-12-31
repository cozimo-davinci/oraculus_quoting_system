-- Oraculus Audit Hardening Migration
-- Fixes B1, B2, B3, B6, M1, M2, M4, M6, M7, N1 from implementation_review_report.md

-- 1. Align quotes updated_at sort index with PostgREST `DESC NULLS LAST` (N1)
DROP INDEX IF EXISTS public.idx_quotes_updated_at_desc_id;
CREATE INDEX IF NOT EXISTS idx_quotes_updated_at_desc_id
  ON public.quotes (updated_at DESC NULLS LAST, id DESC);

-- 2. Align support_messages partial index predicate with PostgREST `extracted_links <> '{}'` (M7)
DROP INDEX IF EXISTS public.idx_support_messages_thread_media;
CREATE INDEX IF NOT EXISTS idx_support_messages_thread_media
  ON public.support_messages (thread_user_id, created_at DESC)
  WHERE deleted_at IS NULL AND (has_media = true OR extracted_links <> '{}'::text[]);

-- 3. Prevent SysAdmin account deletion from cascading & wiping attachments in active user threads (M4)
ALTER TABLE public.support_attachments
  ALTER COLUMN uploader_id DROP NOT NULL;

ALTER TABLE public.support_attachments
  DROP CONSTRAINT IF EXISTS support_attachments_uploader_id_fkey;

ALTER TABLE public.support_attachments
  ADD CONSTRAINT support_attachments_uploader_id_fkey
  FOREIGN KEY (uploader_id) REFERENCES auth.users(id) ON DELETE SET NULL;

-- 4. Align support-attachments bucket file_size_limit to 25 MB max (Worker enforces 10 MB Free-tier default) (M6)
UPDATE storage.buckets
SET file_size_limit = 26214400
WHERE id = 'support-attachments';

-- 5. Tighten RLS SELECT on support_attachments & support_message_translations so deleted content is never readable (B2)
DROP POLICY IF EXISTS support_attachments_select ON public.support_attachments;
CREATE POLICY support_attachments_select ON public.support_attachments
  FOR SELECT TO authenticated
  USING (
    status = 'attached'
    AND (thread_user_id = auth.uid() OR public.is_sysadmin())
  );

DROP POLICY IF EXISTS support_translations_select ON public.support_message_translations;
CREATE POLICY support_translations_select ON public.support_message_translations
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.support_messages m
      WHERE m.id = support_message_translations.message_id
        AND m.deleted_at IS NULL
        AND (m.thread_user_id = auth.uid() OR public.is_sysadmin())
    )
  );

-- 6. Helper to recompute support_threads preview/timestamp from the latest non-deleted message (B2)
CREATE OR REPLACE FUNCTION public.refresh_support_thread_summary(p_thread_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_latest public.support_messages;
  v_preview text;
BEGIN
  SELECT * INTO v_latest
  FROM public.support_messages
  WHERE thread_user_id = p_thread_user_id
    AND deleted_at IS NULL
  ORDER BY created_at DESC, id DESC
  LIMIT 1;

  IF FOUND THEN
    v_preview := left(
      CASE
        WHEN length(trim(coalesce(v_latest.body, ''))) > 0 THEN trim(v_latest.body)
        WHEN v_latest.has_media THEN '[Attachment]'
        ELSE ''
      END,
      160
    );

    UPDATE public.support_threads
    SET
      last_message_at = v_latest.created_at,
      last_message_preview = v_preview,
      last_sender_id = v_latest.sender_id,
      last_sender_role = v_latest.sender_role,
      updated_at = now()
    WHERE thread_user_id = p_thread_user_id;
  ELSE
    UPDATE public.support_threads
    SET
      last_message_preview = '[Message deleted]',
      updated_at = now()
    WHERE thread_user_id = p_thread_user_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_support_thread_summary(uuid) FROM PUBLIC, anon, authenticated;

-- 7. Harden edit_support_message: validate non-empty body, strictly validate https?:// p_links, refresh thread preview (B2, B3)
CREATE OR REPLACE FUNCTION public.edit_support_message(
  p_message_id uuid,
  p_body text,
  p_links text[] DEFAULT '{}'
)
RETURNS public.support_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.support_messages;
  v_trimmed text;
  v_safe_links text[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  v_trimmed := trim(coalesce(p_body, ''));
  IF char_length(v_trimmed) < 1 OR char_length(v_trimmed) > 4000 THEN
    RAISE EXCEPTION 'Message body must be between 1 and 4000 characters' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(array_agg(url), '{}') INTO v_safe_links
  FROM (
    SELECT DISTINCT trim(u) AS url
    FROM unnest(coalesce(p_links, '{}')) AS u
    WHERE trim(u) ~* '^https?://[^\s<>"{}|\\^`\[\]]+$'
      AND char_length(trim(u)) <= 2048
    LIMIT 10
  ) s;

  SELECT * INTO v_row FROM public.support_messages WHERE id = p_message_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Message not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_row.sender_id <> v_uid THEN
    RAISE EXCEPTION 'Only the sender can edit this message' USING ERRCODE = '42501';
  END IF;

  IF v_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot edit a deleted message' USING ERRCODE = '22023';
  END IF;

  UPDATE public.support_messages
  SET
    body = v_trimmed,
    extracted_links = v_safe_links,
    edited_at = now()
  WHERE id = p_message_id
  RETURNING * INTO v_row;

  PERFORM public.refresh_support_thread_summary(v_row.thread_user_id);

  RETURN v_row;
END;
$$;

-- 8. Harden delete_support_message: wipe translations & attachment transcripts, refresh thread preview (B2)
CREATE OR REPLACE FUNCTION public.delete_support_message(
  p_message_id uuid
)
RETURNS public.support_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.support_messages;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_row FROM public.support_messages WHERE id = p_message_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Message not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_row.sender_id <> v_uid AND NOT public.is_sysadmin() THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;

  UPDATE public.support_messages
  SET
    deleted_at = coalesce(deleted_at, now()),
    body = '',
    extracted_links = '{}',
    has_media = false,
    transcript_text = NULL
  WHERE id = p_message_id
  RETURNING * INTO v_row;

  UPDATE public.support_attachments
  SET
    status = 'deleted',
    transcript_text = NULL,
    detected_lang = NULL
  WHERE message_id = p_message_id;

  DELETE FROM public.support_message_translations
  WHERE message_id = p_message_id;

  PERFORM public.refresh_support_thread_summary(v_row.thread_user_id);

  RETURN v_row;
END;
$$;

-- 9. Explicitly revoke PUBLIC & anon execute on all Support RPCs (B3)
REVOKE ALL ON FUNCTION public.edit_support_message(uuid, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_support_message(uuid, text, text[]) TO authenticated;

REVOKE ALL ON FUNCTION public.delete_support_message(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_support_message(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.set_support_thread_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_support_thread_status(uuid, text) TO authenticated;

-- 10. Exact storage.objects lookup RPC replacing storage.list(200) (B1)
CREATE OR REPLACE FUNCTION public.get_support_storage_objects(p_paths text[])
RETURNS TABLE(name text, size_bytes bigint, mime_type text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, storage
AS $$
  SELECT
    o.name,
    coalesce((o.metadata->>'size')::bigint, 0) AS size_bytes,
    coalesce(o.metadata->>'mimetype', '') AS mime_type
  FROM storage.objects o
  WHERE o.bucket_id = 'support-attachments'
    AND o.name = ANY(p_paths);
$$;

REVOKE ALL ON FUNCTION public.get_support_storage_objects(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_support_storage_objects(text[]) TO service_role;

-- 11. Single-query user directory RPC replacing N+1 auth.admin.getUserById() (M2)
CREATE OR REPLACE FUNCTION public.get_support_user_directory(p_user_ids uuid[])
RETURNS TABLE(user_id uuid, email text, full_name text, role text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT
    u.id AS user_id,
    coalesce(u.email, '') AS email,
    p.full_name,
    coalesce(p.role, 'user') AS role
  FROM auth.users u
  LEFT JOIN public.profiles p ON p.id = u.id
  WHERE u.id = ANY(p_user_ids);
$$;

REVOKE ALL ON FUNCTION public.get_support_user_directory(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_support_user_directory(uuid[]) TO service_role;

-- 12. SQL GROUP BY unread & message counts per thread (eliminates 1,000-row PostgREST truncation & 7.6 KB URL) (M2)
CREATE OR REPLACE FUNCTION public.get_support_thread_counts(
  p_thread_user_ids uuid[],
  p_actor_id uuid
)
RETURNS TABLE(thread_user_id uuid, unread_count bigint, message_count bigint)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    m.thread_user_id,
    count(*) FILTER (WHERE m.read_at IS NULL AND m.sender_id <> p_actor_id) AS unread_count,
    count(*) AS message_count
  FROM public.support_messages m
  WHERE m.thread_user_id = ANY(p_thread_user_ids)
    AND m.deleted_at IS NULL
  GROUP BY m.thread_user_id;
$$;

REVOKE ALL ON FUNCTION public.get_support_thread_counts(uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_support_thread_counts(uuid[], uuid) TO service_role;

-- 13. Faster orphan GC (2h for pending, immediate for deleted) + POST-body record deletion & DB-only orphan pruning (B6)
CREATE OR REPLACE FUNCTION public.find_unreferenced_support_attachments(
  p_older_than_hours int DEFAULT 2,
  p_limit int DEFAULT 100
)
RETURNS TABLE(path text, size_bytes bigint)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, storage
AS $$
  SELECT
    o.name AS path,
    coalesce((o.metadata->>'size')::bigint, 0) AS size_bytes
  FROM storage.objects o
  LEFT JOIN public.support_attachments a
    ON a.storage_path = o.name
  WHERE o.bucket_id = 'support-attachments'
    AND (
      a.status = 'deleted'
      OR (
        o.created_at < now() - make_interval(hours => GREATEST(1, p_older_than_hours))
        AND (a.id IS NULL OR a.status = 'pending' OR a.message_id IS NULL)
      )
    )
  ORDER BY o.created_at ASC
  LIMIT GREATEST(1, LEAST(500, p_limit));
$$;

REVOKE ALL ON FUNCTION public.find_unreferenced_support_attachments(int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_unreferenced_support_attachments(int, int) TO service_role;

CREATE OR REPLACE FUNCTION public.delete_support_attachment_records(p_storage_paths text[])
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted int;
BEGIN
  DELETE FROM public.support_attachments
  WHERE storage_path = ANY(p_storage_paths)
    AND status IN ('pending', 'deleted');
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_support_attachment_records(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_support_attachment_records(text[]) TO service_role;

CREATE OR REPLACE FUNCTION public.prune_abandoned_support_attachments(p_older_than_hours int DEFAULT 2)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
  v_deleted int;
BEGIN
  DELETE FROM public.support_attachments a
  WHERE a.status IN ('pending', 'deleted')
    AND a.created_at < now() - make_interval(hours => GREATEST(1, p_older_than_hours))
    AND NOT EXISTS (
      SELECT 1 FROM storage.objects o
      WHERE o.bucket_id = 'support-attachments'
        AND o.name = a.storage_path
    );
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.prune_abandoned_support_attachments(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_abandoned_support_attachments(int) TO service_role;
