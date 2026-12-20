import { describe, expect, it } from 'vitest';
import { withCamelUpdatedAt, isQuoteTimestampConflict } from './quoteService';

describe('quoteService optimistic concurrency contract', () => {
  it('attaches camelCase updatedAt alongside raw snake_case updated_at', () => {
    const rawRow = {
      id: 'q-1',
      quote_name: 'Dalibor Residence',
      updated_at: '2026-12-17T12:00:00.123456+00:00',
    };
    const wrapped = withCamelUpdatedAt(rawRow);
    expect(wrapped.updated_at).toBe('2026-12-17T12:00:00.123456+00:00');
    expect(wrapped.updatedAt).toBe('2026-12-17T12:00:00.123456+00:00');
  });

  it('prevents false 409 across consecutive GET -> PUT #1 -> PUT #2 saves', () => {
    // Initial GET hydrates T1
    const t1 = '2026-12-17T12:00:00.100000+00:00';
    expect(isQuoteTimestampConflict(t1, t1)).toBe(false);

    // PUT #1 writes T2 and returns wrapped row with updatedAt
    const put1DbRow = { id: 'q-1', updated_at: '2026-12-17T12:00:05.250000+00:00' };
    const put1Response = withCamelUpdatedAt(put1DbRow);
    const clientTokenAfterPut1 = put1Response.updatedAt ?? t1;

    // PUT #2 using returned updatedAt succeeds (no false 409)
    expect(isQuoteTimestampConflict(put1DbRow.updated_at, clientTokenAfterPut1)).toBe(false);

    // Reusing stale T1 (e.g. another tab) still correctly flags a 409 conflict
    expect(isQuoteTimestampConflict(put1DbRow.updated_at, t1)).toBe(true);
  });

  it('treats equivalent UTC formats (+00:00 vs Z) as matching and allows force-save (omitted expectedUpdatedAt)', () => {
    expect(isQuoteTimestampConflict('2026-12-17T12:00:05.250+00:00', '2026-12-17T12:00:05.250Z')).toBe(false);
    expect(isQuoteTimestampConflict('2026-12-17T12:00:05.250+00:00', undefined)).toBe(false);
    expect(isQuoteTimestampConflict('2026-12-17T12:00:05.250+00:00', null)).toBe(false);
  });

  it('throws 400 when expectedUpdatedAt is malformed instead of silently bypassing optimistic locking', () => {
    let caught: (Error & { status?: number }) | null = null;
    try {
      isQuoteTimestampConflict('2026-12-17T12:00:05.250+00:00', 'not-a-timestamp');
    } catch (err) {
      caught = err as Error & { status?: number };
    }
    expect(caught).not.toBeNull();
    expect(caught?.status).toBe(400);
  });

  it('forwards numeric version in withCamelUpdatedAt', () => {
    const wrapped = withCamelUpdatedAt({
      id: 'q-1',
      updated_at: '2026-12-17T12:00:00Z',
      version: '4',
    });
    expect(wrapped.version).toBe(4);
  });
});
