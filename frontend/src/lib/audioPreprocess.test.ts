import { describe, it, expect } from 'vitest';
import { trimSilenceFromPcm, encodeMonoWav } from './audioPreprocess';

function makeSine(sampleRate: number, seconds: number, amp = 0.3, freq = 440): Float32Array {
  const len = Math.round(sampleRate * seconds);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = Math.sin((2 * Math.PI * freq * i) / sampleRate) * amp;
  }
  return out;
}

function concatFloat32(parts: Float32Array[]): Float32Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

describe('audioPreprocess — Web Audio VAD Silence & Hesitation Trimmer', () => {
  const SR = 16_000;

  it('trims leading/trailing dead air and collapses long mid-recording silent pauses', () => {
    // 2.0s leading silence + 1.0s speech + 2.5s mid pause + 1.0s speech + 2.0s trailing silence = 8.5s total
    const pcm = concatFloat32([
      new Float32Array(SR * 2),
      makeSine(SR, 1.0, 0.35),
      new Float32Array(Math.round(SR * 2.5)),
      makeSine(SR, 1.0, 0.35),
      new Float32Array(SR * 2),
    ]);

    const res = trimSilenceFromPcm(pcm, SR);
    expect(res.originalDurationSec).toBeCloseTo(8.5, 1);
    // Speech (~2.0s) + padding (~0.64s) + collapsed pause (~0.22s) should be well under 3.8s
    expect(res.trimmedDurationSec).toBeLessThan(3.8);
    expect(res.trimmedDurationSec).toBeGreaterThan(2.0);
  });

  it('returns original samples when audio is completely silent (graceful fallback)', () => {
    const silent = new Float32Array(SR * 2);
    const res = trimSilenceFromPcm(silent, SR);
    expect(res.trimmed.length).toBe(silent.length);
  });

  it('encodes valid 16-bit mono PCM RIFF/WAVE header', async () => {
    const tone = makeSine(SR, 0.25, 0.2);
    const wav = encodeMonoWav(tone, SR);
    expect(wav.type).toBe('audio/wav');
    expect(wav.size).toBe(44 + tone.length * 2);

    const buf = await wav.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const riff = String.fromCharCode(...bytes.slice(0, 4));
    const wave = String.fromCharCode(...bytes.slice(8, 12));
    expect(riff).toBe('RIFF');
    expect(wave).toBe('WAVE');
  });
});
