import { describe, expect, it } from '@jest/globals';

import { PERMIT_AREA_COLORS, permitAreaColor, UNKNOWN_AREA_COLOR } from '@/constants/permit-area-colors';

// Every area code that appears in DataSF's regulation data (rpparea1/2/3), Dec 2026.
const AREAS_IN_DATA = [
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V',
  'W', 'X', 'Y', 'Z', 'AA', 'BB', 'CC', 'DD', 'EE', 'HV',
];

describe('permitAreaColor', () => {
  it('has an SFMTA map color for every area in the data', () => {
    expect(AREAS_IN_DATA.filter((area) => !(area in PERMIT_AREA_COLORS))).toEqual([]);
  });

  it('matches the map for the areas checked on site', () => {
    expect(permitAreaColor('M')).toBe('#98E600'); // green, Chestnut St by Van Ness
    expect(permitAreaColor('A')).toBe('#FFB5A8');
  });

  it('normalizes case and whitespace, and falls back for unknown areas', () => {
    expect(permitAreaColor(' m ')).toBe('#98E600');
    expect(permitAreaColor('ZZ')).toBe(UNKNOWN_AREA_COLOR);
  });
});
