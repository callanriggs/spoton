import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline, type Region } from 'react-native-maps';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CurbCard, CurbStrip } from '@/components/curb';
import { StreetPicker } from '@/components/street-picker';
import { SpotOnColors } from '@/constants/colors';
import { PERMIT_AREA_TEXT_COLOR, permitAreaColor } from '@/constants/permit-area-colors';
import { useHere } from '@/hooks/use-here';
import { lineStringToCoords, multiLineStringToCoordsList } from '@/lib/geo';
import { getPermitBadge, type PermitBadge } from '@/lib/permit-badge';
import type { NearbyResponse } from '@/lib/api';
import { curbView } from '@/lib/curb';
import { appNow, HIDE_TEST_BANNERS, TEST_DATE } from '@/lib/clock';
import { type Holiday, sfHoliday } from '@/lib/holidays';
import { type CleaningStatus, cleaningStatus, formatShortDate } from '@/lib/street-cleaning';
import { type GradeView, gradeView } from '@/lib/street-grade';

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
      {/* The map can't rotate, so north is always up. */}
      <View style={styles.compass} pointerEvents="none">
        <Text style={styles.compassArrow}>▲</Text>
        <Text style={styles.compassN}>N</Text>
      </View>
    </View>
  );
}

function PermitZoneCard({ badge, holiday }: { badge: PermitBadge; holiday: Holiday | null }) {
  const limited = (badge.kind === 'permit' && badge.timeLimit) || badge.kind === 'time-limit';
  return (
    <View style={styles.card}>
      <Text style={styles.cardLabel}>PARKING PERMIT ZONE</Text>
      {holiday && limited && (
        <Text style={[styles.urgencyText, { color: SpotOnColors.green }]}>
          {`✅ Time limits aren't enforced today (${holiday.name})`}
        </Text>
      )}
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

/** What SFMTA relaxes today, in one line (lib/holidays.ts has the rules). */
function HolidayBanner({ holiday }: { holiday: Holiday }) {
  const relaxed =
    holiday.tier === 'full'
      ? "Street cleaning, meters and time limits aren't enforced today."
      : "Daytime street cleaning and time limits aren't enforced today. Meters are.";
  return (
    <View style={styles.holidayBanner}>
      <Text style={styles.holidayTitle}>{`🎉 ${holiday.name}`}</Text>
      <Text style={styles.detailText}>{`${relaxed} Red, blue and no-parking zones still are.`}</Text>
    </View>
  );
}

interface CleaningView {
  color: string;
  headline: string;
  details: string[];
}

/** Short, decisive messages. A block (or side) that's off the city's schedule while
 * the rest of the street is on it is called as "OK to park": that's what it almost
 * always means (confirmed on Chestnut St, Van Ness-Polk), and the user prefers a
 * clear call over hedging. Only genuinely unknown cases stay gray. */
function cleaningView(status: CleaningStatus): CleaningView {
  switch (status.kind) {
    case 'scheduled': {
      const when = `${formatShortDate(status.date)} · ${status.window}`;
      // A regular cleaning day lost to a holiday, so the user isn't left wondering.
      const skipped = status.skipped ? [`No cleaning ${formatShortDate(status.skipped.date)} (${status.skipped.name})`] : [];
      const details = [...skipped, ...(status.daysUntil > 1 ? [`Next: ${when}`] : []), ...status.schedule];
      if (status.inProgress) {
        return { color: SpotOnColors.red, headline: `\u{1F6A8} Street cleaning now (${status.window})`, details: status.schedule };
      }
      if (status.daysUntil === 0) {
        return { color: SpotOnColors.red, headline: `\u{1F6A8} Street cleaning today, ${status.window}`, details: [...skipped, ...status.schedule] };
      }
      if (status.daysUntil === 1) {
        return { color: SpotOnColors.orange, headline: `⚠️ Street cleaning tomorrow, ${status.window}`, details: [...skipped, ...status.schedule] };
      }
      if (status.daysUntil <= 3) {
        return { color: SpotOnColors.yellow, headline: `⏳ Street cleaning in ${status.daysUntil} days`, details };
      }
      return { color: SpotOnColors.green, headline: `✅ Next street cleaning in ${status.daysUntil} days`, details };
    }
    case 'not-listed-this-side':
    case 'block-not-on-schedule':
      return { color: SpotOnColors.green, headline: '✅ No street cleaning — OK to park', details: [] };
    case 'no-upcoming':
      return { color: SpotOnColors.gray, headline: '❔ No upcoming cleaning found', details: status.schedule };
    case 'street-not-on-schedule':
    case 'no-data':
      return { color: SpotOnColors.gray, headline: '❔ No cleaning schedule found', details: ['Check the posted signs.'] };
  }
}

function StreetCleaningCard({ status }: { status: CleaningStatus }) {
  const view = cleaningView(status);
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

/** In place of the rule cards when the picked street isn't near enough to tell: the
 * rules here belong to a different street, so showing them under this name would be
 * wrong. */
function StreetNotNearbyCard({ street }: { street: string | null }) {
  return (
    <View style={styles.card}>
      <Text style={[styles.neutralText, { color: SpotOnColors.navyMuted }]}>
        {`\u{1F4CD} Too far from ${street ?? 'this street'} to tell`}
      </Text>
      <Text style={styles.detailText}>{'Move closer to it, or pick another street.'}</Text>
    </View>
  );
}

function StreetGradeCard({ view }: { view: GradeView }) {
  const color =
    view.kind === 'curb' ? SpotOnColors.orange : view.kind === 'flat' ? SpotOnColors.green : SpotOnColors.gray;
  return (
    <View style={[styles.card, { borderColor: color }]}>
      <Text style={styles.cardLabel}>STREET GRADE</Text>
      {view.kind === 'curb' && (
        <>
          <View style={styles.gradeRow}>
            <Text style={[styles.urgencyText, styles.gradeHeadline, { color }]}>{'⛰️ Curb your wheels'}</Text>
            <Text style={[styles.gradePercent, { color }]}>{view.percent}</Text>
          </View>
          {view.downhill && <Text style={styles.detailText}>{view.downhill}</Text>}
          <Text style={styles.detailText}>{'Facing downhill: wheels toward the curb. Uphill: away from it.'}</Text>
        </>
      )}
      {view.kind === 'flat' && (
        <View style={styles.gradeRow}>
          <Text style={[styles.urgencyText, styles.gradeHeadline, { color }]}>{'✅ Flat — no need to curb'}</Text>
          <Text style={[styles.gradePercent, { color }]}>{view.percent}</Text>
        </View>
      )}
      {view.kind === 'unknown' && (
        <Text style={[styles.neutralText, { color: SpotOnColors.navyMuted }]}>{'❔ Grade unknown — curb your wheels if it slopes'}</Text>
      )}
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
  // Today's SF parking holiday, if any: it relaxes cleaning, time limits and some curbs.
  const now = appNow();
  const holiday = sfHoliday(now);
  // What the curb says right now (re-worked out on each render, i.e. each lookup).
  const curb = data && data.street_found !== false ? curbView(data.curb, now) : null;

  const busy = state === 'requesting-permission' || state === 'locating' || state === 'loading';
  // Pull down to refresh. The pull spinner shows only for a refresh the user pulled
  // for; other updates (switching side or street) keep the inline "Updating" row.
  const [pulled, setPulled] = useState(false);
  if (pulled && !busy) setPulled(false);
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
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={pulled && busy}
              onRefresh={() => {
                setPulled(true);
                refresh();
              }}
              tintColor={SpotOnColors.navy}
            />
          }>
          {busy && !pulled && (
            <View style={styles.updatingRow}>
              <ActivityIndicator size="small" color={SpotOnColors.navy} />
              <Text style={styles.statusText}>{statusMessage}</Text>
            </View>
          )}
          {TEST_DATE && !HIDE_TEST_BANNERS && (
            <Text style={styles.testBanner}>{`TEST DATE (EXPO_PUBLIC_TEST_DATE) — ${TEST_DATE.toLocaleString()}`}</Text>
          )}
          {holiday && <HolidayBanner holiday={holiday} />}
          {usingTestLocation && !HIDE_TEST_BANNERS && (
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
                  <Pressable onPress={() => selectSide(data.other_side!.blockside ?? data.other_side!.side)} hitSlop={8}>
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

            {data.street_found !== false && data.curb && <CurbStrip curb={data.curb} />}

            {data.street_found === false ? (
              <StreetNotNearbyCard street={street} />
            ) : (
              <>
                {curb && <CurbCard view={curb} />}
                {/* When the curb itself rules parking out, permit and cleaning are moot. */}
                <View style={[styles.results, curb?.blocking && styles.moot]}>
                  <PermitZoneCard badge={getPermitBadge(data.regulations)} holiday={holiday} />
                  <StreetCleaningCard status={cleaningStatus(data, now)} />
                </View>
              </>
            )}
            {data.street_found !== false && <StreetGradeCard view={gradeView(data)} />}
          </View>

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
  content: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16, gap: 12 },
  results: { gap: 12 },
  resultsStale: { opacity: 0.45 },
  moot: { opacity: 0.4 },
  holidayBanner: {
    borderRadius: 14,
    backgroundColor: '#EAF6EF',
    borderWidth: 1,
    borderColor: SpotOnColors.green,
    padding: 12,
    gap: 4,
  },
  holidayTitle: { color: SpotOnColors.green, fontSize: 16, fontWeight: '800' },
  updatingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  mapContainer: {
    height: 136,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: SpotOnColors.border,
  },
  map: { flex: 1 },
  compass: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    borderWidth: 1,
    borderColor: SpotOnColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compassArrow: { color: SpotOnColors.red, fontSize: 8, lineHeight: 9 },
  compassN: { color: SpotOnColors.navy, fontSize: 11, fontWeight: '800', lineHeight: 12 },
  corridor: { color: SpotOnColors.navy, fontSize: 28, fontWeight: '700' },
  warningText: { color: SpotOnColors.orange, fontSize: 13 },
  fixLink: { color: SpotOnColors.highlight, fontSize: 13, fontWeight: '600', marginBottom: 4 },
  card: {
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: SpotOnColors.border,
    backgroundColor: SpotOnColors.surface,
    padding: 14,
    gap: 8,
  },
  gradeRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
  gradeHeadline: { flexShrink: 1 },
  gradePercent: { fontSize: 28, fontWeight: '800' },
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
  disclaimer: { color: SpotOnColors.gray, fontSize: 11, textAlign: 'center', marginTop: 2 },
});
