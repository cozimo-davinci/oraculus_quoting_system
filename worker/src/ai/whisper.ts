import { Hono } from 'hono';
import type { Env, AppVariables } from '../env';
import { logJson } from '../env';
import { requireAuth, createUserSupabase } from '../auth/session';

const MAX_AUDIO_BYTES = 5 * 1024 * 1024; // 5 MB safety cap (~5-8 min Opus/AAC)
const VOICE_BUCKET = 'ai-voice-notes';
const DOMAIN_WHISPER_PROMPT =
  'Create a quote, door quote, multi-option quote, Capri, Amalfi, sliding patio door, 2-panel, 3-panel, 4-panel, renovation, new construction, retrofit, brick-to-brick, stud-to-stud, Tutto Nero, DaVinci, brickmold, jamb extension, transom, sidelite, mini blinds, Low-E 180, Low-E 272, Low-E 366, i89, triple glazed, pet mesh, retractable screen, muntin, Georgian, SDL, slimline, 59.5, 71.5, 95.5, 79.25, 81.25, 95.25.';

/**
 * Safe chunked ArrayBuffer -> Base64 encoding (prevents RangeError: Maximum call stack size exceeded in Workers).
 */
function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(''));
}

function resolveAudioMimeAndExt(rawMime: string): {
  mime: 'audio/webm' | 'audio/mp4' | 'audio/ogg' | 'audio/wav';
  ext: 'webm' | 'mp4' | 'ogg' | 'wav';
} {
  const lower = (rawMime || '').toLowerCase();
  if (lower.includes('wav') || lower.includes('wave')) {
    return { mime: 'audio/wav', ext: 'wav' };
  }
  if (lower.includes('mp4') || lower.includes('m4a') || lower.includes('aac')) {
    return { mime: 'audio/mp4', ext: 'mp4' };
  }
  if (lower.includes('ogg')) {
    return { mime: 'audio/ogg', ext: 'ogg' };
  }
  return { mime: 'audio/webm', ext: 'webm' };
}

function mimeFromAudioPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.mp4')) return 'audio/mp4';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  return 'audio/webm';
}

export const whisperRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

whisperRoutes.use('*', requireAuth);

/**
 * POST /api/ai/transcribe
 * Accepts multipart/form-data (`audio` file + optional `durationSec`) or raw audio bytes.
 * In parallel:
 *   1) Uploads compressed native audio to private Supabase Storage (`ai-voice-notes`) via User JWT
 *   2) Transcribes via Cloudflare Workers AI `@cf/openai/whisper-large-v3-turbo`
 */
whisperRoutes.post('/transcribe', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  const startedAt = Date.now();

  try {
    if (!c.env.AI) {
      return c.json({ error: 'Workers AI binding is not configured' }, 503);
    }

    const contentType = c.req.header('Content-Type') || '';
    let audioBuffer: ArrayBuffer;
    let rawMime = contentType;
    let durationSec: number | null = null;

    if (contentType.includes('multipart/form-data')) {
      const form = await c.req.formData();
      const rawField = form.get('audio');
      if (!rawField || typeof rawField === 'string') {
        return c.json({ error: 'Missing audio file in form field "audio"' }, 400);
      }
      const file = rawField as unknown as {
        size: number;
        type?: string;
        arrayBuffer: () => Promise<ArrayBuffer>;
      };
      if (file.size > MAX_AUDIO_BYTES) {
        return c.json({ error: 'Audio clip exceeds the 5 MB limit. Keep recordings under 90 seconds.' }, 413);
      }
      rawMime = file.type || 'audio/webm';
      audioBuffer = await file.arrayBuffer();

      const durField = form.get('durationSec');
      if (typeof durField === 'string' && durField.trim()) {
        const parsed = Number(durField);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 3600) {
          durationSec = Math.round(parsed * 100) / 100;
        }
      }
    } else {
      const raw = await c.req.arrayBuffer();
      if (raw.byteLength === 0) {
        return c.json({ error: 'Empty audio payload' }, 400);
      }
      if (raw.byteLength > MAX_AUDIO_BYTES) {
        return c.json({ error: 'Audio clip exceeds the 5 MB limit.' }, 413);
      }
      audioBuffer = raw;
    }

    const { mime, ext } = resolveAudioMimeAndExt(rawMime);
    const candidatePath = `${actor.userId}/${crypto.randomUUID()}.${ext}`;
    const base64Audio = arrayBufferToBase64(audioBuffer);
    const userDb = createUserSupabase(c.env, actor.accessToken);

    const [uploadOutcome, whisperResult] = await Promise.all([
      userDb.storage
        .from(VOICE_BUCKET)
        .upload(candidatePath, audioBuffer, {
          contentType: mime,
          upsert: false,
        })
        .catch((err: unknown) => ({ data: null, error: err as Error })),
      c.env.AI.run('@cf/openai/whisper-large-v3-turbo', {
        audio: base64Audio,
        initial_prompt: DOMAIN_WHISPER_PROMPT,
      }),
    ]);

    let audioPath: string | null = candidatePath;
    if (uploadOutcome?.error) {
      audioPath = null;
      logJson('warn', {
        requestId,
        event: 'voice_storage_upload_failed',
        actorUserId: actor.userId,
        message: uploadOutcome.error.message || 'Storage upload error',
      });
    }

    const text = String(whisperResult?.text || '').trim();
    logJson('info', {
      requestId,
      event: 'whisper_transcribed',
      actorUserId: actor.userId,
      bytes: audioBuffer.byteLength,
      durationMs: Date.now() - startedAt,
      chars: text.length,
      stored: Boolean(audioPath),
    });

    return c.json({ text, audioPath, durationSec });
  } catch (err) {
    logJson('error', {
      requestId,
      event: 'whisper_transcribe_error',
      actorUserId: actor.userId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Voice transcription failed. Please retry or type your request.' }, 500);
  }
});

/**
 * GET /api/ai/voice/:messageId
 * User-JWT RLS-enforced streaming proxy for persisted voice messages.
 * Never uses service_role; returns 404 if the message is not owned by the caller or lacks audio.
 */
whisperRoutes.get('/voice/:messageId', async (c) => {
  const actor = c.get('actor')!;
  const requestId = c.get('requestId');
  const messageId = c.req.param('messageId');

  if (!/^[0-9a-f-]{36}$/i.test(messageId)) {
    return c.json({ error: 'Voice note not found' }, 404);
  }

  try {
    const userDb = createUserSupabase(c.env, actor.accessToken);
    const { data: msg, error: msgErr } = await userDb
      .from('ai_messages')
      .select('id, user_id, audio_path')
      .eq('id', messageId)
      .eq('user_id', actor.userId)
      .maybeSingle();

    if (msgErr || !msg || !msg.audio_path) {
      return c.json({ error: 'Voice note not found' }, 404);
    }

    const audioPath = String(msg.audio_path);
    const { data: blob, error: dlErr } = await userDb.storage.from(VOICE_BUCKET).download(audioPath);
    if (dlErr || !blob) {
      logJson('warn', {
        requestId,
        event: 'voice_storage_download_failed',
        actorUserId: actor.userId,
        messageId,
        message: dlErr?.message || 'Missing blob',
      });
      return c.json({ error: 'Voice note not found' }, 404);
    }

    const bytes = await blob.arrayBuffer();
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': mimeFromAudioPath(audioPath),
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    logJson('error', {
      requestId,
      event: 'voice_proxy_error',
      actorUserId: actor.userId,
      messageId,
      message: (err as Error).message,
    });
    return c.json({ error: 'Failed to stream voice note' }, 500);
  }
});
