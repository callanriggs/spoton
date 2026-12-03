import { describe, expect, it } from '@jest/globals';

import { sfHoliday } from '@/lib/holidays';

describe('sfHoliday', () => {
  // Every date on SFMTA's 2026-early 2027 Holiday Enforcement Schedule.
  it.each([
    ['2026-01-01', "New Year's Day", 'full'],
    ['2026-01-19', 'Martin Luther King Jr. Day', 'partial'],
    ['2026-02-16', "Presidents' Day", 'partial'],
    ['2026-05-25', 'Memorial Day', 'partial'],
    ['2026-06-19', 'Juneteenth', 'partial'],
    ['2026-07-03', 'Independence Day', 'partial'], // Jul 4 is a Saturday
    ['2026-09-07', 'Labor Day', 'partial'],
    ['2026-10-12', "Indigenous Peoples' Day", 'partial'],
    ['2026-11-11', 'Veterans Day', 'partial'],
    ['2026-11-26', 'Thanksgiving', 'full'],
    ['2026-11-27', 'Day after Thanksgiving', 'partial'],
    ['2026-12-25', 'Christmas Day', 'full'],
    ['2027-01-01', "New Year's Day", 'full'],
  ])('%s is %s', (iso, name, tier) => {
    const [y, m, d] = iso.split('-').map(Number);
    expect(sfHoliday(new Date(y, m - 1, d, 10))).toEqual({ name, tier });
  });

  it('is null on ordinary days, including the weekend day a holiday moved off', () => {
    expect(sfHoliday(new Date(2026, 11, 2))).toBeNull();
    expect(sfHoliday(new Date(2026, 6, 4))).toBeNull(); // observed on the 3rd
  });

  it('moves Sunday holidays to Monday, and a Saturday New Year to Dec 31', () => {
    expect(sfHoliday(new Date(2027, 6, 5))?.name).toBe('Independence Day'); // Jul 4 2027 is a Sunday
    expect(sfHoliday(new Date(2027, 11, 31))?.name).toBe("New Year's Day"); // Jan 1 2028 is a Saturday
  });
});
