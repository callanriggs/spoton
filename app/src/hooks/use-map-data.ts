import { useCallback, useRef, useState } from 'react';
import type { Region } from 'react-native-maps';

import {
  type Bounds,
  DEFAULT_BACKEND_URL,
  fetchMeters,
  fetchRegulations,
  fetchSweeping,
  type MeterRow,
  type RegulationRow,
  type SweepingRow,
} from '@/lib/api';

const DEBOUNCE_MS = 400;

function regionToBounds(region: Region): Bounds {
  return {
    minLat: region.latitude - region.latitudeDelta / 2,
    maxLat: region.latitude + region.latitudeDelta / 2,
    minLng: region.longitude - region.longitudeDelta / 2,
    maxLng: region.longitude + region.longitudeDelta / 2,
  };
}

/** Fetches whatever's visible in the current map viewport, debounced so panning/
 * zooming doesn't fire a request per frame. Each dataset is capped server-side
 * (server/bbox.py), so this never tries to render more than it reasonably can. */
export function useMapData(backendUrl: string = DEFAULT_BACKEND_URL) {
  const [sweeping, setSweeping] = useState<SweepingRow[]>([]);
  const [regulations, setRegulations] = useState<RegulationRow[]>([]);
  const [meters, setMeters] = useState<MeterRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestIdRef = useRef(0);

  const loadBounds = useCallback(
    async (bounds: Bounds) => {
      const requestId = ++requestIdRef.current;
      setLoading(true);
      setError(null);
      try {
        const [sweepingRows, regulationRows, meterRows] = await Promise.all([
          fetchSweeping(backendUrl, bounds),
          fetchRegulations(backendUrl, bounds),
          fetchMeters(backendUrl, bounds),
        ]);
        if (requestId !== requestIdRef.current) return; // a newer request already landed
        setSweeping(sweepingRows);
        setRegulations(regulationRows);
        setMeters(meterRows);
      } catch (e) {
        if (requestId !== requestIdRef.current) return;
        setError(e instanceof Error ? e.message : 'Could not load map data.');
      } finally {
        if (requestId === requestIdRef.current) setLoading(false);
      }
    },
    [backendUrl],
  );

  const onRegionChangeComplete = useCallback(
    (region: Region) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => loadBounds(regionToBounds(region)), DEBOUNCE_MS);
    },
    [loadBounds],
  );

  return { sweeping, regulations, meters, loading, error, onRegionChangeComplete, loadBounds, regionToBounds };
}
