-- Oraculus Phases 4-6: Support Chat v2 (Threads, Cursor Pagination, Edit/Delete RPCs,
-- Private Attachments Storage + Orphan GC, Multilingual FTS, Translation Cache, and profiles.preferred_language)

-- 1. User preferred language on profiles (used as default translation target language)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS preferred_language text NULL;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_preferred_language_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_preferred_language_check
  CHECK (preferred_language IS NULL OR char_length(preferred_language) BETWEEN 2 AND 16);

-- 2. Normalized support_threads table (eliminates 1,000-row scan & tracks open/resolved lifecycle)
CREATE TABLE IF NOT EXISTS public.support_threads (
  thread_user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  resolved_at timestamptz NULL,
  resolved_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  last_message_at timestamptz NOT NULL DEFAULT now(),
  last_message_preview text NOT NULL DEFAULT '',
  last_sender_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  last_sender_role text NOT NULL DEFAULT 'user' CHECK (last_sender_role IN ('user', 'admin', 'sysadmin')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_support_threads_status_last_msg
  ON public.support_threads (status, last_message_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_threads_last_msg
  ON public.support_threads (last_message_at DESC);

ALTER TABLE public.support_threads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS support_threads_select ON public.support_threads;
CREATE POLICY support_threads_select ON public.support_threads
  FOR SELECT TO authenticated
  USING (thread_user_id = auth.uid() OR public.is_sysadmin());

-- 3. Additive columns on support_messages
ALTER TABLE public.support_messages
  DROP CONSTRAINT IF EXISTS support_messages_body_check;

ALTER TABLE public.support_messages
  ADD CONSTRAINT support_messages_body_check
  CHECK (char_length(body) BETWEEN 0 AND 4000);

ALTER TABLE public.support_messages
  ADD COLUMN IF NOT EXISTS reply_to_id uuid NULL REFERENCES public.support_messages(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS edited_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS extracted_links text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS has_media boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS transcript_text text NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'support_messages' AND column_name = 'search_vector'
  ) THEN
    ALTER TABLE public.support_messages
      ADD COLUMN search_vector tsvector
      GENERATED ALWAYS AS (
        to_tsvector('simple', coalesce(body, '') || ' ' || coalesce(transcript_text, ''))
      ) STORED;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_support_messages_search_vector
  ON public.support_messages USING GIN (search_vector);

CREATE INDEX IF NOT EXISTS idx_support_messages_thread_media
  ON public.support_messages (thread_user_id, created_at DESC)
  WHERE deleted_at IS NULL AND (has_media = true OR cardinality(extracted_links) > 0);

-- Idempotent backfill of support_threads from existing support_messages
INSERT INTO public.support_threads (
  thread_user_id,
  status,
  last_message_at,
  last_message_preview,
  last_sender_id,
  last_sender_role,
  created_at,
  updated_at
)
SELECT DISTINCT ON (m.thread_user_id)
  m.thread_user_id,
  'open',
  m.created_at,
  left(coalesce(m.body, ''), 160),
  m.sender_id,
  m.sender_role,
  m.created_at,
  m.created_at
FROM public.support_messages m
ORDER BY m.thread_user_id, m.created_at DESC
ON CONFLICT (thread_user_id) DO NOTHING;

-- Trigger to keep support_threads synchronized on new messages and auto-reopen resolved threads on user reply
CREATE OR REPLACE FUNCTION public.tg_support_messages_sync_thread()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_preview text;
BEGIN
  v_preview := left(
    CASE
      WHEN length(trim(coalesce(NEW.body, ''))) > 0 THEN trim(NEW.body)
      WHEN NEW.has_media THEN '[Attachment]'
      ELSE ''
    END,
    160
  );

  INSERT INTO public.support_threads (
    thread_user_id,
    status,
    last_message_at,
    last_message_preview,
    last_sender_id,
    last_sender_role,
    created_at,
    updated_at
  )
  VALUES (
    NEW.thread_user_id,
    'open',
    NEW.created_at,
    v_preview,
    NEW.sender_id,
    NEW.sender_role,
    NEW.created_at,
    now()
  )
  ON CONFLICT (thread_user_id) DO UPDATE SET
    last_message_at = GREATEST(public.support_threads.last_message_at, EXCLUDED.last_message_at),
    last_message_preview = CASE
      WHEN EXCLUDED.last_message_at >= public.support_threads.last_message_at THEN EXCLUDED.last_message_preview
      ELSE public.support_threads.last_message_preview
    END,
    last_sender_id = CASE
      WHEN EXCLUDED.last_message_at >= public.support_threads.last_message_at THEN EXCLUDED.last_sender_id
      ELSE public.support_threads.last_sender_id
    END,
    last_sender_role = CASE
      WHEN EXCLUDED.last_message_at >= public.support_threads.last_message_at THEN EXCLUDED.last_sender_role
      ELSE public.support_threads.last_sender_role
    END,
    status = CASE
      WHEN NEW.sender_role <> 'sysadmin' THEN 'open'
      ELSE public.support_threads.status
    END,
    resolved_at = CASE
      WHEN NEW.sender_role <> 'sysadmin' THEN NULL
      ELSE public.support_threads.resolved_at
    END,
    resolved_by = CASE
      WHEN NEW.sender_role <> 'sysadmin' THEN NULL
      ELSE public.support_threads.resolved_by
    END,
    updated_at = now();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_support_messages_sync_thread ON public.support_messages;
CREATE TRIGGER trg_support_messages_sync_thread
  AFTER INSERT ON public.support_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_support_messages_sync_thread();

-- 4. Private support_attachments table & storage bucket (10 MB safe cap on Supabase Free tier)
CREATE TABLE IF NOT EXISTS public.support_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  uploader_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  message_id uuid NULL REFERENCES public.support_messages(id) ON DELETE SET NULL,
  storage_path text NOT NULL UNIQUE,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('image', 'pdf', 'audio')),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  duration_sec numeric(6,2) NULL,
  transcript_text text NULL,
  detected_lang text NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'attached', 'deleted')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_support_attachments_message
  ON public.support_attachments (message_id)
  WHERE message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_attachments_thread_attached
  ON public.support_attachments (thread_user_id, created_at DESC)
  WHERE status = 'attached';

CREATE INDEX IF NOT EXISTS idx_support_attachments_gc
  ON public.support_attachments (status, created_at)
  WHERE status IN ('pending', 'deleted');

ALTER TABLE public.support_attachments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS support_attachments_select ON public.support_attachments;
CREATE POLICY support_attachments_select ON public.support_attachments
  FOR SELECT TO authenticated
  USING (thread_user_id = auth.uid() OR public.is_sysadmin());

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'support-attachments',
  'support-attachments',
  false,
  10485760,
  ARRAY[
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'audio/webm',
    'audio/mp4',
    'audio/mpeg',
    'audio/ogg',
    'audio/wav'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 5. Translation cache table (once-only per message + target_lang + source_version)
CREATE TABLE IF NOT EXISTS public.support_message_translations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.support_messages(id) ON DELETE CASCADE,
  target_lang text NOT NULL,
  source_version text NOT NULL,
  detected_lang text NULL,
  source_transcript text NULL,
  translated_text text NOT NULL,
  model_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id, target_lang, source_version)
);

CREATE INDEX IF NOT EXISTS idx_support_translations_message
  ON public.support_message_translations (message_id, target_lang);

ALTER TABLE public.support_message_translations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS support_translations_select ON public.support_message_translations;
CREATE POLICY support_translations_select ON public.support_message_translations
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.support_messages m
      WHERE m.id = support_message_translations.message_id
        AND (m.thread_user_id = auth.uid() OR public.is_sysadmin())
    )
  );

-- 6. SECURITY DEFINER RPCs for immutable-column-safe edit, soft-delete, and thread status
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
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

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
    body = p_body,
    extracted_links = coalesce(p_links, '{}'),
    edited_at = now()
  WHERE id = p_message_id
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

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
  SET status = 'deleted'
  WHERE message_id = p_message_id;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_support_thread_status(
  p_thread_user_id uuid,
  p_status text
)
RETURNS public.support_threads
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.support_threads;
BEGIN
  IF v_uid IS NULL OR NOT public.is_sysadmin() THEN
    RAISE EXCEPTION 'Only SysAdmin can update thread status' USING ERRCODE = '42501';
  END IF;

  IF p_status NOT IN ('open', 'resolved') THEN
    RAISE EXCEPTION 'Invalid status' USING ERRCODE = '22023';
  END IF;

  UPDATE public.support_threads
  SET
    status = p_status,
    resolved_at = CASE WHEN p_status = 'resolved' THEN now() ELSE NULL END,
    resolved_by = CASE WHEN p_status = 'resolved' THEN v_uid ELSE NULL END,
    updated_at = now()
  WHERE thread_user_id = p_thread_user_id
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Support thread not found' USING ERRCODE = 'P0002';
  END IF;

  RETURN v_row;
END;
$$;

GRANT EXECUTE ON FUNCTION public.edit_support_message(uuid, text, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_support_message(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_support_thread_status(uuid, text) TO authenticated;

-- 7. Orphan attachment GC RPC for keepalive.ts (mirrors find_unreferenced_voice_paths)
CREATE OR REPLACE FUNCTION public.find_unreferenced_support_attachments(
  p_older_than_hours int DEFAULT 24,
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
    AND o.created_at < now() - make_interval(hours => GREATEST(1, p_older_than_hours))
    AND (
      a.id IS NULL
      OR a.status IN ('pending', 'deleted')
      OR a.message_id IS NULL
    )
  ORDER BY o.created_at ASC
  LIMIT GREATEST(1, LEAST(500, p_limit));
$$;

REVOKE ALL ON FUNCTION public.find_unreferenced_support_attachments(int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_unreferenced_support_attachments(int, int) TO service_role;
