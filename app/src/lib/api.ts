// This machine's LAN IP at the time this was built -- it can change (e.g. after a
// router reboot). If the map stops loading data, check `ipconfig`/`ifconfig` on the
// backend machine and update this.
export const DEFAULT_BACKEND_URL = 'http://192.168.1.3:8001';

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
  const res = await fetch(`${backendUrl}${path}?${boundsToQuery(bounds)}`);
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

export interface NearbyResponse {
  corridor: string | null;
  cnn: string | null;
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
  side?: BlockSide | null,
): Promise<NearbyResponse> {
  const params = new URLSearchParams({ lat: String(lat), lng: String(lng) });
  if (street) params.set('street', street);
  if (side) params.set('side', side);
  const res = await fetch(`${backendUrl}/nearby?${params}`);
  if (!res.ok) throw new Error(`/nearby failed: HTTP ${res.status}`);
  return res.json();
}
