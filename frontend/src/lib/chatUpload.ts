import API from '@/services/api';

export const MAX_CHAT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_CHAT_AUDIO_BYTES = 5 * 1024 * 1024; // 5 MB

export const CHAT_FILE_ACCEPT =
  'image/png,image/jpeg,image/webp,image/gif,application/pdf,.csv,.txt,.json,.xlsx,.xls,.docx,.doc,.zip,audio/*';

export interface UploadedChatAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'file' | 'audio';
  sizeBytes: number;
  durationSec?: number | null;
  previewUrl?: string | null;
}

export async function uploadChatAttachment(
  roomId: string,
  file: File,
  opts?: { durationSec?: number | null }
): Promise<UploadedChatAttachment> {
  const mimeType = file.type || inferMimeFromName(file.name);
  const isAudio = mimeType.startsWith('audio/');
  const limit = isAudio ? MAX_CHAT_AUDIO_BYTES : MAX_CHAT_FILE_BYTES;
  if (file.size > limit) {
    throw new Error(
      `File "${file.name}" exceeds the ${Math.round(limit / (1024 * 1024))} MB limit.`
    );
  }

  const { data: initRes } = await API.post<{
    attachmentId: string;
    uploadUrl: string;
    kind: 'image' | 'pdf' | 'file' | 'audio';
    mimeType: string;
    fileName: string;
  }>('/chat/attachments/init', {
    roomId,
    fileName: file.name,
    mimeType,
    sizeBytes: file.size,
    durationSec: opts?.durationSec ?? null,
  });

  let putData: { attachmentId: string; sizeBytes: number; contentUrl: string };
  if (initRes.uploadUrl.startsWith('/api/')) {
    const res = await API.put<{
      attachmentId: string;
      sizeBytes: number;
      contentUrl: string;
    }>(initRes.uploadUrl.slice(4), file, {
      timeout: 60_000,
      headers: {
        'Content-Type': initRes.mimeType,
      },
    });
    putData = res.data;
  } else {
    const putRes = await fetch(initRes.uploadUrl, {
      method: 'PUT',
      credentials: 'include',
      headers: {
        'Content-Type': initRes.mimeType,
      },
      body: file,
    });

    if (!putRes.ok) {
      const errBody = await putRes.json().catch(() => ({}));
      throw new Error((errBody as { error?: string }).error || 'Upload failed');
    }

    putData = (await putRes.json()) as {
      attachmentId: string;
      sizeBytes: number;
      contentUrl: string;
    };
  }

  return {
    id: initRes.attachmentId,
    fileName: initRes.fileName,
    mimeType: initRes.mimeType,
    kind: initRes.kind,
    sizeBytes: putData.sizeBytes || file.size,
    durationSec: opts?.durationSec ?? null,
    // Create local object URL for all non-audio files so users can preview images, PDFs, and text/CSV before sending
    previewUrl: initRes.kind !== 'audio' ? URL.createObjectURL(file) : null,
  };
}

export async function deletePendingChatAttachment(attachmentId: string): Promise<void> {
  try {
    await API.delete(`/chat/attachments/${encodeURIComponent(attachmentId)}`);
  } catch {
    // Best-effort cleanup; orphan GC reclaims any missed rows
  }
}

function inferMimeFromName(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  switch (ext) {
    case 'pdf':
      return 'application/pdf';
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'csv':
      return 'text/csv';
    case 'txt':
      return 'text/plain';
    case 'json':
      return 'application/json';
    case 'xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'xls':
      return 'application/vnd.ms-excel';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'doc':
      return 'application/msword';
    case 'zip':
      return 'application/zip';
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    case 'ogg':
      return 'audio/ogg';
    case 'm4a':
      return 'audio/mp4';
    case 'webm':
      return 'audio/webm';
    default:
      return 'application/octet-stream';
  }
}
