import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline, type Region } from 'react-native-maps';
import { SafeAreaView } from 'react-native-safe-area-context';

import { StreetPicker } from '@/components/street-picker';
import { SpotOnColors } from '@/constants/colors';
import { PERMIT_AREA_TEXT_COLOR, permitAreaColor } from '@/constants/permit-area-colors';
import { useHere } from '@/hooks/use-here';
import { lineStringToCoords, multiLineStringToCoordsList } from '@/lib/geo';
import { getPermitBadge, type PermitBadge } from '@/lib/permit-badge';
import type { NearbyResponse } from '@/lib/api';
import { type CleaningStatus, cleaningStatus, formatShortDate } from '@/lib/street-cleaning';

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

  // Highlight the block we matched, or failing that the nearest regulation's shape.
  const highlightSegments: { latitude: number; longitude: number }[][] = data.line
    ? [lineStringToCoords(data.line)]
    : data.regulations[0]
      ? multiLineStringToCoordsList(data.regulations[0].shape)
      : [];
  const highlightKey = data.cnn ?? data.regulations[0]?.objectid ?? 'none';

  const mapRef = useRef<MapView>(null);

  return (
    <View style={styles.mapContainer}>
      <MapView
        // A new block gets a brand-new map: swapping the highlight Polyline inside a
        // live map didn't reliably redraw on device (the old street stayed shown).
        key={highlightKey}
        ref={mapRef}
        style={styles.map}
        region={region}
        // The native map can receive `region` before it has been laid out, ignore it,
        // and fall back to its default whole-Bay-Area view -- and since the prop value
        // then never changes, it's never re-sent. Re-apply it once the map is ready.
        onMapReady={() => mapRef.current?.animateToRegion(region, 0)}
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
            {[badge.area, ...badge.alsoAccepted].map((area) => (
              <View key={area} style={[styles.permitCircle, { backgroundColor: permitAreaColor(area) }]}>
                <Text style={[styles.permitCircleText, { color: PERMIT_AREA_TEXT_COLOR }]}>{area}</Text>
              </View>
            ))}
          </View>
          {badge.timeLimit && (
            <Text style={styles.detailText}>
              {`${badge.timeLimit.label} limit${badge.timeLimit.when ? `, ${badge.timeLimit.when}` : ''}, unless you have an Area ${[badge.area, ...badge.alsoAccepted].join(' or ')} permit`}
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
      {badge.kind === 'no-data' && (
        <>
          <Text style={[styles.neutralText, { color: SpotOnColors.navyMuted }]}>
            {'No permit zone or time limit on record'}
          </Text>
          <Text style={styles.detailText}>{'Check the posted signs before leaving your car.'}</Text>
        </>
      )}
    </View>
  );
}

interface CleaningView {
  color: string;
  headline: string;
  details: string[];
}

function sideName(blockside: string | null): string {
  return blockside ? `the ${blockside.toLowerCase()} side` : 'this side';
}

/** Only a real scheduled date gets an urgency color (green included). Every "we don't
 * know" state is gray, so missing data never looks like the all-clear. */
function cleaningView(status: CleaningStatus, street: string | null): CleaningView {
  switch (status.kind) {
    case 'scheduled': {
      const when = `${formatShortDate(status.date)} · ${status.window}`;
      const details = [...(status.daysUntil > 1 ? [`Next: ${when}`] : []), ...status.schedule];
      if (status.inProgress) {
        return { color: SpotOnColors.red, headline: `\u{1F6A8} Street cleaning now (${status.window})`, details: status.schedule };
      }
      if (status.daysUntil === 0) {
        return { color: SpotOnColors.red, headline: `\u{1F6A8} Street cleaning today, ${status.window}`, details: status.schedule };
      }
      if (status.daysUntil === 1) {
        return { color: SpotOnColors.orange, headline: `⚠️ Street cleaning tomorrow, ${status.window}`, details: status.schedule };
      }
      if (status.daysUntil <= 3) {
        return { color: SpotOnColors.yellow, headline: `⏳ Street cleaning in ${status.daysUntil} days`, details };
      }
      return { color: SpotOnColors.green, headline: `✅ Next street cleaning in ${status.daysUntil} days`, details };
    }
    case 'no-upcoming':
      return {
        color: SpotOnColors.gray,
        headline: '❔ Couldn’t work out the next cleaning date',
        details: [...status.schedule, 'Check the posted signs.'],
      };
    case 'not-listed-this-side':
      return {
        color: SpotOnColors.gray,
        headline: `No street cleaning listed for ${sideName(status.side)}`,
        details: [
          `${status.otherSide ? `The ${status.otherSide.toLowerCase()} side` : 'The other side'} does have cleaning. Make sure the side shown above is the side you parked on.`,
        ],
      };
    case 'block-not-on-schedule':
      return {
        color: SpotOnColors.gray,
        headline: `This block${street ? ` of ${street}` : ''} isn’t on the city’s street cleaning schedule`,
        details: [
          'Other blocks of this street are, so this one most likely isn’t swept. Check the posted signs to be sure.',
        ],
      };
    case 'street-not-on-schedule':
      return {
        color: SpotOnColors.gray,
        headline: `${street ?? 'This street'} isn’t on the city’s street cleaning schedule`,
        details: [
          'Usually that means it isn’t swept, but it can also be a street the city names differently. Check the posted signs.',
        ],
      };
    case 'no-data':
      return {
        color: SpotOnColors.gray,
        headline: '❔ No street cleaning data for this street',
        details: ['Check the posted signs before leaving your car.'],
      };
  }
}

function StreetCleaningCard({ status, street }: { status: CleaningStatus; street: string | null }) {
  const view = cleaningView(status, street);
  return (
    <View style={[styles.card, { borderColor: view.color }]}>
      <Text style={styles.cardLabel}>STREET CLEANING</Text>
      <Text style={[styles.urgencyText, { color: view.color === SpotOnColors.gray ? SpotOnColors.navyMuted : view.color }]}>
        {view.headline}
      </Text>
      {view.details.map((line) => (
        <Text key={line} style={styles.detailText}>
          {line}
        </Text>
      ))}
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

export default function HereScreen() {
  const {
    state,
    data,
    coords,
    street,
    streetOverridden,
    lowAccuracy,
    usingTestLocation,
    error,
    refresh,
    selectStreet,
    autoDetectStreet,
    selectSide,
  } = useHere();
  const [pickerOpen, setPickerOpen] = useState(false);

  // Once there's a result on screen, keep it there through re-lookups (street or side
  // switch, Refresh) and show a small "updating" note instead of a full-screen
  // spinner -- tearing the screen down also recreated the map each time.
  const busy = state === 'requesting-permission' || state === 'locating' || state === 'loading';
  const showContent = state !== 'error' && data !== null && coords !== null;
  const statusMessage =
    state === 'requesting-permission'
      ? 'Requesting location access...'
      : state === 'locating'
        ? 'Finding your location...'
        : 'Checking the rules here...';

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      {busy && !showContent && (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={SpotOnColors.navy} />
          <Text style={styles.statusText}>{statusMessage}</Text>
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

      {showContent && (
        <ScrollView contentContainerStyle={styles.content}>
          {busy && (
            <View style={styles.updatingRow}>
              <ActivityIndicator size="small" color={SpotOnColors.navy} />
              <Text style={styles.statusText}>{statusMessage}</Text>
            </View>
          )}
          {usingTestLocation && (
            <Text style={styles.testBanner}>{'TEST LOCATION (EXPO_PUBLIC_TEST_LOCATION) — not your real GPS'}</Text>
          )}
          <View style={[styles.results, busy && styles.resultsStale]} pointerEvents={busy ? 'none' : 'auto'}>
            <MapThumbnail coords={coords} data={data} />

            <Text style={styles.corridor}>{street ?? 'Unknown street'}</Text>
            {(data.candidates.length > 1 || streetOverridden) && (
              <Pressable onPress={() => setPickerOpen(true)} hitSlop={8}>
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
            <StreetCleaningCard status={cleaningStatus(data)} street={street} />
            <StreetGradeCard />
          </View>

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

      <StreetPicker
        visible={pickerOpen}
        candidates={data?.candidates ?? []}
        current={data?.corridor ?? null}
        overridden={streetOverridden}
        onSelect={(name) => {
          setPickerOpen(false);
          selectStreet(name);
        }}
        onAutoDetect={() => {
          setPickerOpen(false);
          autoDetectStreet();
        }}
        onClose={() => setPickerOpen(false)}
      />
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
  results: { gap: 14 },
  resultsStale: { opacity: 0.45 },
  updatingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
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
  testBanner: {
    backgroundColor: SpotOnColors.orange,
    color: 'white',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
    paddingVertical: 6,
    borderRadius: 8,
    overflow: 'hidden',
  },
  sideRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
  sideText: { color: SpotOnColors.navyMuted, fontSize: 15, fontWeight: '600' },
  detailText: { color: SpotOnColors.navyMuted, fontSize: 14 },
  neutralText: { color: SpotOnColors.navy, fontSize: 16, fontWeight: '600' },
  urgencyText: { fontSize: 16, fontWeight: '700' },
  permitRow: { flexDirection: 'row', gap: 8 },
  permitCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    // The map's fills are light (yellow, pale pink); an outline keeps them visible on
    // the card's light background.
    borderWidth: 1.5,
    borderColor: 'rgba(15, 42, 74, 0.25)',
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
