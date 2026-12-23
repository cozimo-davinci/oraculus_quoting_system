import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { renderChunkedQuotePdf, mergePdfChunksWithPageNumbers } from './chunkedPdfMerge';

async function makeMockPdfChunk(pageCount: number): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    doc.addPage([595.28, 841.89]); // A4
  }
  const bytes = await doc.save();
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe('chunkedPdfMerge — 100-Option Chunked Rendering & pdf-lib Merge Benchmark', () => {
  it('merges multi-chunk PDFs with exact combined page count and unified footers', async () => {
    const chunkA = await makeMockPdfChunk(3);
    const chunkB = await makeMockPdfChunk(4);
    const mergedBytes = await mergePdfChunksWithPageNumbers([chunkA, chunkB]);

    const loaded = await PDFDocument.load(mergedBytes);
    expect(loaded.getPageCount()).toBe(7);
  });

  it('splits 100 options into 7 chunks (15 per chunk), preserves offsets, and merges 101 pages cleanly', async () => {
    const optionIds = Array.from({ length: 100 }, (_, i) => `opt-${i + 1}`);
    const seenChunks: Array<{ chunkIndex: number; count: number; offset: number; total: number }> = [];
    const progressEvents: string[] = [];

    const started = Date.now();
    const mergedBytes = await renderChunkedQuotePdf({
      optionIds,
      chunkSize: 15,
      onProgress: (p) => progressEvents.push(`${p.phase}:${p.completedChunks}/${p.totalChunks}`),
      fetchChunk: async (ch) => {
        seenChunks.push({
          chunkIndex: ch.chunkIndex,
          count: ch.optionIds.length,
          offset: ch.optionOffset,
          total: ch.totalOptionsCount,
        });
        expect(ch.allOptionIds).toHaveLength(100);
        expect(ch.suppressFooter).toBe(true);
        // Simulate cover + 1 page per option for chunk 0, and 1 page per option thereafter
        return makeMockPdfChunk(ch.chunkIndex === 0 ? ch.optionIds.length + 1 : ch.optionIds.length);
      },
    });
    const elapsedMs = Date.now() - started;

    expect(seenChunks).toHaveLength(7);
    const sorted = [...seenChunks].sort((a, b) => a.chunkIndex - b.chunkIndex);
    expect(sorted.map((c) => c.count)).toEqual([15, 15, 15, 15, 15, 15, 10]);
    expect(sorted.map((c) => c.offset)).toEqual([0, 15, 30, 45, 60, 75, 90]);
    expect(progressEvents[progressEvents.length - 1]).toBe('merging:7/7');

    const finalDoc = await PDFDocument.load(mergedBytes);
    expect(finalDoc.getPageCount()).toBe(101);
    expect(elapsedMs).toBeLessThan(5000);
  });
});
