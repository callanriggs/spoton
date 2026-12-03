import Constants from 'expo-constants';

const BACKEND_PORT = 8001;

/** Where the FastAPI server is. In order:
 *  1. EXPO_PUBLIC_API_URL, if set (e.g. in app/.env.local) -- needed with `--tunnel`,
 *     or once the server is hosted somewhere real.
 *  2. The dev machine the app was loaded from: in development, Expo's hostUri is the
 *     Metro server's LAN address (e.g. "192.168.1.3:8081"), and the API runs on the
 *     same machine -- so this follows the PC's IP when the router hands out a new one.
 *  3. localhost (web / simulator on the same machine). */
function resolveBackendUrl(): string {
  const explicit = process.env.EXPO_PUBLIC_API_URL;
  if (explicit) return explicit.replace(/\/+$/, '');
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  if (host) return `http://${host}:${BACKEND_PORT}`;
  return `http://localhost:${BACKEND_PORT}`;
}

export const DEFAULT_BACKEND_URL = resolveBackendUrl();

const REQUEST_TIMEOUT_MS = 15000;

/** fetch with a timeout: an unreachable server on a LAN otherwise hangs on "Checking
 * the rules here..." for a minute or more instead of showing an error. */
async function fetchWithTimeout(url: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: controller.signal });
  } catch {
    if (controller.signal.aborted) {
      throw new Error(`Couldn't reach the SpotOn server at ${url.split('/').slice(0, 3).join('/')} (timed out).`);
    }
    throw new Error(`Couldn't reach the SpotOn server at ${url.split('/').slice(0, 3).join('/')}.`);
  } finally {
    clearTimeout(timer);
  }
}

export interface Bounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export interface GeoJsonLineString {
  type: 'LineString';
  coordinates: [number, number][];
}

export interface GeoJsonMultiLineString {
  type: 'MultiLineString';
  coordinates: [number, number][][];
}

export interface SweepingRow {
  cnn: string;
  corridor: string;
  limits: string;
  /** Which side of the centerline's digitized direction: 'L' or 'R'. */
  cnnrightleft: 'L' | 'R';
  /** Compass label for the side ("North", "SouthWest", ...); missing on some rows. */
  blockside?: string;
  fullname: string;
  weekday: string;
  fromhour: string;
  tohour: string;
  week1: string;
  week2: string;
  week3: string;
  week4: string;
  week5: string;
  line: GeoJsonLineString;
}

/** DataSF leaves fields out of a row entirely when they're blank, so most of these
 * can be missing. */
export interface RegulationRow {
  objectid: string;
  regulation?: string;
  days?: string;
  from_time?: string;
  to_time?: string;
  /** Residential permit area letter(s), e.g. "A", "N", "HV". 'N' is a real area
   * (Inner Richmond), not "no". Missing when the block isn't in an RPP area. */
  rpparea1?: string;
  rpparea2?: string;
  rpparea3?: string;
  /** Hours, as a decimal string ("2", "0.5"). "0" on rows that aren't time limits
   * (no oversized vehicles, government permit, ...). */
  hrlimit?: string;
  exceptions?: string;
  shape: GeoJsonMultiLineString;
}

export interface MeterSchedule {
  days_applied: string;
  from_time: string;
  to_time: string;
  time_limit: string;
}

export interface MeterRate {
  rate_type: string;
  rate: string;
}

export interface MeterRow {
  objectid: string;
  post_id: string;
  street_name: string;
  street_num: string;
  cap_color: string;
  active_meter_flag: string;
  latitude: string;
  longitude: string;
  schedules: MeterSchedule[];
  rates: MeterRate[];
}

function boundsToQuery(bounds: Bounds): string {
  return `min_lat=${bounds.minLat}&max_lat=${bounds.maxLat}&min_lng=${bounds.minLng}&max_lng=${bounds.maxLng}`;
}

async function getJson<T>(backendUrl: string, path: string, bounds: Bounds): Promise<T> {
  const res = await fetchWithTimeout(`${backendUrl}${path}?${boundsToQuery(bounds)}`);
  if (!res.ok) throw new Error(`${path} failed: HTTP ${res.status}`);
  return res.json();
}

export function fetchSweeping(backendUrl: string, bounds: Bounds): Promise<SweepingRow[]> {
  return getJson(backendUrl, '/sweeping', bounds);
}

export function fetchRegulations(backendUrl: string, bounds: Bounds): Promise<RegulationRow[]> {
  return getJson(backendUrl, '/regulations', bounds);
}

export function fetchMeters(backendUrl: string, bounds: Bounds): Promise<MeterRow[]> {
  return getJson(backendUrl, '/meters', bounds);
}

export type BlockSide = 'L' | 'R';

export interface StreetGrade {
  /** Grade over the ~20m of street around the user, e.g. 7.3. */
  percent: number;
  /** The cross street at the lower end of the block ("Van Ness Ave"), if any. */
  downhill_toward: string | null;
}

/** What a stretch of curb is (server/curbs.py `zone_kind`). */
export type CurbKind =
  | 'parking'
  | 'driveway'
  | 'crosswalk'
  | 'no_parking'
  | 'bus'
  | 'disabled'
  | 'loading'
  | 'passenger'
  | 'shuttle'
  | 'taxi'
  | 'carshare'
  | 'bikeshare'
  | 'motorcycle'
  /** Held for particular vehicles: government, valet, fire department, ... */
  | 'reserved'
  /** The city lists rules for it that its API doesn't serve: shown, but no verdict. */
  | 'unknown';

/** One rule of a curb zone, with one time span (SFMTA Digital Curb / CDS). */
export interface CurbRule {
  /** 'parking', 'no parking' or 'loading'. */
  activity: string;
  /** e.g. ['driveway'], ['street cleaning']. */
  purposes: string[];
  /** Who it's for, e.g. ['commuter shuttle'], ['residential permit a']; empty = anyone. */
  users: string[];
  except: string[];
  max_stay_h: number | null;
  paid: boolean;
  /** 'mon'...'sun'; empty = every day. */
  days: string[];
  /** "HH:MM", local time. */
  start: string;
  end: string;
  /** Lower wins when rules overlap. */
  priority: number | null;
  /** A dated rule (temporary street closure) applies only within these dates (epoch ms). */
  from_ms?: number | null;
  to_ms?: number | null;
}

export interface CurbZone {
  /** Meters along the block face from `from_st`. */
  start_m: number;
  end_m: number;
  kind: CurbKind;
  spaces: number | null;
  rules: CurbRule[];
}

/** The user's side of the block, curb by curb, from `from_st` to `to_st`. */
export interface Curb {
  street: string;
  from_st: string | null;
  to_st: string | null;
  /** Which way each end lies: "N", "E", "S" or "W". */
  from_dir?: string | null;
  to_dir?: string | null;
  length_m: number;
  /** Where the user is along it (meters from `from_st`). */
  at_m: number;
  /** How far the GPS fix is from this curb. */
  distance_m: number;
  zones: CurbZone[];
}

/** What the app sends to pick a side: a compass label from `other_side.blockside`
 * ("West"), or failing that 'L'/'R'. The compass label matters on divided streets like
 * Van Ness, where the other side of one roadway's line is the median and the server
 * has to cross to the other roadway's line to find the west curb. */
export type SideRequest = BlockSide | string;

export interface NearbyResponse {
  corridor: string | null;
  cnn: string | null;
  /** The matched block's centerline (null when no block matched). */
  line: GeoJsonLineString | null;
  /** Which side of the matched block the user is on -- worked out from which side of
   * the centerline the GPS point falls, unless the user picked it. Null when no block
   * was matched. */
  side: BlockSide | null;
  /** Compass label for that side ("North", ...), when known. */
  blockside: string | null;
  /** The opposite side, for a "wrong side? switch" control. */
  other_side: { side: BlockSide; blockside: string | null } | null;
  /** Sweeping schedule for the user's side of the block only. */
  sweeping: SweepingRow[];
  /** Why there is or isn't sweeping data:
   *  - listed: the block is on the city's schedule (`sweeping` may still be empty for
   *    this side)
   *  - block_not_listed: the street is on the schedule elsewhere, but not this block --
   *    almost always a block that isn't swept
   *  - street_not_listed: the street isn't on the schedule anywhere (not swept, or
   *    named differently from the city's data)
   *  - not_found: no street name to go on, and no block nearby */
  sweeping_coverage: 'listed' | 'block_not_listed' | 'street_not_listed' | 'not_found';
  /** False when the street asked for (picked, or from the geocoder) has no block near
   * this spot: the rules nearby are some other street's, so none are returned. */
  street_found?: boolean;
  /** Street grade where the user is (from lidar elevation), or null when unknown. */
  grade?: StreetGrade | null;
  /** Curb zones along the user's side of the block (SFMTA Digital Curb), or null. */
  curb?: Curb | null;
  /** Regulations along the user's side of the block, nearest first. */
  regulations: RegulationRow[];
  meters: MeterRow[];
  /** Distinct nearby street names, nearest first -- for a "not the right street?"
   * manual override when the auto-match is wrong. */
  candidates: string[];
}

/** The primary lookup: every rule that applies at this exact point, merged into one
 * answer. This is what the app's main "Here" screen calls -- no map rendering needed.
 *
 * `street`, when known (from the device's own reverse geocoder), lets the backend
 * anchor every category to that confirmed street instead of independently re-guessing
 * "which street" per dataset from raw point-distance alone -- which is what let a
 * wider nearby street win right at a corner. */
export async function fetchNearby(
  backendUrl: string,
  lat: number,
  lng: number,
  street?: string | null,
  side?: SideRequest | null,
): Promise<NearbyResponse> {
  const params = new URLSearchParams({ lat: String(lat), lng: String(lng) });
  if (street) params.set('street', street);
  if (side) params.set('side', side);
  const res = await fetchWithTimeout(`${backendUrl}/nearby?${params}`);
  if (!res.ok) throw new Error(`/nearby failed: HTTP ${res.status}`);
  return res.json();
}
