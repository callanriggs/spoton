import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';

import { DEFAULT_BACKEND_URL, fetchNearby, type NearbyResponse, type SideRequest } from '@/lib/api';

export type HereState = 'requesting-permission' | 'locating' | 'loading' | 'ready' | 'error';

// Above this accuracy (meters), GPS drift is large enough that the matched block --
// and especially which side of it -- might not be where the user actually is.
const LOW_ACCURACY_THRESHOLD_M = 30;

type Coords = { latitude: number; longitude: number };

/** Development only: EXPO_PUBLIC_TEST_LOCATION="lat,lng" (e.g. in app/.env.local)
 * replaces the GPS fix, to try known SF spots from anywhere. Ignored in release builds. */
function testLocation(): Coords | null {
  if (!__DEV__) return null;
  const raw = process.env.EXPO_PUBLIC_TEST_LOCATION;
  if (!raw) return null;
  const [latitude, longitude] = raw.split(',').map((part) => Number(part.trim()));
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return { latitude, longitude };
}

const TEST_LOCATION = testLocation();

/** Drives the main "Here" screen: get the phone's current GPS position, then ask the
 * backend what rules apply right there. No map interaction required.
 *
 * The street name shown to the user comes from the device's own reverse geocoder, not
 * from the backend's rule data -- a block can have zero scheduled sweeping/meters/
 * regulations and still be a real, named street. */
export function useHere(backendUrl: string = DEFAULT_BACKEND_URL) {
  const [state, setState] = useState<HereState>('requesting-permission');
  const [data, setData] = useState<NearbyResponse | null>(null);
  const [coords, setCoords] = useState<Coords | null>(null);
  const [street, setStreet] = useState<string | null>(null);
  /** The user picked the street by hand (vs. it being detected from the location). */
  const [streetOverridden, setStreetOverridden] = useState(false);
  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** `streetOverride` / `side` are the user's manual corrections; without a street
   * override, the device's reverse geocode supplies the street hint. */
  const loadNearby = useCallback(
    async (latitude: number, longitude: number, streetOverride?: string | null, side?: SideRequest | null) => {
      setState('loading');
      setError(null);
      try {
        let resolvedStreet = streetOverride ?? null;
        if (!streetOverride) {
          // Reverse-geocode first -- the backend uses this as a hint to anchor every
          // rule category to the street we've already confirmed, instead of guessing
          // "which street" from raw distance (a wide street can win at a corner).
          const geocoded = await Location.reverseGeocodeAsync({ latitude, longitude }).catch(() => []);
          resolvedStreet = geocoded[0]?.street ?? null;
        }

        const result = await fetchNearby(backendUrl, latitude, longitude, resolvedStreet, side);
        setData(result);
        setStreet(resolvedStreet ?? result.corridor ?? null);
        setState('ready');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not reach the server.');
        setState('error');
      }
    },
    [backendUrl],
  );

  /** Given the location-permission answer, get a fresh GPS fix and look it up. */
  const locateAndLoad = useCallback(async ({ status }: Location.LocationPermissionResponse) => {
    if (status !== 'granted') {
      setError('Location access is needed to tell you the rules for where you are.');
      setState('error');
      return;
    }

    setStreetOverridden(false);
    if (TEST_LOCATION) {
      setAccuracyMeters(null);
      setCoords(TEST_LOCATION);
      await loadNearby(TEST_LOCATION.latitude, TEST_LOCATION.longitude);
      return;
    }

    setState('locating');
    let position: Location.LocationObject;
    try {
      position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not get your location.');
      setState('error');
      return;
    }
    setAccuracyMeters(position.coords.accuracy ?? null);
    setCoords({ latitude: position.coords.latitude, longitude: position.coords.longitude });

    await loadNearby(position.coords.latitude, position.coords.longitude);
  }, [loadNearby]);

  const refresh = useCallback(() => {
    setError(null);
    setState('requesting-permission');
    return Location.requestForegroundPermissionsAsync().then(locateAndLoad);
  }, [locateAndLoad]);

  /** Manual override for when the auto-match (or the geocoder hint it's anchored to)
   * picked the wrong street -- re-runs the same lookup with an explicit choice. The
   * side is worked out afresh, since it's relative to the new street. */
  const selectStreet = useCallback(
    (name: string) => {
      if (!coords) return;
      setStreetOverridden(true);
      loadNearby(coords.latitude, coords.longitude, name);
    },
    [coords, loadNearby],
  );

  /** Undo a manual street pick: re-detect the street for the same position. */
  const autoDetectStreet = useCallback(() => {
    if (!coords) return;
    setStreetOverridden(false);
    loadNearby(coords.latitude, coords.longitude);
  }, [coords, loadNearby]);

  /** Manual override for which side of the street the user is on: GPS is often only
   * good to 5-10m, about half a street's width. Keeps the current street. */
  const selectSide = useCallback(
    (side: SideRequest) => {
      if (!coords) return;
      loadNearby(coords.latitude, coords.longitude, street, side);
    },
    [coords, street, loadNearby],
  );

  useEffect(() => {
    // Initial state is already 'requesting-permission'; everything else is set once
    // the permission answer comes back.
    Location.requestForegroundPermissionsAsync().then(locateAndLoad);
  }, [locateAndLoad]);

  const lowAccuracy = accuracyMeters !== null && accuracyMeters > LOW_ACCURACY_THRESHOLD_M;

  return {
    state,
    data,
    coords,
    street,
    streetOverridden,
    accuracyMeters,
    lowAccuracy,
    usingTestLocation: TEST_LOCATION !== null,
    error,
    refresh,
    selectStreet,
    autoDetectStreet,
    selectSide,
  };
}
