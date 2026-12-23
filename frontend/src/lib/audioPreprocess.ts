/**
 * Client-side Voice Activity Detection (VAD) & Silence/Hesitation Trimmer.
 * Decodes recorded WebM/MP4 audio via Web Audio API, resamples to 16 kHz mono (Whisper's native rate),
 * trims leading/trailing dead air, collapses >650 ms pauses down to natural 220 ms breath gaps,
 * removes isolated <90 ms low-energy filler/click blips, and encodes compact 16-bit PCM WAV.
 * Falls back gracefully to the original blob if unsupported, all-silent, or larger than 4.8 MB.
 */

export interface AudioPreprocessResult {
  blob: Blob;
  ext: 'wav' | 'webm' | 'mp4';
  durationSec: number;
  trimmedSeconds: number;
  wasPreprocessed: boolean;
}

const TARGET_SAMPLE_RATE = 16_000;
const FRAME_MS = 20; // 20 ms analysis frames (320 samples at 16 kHz)
const MAX_WAV_BYTES = 4.8 * 1024 * 1024; // Stay comfortably under Worker's 5 MB cap

/**
 * Pure PCM silence/stutter trimmer (exported for deterministic unit testing).
 */
export function trimSilenceFromPcm(
  samples: Float32Array,
  sampleRate: number,
  opts?: {
    silenceRmsThreshold?: number;
    maxPauseMs?: number;
    keptPauseMs?: number;
    minSpeechBurstMs?: number;
    padMs?: number;
  }
): { trimmed: Float32Array; originalDurationSec: number; trimmedDurationSec: number } {
  const originalDurationSec = samples.length / sampleRate;
  if (samples.length === 0) {
    return { trimmed: samples, originalDurationSec: 0, trimmedDurationSec: 0 };
  }

  const frameSize = Math.max(1, Math.round((sampleRate * FRAME_MS) / 1000));
  const numFrames = Math.ceil(samples.length / frameSize);
  const frameRms = new Float32Array(numFrames);

  // Measure adaptive noise floor (15th percentile RMS) so quiet mics still work
  let peakRms = 0;
  for (let f = 0; f < numFrames; f++) {
    const start = f * frameSize;
    const end = Math.min(samples.length, start + frameSize);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      const s = samples[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    frameRms[f] = rms;
    if (rms > peakRms) peakRms = rms;
  }

  if (peakRms < 0.004) {
    // Completely silent clip — return original so caller/Whisper handles empty speech
    return { trimmed: samples, originalDurationSec, trimmedDurationSec: originalDurationSec };
  }

  const sortedRms = Array.from(frameRms).sort((a, b) => a - b);
  const noiseFloor = sortedRms[Math.floor(sortedRms.length * 0.15)] || 0;
  const threshold =
    opts?.silenceRmsThreshold ?? Math.max(0.012, Math.min(0.045, noiseFloor * 2.4 + peakRms * 0.06));

  const speechFlags = new Uint8Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    if (frameRms[f] >= threshold) speechFlags[f] = 1;
  }

  // Drop isolated ultra-short low-energy blips (<90 ms) surrounded by silence (e.g., mic clicks / tiny stutters)
  const minBurstFrames = Math.max(1, Math.round((opts?.minSpeechBurstMs ?? 90) / FRAME_MS));
  let idx = 0;
  while (idx < numFrames) {
    if (speechFlags[idx] === 1) {
      let end = idx;
      while (end < numFrames && speechFlags[end] === 1) end++;
      const len = end - idx;
      if (len < minBurstFrames) {
        let localPeak = 0;
        for (let k = idx; k < end; k++) {
          if (frameRms[k] > localPeak) localPeak = frameRms[k];
        }
        // Only suppress weak blips (keep sharp real syllables like "yes" / "no")
        if (localPeak < peakRms * 0.45) {
          for (let k = idx; k < end; k++) speechFlags[k] = 0;
        }
      }
      idx = end;
    } else {
      idx++;
    }
  }

  // Apply pre/post speech hangover padding (160 ms) so word onsets/endings are never clipped
  const padFrames = Math.max(1, Math.round((opts?.padMs ?? 160) / FRAME_MS));
  const padded = new Uint8Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    if (speechFlags[f] === 1) {
      const from = Math.max(0, f - padFrames);
      const to = Math.min(numFrames - 1, f + padFrames);
      for (let k = from; k <= to; k++) padded[k] = 1;
    }
  }

  // Locate first and last active frame (trims leading & trailing dead air)
  let firstActive = -1;
  let lastActive = -1;
  for (let f = 0; f < numFrames; f++) {
    if (padded[f] === 1) {
      if (firstActive === -1) firstActive = f;
      lastActive = f;
    }
  }

  if (firstActive === -1 || lastActive === -1) {
    return { trimmed: samples, originalDurationSec, trimmedDurationSec: originalDurationSec };
  }

  // Collapse long internal silent pauses (>650 ms) down to a natural 220 ms breath pause
  const maxPauseFrames = Math.max(1, Math.round((opts?.maxPauseMs ?? 650) / FRAME_MS));
  const keptPauseFrames = Math.max(1, Math.round((opts?.keptPauseMs ?? 220) / FRAME_MS));

  const keptRanges: Array<[number, number]> = [];
  let cursor = firstActive;
  while (cursor <= lastActive) {
    if (padded[cursor] === 1) {
      const start = cursor;
      while (cursor <= lastActive && padded[cursor] === 1) cursor++;
      keptRanges.push([start * frameSize, Math.min(samples.length, cursor * frameSize)]);
    } else {
      const gapStart = cursor;
      while (cursor <= lastActive && padded[cursor] === 0) cursor++;
      const gapLen = cursor - gapStart;
      const keepLen = gapLen > maxPauseFrames ? keptPauseFrames : gapLen;
      keptRanges.push([gapStart * frameSize, Math.min(samples.length, (gapStart + keepLen) * frameSize)]);
    }
  }

  let totalSamples = 0;
  for (const [s, e] of keptRanges) totalSamples += Math.max(0, e - s);
  const out = new Float32Array(totalSamples);
  let writePos = 0;
  for (const [s, e] of keptRanges) {
    const slice = samples.subarray(s, e);
    out.set(slice, writePos);
    writePos += slice.length;
  }

  // Apply short 5 ms fade-in / fade-out to avoid edge clicks
  const fadeSamples = Math.min(Math.round(sampleRate * 0.005), Math.floor(out.length / 4));
  for (let i = 0; i < fadeSamples; i++) {
    const gain = i / fadeSamples;
    out[i] *= gain;
    out[out.length - 1 - i] *= gain;
  }

  return {
    trimmed: out,
    originalDurationSec,
    trimmedDurationSec: out.length / sampleRate,
  };
}

/**
 * Encodes mono Float32 PCM [-1, 1] into a standard 16-bit PCM WAV Blob.
 */
export function encodeMonoWav(samples: Float32Array, sampleRate: number): Blob {
  const bytesPerSample = 2;
  const dataLength = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true); // 16-bit
  writeStr(36, 'data');
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Downmixes and resamples a decoded AudioBuffer to 16 kHz mono Float32Array.
 */
async function resampleTo16kMono(decoded: AudioBuffer): Promise<Float32Array> {
  const duration = decoded.duration;
  const targetLen = Math.max(1, Math.ceil(duration * TARGET_SAMPLE_RATE));

  if (typeof OfflineAudioContext !== 'undefined') {
    const offline = new OfflineAudioContext(1, targetLen, TARGET_SAMPLE_RATE);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    return rendered.getChannelData(0);
  }

  // Fallback linear resampler if OfflineAudioContext is unavailable
  const ch0 = decoded.getChannelData(0);
  const ratio = decoded.sampleRate / TARGET_SAMPLE_RATE;
  const out = new Float32Array(targetLen);
  for (let i = 0; i < targetLen; i++) {
    const srcIdx = Math.min(ch0.length - 1, Math.floor(i * ratio));
    out[i] = ch0[srcIdx];
  }
  return out;
}

/**
 * Pre-processes a recorded voice Blob to remove silence & hesitation pauses before Whisper upload.
 * Always falls back safely to the original recorded Blob on any browser error or size overflow.
 */
export async function preprocessVoiceBlob(
  rawBlob: Blob,
  fallbackExt: 'webm' | 'mp4',
  fallbackDurationSec: number
): Promise<AudioPreprocessResult> {
  const fallback: AudioPreprocessResult = {
    blob: rawBlob,
    ext: fallbackExt,
    durationSec: fallbackDurationSec,
    trimmedSeconds: 0,
    wasPreprocessed: false,
  };

  if (typeof window === 'undefined') return fallback;
  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return fallback;

  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioCtx();
    const arrayBuf = await rawBlob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    const mono16k = await resampleTo16kMono(decoded);
    const { trimmed, originalDurationSec, trimmedDurationSec } = trimSilenceFromPcm(
      mono16k,
      TARGET_SAMPLE_RATE
    );

    const trimmedSeconds = Math.max(0, Math.round((originalDurationSec - trimmedDurationSec) * 10) / 10);
    // Only replace the native compressed recording if we meaningfully trimmed >= 0.4s of silence
    // and the resulting 16 kHz WAV fits comfortably within the 5 MB limit
    if (trimmedSeconds < 0.4 || trimmed.length < TARGET_SAMPLE_RATE * 0.2) {
      return fallback;
    }

    const wavBlob = encodeMonoWav(trimmed, TARGET_SAMPLE_RATE);
    if (wavBlob.size > MAX_WAV_BYTES) {
      return fallback;
    }

    return {
      blob: wavBlob,
      ext: 'wav',
      durationSec: Math.max(0.5, Math.round(trimmedDurationSec * 10) / 10),
      trimmedSeconds,
      wasPreprocessed: true,
    };
  } catch {
    return fallback;
  } finally {
    if (ctx && ctx.state !== 'closed') {
      await ctx.close().catch(() => null);
    }
  }
}
