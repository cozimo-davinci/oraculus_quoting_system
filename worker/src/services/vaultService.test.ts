import { describe, expect, it } from 'vitest';
import { computeNextMonotonicVersion } from './vaultService';

describe('vaultService monotonic versioning', () => {
  it('mints strictly increasing revision numbers across publish and rollback', () => {
    expect(computeNextMonotonicVersion([])).toBe(1);
    expect(computeNextMonotonicVersion([0])).toBe(1);
    expect(computeNextMonotonicVersion([-1, 0])).toBe(1);
    expect(computeNextMonotonicVersion([-1, 0, 1, 2])).toBe(3);
  });
});
