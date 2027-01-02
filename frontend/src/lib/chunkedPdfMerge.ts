import { PDF_CHUNK_SIZE, PDF_VALIDITY_TEXT } from '@sliding-doors/shared';

export interface ChunkMergeProgress {
  completedChunks: number;
  totalChunks: number;
  phase: 'rendering' | 'merging';
}

export interface ChunkedPdfFetchParams {
  optionIds: string[];
  chunkSize?: number;
  signal?: AbortSignal;
  fetchChunk: (chunk: {
    optionIds: string[];
    allOptionIds: string[];
    chunkIndex: number;
    totalChunks: number;
    optionOffset: number;
    totalOptionsCount: number;
    suppressFooter: boolean;
  }) => Promise<ArrayBuffer>;
  onProgress?: (progress: ChunkMergeProgress) => void;
}

/**
 * Merges an ordered array of raw PDF buffers using pdf-lib (dynamically imported so zero bytes
 * enter the main SPA bundle) and stamps unified "Page X of Y" footers with the #2c4a52 brand accent.
 */
export async function mergePdfChunksWithPageNumbers(
  chunkBuffers: ArrayBuffer[]
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const merged = await PDFDocument.create();

  for (const buf of chunkBuffers) {
    const part = await PDFDocument.load(buf);
    const indices = part.getPageIndices();
    const copied = await merged.copyPages(part, indices);
    for (const page of copied) {
      merged.addPage(page);
    }
  }

  const font = await merged.embedFont(StandardFonts.Helvetica);
  const pages = merged.getPages();
  const totalPages = pages.length;
  const accentColor = rgb(44 / 255, 74 / 255, 82 / 255); // #2c4a52
  const textColor = rgb(136 / 255, 136 / 255, 136 / 255); // #888
  const validityColor = rgb(100 / 255, 116 / 255, 139 / 255); // #64748b

  for (let i = 0; i < totalPages; i++) {
    const page = pages[i];
    const { width } = page.getSize();
    const label = `Page ${i + 1} of ${totalPages}`;
    const fontSize = 9;
    const textWidth = font.widthOfTextAtSize(label, fontSize);
    const rightMargin = 28;
    const x = Math.max(20, width - rightMargin - textWidth);
    const y = 16;

    // Centered quote validity notice (non-colliding with right-aligned page numbers)
    const validityFontSize = 8.5;
    const validityWidth = font.widthOfTextAtSize(PDF_VALIDITY_TEXT, validityFontSize);
    const maxCenterRight = x - 20;
    const centeredX = (width - validityWidth) / 2;
    const safeValidityX =
      centeredX + validityWidth <= maxCenterRight
        ? Math.max(20, centeredX)
        : Math.max(20, maxCenterRight - validityWidth);
    page.drawText(PDF_VALIDITY_TEXT, {
      x: safeValidityX,
      y,
      size: validityFontSize,
      font,
      color: validityColor,
    });

    // Matching top rule above footer text
    page.drawRectangle({
      x: x - 8,
      y: y + 12,
      width: textWidth + 16,
      height: 2.2,
      color: accentColor,
    });
    page.drawText(label, {
      x,
      y,
      size: fontSize,
      font,
      color: textColor,
    });
  }

  return merged.save();
}

/**
 * Splits a large quote's optionIds into cached Browser Run chunks (default 15 options/chunk),
 * fetches chunks with bounded concurrency (2), and merges them client-side via pdf-lib.
 */
export async function renderChunkedQuotePdf({
  optionIds,
  chunkSize = PDF_CHUNK_SIZE,
  signal,
  fetchChunk,
  onProgress,
}: ChunkedPdfFetchParams): Promise<Uint8Array> {
  const safeChunkSize = Math.max(1, Math.min(25, chunkSize));
  const chunks: Array<{ ids: string[]; offset: number }> = [];
  for (let i = 0; i < optionIds.length; i += safeChunkSize) {
    chunks.push({ ids: optionIds.slice(i, i + safeChunkSize), offset: i });
  }

  const totalChunks = chunks.length;
  const results = new Array<ArrayBuffer>(totalChunks);
  let completed = 0;
  let cursor = 0;
  const concurrency = Math.min(2, totalChunks);

  const worker = async () => {
    while (cursor < totalChunks) {
      if (signal?.aborted) {
        const err = new Error('Canceled');
        err.name = 'CanceledError';
        throw err;
      }
      const idx = cursor++;
      const ch = chunks[idx];
      results[idx] = await fetchChunk({
        optionIds: ch.ids,
        allOptionIds: optionIds,
        chunkIndex: idx,
        totalChunks,
        optionOffset: ch.offset,
        totalOptionsCount: optionIds.length,
        suppressFooter: true,
      });
      completed += 1;
      onProgress?.({ completedChunks: completed, totalChunks, phase: 'rendering' });
    }
  };

  onProgress?.({ completedChunks: 0, totalChunks, phase: 'rendering' });
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  if (signal?.aborted) {
    const err = new Error('Canceled');
    err.name = 'CanceledError';
    throw err;
  }

  onProgress?.({ completedChunks: totalChunks, totalChunks, phase: 'merging' });
  return mergePdfChunksWithPageNumbers(results);
}
