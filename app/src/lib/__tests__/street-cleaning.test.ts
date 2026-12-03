import { describe, expect, it } from '@jest/globals';

import type { NearbyResponse, SweepingRow } from '@/lib/api';
import { cleaningStatus, describeSchedule, formatHour, formatShortDate, nextSweeping } from '@/lib/street-cleaning';

// December 2026: Tuesdays are the 1st, 8th, 15th, 22nd and 29th.
const at = (day: number, hour = 7, minute = 0) => new Date(2026, 11, day, hour, minute);

function row(overrides: Partial<SweepingRow>): SweepingRow {
  return {
    cnn: '1',
    corridor: 'Chestnut St',
    limits: 'Van Ness Ave - Franklin St',
    cnnrightleft: 'R',
    blockside: 'North',
    fullname: 'Tuesday',
    weekday: 'Tues',
    fromhour: '9',
    tohour: '11',
    week1: '1',
    week2: '1',
    week3: '1',
    week4: '1',
    week5: '1',
    line: { type: 'LineString', coordinates: [] },
    ...overrides,
  };
}

function response(overrides: Partial<NearbyResponse>): NearbyResponse {
  return {
    corridor: 'Chestnut St',
    cnn: '1',
    line: { type: 'LineString', coordinates: [] },
    side: 'R',
    blockside: 'North',
    other_side: { side: 'L', blockside: 'South' },
    sweeping: [],
    sweeping_coverage: 'listed',
    regulations: [],
    meters: [],
    candidates: ['Chestnut St'],
    ...overrides,
  };
}

const firstAndThirdTuesday = row({ fullname: 'Tue 1st & 3rd', week2: '0', week4: '0', week5: '0' });

describe('nextSweeping', () => {
  it('finds later today when the window has not started', () => {
    const next = nextSweeping([row({})], at(8, 7));
    expect(next).toMatchObject({ daysUntil: 0, inProgress: false });
  });

  it('reports a window in progress', () => {
    expect(nextSweeping([row({})], at(8, 10, 30))).toMatchObject({ daysUntil: 0, inProgress: true });
  });

  it('skips today once the window has closed', () => {
    expect(nextSweeping([row({})], at(8, 11))?.daysUntil).toBe(7);
  });

  it('respects which weeks of the month are swept', () => {
    // From Wed Dec 2: the 2nd Tuesday (Dec 8) isn't swept; the 3rd (Dec 15) is.
    const next = nextSweeping([firstAndThirdTuesday], at(2));
    expect(next?.daysUntil).toBe(13);
    expect(next?.date.getDate()).toBe(15);
  });

  it('counts the 5th occurrence of a weekday', () => {
    const fifthOnly = row({ week1: '0', week2: '0', week3: '0', week4: '0', week5: '1' });
    expect(nextSweeping([fifthOnly], at(23))?.date.getDate()).toBe(29);
  });

  it('picks the earliest window when a day has several', () => {
    const next = nextSweeping([row({ fromhour: '12', tohour: '14' }), row({ fromhour: '6', tohour: '8' })], at(8, 5));
    expect(next?.row.fromhour).toBe('6');
  });

  it('ignores holiday-only rows', () => {
    expect(nextSweeping([row({ weekday: 'Holiday', fullname: 'HOLIDAY' })], at(2))).toBeNull();
  });
});

describe('cleaningStatus', () => {
  const noBlock = { corridor: null, cnn: null, line: null, side: null, other_side: null };

  it('is no-data when nothing was found and there was nothing to go on', () => {
    expect(cleaningStatus(response({ ...noBlock, sweeping_coverage: 'not_found' }), at(2))).toEqual({ kind: 'no-data' });
  });

  it("says when the street is on the schedule but this block isn't", () => {
    expect(cleaningStatus(response({ ...noBlock, sweeping_coverage: 'block_not_listed' }), at(2))).toEqual({
      kind: 'block-not-on-schedule',
    });
  });

  it("says when the street isn't on the schedule at all", () => {
    expect(cleaningStatus(response({ ...noBlock, sweeping_coverage: 'street_not_listed' }), at(2))).toEqual({
      kind: 'street-not-on-schedule',
    });
  });

  it('is not-listed-this-side when the block has no rows for this side', () => {
    expect(cleaningStatus(response({ sweeping: [] }), at(2))).toEqual({
      kind: 'not-listed-this-side',
      side: 'North',
      otherSide: 'South',
    });
  });

  it('is no-upcoming when rows exist but give no date', () => {
    const status = cleaningStatus(response({ sweeping: [row({ weekday: 'Holiday', fullname: 'HOLIDAY' })] }), at(2));
    expect(status).toEqual({ kind: 'no-upcoming', schedule: ['Holidays · 9 AM–11 AM'] });
  });

  it('is scheduled with the date, window and full schedule', () => {
    const status = cleaningStatus(response({ sweeping: [firstAndThirdTuesday] }), at(2));
    expect(status).toMatchObject({
      kind: 'scheduled',
      daysUntil: 13,
      window: '9 AM–11 AM',
      inProgress: false,
      schedule: ['Tue 1st & 3rd · 9 AM–11 AM'],
    });
  });
});

describe('describeSchedule', () => {
  it('groups days sharing a window, in weekday order', () => {
    const rows = [
      row({ weekday: 'Thu', fullname: 'Thursday' }),
      row({ weekday: 'Mon', fullname: 'Monday' }),
      row({ weekday: 'Fri', fullname: 'Friday', fromhour: '0', tohour: '2' }),
    ];
    expect(describeSchedule(rows)).toEqual(['Monday, Thursday · 9 AM–11 AM', 'Friday · 12 AM–2 AM']);
  });
});

describe('formatting', () => {
  it('formats hours', () => {
    expect([0, 9, 12, 13].map(formatHour)).toEqual(['12 AM', '9 AM', '12 PM', '1 PM']);
  });

  it('formats short dates', () => {
    expect(formatShortDate(at(15))).toBe('Tue, Dec 15');
  });
});

describe('holidays', () => {
  // Christmas 2026 is a Friday; Veterans Day 2026 a Wednesday.
  const friday = row({ weekday: 'Fri', fullname: 'Friday' });

  it("skips cleaning on Christmas and New Year's Day", () => {
    const next = nextSweeping([friday], at(24, 12));
    expect(next?.date.getDate()).toBe(8); // Fri Dec 25 and Fri Jan 1 both skipped
    expect(next?.date.getMonth()).toBe(0);
  });

  it('reports the first skipped day', () => {
    const next = nextSweeping([friday], at(24, 12));
    expect(next?.skipped?.name).toBe('Christmas Day');
    expect(next?.skipped?.date.getDate()).toBe(25);
  });

  it('skips daytime cleaning on other holidays, but not nightly routes', () => {
    const wednesday = row({ weekday: 'Wed', fullname: 'Wednesday' });
    const veterans = new Date(2026, 10, 10, 12);
    expect(nextSweeping([wednesday], veterans)?.date.getDate()).toBe(18);
    const nightly = row({ weekday: 'Wed', fullname: 'Wednesday', fromhour: '2', tohour: '6' });
    expect(nextSweeping([nightly], veterans)?.date.getDate()).toBe(11);
  });

  it("uses a side's own Holiday rows on holidays", () => {
    const wednesday = row({ weekday: 'Wed', fullname: 'Wednesday' });
    const holidayRow = row({ weekday: 'Holiday', fullname: 'Holiday', fromhour: '4', tohour: '6' });
    const next = nextSweeping([wednesday, holidayRow], new Date(2026, 10, 10, 12));
    expect(next?.date.getDate()).toBe(11);
    expect(next?.row.fromhour).toBe('4');
  });
});
