import { useEffect, useRef } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline, type Region } from 'react-native-maps';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useMapData } from '@/hooks/use-map-data';
import { lineStringToCoords, multiLineStringToCoordsList } from '@/lib/geo';

// Civic Center-ish, wide enough to see several blocks without immediately hitting
// the per-request row cap (server/bbox.py's MAX_ROWS).
const INITIAL_REGION: Region = {
  latitude: 37.7793,
  longitude: -122.4193,
  latitudeDelta: 0.012,
  longitudeDelta: 0.012,
};

export default function MapScreen() {
  const { sweeping, regulations, meters, loading, error, onRegionChangeComplete, loadBounds, regionToBounds } =
    useMapData();
  const loadedInitial = useRef(false);

  useEffect(() => {
    if (loadedInitial.current) return;
    loadedInitial.current = true;
    loadBounds(regionToBounds(INITIAL_REGION));
  }, [loadBounds, regionToBounds]);

  return (
    <View style={styles.container}>
      <MapView
        style={styles.map}
        initialRegion={INITIAL_REGION}
        onRegionChangeComplete={onRegionChangeComplete}
        showsUserLocation
      >
        {sweeping.map((row, i) => (
          <Polyline
            key={`sweep-${row.cnn}-${row.weekday}-${i}`}
            coordinates={lineStringToCoords(row.line)}
            strokeColor="#2E8B57"
            strokeWidth={3}
          />
        ))}

        {regulations.map((row) =>
          multiLineStringToCoordsList(row.shape).map((coords, i) => (
            <Polyline
              key={`reg-${row.objectid}-${i}`}
              coordinates={coords}
              strokeColor="#E07A1F"
              strokeWidth={3}
            />
          )),
        )}

        {meters.map((meter) => (
          <Marker
            key={meter.objectid}
            coordinate={{ latitude: Number(meter.latitude), longitude: Number(meter.longitude) }}
            pinColor={meter.active_meter_flag === 'M' ? '#1E66F5' : '#999999'}
          />
        ))}
      </MapView>

      <SafeAreaView style={styles.overlay} edges={['top']} pointerEvents="none">
        <View style={styles.statusBar}>
          <Text style={styles.statusText}>
            {loading
              ? 'Loading...'
              : `${sweeping.length} sweeping · ${regulations.length} regulations · ${meters.length} meters`}
          </Text>
          {error && <Text style={styles.errorText}>{error}</Text>}
        </View>
      </SafeAreaView>

      {loading && (
        <View style={styles.spinner} pointerEvents="none">
          <ActivityIndicator size="small" />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  map: { flex: 1 },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0 },
  statusBar: {
    marginTop: 8,
    marginHorizontal: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.65)',
  },
  statusText: { color: 'white', fontSize: 12, textAlign: 'center' },
  errorText: { color: '#FF8A80', fontSize: 12, textAlign: 'center', marginTop: 4 },
  spinner: { position: 'absolute', top: 60, right: 16 },
});
