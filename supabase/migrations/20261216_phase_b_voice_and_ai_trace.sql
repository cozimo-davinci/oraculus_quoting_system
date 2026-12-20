-- Phase B: Persistent AI Voice Notes, Model Reasoning/Tool Traces, and Calculator-Scoped AI Conversations

-- 1. Scope AI conversations optionally to a specific quote (for Embedded Calculator AI Drawer)
ALTER TABLE public.ai_conversations
  ADD COLUMN IF NOT EXISTS quote_id uuid REFERENCES public.quotes(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_ai_conversations_user_quote
  ON public.ai_conversations (user_id, quote_id)
  WHERE quote_id IS NOT NULL;

-- 2. Persist voice playback metadata, model reasoning, and tool execution traces on AI messages
ALTER TABLE public.ai_messages
  ADD COLUMN IF NOT EXISTS audio_path text,
  ADD COLUMN IF NOT EXISTS audio_duration_sec numeric(6,2),
  ADD COLUMN IF NOT EXISTS reasoning text,
  ADD COLUMN IF NOT EXISTS tool_trace jsonb;

-- 3. Private Storage bucket for compressed MediaRecorder voice notes (5 MB cap)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'ai-voice-notes',
  'ai-voice-notes',
  false,
  5242880,
  ARRAY['audio/webm', 'audio/mp4', 'audio/ogg']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 4. User-prefix RLS policies on storage.objects for ai-voice-notes
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'ai_voice_notes_insert_own'
  ) THEN
    CREATE POLICY ai_voice_notes_insert_own
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'ai-voice-notes'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'ai_voice_notes_select_own'
  ) THEN
    CREATE POLICY ai_voice_notes_select_own
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'ai-voice-notes'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'ai_voice_notes_delete_own'
  ) THEN
    CREATE POLICY ai_voice_notes_delete_own
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'ai-voice-notes'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );
  END IF;
END $$;
