import { describe, expect, it } from '@jest/globals';

import type { RegulationRow } from '@/lib/api';
import { getPermitBadge } from '@/lib/permit-badge';

const shape = { type: 'MultiLineString' as const, coordinates: [] };

function reg(overrides: Partial<RegulationRow>): RegulationRow {
  return { objectid: '1', regulation: 'Time limited', shape, ...overrides };
}

describe('getPermitBadge', () => {
  it('is no-data when nothing is on record', () => {
    expect(getPermitBadge([])).toEqual({ kind: 'no-data' });
  });

  it("treats 'N' as RPP Area N, not as 'no'", () => {
    const badge = getPermitBadge([reg({ rpparea1: 'N', hrlimit: '2', days: 'M-F', from_time: '9am', to_time: '6pm' })]);
    expect(badge).toEqual({
      kind: 'permit',
      area: 'N',
      alsoAccepted: [],
      timeLimit: { label: '2 HR', when: 'M-F 9am-6pm' },
    });
  });

  it('keeps the primary area separate from also-accepted ones', () => {
    // Chestnut St by Van Ness: rpparea1 A, rpparea2 M -- the sign is Area A.
    expect(getPermitBadge([reg({ rpparea1: 'A', rpparea2: 'M' })])).toMatchObject({
      kind: 'permit',
      area: 'A',
      alsoAccepted: ['M'],
    });
    const badge = getPermitBadge([reg({ rpparea1: 'C', rpparea2: 'K', rpparea3: '0' })]);
    expect(badge).toMatchObject({ kind: 'permit', area: 'C', alsoAccepted: ['K'] });
  });

  it('shows a plain time limit when there is no permit area', () => {
    expect(getPermitBadge([reg({ hrlimit: '0.5' })])).toEqual({
      kind: 'time-limit',
      timeLimit: { label: '30 MIN', when: null },
    });
  });

  it("never shows a '0 HR' limit from non-time-limit rows", () => {
    expect(getPermitBadge([reg({ regulation: 'No oversized vehicles', hrlimit: '0' })])).toEqual({ kind: 'none' });
    expect(getPermitBadge([reg({ regulation: 'Government permit', hrlimit: '0' })])).toEqual({ kind: 'none' });
  });

  it('matches the regulation type case-insensitively', () => {
    expect(getPermitBadge([reg({ regulation: 'Time LImited', hrlimit: '4' })])).toMatchObject({ kind: 'time-limit' });
  });
});
