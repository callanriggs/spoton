import { describe, expect, it } from '@jest/globals';

import type { Curb, CurbRule, CurbZone } from '@/lib/api';
import { activeUntil, curbView, formatWhen, locateOnCurb, nextStart, stripLayout } from '@/lib/curb';

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];

function rule(overrides: Partial<CurbRule>): CurbRule {
  return {
    activity: 'parking',
    purposes: [],
    users: [],
    except: [],
    max_stay_h: null,
    paid: false,
    days: [],
    start: '00:00',
    end: '23:59',
    priority: 20,
    ...overrides,
  };
}

function zone(start_m: number, end_m: number, kind: CurbZone['kind'], rules: CurbRule[] = []): CurbZone {
  return { start_m, end_m, kind, spaces: 1, rules };
}

function curb(at_m: number, zones: CurbZone[], distance_m = 3): Curb {
  return { street: 'FRANCISCO ST', from_st: 'POLK ST', to_st: 'VAN NESS AVE', length_m: 117, at_m, distance_m, zones };
}

const twoHour = rule({ max_stay_h: 2, days: WEEKDAYS, start: '08:00', end: '18:00' });
const shuttleTueFri = rule({
  activity: 'loading',
  users: ['commuter shuttle'],
  max_stay_h: 5 / 60,
  days: ['tue', 'wed', 'thu', 'fri'],
  start: '07:00',
  end: '16:30',
  priority: 21,
});
const shuttleMon = { ...shuttleTueFri, days: ['mon'], start: '08:00' };
const mondayCleaning = rule({ activity: 'no parking', purposes: ['street cleaning'], days: ['mon'], start: '06:00', end: '08:00', priority: 11 });

// Francisco St north side, Van Ness-Polk, as in the real data: free parking, then the
// school's shuttle zone, then free parking again.
const francisco = [
  zone(0, 2.7, 'crosswalk'),
  zone(2.7, 7.7, 'disabled', [rule({ users: ['accessible permit'] })]),
  zone(7.7, 38.7, 'parking', [mondayCleaning]),
  zone(38.7, 71.7, 'shuttle', [shuttleTueFri, shuttleMon, mondayCleaning]),
  zone(71.7, 117, 'parking', [mondayCleaning]),
];

// Wed 2 Dec 2026 at the given local time.
const wed = (h: number, m = 0) => new Date(2026, 11, 2, h, m);

describe('time', () => {
  it('knows when a rule is in force and until when', () => {
    expect(activeUntil(shuttleTueFri, wed(10))).toEqual(wed(16, 30));
    expect(activeUntil(shuttleTueFri, wed(17))).toBeNull();
    expect(activeUntil(shuttleTueFri, new Date(2026, 11, 7, 10))).toBeNull(); // Monday: other rule
  });

  it('handles spans past midnight', () => {
    const overnight = rule({ activity: 'no parking', days: ['wed'], start: '22:00', end: '06:00' });
    expect(activeUntil(overnight, wed(23))).toEqual(new Date(2026, 11, 3, 6));
    expect(activeUntil(overnight, new Date(2026, 11, 3, 3))).toEqual(new Date(2026, 11, 3, 6));
    expect(activeUntil(overnight, wed(3))).toBeNull(); // Tuesday night isn't listed
  });

  it('finds the next start', () => {
    expect(nextStart([shuttleTueFri, shuttleMon], wed(17))).toEqual(new Date(2026, 11, 3, 7));
    // Friday evening -> Monday 8 AM.
    expect(nextStart([shuttleTueFri, shuttleMon], new Date(2026, 11, 4, 17))).toEqual(new Date(2026, 11, 7, 8));
  });

  it('formats times relative to now', () => {
    expect(formatWhen(wed(16, 30), wed(10))).toBe('4:30 PM');
    expect(formatWhen(new Date(2026, 11, 3, 7), wed(17))).toBe('7 AM tomorrow');
    expect(formatWhen(new Date(2026, 11, 7, 8), wed(17))).toBe('8 AM Mon');
  });
});

describe('locateOnCurb', () => {
  it('finds the zone, and a different zone within GPS error', () => {
    expect(locateOnCurb(curb(55, francisco)).zone?.kind).toBe('shuttle');
    expect(locateOnCurb(curb(55, francisco)).nearby).toBeNull();
    const nearEdge = locateOnCurb(curb(36, francisco));
    expect(nearEdge.zone?.kind).toBe('parking');
    expect(nearEdge.nearby?.kind).toBe('shuttle');
  });
});

describe('overlapping zones', () => {
  it('uses the zone under the car, not a whole-block summary over it (Valencia St)', () => {
    const loading = zone(78.5, 102.4, 'loading', [rule({ activity: 'loading', users: ['commercial'], paid: true, days: WEEKDAYS, start: '08:00', end: '12:00' })]);
    const zones = [zone(0, 158.6, 'parking'), zone(70.4, 78.5, 'no_parking'), loading];
    const located = locateOnCurb({ ...curb(90.5, zones), length_m: 158.6 });
    expect(located.zone).toBe(loading);
    expect(located.nearby).toBeNull();
    expect(curbView({ ...curb(90.5, zones), length_m: 158.6 }, wed(10))?.headline).toBe('🟡 Commercial loading only until 12 PM');
  });
});

describe('curbView', () => {
  it('says the shuttle zone is off limits during its hours', () => {
    const view = curbView(curb(55, francisco), wed(10));
    expect(view?.headline).toBe('🚐 Shuttle zone — no parking until 4:30 PM');
    expect(view?.blocking).toBe(true);
  });

  it('says OK to park until the shuttle hours start', () => {
    const view = curbView(curb(55, francisco), wed(17));
    expect(view?.headline).toBe('✅ OK to park until 7 AM tomorrow');
    expect(view?.blocking).toBe(false);
  });

  it('stays quiet on ordinary parking (the permit card covers it)', () => {
    expect(curbView(curb(20, francisco), wed(10))).toBeNull();
  });

  it('hedges within GPS error of a zone edge', () => {
    const view = curbView(curb(36, francisco), wed(10));
    expect(view?.headline).toBe('⚠️ Shuttle zone ~3 m away');
    expect(view?.blocking).toBe(false);
  });

  it('always-no-parking zones', () => {
    const zones = [zone(0, 20, 'parking', [twoHour]), zone(20, 30, 'driveway'), zone(30, 60, 'bus')];
    expect(curbView(curb(45, zones), wed(10))?.headline).toBe('🚌 Bus zone — no parking');
    expect(curbView(curb(25, [zone(0, 50, 'driveway')]), wed(10))?.headline).toBe('🚫 Driveway — no parking');
  });

  it('disabled zones', () => {
    const view = curbView(curb(5, [zone(0, 10, 'disabled', [rule({ users: ['accessible permit'] })])]), wed(10));
    expect(view?.headline).toBe('♿ Disabled placard only');
    expect(view?.tone).toBe('blue');
  });

  it('part-time no parking on an ordinary stretch (tow-away hours)', () => {
    const towAway = rule({ activity: 'no parking', days: WEEKDAYS, start: '07:00', end: '09:00', priority: 11 });
    const zones = [zone(0, 100, 'parking', [twoHour, towAway])];
    expect(curbView(curb(50, zones), wed(8))?.headline).toBe('🚫 No parking until 9 AM');
    expect(curbView(curb(50, zones), wed(10))?.headline).toBe('✅ OK to park until 7 AM tomorrow');
  });

  it('street cleaning is left to its own card', () => {
    expect(curbView(curb(20, francisco), new Date(2026, 11, 7, 7))).toBeNull();
  });

  it('says nothing when the GPS fix is far from the curb', () => {
    expect(curbView(curb(55, francisco, 35), wed(10))).toBeNull();
    expect(curbView(null, wed(10))).toBeNull();
  });
});

describe('dated rules', () => {
  const closure = rule({
    activity: 'no parking',
    purposes: ['temp street closure'],
    days: ['wed'],
    start: '11:00',
    end: '23:00',
    priority: 11,
    from_ms: new Date(2026, 11, 2).getTime(),
    to_ms: new Date(2026, 11, 3).getTime(),
  });
  const zones = [zone(0, 100, 'parking', [twoHour, closure])];

  it('applies a temporary closure only on its dates', () => {
    const view = curbView(curb(50, zones), wed(12));
    expect(view?.headline).toBe('🚫 No parking until 11 PM');
    expect(view?.details).toEqual(['Temporary street closure.']);
    // A week later, same weekday and time: the closure is over.
    expect(curbView(curb(50, zones), new Date(2026, 11, 9, 12))).toBeNull();
  });
});

describe('stripLayout', () => {
  const face = (from_dir: string, to_dir: string): Curb => ({
    ...curb(30, [zone(0, 20, 'driveway'), zone(20, 117, 'parking')]),
    from_dir,
    to_dir,
  });

  it('keeps a west-to-east face as drawn', () => {
    const layout = stripLayout(face('W', 'E'));
    expect([layout.left.dir, layout.right.dir]).toEqual(['W', 'E']);
    expect(layout.left.street).toBe('POLK ST');
    expect(layout.at_m).toBe(30);
  });

  it('flips an east-to-west face so west is on the left (Chestnut, Polk to Van Ness)', () => {
    const layout = stripLayout(face('E', 'W'));
    expect([layout.left.dir, layout.right.dir]).toEqual(['W', 'E']);
    expect([layout.left.street, layout.right.street]).toEqual(['VAN NESS AVE', 'POLK ST']);
    expect(layout.at_m).toBe(87);
    expect(layout.zones.map((z) => [z.kind, z.start_m, z.end_m])).toEqual([
      ['parking', 0, 97],
      ['driveway', 97, 117],
    ]);
  });

  it('draws a whole-block summary zone underneath the real zones (Valencia St)', () => {
    const valencia: Curb = {
      ...curb(90.5, [zone(0, 158.6, 'parking'), zone(78.5, 102.4, 'loading'), zone(104.4, 108.3, 'driveway')]),
      length_m: 158.6,
      from_dir: 'N',
      to_dir: 'S',
    };
    expect(stripLayout(valencia).zones.map((z) => z.kind)).toEqual(['parking', 'loading', 'driveway']);
  });

  it('puts south on the left of a north-south street (Van Ness)', () => {
    expect([stripLayout(face('S', 'N')).left.dir, stripLayout(face('N', 'S')).left.dir]).toEqual(['S', 'S']);
  });
});

describe('holidays', () => {
  // Thanksgiving 2026 is Thursday Nov 26 (a "full" holiday); Veterans Day Wed Nov 11.
  it('does not enforce the shuttle zone on a holiday', () => {
    const view = curbView(curb(55, francisco), new Date(2026, 10, 11, 10));
    expect(view?.headline).toBe('✅ OK to park until 7 AM tomorrow');
    expect(view?.details).toEqual(["🚐 Shuttle zone isn't enforced today (Veterans Day)."]);
    expect(view?.blocking).toBe(false);
  });

  it('looks past holidays for the next restriction', () => {
    // Wed Nov 25, evening: Thu is Thanksgiving, Fri the day after, both off.
    expect(curbView(curb(55, francisco), new Date(2026, 10, 25, 17))?.headline).toBe('✅ OK to park until 8 AM Mon');
  });

  it('still enforces red, bus and disabled zones', () => {
    const christmas = new Date(2026, 11, 25, 10);
    expect(curbView(curb(25, [zone(0, 50, 'bus')]), christmas)?.blocking).toBe(true);
    const disabled = [zone(0, 20, 'disabled', [rule({ users: ['accessible permit'] })])];
    expect(curbView(curb(10, disabled), christmas)?.headline).toBe('♿ Disabled placard only');
  });

  it('metered yellow zones follow the meters: off only on the big three', () => {
    const yellow = [zone(0, 50, 'loading', [rule({ activity: 'loading', users: ['commercial'], paid: true, days: WEEKDAYS, start: '08:00', end: '12:00' })])];
    expect(curbView(curb(25, yellow), new Date(2026, 11, 25, 10))?.blocking).toBe(false); // Christmas
    expect(curbView(curb(25, yellow), new Date(2026, 10, 11, 10))?.blocking).toBe(true); // Veterans Day
  });

  it('white zones are off only on the big three holidays', () => {
    const white = [zone(0, 50, 'passenger', [rule({ activity: 'loading', users: ['passenger'], days: WEEKDAYS, start: '07:00', end: '19:00' })])];
    expect(curbView(curb(25, white), new Date(2026, 11, 25, 10))?.blocking).toBe(false); // Christmas
    expect(curbView(curb(25, white), new Date(2026, 10, 11, 10))?.blocking).toBe(true); // Veterans Day
  });
});
