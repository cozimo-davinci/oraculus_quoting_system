import API from '@/services/api';

export const ALLOWED_SUPPORT_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/ogg',
  'audio/wav',
]);

const MAX_RAW_IMAGE_DECODE_BYTES = 50 * 1024 * 1024; // Reject >50 MB raw images before decoding to avoid browser tab OOM

export interface PreparedSupportFile {
  file: File;
  mimeType: string;
  compressed: boolean;
  originalBytes: number;
  finalBytes: number;
}

export interface UploadedSupportAttachment {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'audio';
  sizeBytes: number;
  durationSec?: number | null;
  compressed?: boolean;
  originalBytes?: number;
  /** Local object URL for instant client-side preview before sending (caller must revoke) */
  previewUrl?: string | null;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function inferKindFromMime(mime: string): 'image' | 'pdf' | 'audio' {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  return 'pdf';
}

function normalizeMimeType(file: File): string {
  const raw = (file.type || '').split(';')[0].trim().toLowerCase();
  if (raw === 'audio/x-wav' || raw === 'audio/wave') return 'audio/wav';
  if (raw === 'audio/x-m4a' || raw === 'audio/aac') return 'audio/mp4';
  if (raw === 'image/jpg') return 'image/jpeg';
  if (raw) return raw;
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webm') return 'audio/webm';
  if (ext === 'm4a' || ext === 'mp4') return 'audio/mp4';
  if (ext === 'mp3') return 'audio/mpeg';
  if (ext === 'ogg') return 'audio/ogg';
  if (ext === 'wav') return 'audio/wav';
  return '';
}

async function encodeCanvasBlob(
  bitmap: ImageBitmap,
  targetW: number,
  targetH: number,
  mime: 'image/webp' | 'image/jpeg',
  quality: number
): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(targetW, targetH);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    try {
      return await canvas.convertToBlob({ type: mime, quality });
    } catch {
      return null;
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0, targetW, targetH);
  return await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), mime, quality)
  );
}

async function compressOversizedImage(file: File, maxBytes: number): Promise<File | null> {
  if (typeof createImageBitmap !== 'function') return null;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bitmap = await createImageBitmap(file);
  }
  try {
    const attempts: Array<{ maxEdge: number; quality: number }> = [
      { maxEdge: 4096, quality: 0.92 },
      { maxEdge: 3072, quality: 0.88 },
      { maxEdge: 2048, quality: 0.85 },
    ];

    for (const attempt of attempts) {
      const scale = Math.min(1, attempt.maxEdge / Math.max(bitmap.width, bitmap.height));
      const targetW = Math.max(1, Math.round(bitmap.width * scale));
      const targetH = Math.max(1, Math.round(bitmap.height * scale));

      let blob = await encodeCanvasBlob(bitmap, targetW, targetH, 'image/webp', attempt.quality);
      // Safari / iOS WebKit may silently fall back to uncompressed PNG when image/webp encoding is unsupported
      if (!blob || blob.type !== 'image/webp') {
        blob = await encodeCanvasBlob(bitmap, targetW, targetH, 'image/jpeg', attempt.quality);
      }

      if (blob && blob.size <= maxBytes && (blob.type === 'image/webp' || blob.type === 'image/jpeg')) {
        const baseName = file.name.replace(/\.[^.]+$/, '');
        const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
        return new File([blob], `${baseName}.${ext}`, { type: blob.type });
      }
    }
    return null;
  } finally {
    bitmap.close();
  }
}

/**
 * Validates MIME allowlist and size limit.
 * For oversized static images (JPEG/PNG/WebP), attempts visually near-lossless compression;
 * for oversized PDFs, GIFs, or audio files, rejects cleanly with an actionable error.
 */
export async function prepareSupportFile(file: File, maxBytes: number): Promise<PreparedSupportFile> {
  if (file.size <= 0) {
    throw new Error(`"${file.name}" is empty (0 bytes) and cannot be uploaded.`);
  }

  const mimeType = normalizeMimeType(file);
  if (!mimeType || !ALLOWED_SUPPORT_MIME_TYPES.has(mimeType)) {
    throw new Error(
      `"${file.name}" is not supported. Allowed formats: PDF, JPEG, PNG, WebP, GIF, and audio (WebM, MP4/M4A, MP3, OGG, WAV).`
    );
  }

  const limitLabel = `${Math.round(maxBytes / (1024 * 1024))} MB`;
  if (file.size <= maxBytes) {
    return {
      file,
      mimeType,
      compressed: false,
      originalBytes: file.size,
      finalBytes: file.size,
    };
  }

  // Only compress static images (never PDFs, animated GIFs, or audio)
  if (mimeType.startsWith('image/') && mimeType !== 'image/gif') {
    if (file.size > MAX_RAW_IMAGE_DECODE_BYTES) {
      throw new Error(
        `"${file.name}" (${formatBytes(file.size)}) exceeds the 50 MB pre-compression ceiling. Resize it externally below ${limitLabel}.`
      );
    }

    const compressed = await compressOversizedImage(file, maxBytes);
    if (!compressed) {
      throw new Error(
        `"${file.name}" (${formatBytes(file.size)}) still exceeds the ${limitLabel} limit after optimization.`
      );
    }
    return {
      file: compressed,
      mimeType: compressed.type,
      compressed: true,
      originalBytes: file.size,
      finalBytes: compressed.size,
    };
  }

  throw new Error(
    `"${file.name}" is ${formatBytes(file.size)}, which exceeds the ${limitLabel} upload limit.`
  );
}

/**
 * Direct browser-to-Supabase Storage upload via Worker-issued short-lived signed upload URL.
 * Zero binary bytes pass through the Cloudflare Worker isolate.
 */
export async function uploadSupportAttachment(
  rawFile: File,
  opts: {
    maxBytes: number;
    threadUserId?: string;
    durationSec?: number | null;
  }
): Promise<UploadedSupportAttachment> {
  const prepared = await prepareSupportFile(rawFile, opts.maxBytes);

  const { data: signData } = await API.post('/support/attachments/sign', {
    threadUserId: opts.threadUserId,
    fileName: prepared.file.name,
    mimeType: prepared.mimeType,
    sizeBytes: prepared.finalBytes,
    durationSec: opts.durationSec ?? null,
  });

  const signedUrl = String(signData?.signedUrl || '');
  const attachmentId = String(signData?.attachmentId || '');
  if (!signedUrl || !attachmentId) {
    throw new Error('Server did not return a valid upload URL.');
  }

  const putRes = await fetch(signedUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': prepared.mimeType,
    },
    body: prepared.file,
  });

  if (!putRes.ok) {
    throw new Error(`Upload failed (HTTP ${putRes.status}). Please try again.`);
  }

  const kind = inferKindFromMime(prepared.mimeType);
  const previewUrl =
    kind === 'image' || kind === 'pdf'
      ? URL.createObjectURL(prepared.file)
      : null;

  return {
    attachmentId,
    fileName: prepared.file.name,
    mimeType: prepared.mimeType,
    kind,
    sizeBytes: prepared.finalBytes,
    durationSec: opts.durationSec ?? null,
    compressed: prepared.compressed,
    originalBytes: prepared.originalBytes,
    previewUrl,
  };
}

/**
 * Best-effort cleanup of an abandoned pending attachment when a user removes a chip
 * before sending the message.
 */
export async function deletePendingSupportAttachment(attachmentId: string): Promise<void> {
  try {
    await API.delete(`/support/attachments/${encodeURIComponent(attachmentId)}`);
  } catch {
    // Best-effort cleanup; periodic keepalive sweeper also prunes abandoned pending objects
  }
}
