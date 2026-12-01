import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';

import { DEFAULT_BACKEND_URL, fetchNearby, type NearbyResponse } from '@/lib/api';

export type HereState = 'requesting-permission' | 'locating' | 'loading' | 'ready' | 'error';

/** Drives the main "Here" screen: get the phone's current GPS position, then ask the
 * backend what rules apply right there. No map interaction required. */
export function useHere(backendUrl: string = DEFAULT_BACKEND_URL) {
  const [state, setState] = useState<HereState>('requesting-permission');
  const [data, setData] = useState<NearbyResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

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

    setState('loading');
    try {
      const result = await fetchNearby(backendUrl, position.coords.latitude, position.coords.longitude);
      setData(result);
      setState('ready');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reach the server.');
      setState('error');
    }
  }, [backendUrl]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { state, data, error, refresh };
}
