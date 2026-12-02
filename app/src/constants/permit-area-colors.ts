import { SpotOnColors } from '@/constants/colors';

/** Badge color for each residential permit (RPP) area, as SFMTA colors it on its
 * official RPP area map (the "use the interactive map" link on
 * sfmta.com/permits/residential-parking-permits-rpp).
 *
 * Source: the map's own renderer, read 2026-12-02 from
 *   https://services.sfmta.com/arcgis/rest/services/Parking/parking/MapServer/17?f=json
 *   (layer "MTA.rpp_areas", uniqueValue renderer on field RPPELIGIB)
 * The web map (item f013a14b88ce4d9b85383404a330252b) uses that renderer unchanged.
 *
 * These are *map* colors: SFMTA reuses a small palette so neighboring areas differ
 * (A, H, J, N, P, Z and HV are all the same pink), so a color identifies an area
 * only together with its letter. If SFMTA recolors the map, re-read the URL above.
 *
 * Not in DataSF's regulation data: its `rpp_sym` field is unrelated line styling.
 */
export const PERMIT_AREA_COLORS: Record<string, string> = {
  A: '#FFB5A8',
  AA: '#73DFFF',
  B: '#73DFFF',
  BB: '#FFAA00',
  C: '#FFFF00',
  CC: '#98E600',
  D: '#98E600',
  DD: '#FFFF00',
  E: '#FFAA00',
  EE: '#FFBEBE',
  F: '#C9A36E',
  G: '#98E600',
  H: '#FFB5A8',
  HV: '#FFB5A8',
  I: '#FFAA00',
  J: '#FFB5A8',
  K: '#73DFFF',
  L: '#73DFFF',
  M: '#98E600',
  N: '#FFB5A8',
  O: '#98E600',
  P: '#FFB5A8',
  Q: '#FFFF00',
  R: '#FFAA00',
  S: '#73DFFF',
  T: '#C9A36E',
  U: '#98E600',
  V: '#FFAA00',
  W: '#C9A36E',
  X: '#FFFF00',
  Y: '#FFAA00',
  Z: '#FFB5A8',
};

/** For an area SFMTA's map doesn't list (e.g. a new one): a neutral gray, matching
 * the map's own default fill (#E6E6E6). */
export const UNKNOWN_AREA_COLOR = '#E6E6E6';

export function permitAreaColor(area: string): string {
  return PERMIT_AREA_COLORS[area.trim().toUpperCase()] ?? UNKNOWN_AREA_COLOR;
}

/** Every map color is light, so the letter goes on top in navy, not white. */
export const PERMIT_AREA_TEXT_COLOR = SpotOnColors.navy;
