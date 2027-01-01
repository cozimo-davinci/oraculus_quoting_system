import { getSupportedLanguageByCode } from '@sliding-doors/shared';
import type { Env } from '../../env';
import { arrayBufferToBase64, MAX_CHAT_AUDIO_BYTES } from './textUtils';

const inFlightAsr = new Map<string, Promise<{ transcriptText: string; detectedLang: string | null }>>();

/**
 * Transcribes an audio buffer via Cloudflare Workers AI Whisper (`@cf/openai/whisper-large-v3-turbo`)
 * with single-flight deduplication per attachment ID and a strict 5 MB OOM ceiling.
 */
export async function transcribeAudioSingleFlight(
  env: Env,
  dedupeKey: string,
  fetchAudioBuffer: () => Promise<ArrayBuffer>
): Promise<{ transcriptText: string; detectedLang: string | null }> {
  const existing = inFlightAsr.get(dedupeKey);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    if (!env.AI) {
      throw new Error('Workers AI binding is not configured.');
    }
    const buf = await fetchAudioBuffer();
    if (buf.byteLength === 0) {
      throw new Error('Audio attachment is empty.');
    }
    if (buf.byteLength > MAX_CHAT_AUDIO_BYTES) {
      throw new Error('Audio attachment exceeds the 5 MB transcription limit.');
    }
    const base64 = arrayBufferToBase64(buf);
    const res = await env.AI.run('@cf/openai/whisper-large-v3-turbo', {
      audio: base64,
    });
    const text = typeof res?.text === 'string' ? res.text.trim() : '';
    const lang =
      typeof res?.language === 'string' && res.language.trim()
        ? res.language.trim().toLowerCase()
        : null;
    if (!text) {
      throw new Error('Could not transcribe any speech from this audio message.');
    }
    return { transcriptText: text, detectedLang: lang };
  })();

  inFlightAsr.set(dedupeKey, promise);
  try {
    return await promise;
  } finally {
    if (inFlightAsr.get(dedupeKey) === promise) {
      inFlightAsr.delete(dedupeKey);
    }
  }
}

/**
 * Translates text into one of the 76 canonical supported languages using Workers AI Llama 3.3 70B FP8 Fast.
 * Preserves URLs, quote IDs (#XXXXXX), @mentions, dimensions, and currency amounts verbatim.
 */
export async function translateMessageText(
  env: Env,
  text: string,
  targetLangCode: string
): Promise<{ translatedText: string; sourceLang: string | null }> {
  if (!env.AI) {
    throw new Error('Workers AI binding is not configured.');
  }
  const langMeta = getSupportedLanguageByCode(targetLangCode);
  if (!langMeta) {
    throw new Error('Unsupported target language.');
  }
  const clipped = text.trim().slice(0, 4000);
  if (!clipped) {
    throw new Error('Nothing to translate.');
  }

  const prompt = [
    `Translate the user's message accurately into ${langMeta.name} (${langMeta.code}).`,
    'Preserve URLs, @mentions, quote IDs (e.g. #A1B2C3D4), measurements, door series names (Capri, Amalfi), and dollar amounts verbatim.',
    'Do not add explanations, quotes, or commentary. Return ONLY valid JSON in the form: {"sourceLang":"<iso-code>","translatedText":"<translation>"}.',
  ].join(' ');

  const aiRes = await env.AI.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', {
    messages: [
      { role: 'system', content: prompt },
      { role: 'user', content: clipped },
    ],
    temperature: 0.1,
    max_tokens: 1500,
  });

  const rawText =
    typeof aiRes?.response === 'string'
      ? aiRes.response.trim()
      : typeof (aiRes as { choices?: Array<{ message?: { content?: string } }> })?.choices?.[0]?.message?.content === 'string'
        ? (aiRes as { choices: Array<{ message: { content: string } }> }).choices[0].message.content.trim()
        : '';

  if (!rawText) {
    throw new Error('Translation service returned an empty response.');
  }

  const jsonMatch = rawText.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]) as { sourceLang?: unknown; translatedText?: unknown };
      if (typeof parsed.translatedText === 'string' && parsed.translatedText.trim().length > 0) {
        return {
          translatedText: parsed.translatedText.trim(),
          sourceLang: typeof parsed.sourceLang === 'string' ? parsed.sourceLang.trim().toLowerCase() : null,
        };
      }
    } catch {
      // Fallback to cleaned raw text below
    }
  }

  return {
    translatedText: rawText.replace(/^```(?:json)?\s*|\s*```$/g, '').trim(),
    sourceLang: null,
  };
}
