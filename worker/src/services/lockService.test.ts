import { describe, it, expect } from 'vitest';
import {
  QuoteLeaveSchema,
  QuoteLockActionSchema,
  QuotePresenceHeartbeatSchema,
  SaveQuotePayloadSchema,
  UpdateQuoteMetaSchema,
} from '@sliding-doors/shared';
import { QuoteLockedError } from './lockService';

describe('Stage 6 lock contracts & QuoteLockedError', () => {
  it('constructs HTTP 423 QuoteLockedError with holder metadata', () => {
    const err = new QuoteLockedError({
      message: 'Locked by Jane',
      holderType: 'human',
      holderName: 'Jane Doe',
      lockEpoch: 42,
      isSameUserOtherTab: false,
    });
    expect(err.status).toBe(423);
    expect(err.code).toBe('LOCKED');
    expect(err.holderType).toBe('human');
    expect(err.holderName).toBe('Jane Doe');
    expect(err.lockEpoch).toBe(42);
    expect(err.isSameUserOtherTab).toBe(false);
  });

  it('validates presence heartbeat, lock actions, and leave payloads', () => {
    const hb = QuotePresenceHeartbeatSchema.parse({ sessionId: 'tab-session-1234' });
    expect(hb.wantsLock).toBe(true);

    const act = QuoteLockActionSchema.parse({
      sessionId: 'tab-session-1234',
      action: 'request_takeover',
    });
    expect(act.action).toBe('request_takeover');

    expect(() =>
      QuoteLockActionSchema.parse({ sessionId: 'tab-session-1234', action: 'invalid_action' })
    ).toThrow();

    const leave = QuoteLeaveSchema.parse({ sessionId: 'tab-session-1234' });
    expect(leave.sessionId).toBe('tab-session-1234');
  });

  it('accepts optional sessionId and monotonic lockEpoch on quote update schemas', () => {
    const putParsed = SaveQuotePayloadSchema.parse({
      quoteName: 'Test',
      sessionId: 'tab-session-1234',
      lockEpoch: 7,
    });
    expect(putParsed.sessionId).toBe('tab-session-1234');
    expect(putParsed.lockEpoch).toBe(7);

    const patchParsed = UpdateQuoteMetaSchema.parse({
      quote_name: 'Renamed',
      sessionId: 'tab-session-1234',
      lockEpoch: 8,
    });
    expect(patchParsed.lockEpoch).toBe(8);
  });
});
