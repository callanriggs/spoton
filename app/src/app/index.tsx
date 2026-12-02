import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline, type Region } from 'react-native-maps';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SpotOnColors } from '@/constants/colors';
import { useHere } from '@/hooks/use-here';
import { lineStringToCoords, multiLineStringToCoordsList } from '@/lib/geo';
import { getPermitBadge, type PermitBadge } from '@/lib/permit-badge';
import { nextSweeping, sweepingUrgencyStyle } from '@/lib/sweeping-urgency';
import type { NearbyResponse } from '@/lib/api';

const THUMBNAIL_DELTA = 0.0035;

function MapThumbnail({
  coords,
  data,
}: {
  coords: { latitude: number; longitude: number };
  data: NearbyResponse;
}) {
  const region: Region = {
    ...coords,
    latitudeDelta: THUMBNAIL_DELTA,
    longitudeDelta: THUMBNAIL_DELTA,
  };

  // Highlight whichever geometry we actually matched -- the sweeping line if we have
  // one (it best represents "this block"), otherwise the nearest regulation's shape.
  const highlightSegments: { latitude: number; longitude: number }[][] = data.sweeping[0]
    ? [lineStringToCoords(data.sweeping[0].line)]
    : data.regulations[0]
      ? multiLineStringToCoordsList(data.regulations[0].shape)
      : [];

  return (
    <View style={styles.mapContainer}>
      <MapView
        style={styles.map}
        region={region}
        scrollEnabled={false}
        zoomEnabled={false}
        rotateEnabled={false}
        pitchEnabled={false}
      >
        {highlightSegments.map((coordsList, i) => (
          <Polyline key={i} coordinates={coordsList} strokeColor={SpotOnColors.highlight} strokeWidth={6} />
        ))}
        <Marker coordinate={coords} pinColor={SpotOnColors.navy} />
      </MapView>
    </View>
  );
}

function PermitZoneCard({ badge }: { badge: PermitBadge }) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardLabel}>PARKING PERMIT ZONE</Text>
      {badge.kind === 'permit' && (
        <>
          <View style={styles.permitRow}>
            {badge.areas.map((area) => (
              <View key={area} style={styles.permitCircle}>
                <Text style={styles.permitCircleText}>{area}</Text>
              </View>
            ))}
          </View>
          {badge.timeLimit && (
            <Text style={styles.detailText}>
              {`${badge.timeLimit.label} limit${badge.timeLimit.when ? `, ${badge.timeLimit.when}` : ''}, unless you have an Area ${badge.areas.join(' / ')} permit`}
            </Text>
          )}
        </>
      )}
      {badge.kind === 'time-limit' && (
        <>
          <View style={styles.timeLimitBadge}>
            <Text style={styles.timeLimitBadgeText}>{badge.timeLimit.label} LIMIT</Text>
          </View>
          {badge.timeLimit.when && <Text style={styles.detailText}>{badge.timeLimit.when}</Text>}
        </>
      )}
      {badge.kind === 'none' && (
        <Text style={styles.neutralText}>{'✅ No permit required'}</Text>
      )}
    </View>
  );
}

function StreetCleaningCard({ sweeping }: { sweeping: NearbyResponse['sweeping'] }) {
  const urgency = sweepingUrgencyStyle(nextSweeping(sweeping));
  return (
    <View style={[styles.card, { borderColor: urgency.color }]}>
      <Text style={styles.cardLabel}>STREET CLEANING</Text>
      <Text style={[styles.urgencyText, { color: urgency.color }]}>
        {urgency.emoji} {urgency.label}
      </Text>
    </View>
  );
}

function StreetGradeCard() {
  return (
    <View style={[styles.card, styles.cardDisabled]}>
      <Text style={styles.cardLabel}>STREET GRADE</Text>
      <Text style={styles.neutralText}>{'\u{1F6A7} Coming soon'}</Text>
    </View>
  );
}

function sideLabel(blockside: string | null): string {
  if (!blockside) return 'This side of the street';
  // DataSF writes diagonal sides as "NorthEast"; show "North-east".
  const readable = blockside.replace(/([a-z])([A-Z])/, (_, a: string, b: string) => `${a}-${b.toLowerCase()}`);
  return `${readable} side of the street`;
}

function showStreetPicker(candidates: string[], onSelect: (name: string) => void) {
  Alert.alert('Not the right street?', 'Pick the correct one:', [
    ...candidates.map((name) => ({ text: name, onPress: () => onSelect(name) })),
    { text: 'Cancel', style: 'cancel' as const },
  ]);
}

export default function HereScreen() {
  const { state, data, coords, street, lowAccuracy, error, refresh, selectStreet, selectSide } = useHere();

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      {(state === 'requesting-permission' || state === 'locating' || state === 'loading') && (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={SpotOnColors.navy} />
          <Text style={styles.statusText}>
            {state === 'requesting-permission' && 'Requesting location access...'}
            {state === 'locating' && 'Finding your location...'}
            {state === 'loading' && 'Checking the rules here...'}
          </Text>
        </View>
      )}

      {state === 'error' && (
        <View style={styles.centered}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable style={styles.retryButton} onPress={refresh}>
            <Text style={styles.retryButtonText}>Try Again</Text>
          </Pressable>
        </View>
      )}

      {state === 'ready' && data && coords && (
        <ScrollView contentContainerStyle={styles.content}>
          <MapThumbnail coords={coords} data={data} />

          <Text style={styles.corridor}>{street ?? 'Unknown street'}</Text>
          {data.candidates.length > 1 && (
            <Pressable onPress={() => showStreetPicker(data.candidates, selectStreet)}>
              <Text style={styles.fixLink}>{'Not this street? Tap to fix'}</Text>
            </Pressable>
          )}
          {data.side && (
            <View style={styles.sideRow}>
              <Text style={styles.sideText}>{sideLabel(data.blockside)}</Text>
              {data.other_side && (
                <Pressable onPress={() => selectSide(data.other_side!.side)} hitSlop={8}>
                  <Text style={styles.fixLink}>
                    {data.other_side.blockside ? `Switch to ${data.other_side.blockside.toLowerCase()} side` : 'Switch side'}
                  </Text>
                </Pressable>
              )}
            </View>
          )}
          {lowAccuracy && (
            <Text style={styles.warningText}>
              {'Low GPS accuracy — go outside or near a window for a more reliable result.'}
            </Text>
          )}

          <PermitZoneCard badge={getPermitBadge(data.regulations)} />
          <StreetCleaningCard sweeping={data.sweeping} />
          <StreetGradeCard />

          <Pressable style={styles.refreshButton} onPress={refresh}>
            <Text style={styles.refreshButtonText}>Refresh</Text>
          </Pressable>

          <Text style={styles.disclaimer}>
            {
              'Based on SF open data. Always check posted street signage — this can be out of date or incomplete.'
            }
          </Text>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: SpotOnColors.background },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, paddingHorizontal: 32 },
  statusText: { color: SpotOnColors.navyMuted, fontSize: 15 },
  errorText: { color: SpotOnColors.red, fontSize: 15, textAlign: 'center' },
  retryButton: { backgroundColor: SpotOnColors.navy, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10 },
  retryButtonText: { color: 'white', fontWeight: '600' },
  content: { padding: 20, gap: 14 },
  mapContainer: {
    height: 160,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: SpotOnColors.border,
  },
  map: { flex: 1 },
  corridor: { color: SpotOnColors.navy, fontSize: 28, fontWeight: '700' },
  warningText: { color: SpotOnColors.orange, fontSize: 13 },
  fixLink: { color: SpotOnColors.highlight, fontSize: 13, fontWeight: '600', marginBottom: 4 },
  card: {
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: SpotOnColors.border,
    backgroundColor: SpotOnColors.surface,
    padding: 16,
    gap: 10,
  },
  cardDisabled: { opacity: 0.6 },
  cardLabel: {
    color: SpotOnColors.navyMuted,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  sideRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
  sideText: { color: SpotOnColors.navyMuted, fontSize: 15, fontWeight: '600' },
  detailText: { color: SpotOnColors.navyMuted, fontSize: 14 },
  permitRow: { flexDirection: 'row', gap: 8 },
  neutralText: { color: SpotOnColors.navy, fontSize: 16, fontWeight: '600' },
  urgencyText: { fontSize: 16, fontWeight: '700' },
  permitCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: SpotOnColors.red,
    alignItems: 'center',
    justifyContent: 'center',
  },
  permitCircleText: { color: 'white', fontSize: 26, fontWeight: '800' },
  timeLimitBadge: {
    alignSelf: 'flex-start',
    borderRadius: 8,
    borderWidth: 2,
    borderColor: SpotOnColors.navy,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  timeLimitBadgeText: { color: SpotOnColors.navy, fontSize: 16, fontWeight: '800' },
  refreshButton: {
    alignSelf: 'center',
    backgroundColor: SpotOnColors.surface,
    borderWidth: 1,
    borderColor: SpotOnColors.border,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
    marginTop: 4,
  },
  refreshButtonText: { color: SpotOnColors.navy, fontWeight: '600' },
  disclaimer: { color: SpotOnColors.gray, fontSize: 11, textAlign: 'center', marginTop: 8 },
});
