import { SpotOnColors } from '@/constants/colors';
import type { SweepingRow } from '@/lib/api';

const WEEKDAY_TO_DOW: Record<string, number> = { Sun: 0, Mon: 1, Tues: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function nthOccurrenceInMonth(date: Date): number {
  return Math.ceil(date.getDate() / 7); // 1-5
}

function weekFlagForOccurrence(row: SweepingRow, occurrence: number): boolean {
  const flags = [row.week1, row.week2, row.week3, row.week4, row.week5];
  return flags[occurrence - 1] === '1';
}

export interface SweepingUrgency {
  daysUntil: number; // 0 = today
  date: Date;
}

/** Finds the soonest upcoming sweeping date for a block side, respecting each row's
 * weekday and "which occurrence(s) of the month" flags (some blocks are only swept on,
 * say, the 1st and 3rd Tuesday). Holiday rows are excluded from this date math -- doing
 * it properly needs an actual SF holiday calendar, which is out of scope for now. */
export function nextSweeping(rows: SweepingRow[], now: Date = new Date()): SweepingUrgency | null {
  const relevant = rows.filter((r) => r.weekday in WEEKDAY_TO_DOW);
  if (relevant.length === 0) return null;

  for (let offset = 0; offset <= 35; offset++) {
    const candidate = new Date(now);
    candidate.setDate(candidate.getDate() + offset);
    const dow = candidate.getDay();
    const occurrence = nthOccurrenceInMonth(candidate);

    const matches = relevant.filter(
      (r) => WEEKDAY_TO_DOW[r.weekday] === dow && weekFlagForOccurrence(r, occurrence),
    );
    if (matches.length === 0) continue;

    if (offset === 0) {
      // Today only counts if at least one matching window hasn't already closed.
      const stillUpcoming = matches.some((r) => now.getHours() < Number(r.tohour));
      if (!stillUpcoming) continue;
    }

    return { daysUntil: offset, date: candidate };
  }
  return null;
}

export interface UrgencyStyle {
  color: string;
  emoji: string;
  label: string;
}

export function sweepingUrgencyStyle(urgency: SweepingUrgency | null): UrgencyStyle {
  if (!urgency) {
    return { color: SpotOnColors.green, emoji: '✅', label: 'No street cleaning scheduled' };
  }
  if (urgency.daysUntil === 0) {
    return { color: SpotOnColors.red, emoji: '\u{1F6A8}', label: 'Street cleaning today' };
  }
  if (urgency.daysUntil === 1) {
    return { color: SpotOnColors.orange, emoji: '⚠️', label: 'Street cleaning tomorrow' };
  }
  if (urgency.daysUntil <= 3) {
    return { color: SpotOnColors.yellow, emoji: '⏳', label: `Street cleaning in ${urgency.daysUntil} days` };
  }
  return { color: SpotOnColors.green, emoji: '✅', label: `Street cleaning in ${urgency.daysUntil} days` };
}
