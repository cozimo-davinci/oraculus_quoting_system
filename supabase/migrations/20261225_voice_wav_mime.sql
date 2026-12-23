-- Allow 16 kHz PCM WAV blobs produced by client-side silence/stutter pre-processing
UPDATE storage.buckets
SET allowed_mime_types = ARRAY['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/wav']
WHERE id = 'ai-voice-notes';
