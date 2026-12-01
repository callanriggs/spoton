import type { MeterRow, RegulationRow, SweepingRow } from '@/lib/api';

const WEEKDAY_ORDER = ['Mon', 'Tues', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'Holiday'];
const WEEKDAY_LABEL: Record<string, string> = {
  Mon: 'Mon',
  Tues: 'Tue',
  Wed: 'Wed',
  Thu: 'Thu',
  Fri: 'Fri',
  Sat: 'Sat',
  Sun: 'Sun',
  Holiday: 'Holidays',
};

function formatHour(hour: string): string {
  const h = Number(hour);
  if (Number.isNaN(h)) return hour;
  const period = h >= 12 ? 'PM' : 'AM';
  const display = h % 12 === 0 ? 12 : h % 12;
  return `${display} ${period}`;
}

/** Collapses "one row per weekday" into readable groups: same hours get listed
 * together ("Mon, Wed, Fri 6-8 AM") instead of one bullet per day. */
export function formatSweeping(rows: SweepingRow[]): string[] {
  const byHours = new Map<string, string[]>();
  for (const row of rows) {
    const key = `${row.fromhour}-${row.tohour}`;
    const days = byHours.get(key) ?? [];
    days.push(row.weekday);
    byHours.set(key, days);
  }

  return [...byHours.entries()].map(([key, days]) => {
    const [fromhour, tohour] = key.split('-');
    const sortedDays = days
      .sort((a, b) => WEEKDAY_ORDER.indexOf(a) - WEEKDAY_ORDER.indexOf(b))
      .map((d) => WEEKDAY_LABEL[d] ?? d);
    return `${sortedDays.join(', ')}: ${formatHour(fromhour)} - ${formatHour(tohour)}`;
  });
}

export function formatRegulation(row: RegulationRow): string {
  const parts = [row.regulation];
  if (row.days && row.from_time && row.to_time) {
    parts.push(`${row.days} ${row.from_time}-${row.to_time}`);
  }
  if (row.rpparea1 && row.rpparea1 !== 'N') {
    parts.push(`RPP Area ${row.rpparea1}`);
  }
  return parts.join(' · ');
}

export function formatMeter(meter: MeterRow): string {
  const status = meter.active_meter_flag === 'M' ? 'Active meter' : 'Inactive/unmetered post';
  const rate = meter.rates[0]?.rate;
  const schedule = meter.schedules[0];
  const parts = [status];
  if (rate) parts.push(`$${rate}/hr`);
  if (schedule) parts.push(`${schedule.days_applied} ${schedule.from_time}-${schedule.to_time}`);
  return parts.join(' · ');
}
