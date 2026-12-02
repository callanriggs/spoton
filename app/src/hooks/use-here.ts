import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';

import { DEFAULT_BACKEND_URL, fetchNearby, type NearbyResponse } from '@/lib/api';

export type HereState = 'requesting-permission' | 'locating' | 'loading' | 'ready' | 'error';

// Reverse-geocoded street name can come back without one indoors/in rural-ish spots;
// above this accuracy (meters) GPS drift is large enough the matched rules might not
// actually be for the block the user is standing on.
const LOW_ACCURACY_THRESHOLD_M = 30;

/** Drives the main "Here" screen: get the phone's current GPS position, then ask the
 * backend what rules apply right there. No map interaction required.
 *
 * The street name shown to the user comes from the device's own reverse geocoder, not
 * from the backend's rule data -- a block can have zero scheduled sweeping/meters/
 * regulations and still be a real, named street, so naming it from whichever rule
 * dataset happened to have the nearest match would silently say "Unknown street" for
 * perfectly ordinary blocks. */
export function useHere(backendUrl: string = DEFAULT_BACKEND_URL) {
  const [state, setState] = useState<HereState>('requesting-permission');
  const [data, setData] = useState<NearbyResponse | null>(null);
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [street, setStreet] = useState<string | null>(null);
  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadNearby = useCallback(
    async (latitude: number, longitude: number, streetOverride?: string | null) => {
      setState('loading');
      setError(null);
      try {
        let resolvedStreet = streetOverride ?? null;
        if (!streetOverride) {
          // Reverse-geocode first -- the backend uses this as a hint to anchor every
          // rule category to the street we've already confirmed, instead of each
          // one independently re-guessing "which street" from raw point-distance
          // (which is what let a nearby wider street win right at a corner).
          const geocoded = await Location.reverseGeocodeAsync({ latitude, longitude }).catch(() => []);
          resolvedStreet = geocoded[0]?.street ?? null;
        }
        setStreet(resolvedStreet);

        const result = await fetchNearby(backendUrl, latitude, longitude, resolvedStreet);
        setData(result);
        if (!resolvedStreet) setStreet(result.corridor ?? null);
        setState('ready');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not reach the server.');
        setState('error');
      }
    },
    [backendUrl],
  );

  const refresh = useCallback(async () => {
    setError(null);
    setState('requesting-permission');

    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      setError('Location access is needed to tell you the rules for where you are.');
      setState('error');
      return;
    }

    setState('locating');
    let position: Location.LocationObject;
    try {
      position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not get your location.');
      setState('error');
      return;
    }
    setAccuracyMeters(position.coords.accuracy ?? null);
    setCoords({ latitude: position.coords.latitude, longitude: position.coords.longitude });

    await loadNearby(position.coords.latitude, position.coords.longitude);
  }, [loadNearby]);

  /** Manual override for when the auto-match (or the geocoder hint it's anchored to)
   * picked the wrong street -- re-runs the same lookup with an explicit choice. */
  const selectStreet = useCallback(
    (name: string) => {
      if (!coords) return;
      loadNearby(coords.latitude, coords.longitude, name);
    },
    [coords, loadNearby],
  );

  useEffect(() => {
    refresh();
  }, [refresh]);

  const lowAccuracy = accuracyMeters !== null && accuracyMeters > LOW_ACCURACY_THRESHOLD_M;

  return { state, data, coords, street, accuracyMeters, lowAccuracy, error, refresh, selectStreet };
}
