export type FileIconKind =
  | 'pdf'
  | 'spreadsheet'
  | 'doc'
  | 'image'
  | 'audio'
  | 'code'
  | 'archive'
  | 'text'
  | 'file';

export interface FileTypeMeta {
  /** Short uppercase file type badge, e.g. 'PDF', 'CSV', 'XLSX', 'PNG' */
  badge: string;
  /** Human-readable category label */
  label: string;
  iconKind: FileIconKind;
  /** Tinted card preview surface */
  stageClass: string;
  /** Icon color class */
  iconClass: string;
  /** Format pill badge classes */
  badgeClass: string;
}

function getExtension(fileName: string): string {
  const clean = fileName.trim().toLowerCase();
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === clean.length - 1) return '';
  return clean.slice(dotIdx + 1);
}

/**
 * Identifies the file type from filename extension and MIME type and returns
 * consistent icon, label, and color styling for cards, bubbles, and modals.
 */
export function getFileTypeMeta(fileName: string, mimeType?: string | null): FileTypeMeta {
  const ext = getExtension(fileName);
  const mime = (mimeType || '').split(';')[0].trim().toLowerCase();

  if (ext === 'pdf' || mime === 'application/pdf') {
    return {
      badge: 'PDF',
      label: 'PDF Document',
      iconKind: 'pdf',
      stageClass: 'bg-rose-500/10 border-rose-500/20',
      iconClass: 'text-rose-600 dark:text-rose-400',
      badgeClass: 'bg-rose-600 text-white',
    };
  }

  if (
    ext === 'csv' ||
    ext === 'tsv' ||
    mime === 'text/csv' ||
    mime === 'application/csv'
  ) {
    return {
      badge: ext === 'tsv' ? 'TSV' : 'CSV',
      label: 'CSV Spreadsheet',
      iconKind: 'spreadsheet',
      stageClass: 'bg-emerald-500/10 border-emerald-500/20',
      iconClass: 'text-emerald-600 dark:text-emerald-400',
      badgeClass: 'bg-emerald-600 text-white',
    };
  }

  if (
    ext === 'xlsx' ||
    ext === 'xls' ||
    ext === 'ods' ||
    mime.includes('spreadsheet') ||
    mime.includes('excel')
  ) {
    return {
      badge: (ext || 'XLS').toUpperCase().slice(0, 4),
      label: 'Spreadsheet',
      iconKind: 'spreadsheet',
      stageClass: 'bg-emerald-500/10 border-emerald-500/20',
      iconClass: 'text-emerald-600 dark:text-emerald-400',
      badgeClass: 'bg-emerald-600 text-white',
    };
  }

  if (
    ext === 'doc' ||
    ext === 'docx' ||
    ext === 'rtf' ||
    mime.includes('wordprocessingml') ||
    mime === 'application/msword'
  ) {
    return {
      badge: (ext || 'DOC').toUpperCase().slice(0, 4),
      label: 'Word Document',
      iconKind: 'doc',
      stageClass: 'bg-blue-500/10 border-blue-500/20',
      iconClass: 'text-blue-600 dark:text-blue-400',
      badgeClass: 'bg-blue-600 text-white',
    };
  }

  if (
    mime.startsWith('image/') ||
    ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'heic', 'avif'].includes(ext)
  ) {
    const imgBadge =
      ext === 'jpeg'
        ? 'JPG'
        : ext
          ? ext.toUpperCase().slice(0, 4)
          : mime === 'image/jpeg'
            ? 'JPG'
            : mime.replace('image/', '').toUpperCase().slice(0, 4) || 'IMG';
    return {
      badge: imgBadge,
      label: 'Image',
      iconKind: 'image',
      stageClass: 'bg-violet-500/10 border-violet-500/20',
      iconClass: 'text-violet-600 dark:text-violet-400',
      badgeClass: 'bg-violet-600 text-white',
    };
  }

  if (
    mime.startsWith('audio/') ||
    ['mp3', 'm4a', 'wav', 'ogg', 'webm', 'aac', 'flac'].includes(ext)
  ) {
    const audBadge = ext ? ext.toUpperCase().slice(0, 4) : 'AUDIO';
    return {
      badge: audBadge,
      label: 'Audio',
      iconKind: 'audio',
      stageClass: 'bg-amber-500/10 border-amber-500/20',
      iconClass: 'text-amber-600 dark:text-amber-400',
      badgeClass: 'bg-amber-600 text-white',
    };
  }

  if (['json', 'xml', 'yaml', 'yml', 'html', 'js', 'ts'].includes(ext) || mime === 'application/json') {
    return {
      badge: (ext || 'JSON').toUpperCase().slice(0, 4),
      label: 'Data File',
      iconKind: 'code',
      stageClass: 'bg-sky-500/10 border-sky-500/20',
      iconClass: 'text-sky-600 dark:text-sky-400',
      badgeClass: 'bg-sky-600 text-white',
    };
  }

  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext) || mime.includes('zip')) {
    return {
      badge: (ext || 'ZIP').toUpperCase().slice(0, 4),
      label: 'Archive',
      iconKind: 'archive',
      stageClass: 'bg-orange-500/10 border-orange-500/20',
      iconClass: 'text-orange-600 dark:text-orange-400',
      badgeClass: 'bg-orange-600 text-white',
    };
  }

  if (['txt', 'md', 'log'].includes(ext) || mime.startsWith('text/')) {
    return {
      badge: (ext || 'TXT').toUpperCase().slice(0, 4),
      label: 'Text File',
      iconKind: 'text',
      stageClass: 'bg-slate-500/10 border-slate-500/20',
      iconClass: 'text-slate-600 dark:text-slate-300',
      badgeClass: 'bg-slate-600 text-white',
    };
  }

  return {
    badge: ext ? ext.toUpperCase().slice(0, 4) : 'FILE',
    label: 'Document',
    iconKind: 'file',
    stageClass: 'bg-muted/70 border-border',
    iconClass: 'text-muted-foreground',
    badgeClass: 'bg-foreground/80 text-background',
  };
}
