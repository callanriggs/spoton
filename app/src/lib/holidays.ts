/** San Francisco's parking-enforcement holidays, per SFMTA's Holiday Enforcement
 * Schedule (https://www.sfmta.com/getting-around/drive-park/holiday-enforcement-schedule),
 * computed from their rules so the calendar doesn't run out.
 *
 * SFMTA treats them in two groups:
 *  - full (New Year's Day, Thanksgiving, Christmas): meters, nightly street sweeping
 *    and white zones aren't enforced either;
 *  - partial (the rest): meters, nightly sweeping and white zones ARE enforced.
 * On every one of them, daytime street sweeping (6 AM-2 PM), residential permit and
 * general time limits, unmetered yellow zones and commuter shuttle tow-away zones are
 * not enforced. Safety rules (red, blue, no parking, no stopping) always are. */
export type HolidayTier = 'full' | 'partial';

export interface Holiday {
  name: string;
  tier: HolidayTier;
}

/** Fixed-date holidays move off weekends: Saturday -> the Friday before, Sunday -> the
 * Monday after (Independence Day 2026, a Saturday, is observed Fri Jul 3). */
function observed(year: number, month: number, day: number): Date {
  const date = new Date(year, month, day);
  if (date.getDay() === 6) date.setDate(day - 1);
  if (date.getDay() === 0) date.setDate(day + 1);
  return date;
}

/** The nth (1-based) given weekday of a month; n = -1 for the last. */
function nthWeekday(year: number, month: number, weekday: number, n: number): Date {
  if (n > 0) {
    const first = new Date(year, month, 1);
    return new Date(year, month, 1 + ((weekday - first.getDay() + 7) % 7) + (n - 1) * 7);
  }
  const last = new Date(year, month + 1, 0);
  return new Date(year, month, last.getDate() - ((last.getDay() - weekday + 7) % 7));
}

const MON = 1;
const THU = 4;

function holidaysOf(year: number): [Date, Holiday][] {
  const thanksgiving = nthWeekday(year, 10, THU, 4);
  const dayAfter = new Date(year, 10, thanksgiving.getDate() + 1);
  return [
    [observed(year, 0, 1), { name: "New Year's Day", tier: 'full' }],
    [nthWeekday(year, 0, MON, 3), { name: 'Martin Luther King Jr. Day', tier: 'partial' }],
    [nthWeekday(year, 1, MON, 3), { name: "Presidents' Day", tier: 'partial' }],
    [nthWeekday(year, 4, MON, -1), { name: 'Memorial Day', tier: 'partial' }],
    [observed(year, 5, 19), { name: 'Juneteenth', tier: 'partial' }],
    [observed(year, 6, 4), { name: 'Independence Day', tier: 'partial' }],
    [nthWeekday(year, 8, MON, 1), { name: 'Labor Day', tier: 'partial' }],
    [nthWeekday(year, 9, MON, 2), { name: "Indigenous Peoples' Day", tier: 'partial' }],
    [observed(year, 10, 11), { name: 'Veterans Day', tier: 'partial' }],
    [thanksgiving, { name: 'Thanksgiving', tier: 'full' }],
    [dayAfter, { name: 'Day after Thanksgiving', tier: 'partial' }],
    [observed(year, 11, 25), { name: 'Christmas Day', tier: 'full' }],
  ];
}

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** The SF parking holiday on `date`'s calendar day, if any. (New Year's Day falling on
 * a Saturday is observed on Dec 31 of the year before, hence the next year's check.) */
export function sfHoliday(date: Date): Holiday | null {
  for (const year of [date.getFullYear(), date.getFullYear() + 1]) {
    const hit = holidaysOf(year).find(([day]) => sameDay(day, date));
    if (hit) return hit[1];
  }
  return null;
}
