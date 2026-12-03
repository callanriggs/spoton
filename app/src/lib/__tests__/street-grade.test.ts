import { describe, expect, it } from '@jest/globals';

import type { NearbyResponse } from '@/lib/api';
import { gradeView } from '@/lib/street-grade';

function withGrade(grade: NearbyResponse['grade']): NearbyResponse {
  return { grade } as NearbyResponse;
}

describe('gradeView', () => {
  it('says to curb wheels on a slope, with the grade and downhill direction', () => {
    expect(gradeView(withGrade({ percent: 7.3, downhill_toward: 'Van Ness Ave' }))).toEqual({
      kind: 'curb',
      percent: '7.3%',
      downhill: 'Downhill toward Van Ness Ave',
    });
  });

  it('says to curb from 2%, below the legal 3%, for caution', () => {
    expect(gradeView(withGrade({ percent: 2, downhill_toward: null })).kind).toBe('curb');
    expect(gradeView(withGrade({ percent: 1.9, downhill_toward: null })).kind).toBe('flat');
  });

  it('rounds steep grades to whole numbers', () => {
    expect(gradeView(withGrade({ percent: 31.46, downhill_toward: '22nd St' }))).toMatchObject({ percent: '31%' });
  });

  it('keeps a decimal on gentle grades', () => {
    expect(gradeView(withGrade({ percent: 1.4, downhill_toward: 'Lombard St' }))).toEqual({ kind: 'flat', percent: '1.4%' });
    expect(gradeView(withGrade({ percent: 0, downhill_toward: null }))).toEqual({ kind: 'flat', percent: '0%' });
  });

  it('has no downhill line when the lower end is not a named street', () => {
    expect(gradeView(withGrade({ percent: 5, downhill_toward: null }))).toMatchObject({ downhill: null });
  });

  it('is unknown without grade data', () => {
    expect(gradeView(withGrade(null))).toEqual({ kind: 'unknown' });
    expect(gradeView(withGrade(undefined))).toEqual({ kind: 'unknown' });
  });
});
