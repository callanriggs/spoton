/** Development only: EXPO_PUBLIC_TEST_DATE="2026-12-25T10:00" (e.g. in app/.env.local)
 * stands in for the phone's clock, to try holidays and time-of-day rules without
 * waiting for them. Ignored in release builds. */
function testDate(): Date | null {
  if (!__DEV__) return null;
  const raw = process.env.EXPO_PUBLIC_TEST_DATE;
  if (!raw) return null;
  // No "Z": read as the phone's local time, like the rules themselves.
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

export const TEST_DATE = testDate();

/** "Now" for every rule on screen. */
export function appNow(): Date {
  return TEST_DATE ? new Date(TEST_DATE) : new Date();
}

/** Development only: EXPO_PUBLIC_HIDE_TEST_BANNERS=1 hides the orange test-location
 * and test-date banners, for clean screenshots. */
export const HIDE_TEST_BANNERS = __DEV__ && process.env.EXPO_PUBLIC_HIDE_TEST_BANNERS === '1';
