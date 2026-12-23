import { useRef } from 'react';
import { Paperclip, Upload } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ChatAttachmentItem } from './ai-attachment';

export const MAX_ATTACHMENTS = 3;
export const MAX_ATTACHMENT_BYTES = 50 * 1024; // 50 KB per spec file
export const MAX_ATTACHMENT_CHARS = 2000; // Per-file safe cap inside 4,000-char prompt
const ALLOWED_EXT_RE = /\.(txt|csv|json|md)$/i;

export async function parseAttachmentFiles(
  files: FileList | File[],
  existingCount: number
): Promise<{ added: ChatAttachmentItem[]; errors: string[] }> {
  const list = Array.from(files);
  const added: ChatAttachmentItem[] = [];
  const errors: string[] = [];

  for (const file of list) {
    if (existingCount + added.length >= MAX_ATTACHMENTS) {
      errors.push(`Maximum ${MAX_ATTACHMENTS} files per message.`);
      break;
    }
    if (!ALLOWED_EXT_RE.test(file.name)) {
      errors.push(`"${file.name}" skipped — only .txt, .csv, .json, or .md spec files are supported.`);
      continue;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      errors.push(`"${file.name}" exceeds the 50 KB size limit.`);
      continue;
    }
    try {
      const rawText = (await file.text()).replace(/\0/g, '').trim();
      if (!rawText) {
        errors.push(`"${file.name}" is empty.`);
        continue;
      }
      added.push({
        id: crypto.randomUUID(),
        name: file.name,
        size: file.size,
        mimeType: file.type || 'text/plain',
        textContent:
          rawText.length > MAX_ATTACHMENT_CHARS
            ? `${rawText.slice(0, MAX_ATTACHMENT_CHARS)}\n…[truncated]`
            : rawText,
      });
    } catch {
      errors.push(`Could not read "${file.name}".`);
    }
  }

  return { added, errors };
}

interface AiUploadButtonProps {
  disabled?: boolean;
  onFilesSelected: (files: FileList) => void;
  className?: string;
}

/**
 * KokonutUI-inspired file upload button for attaching door spec sheets (.txt, .csv, .json, .md).
 */
export function AiUploadButton({ disabled, onFilesSelected, className }: AiUploadButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".txt,.csv,.json,.md,text/plain,text/csv,application/json,text/markdown"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onFilesSelected(e.target.files);
          }
          e.target.value = '';
        }}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
        title="Attach spec file (.txt, .csv, .json, .md)"
        aria-label="Attach spec file"
        className={cn(
          'inline-flex items-center justify-center h-9 w-9 rounded-full border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed',
          className
        )}
      >
        <Paperclip className="w-4 h-4" />
      </button>
    </>
  );
}

export function AiUploadDropOverlay({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-background/85 backdrop-blur-xs border-2 border-dashed border-primary rounded-2xl m-2 pointer-events-none">
      <div className="flex flex-col items-center gap-2 text-center px-4">
        <div className="w-12 h-12 rounded-2xl bg-primary/15 text-primary flex items-center justify-center">
          <Upload className="w-6 h-6" />
        </div>
        <p className="text-sm font-bold text-foreground">Drop spec files to attach</p>
        <p className="text-xs text-muted-foreground">.txt, .csv, .json, or .md (up to 3 files, 50 KB each)</p>
      </div>
    </div>
  );
}
