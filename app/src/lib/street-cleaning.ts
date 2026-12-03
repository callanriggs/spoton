import type { NearbyResponse, SweepingRow } from '@/lib/api';
import { sfHoliday } from '@/lib/holidays';

/** What the Street Cleaning card should say. `scheduled`, `not-listed-this-side` and
 * `block-not-on-schedule` are answers from the data (the latter two: no cleaning);
 * `no-upcoming`, `street-not-on-schedule` and `no-data` mean we can't tell. */
export type CleaningStatus =
  | {
      kind: 'scheduled';
      /** 0 = today */
      daysUntil: number;
      date: Date;
      /** "9 AM–11 AM" for the next cleaning. */
      window: string;
      /** Cleaning is happening right now. */
      inProgress: boolean;
      schedule: string[];
      /** A regular cleaning day before `date` that's skipped for a holiday. */
      skipped?: SkippedHoliday;
    }
  /** We have rows for this side, but no upcoming date could be worked out from them
   * (e.g. holiday-only rows). */
  | { kind: 'no-upcoming'; schedule: string[] }
  /** We know the block, but the city lists no cleaning for this side of it (the other
   * side has some -- that's how the block was matched). Usually means this side isn't
   * swept, but it's also what a wrong side guess looks like. */
  | { kind: 'not-listed-this-side'; side: string | null; otherSide: string | null }
  /** The street is on the city's schedule, but this block isn't -- almost always
   * because it isn't swept (confirmed on site for Chestnut, Van Ness-Polk). */
  | { kind: 'block-not-on-schedule' }
  /** The street isn't on the city's schedule anywhere. */
  | { kind: 'street-not-on-schedule' }
  /** No block found and nothing to go on: we simply don't know. */
  | { kind: 'no-data' };

const WEEKDAY_TO_DOW: Record<string, number> = { Sun: 0, Mon: 1, Tues: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const WEEKDAY_ORDER = ['Mon', 'Tues', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'Holiday'];

export function formatHour(hour: string | number): string {
  const h = Number(hour);
  if (!Number.isFinite(h)) return String(hour);
  const period = h % 24 >= 12 ? 'PM' : 'AM';
  const display = h % 12 === 0 ? 12 : h % 12;
  return `${display} ${period}`;
}

function formatWindow(row: SweepingRow): string {
  return `${formatHour(row.fromhour)}–${formatHour(row.tohour)}`;
}

/** DataSF's own description of which days: "Tue 1st & 3rd", "Wednesday", "HOLIDAY". */
function dayLabel(row: SweepingRow): string {
  if (row.weekday === 'Holiday') return 'Holidays';
  return row.fullname?.trim() || row.weekday;
}

/** The full schedule for one side of a block, one line per time window:
 * "Tue 1st & 3rd, Thu 1st & 3rd · 9 AM–11 AM". */
export function describeSchedule(rows: SweepingRow[]): string[] {
  const byWindow = new Map<string, SweepingRow[]>();
  for (const row of rows) {
    const key = formatWindow(row);
    byWindow.set(key, [...(byWindow.get(key) ?? []), row]);
  }
  return [...byWindow.entries()].map(([window, windowRows]) => {
    const days = [...new Set(
      [...windowRows]
        .sort((a, b) => WEEKDAY_ORDER.indexOf(a.weekday) - WEEKDAY_ORDER.indexOf(b.weekday))
        .map(dayLabel),
    )];
    return `${days.join(', ')} · ${window}`;
  });
}

function weekFlagForOccurrence(row: SweepingRow, occurrence: number): boolean {
  const flags = [row.week1, row.week2, row.week3, row.week4, row.week5];
  return flags[occurrence - 1] === '1';
}

export interface SkippedHoliday {
  date: Date;
  name: string;
}

/** Street cleaning that starts before 6 AM is SFMTA's "nightly" sweeping, which keeps
 * running on most holidays; daytime sweeping (6 AM-2 PM) stops on all of them. */
const NIGHTLY_BEFORE_HOUR = 6;

export interface NextSweeping {
  daysUntil: number; // 0 = today
  date: Date;
  row: SweepingRow;
  inProgress: boolean;
  skipped?: SkippedHoliday;
}

/** Finds the soonest upcoming sweeping window for a block side, respecting each row's
 * weekday and "which occurrence(s) of the month" flags (some blocks are only swept on,
 * say, the 1st and 3rd Tuesday), and SF's parking holidays (lib/holidays.ts):
 *  - New Year's Day, Thanksgiving, Christmas: no cleaning at all;
 *  - other holidays: no daytime cleaning; nightly routes run, on the side's "Holiday"
 *    rows if it has any (Mission, Market, Van Ness, ...), else its usual pre-6 AM rows.
 * A regular cleaning day lost to a holiday is reported as `skipped`. */
export function nextSweeping(rows: SweepingRow[], now: Date = new Date()): NextSweeping | null {
  const relevant = rows.filter((r) => r.weekday in WEEKDAY_TO_DOW);
  const holidayRows = rows.filter((r) => r.weekday === 'Holiday');
  if (relevant.length === 0 && holidayRows.length === 0) return null;
  let skipped: SkippedHoliday | undefined;

  const nowHours = now.getHours() + now.getMinutes() / 60;
  for (let offset = 0; offset <= 35; offset++) {
    const candidate = new Date(now);
    candidate.setDate(candidate.getDate() + offset);
    const dow = candidate.getDay();
    const occurrence = Math.ceil(candidate.getDate() / 7); // 1-5

    let matches = relevant.filter((r) => WEEKDAY_TO_DOW[r.weekday] === dow && weekFlagForOccurrence(r, occurrence));
    const holiday = sfHoliday(candidate);
    if (holiday) {
      const usual = matches;
      matches =
        holiday.tier === 'full'
          ? []
          : holidayRows.length > 0
            ? holidayRows
            : usual.filter((r) => Number(r.fromhour) < NIGHTLY_BEFORE_HOUR);
      if (usual.length > 0 && matches.length === 0 && !skipped) {
        skipped = { date: candidate, name: holiday.name };
      }
    }
    // Today only counts for windows that haven't closed yet.
    if (offset === 0) matches = matches.filter((r) => nowHours < Number(r.tohour));
    if (matches.length === 0) continue;

    const row = [...matches].sort((a, b) => Number(a.fromhour) - Number(b.fromhour))[0];
    const inProgress = offset === 0 && nowHours >= Number(row.fromhour);
    return { daysUntil: offset, date: candidate, row, inProgress, ...(skipped && { skipped }) };
  }
  return null;
}

export function cleaningStatus(data: NearbyResponse, now: Date = new Date()): CleaningStatus {
  if (!data.corridor) {
    if (data.sweeping_coverage === 'block_not_listed') return { kind: 'block-not-on-schedule' };
    if (data.sweeping_coverage === 'street_not_listed') return { kind: 'street-not-on-schedule' };
    return { kind: 'no-data' };
  }
  if (data.sweeping.length === 0) {
    return { kind: 'not-listed-this-side', side: data.blockside, otherSide: data.other_side?.blockside ?? null };
  }

  const schedule = describeSchedule(data.sweeping);
  const next = nextSweeping(data.sweeping, now);
  if (!next) return { kind: 'no-upcoming', schedule };
  return {
    kind: 'scheduled',
    daysUntil: next.daysUntil,
    date: next.date,
    window: formatWindow(next.row),
    inProgress: next.inProgress,
    schedule,
    ...(next.skipped && { skipped: next.skipped }),
  };
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Tue, Dec 15" */
export function formatShortDate(date: Date): string {
  return `${DAY_NAMES[date.getDay()]}, ${MONTH_NAMES[date.getMonth()]} ${date.getDate()}`;
}
