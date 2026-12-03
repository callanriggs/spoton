import type { Curb, CurbKind, CurbRule, CurbZone } from '@/lib/api';
import { sfHoliday } from '@/lib/holidays';

/** Zones are often shorter than GPS error (driveways are 3-5m, phone GPS is good to
 * 5-10m outdoors). Within this far of a zone's edge, the app won't claim to know
 * which side of the edge the car is on. */
export const EDGE_MARGIN_M = 5;
/** Beyond this far from the curb line, the fix is too rough (indoors, or across the
 * street) for a zone-level answer at all. */
export const MAX_CURB_DISTANCE_M = 20;

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_LABELS: Record<string, string> = {
  sun: 'Sun', mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat',
};

/** Colour of each kind on the curb strip: the city's curb paint where there is one. */
export const CURB_KIND_COLORS: Record<CurbKind, string> = {
  parking: '#BFE3CC',
  driveway: '#9AA5B1',
  crosswalk: '#C7CED6',
  no_parking: '#D64545',
  bus: '#B23A3A',
  disabled: '#2F6FD6',
  loading: '#E8C547',
  passenger: '#FFFFFF',
  shuttle: '#8E6CC8',
  taxi: '#5B7694',
  carshare: '#5B7694',
  bikeshare: '#5B7694',
  motorcycle: '#5B7694',
  reserved: '#5B7694',
  unknown: '#E6EAF0',
};

/** Short names, for the strip's legend and the "near a ..." note. */
export const CURB_KIND_LABELS: Record<CurbKind, string> = {
  parking: 'Parking',
  driveway: 'Driveway',
  crosswalk: 'Crosswalk',
  no_parking: 'No parking',
  bus: 'Bus zone',
  disabled: 'Disabled',
  loading: 'Loading zone',
  passenger: 'Passenger loading',
  shuttle: 'Shuttle zone',
  taxi: 'Taxi zone',
  carshare: 'Car share',
  bikeshare: 'Bike share',
  motorcycle: 'Motorcycles',
  reserved: 'Reserved',
  unknown: 'No data',
};

// --- Time -------------------------------------------------------------------------

function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** End of a span in minutes; "23:59" means the end of the day. */
function endMinutes(rule: CurbRule): number {
  return rule.end === '23:59' ? 24 * 60 : minutes(rule.end);
}

function onDay(rule: CurbRule, dayIndex: number): boolean {
  return rule.days.length === 0 || rule.days.includes(DAYS[dayIndex]);
}

/** SFMTA doesn't enforce some curb rules on holidays (lib/holidays.ts): commuter
 * shuttle tow-away zones and unmetered yellow (loading) zones on all of them, white
 * (passenger) zones on the three big ones. Red, blue and no-parking zones always. */
export function offForHoliday(rule: CurbRule, at: Date): boolean {
  const holiday = sfHoliday(at);
  if (!holiday) return false;
  const users = rule.users;
  if (users.includes('commuter shuttle')) return true;
  // Yellow zones: unmetered ones are off on every holiday; metered ones follow the
  // meters, which are off only on the big three.
  if (rule.activity === 'loading' && users.some((u) => u === 'commercial' || u === 'six wheeled truck')) {
    return !rule.paid || holiday.tier === 'full';
  }
  return holiday.tier === 'full' && users.includes('passenger');
}

/** A dated rule (a temporary closure) only counts within its dates. */
function inDates(rule: CurbRule, at: Date): boolean {
  const t = at.getTime();
  return (rule.from_ms == null || t >= rule.from_ms) && (rule.to_ms == null || t < rule.to_ms);
}

function startOfDay(date: Date, plusDays = 0): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + plusDays);
  return d;
}

function atMinutes(day: Date, mins: number): Date {
  const d = new Date(day);
  d.setMinutes(mins);
  return d;
}

/** When the rule's current stretch ends, if it's in force at `now`; else null. Spans
 * past midnight ("22:00"-"06:00") belong to the day they start. */
export function activeUntil(rule: CurbRule, now: Date): Date | null {
  if (!inDates(rule, now) || offForHoliday(rule, now)) return null;
  const start = minutes(rule.start);
  const end = endMinutes(rule);
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const today = startOfDay(now);
  if (start < end) {
    return onDay(rule, now.getDay()) && nowMins >= start && nowMins < end ? atMinutes(today, end) : null;
  }
  if (onDay(rule, now.getDay()) && nowMins >= start) return atMinutes(startOfDay(now, 1), end);
  const yesterday = (now.getDay() + 6) % 7;
  if (onDay(rule, yesterday) && nowMins < end) return atMinutes(today, end);
  return null;
}

/** The next time (after `now`, within a week) any of `rules` comes into force. */
export function nextStart(rules: CurbRule[], now: Date): Date | null {
  let best: Date | null = null;
  for (let plus = 0; plus <= 7; plus++) {
    const day = startOfDay(now, plus);
    for (const rule of rules) {
      if (!onDay(rule, day.getDay())) continue;
      const at = atMinutes(day, minutes(rule.start));
      if (at > now && inDates(rule, at) && !offForHoliday(rule, at) && (!best || at < best)) best = at;
    }
    if (best) return best;
  }
  return best;
}

export function formatTime(date: Date): string {
  const h = date.getHours();
  const m = date.getMinutes();
  if (h === 0 && m === 0) return 'midnight';
  const display = h % 12 === 0 ? 12 : h % 12;
  const period = h >= 12 ? 'PM' : 'AM';
  return m ? `${display}:${String(m).padStart(2, '0')} ${period}` : `${display} ${period}`;
}

/** "4:30 PM", "7 AM tomorrow", "7 AM Mon". */
export function formatWhen(date: Date, now: Date): string {
  const days = Math.round((startOfDay(date).getTime() - startOfDay(now).getTime()) / 86400000);
  if (days === 0) return formatTime(date);
  if (days === 1) return `${formatTime(date)} tomorrow`;
  return `${formatTime(date)} ${DAY_LABELS[DAYS[date.getDay()]]}`;
}

function formatStay(hours: number): string {
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  return `${Number(hours.toFixed(1))} hr`;
}

// --- Where on the curb ------------------------------------------------------------

/** The zone the user is in, and the nearest zone of a different kind within the GPS
 * margin (which makes "you're in X" unreliable). */
export function locateOnCurb(curb: Curb): { zone: CurbZone | null; nearby: CurbZone | null; nearbyM: number } {
  // Some blocks carry a whole-block summary zone (no rules) on top of the real ones,
  // as on Valencia St: the shortest zone under the car is the one that applies.
  const under = curb.zones.filter((z) => curb.at_m >= z.start_m && curb.at_m <= z.end_m);
  const zone = under.reduce<CurbZone | null>((best, z) => (!best || z.end_m - z.start_m < best.end_m - best.start_m ? z : best), null);
  const encloses = (z: CurbZone) => zone !== null && z.start_m <= zone.start_m && z.end_m >= zone.end_m;
  let nearby: CurbZone | null = null;
  let nearbyM = Infinity;
  for (const z of curb.zones) {
    if (z === zone || (zone && z.kind === zone.kind) || encloses(z)) continue;
    const d = curb.at_m < z.start_m ? z.start_m - curb.at_m : curb.at_m > z.end_m ? curb.at_m - z.end_m : 0;
    if (d < nearbyM) {
      nearby = z;
      nearbyM = d;
    }
  }
  return nearbyM <= EDGE_MARGIN_M ? { zone, nearby, nearbyM } : { zone, nearby: null, nearbyM: Infinity };
}

// --- The verdict ------------------------------------------------------------------

export type CurbTone = 'red' | 'yellow' | 'blue' | 'green' | 'gray';

export interface CurbView {
  tone: CurbTone;
  headline: string;
  details: string[];
  /** A rule here forbids parking right now: the permit and cleaning cards below are
   * moot, so the screen dims them. */
  blocking: boolean;
}

const ALWAYS_NO_PARKING: Partial<Record<CurbKind, string>> = {
  driveway: '🚫 Driveway — no parking',
  crosswalk: '🚫 Crosswalk — no parking',
  no_parking: '🚫 No parking here',
  bus: '🚌 Bus zone — no parking',
  bikeshare: '🚲 Bike share station — no parking',
};

/** Zones only some vehicles may use while their rules are in force. */
const RESERVED: Partial<Record<CurbKind, { icon: string; label: string; tone: CurbTone }>> = {
  loading: { icon: '🟡', label: 'Commercial loading only', tone: 'yellow' },
  passenger: { icon: '⚪', label: 'Passenger loading only', tone: 'yellow' },
  shuttle: { icon: '🚐', label: 'Shuttle zone — no parking', tone: 'red' },
  taxi: { icon: '🚕', label: 'Taxis only', tone: 'red' },
  carshare: { icon: '🚗', label: 'Car share only', tone: 'red' },
  motorcycle: { icon: '🏍️', label: 'Motorcycles only', tone: 'red' },
  reserved: { icon: '🚫', label: 'Reserved — authorized vehicles only', tone: 'red' },
  disabled: { icon: '♿', label: 'Disabled placard only', tone: 'blue' },
};

function isCleaning(rule: CurbRule): boolean {
  return rule.purposes.includes('street cleaning');
}

/** Rules that keep an ordinary car out: no parking (street cleaning is its own card),
 * loading, and parking reserved for a class of user other than permit holders. */
function restricts(rule: CurbRule): boolean {
  if (isCleaning(rule)) return false;
  if (rule.activity === 'no parking' || rule.activity === 'loading') return true;
  return rule.activity === 'parking' && rule.users.length > 0 && !rule.users.every((u) => u.startsWith('residential permit'));
}

/** The "This curb" card, or null when there's nothing to say beyond the permit card:
 * ordinary parking, no curb data, or GPS too rough to place the car on the curb. */
export function curbView(curb: Curb | null | undefined, now: Date): CurbView | null {
  if (!curb || curb.distance_m > MAX_CURB_DISTANCE_M) return null;
  const { zone, nearby, nearbyM } = locateOnCurb(curb);

  // Within GPS error of a zone edge: name what's there instead of guessing.
  if (nearby && nearby.kind !== 'parking' && nearby.kind !== 'unknown') {
    const label = CURB_KIND_LABELS[nearby.kind];
    return {
      tone: 'yellow',
      headline: nearbyM < 1 ? `⚠️ At the edge of a ${label.toLowerCase()}` : `⚠️ ${label} ~${Math.round(nearbyM)} m away`,
      details: ['Zones here are shorter than GPS accuracy. Check the curb paint and signs where your car is.'],
      blocking: false,
    };
  }
  if (!zone) return null;

  const always = ALWAYS_NO_PARKING[zone.kind];
  if (always) return { tone: 'red', headline: always, details: [], blocking: true };

  // A temporary closure that's over is no rule at all.
  const restricting = zone.rules.filter((r) => restricts(r) && (r.to_ms == null || r.to_ms > now.getTime()));
  const active = restricting
    .map((rule) => ({ rule, until: activeUntil(rule, now) }))
    .filter((r): r is { rule: CurbRule; until: Date } => r.until !== null)
    .sort((a, b) => (a.rule.priority ?? 99) - (b.rule.priority ?? 99));

  const reserved = RESERVED[zone.kind];
  if (active.length > 0) {
    const { rule, until } = active[0];
    const allDay = rule.start === '00:00' && rule.end === '23:59' && (rule.days.length === 0 || rule.days.length === 7);
    const when = allDay ? '' : ` until ${formatWhen(until, now)}`;
    const stay = rule.max_stay_h ? [`${formatStay(rule.max_stay_h)} limit for ${rule.users.join(', ') || 'loading'}`] : [];
    if (reserved) {
      return {
        tone: reserved.tone,
        headline: `${reserved.icon} ${reserved.label}${when}`,
        details: stay,
        // Reserved for someone else (loading, placard, shuttle): an ordinary car can't
        // park here now either.
        blocking: true,
      };
    }
    const why = rule.purposes.includes('temp street closure')
      ? ['Temporary street closure.']
      : rule.purposes.some((x) => x.includes('tow away'))
        ? ['Tow-away zone.']
        : [];
    return { tone: 'red', headline: `🚫 No parking${when}`, details: why, blocking: true };
  }

  // Nothing restricting right now. In a reserved zone, say until when it's OK.
  if (reserved || restricting.length > 0) {
    const next = nextStart(restricting, now);
    const kind = reserved ? `${reserved.icon} ${CURB_KIND_LABELS[zone.kind]}` : 'Restricted hours';
    const holiday = sfHoliday(now);
    const offToday = holiday && restricting.some((r) => offForHoliday(r, now));
    return {
      tone: 'green',
      headline: next ? `✅ OK to park until ${formatWhen(next, now)}` : '✅ OK to park now',
      details: [offToday ? `${kind} isn't enforced today (${holiday.name}).` : `${kind} at other times.`],
      blocking: false,
    };
  }
  return null;
}

// --- Drawing the strip ------------------------------------------------------------

export interface StripLayout {
  /** Cross street and compass letter at each end of the bar. */
  left: { street: string | null; dir: string | null };
  right: { street: string | null; dir: string | null };
  /** Zones and the user's position in left-to-right meters. */
  zones: CurbZone[];
  at_m: number;
}

/** Lays the block face out like a map: west on the left on an east-west street,
 * south on the left on a north-south one. The data runs from `from_st` to `to_st`,
 * whichever way that is, so the strip is flipped when it runs east-to-west or
 * north-to-south. */
export function stripLayout(curb: Curb): StripLayout {
  const layout = orientStrip(curb);
  // Drawn in order, so longest first: a whole-block summary zone (Valencia St) then
  // sits underneath the real zones instead of painting over them.
  return { ...layout, zones: [...layout.zones].sort((a, b) => b.end_m - b.start_m - (a.end_m - a.start_m)) };
}

function orientStrip(curb: Curb): StripLayout {
  const from = { street: curb.from_st, dir: curb.from_dir ?? null };
  const to = { street: curb.to_st, dir: curb.to_dir ?? null };
  if (curb.to_dir !== 'W' && curb.to_dir !== 'S') {
    return { left: from, right: to, zones: curb.zones, at_m: curb.at_m };
  }
  const length = curb.length_m;
  return {
    left: to,
    right: from,
    zones: curb.zones.map((z) => ({ ...z, start_m: length - z.end_m, end_m: length - z.start_m })).reverse(),
    at_m: length - curb.at_m,
  };
}
