import type { NearbyResponse } from '@/lib/api';

/** SF requires curbing your wheels on a grade over 3%. The app says so from 2%: the
 * grade comes from lidar elevation (good to about +-1 point), and curbing on a gentle
 * slope costs nothing while a ticket -- or a runaway car -- does. */
export const CURB_WHEELS_FROM_PERCENT = 2;

export type GradeView =
  | {
      kind: 'curb';
      /** "8%" */
      percent: string;
      /** "Downhill toward Van Ness Ave", when the lower end is a named street. */
      downhill: string | null;
    }
  | { kind: 'flat'; percent: string }
  | { kind: 'unknown' };

function formatPercent(percent: number): string {
  // Whole numbers read better on steep streets; keep a decimal on gentle ones, where
  // "1.4%" vs "2%" is the difference that matters.
  return percent >= 10 ? `${Math.round(percent)}%` : `${Number(percent.toFixed(1))}%`;
}

export function gradeView(data: NearbyResponse): GradeView {
  const grade = data.grade;
  if (!grade) return { kind: 'unknown' };
  const percent = formatPercent(grade.percent);
  if (grade.percent < CURB_WHEELS_FROM_PERCENT) return { kind: 'flat', percent };
  return {
    kind: 'curb',
    percent,
    downhill: grade.downhill_toward ? `Downhill toward ${grade.downhill_toward}` : null,
  };
}
