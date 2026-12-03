import { StyleSheet, Text, View } from 'react-native';

import { SpotOnColors } from '@/constants/colors';
import type { Curb, CurbKind } from '@/lib/api';
import { CURB_KIND_COLORS, CURB_KIND_LABELS, type CurbTone, type CurbView, stripLayout } from '@/lib/curb';

const TONE_COLORS: Record<CurbTone, string> = {
  red: SpotOnColors.red,
  yellow: SpotOnColors.orange,
  blue: '#2F6FD6',
  green: SpotOnColors.green,
  gray: SpotOnColors.navyMuted,
};

/** "VAN NESS AVE" -> "Van Ness Ave". */
function streetLabel(name: string | null): string {
  return (name ?? '').toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b0+(\d)/g, '$1');
}

/** The verdict for the stretch of curb the user is at. */
export function CurbCard({ view }: { view: CurbView }) {
  const color = TONE_COLORS[view.tone];
  return (
    <View style={[styles.card, { borderColor: color }]}>
      <Text style={styles.cardLabel}>THIS CURB</Text>
      <Text style={[styles.headline, { color }]}>{view.headline}</Text>
      {view.details.map((line) => (
        <Text key={line} style={styles.detail}>
          {line}
        </Text>
      ))}
    </View>
  );
}

/** The user's side of the block, end to end, curb by curb, with a marker where the
 * user is. Shown whenever there's curb data, so a user near a zone edge can see what's
 * either side of them. */
export function CurbStrip({ curb }: { curb: Curb }) {
  const length = curb.length_m || 1;
  // Laid out like a map: west (or south) on the left.
  const layout = stripLayout(curb);
  const atPercent = Math.max(0, Math.min(100, (layout.at_m / length) * 100));
  // Legend: the kinds on this face, most curb first, ordinary parking left out.
  const totals = new Map<CurbKind, number>();
  for (const z of curb.zones) totals.set(z.kind, (totals.get(z.kind) ?? 0) + (z.end_m - z.start_m));
  const legend = [...totals.entries()]
    .filter(([kind, total]) => kind !== 'parking' && total >= 1)
    .sort((a, b) => b[1] - a[1])
    .map(([kind]) => kind);

  return (
    <View style={styles.strip}>
      <Text style={styles.cardLabel}>YOUR SIDE OF THE BLOCK</Text>
      <View style={styles.barRow}>
        <Text style={styles.compass}>{layout.left.dir ?? ''}</Text>
        <View style={styles.barWrap}>
          <View style={styles.bar}>
            {layout.zones.map((z, i) => (
              <View
                key={i}
                style={[
                  styles.segment,
                  {
                    left: `${(z.start_m / length) * 100}%`,
                    width: `${Math.max(0.6, ((z.end_m - z.start_m) / length) * 100)}%`,
                    backgroundColor: CURB_KIND_COLORS[z.kind],
                  },
                ]}
              />
            ))}
          </View>
          <View style={[styles.marker, { left: `${atPercent}%` }]} />
        </View>
        <Text style={styles.compass}>{layout.right.dir ?? ''}</Text>
      </View>
      <View style={styles.ends}>
        <Text style={styles.endLabel}>{streetLabel(layout.left.street)}</Text>
        <Text style={styles.endLabel}>{streetLabel(layout.right.street)}</Text>
      </View>
      {legend.length > 0 && (
        <View style={styles.legend}>
          {['parking' as CurbKind, ...legend].map((kind) => (
            <View key={kind} style={styles.legendItem}>
              <View style={[styles.swatch, { backgroundColor: CURB_KIND_COLORS[kind] }]} />
              <Text style={styles.legendText}>{CURB_KIND_LABELS[kind]}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: SpotOnColors.border,
    backgroundColor: SpotOnColors.surface,
    padding: 16,
    gap: 10,
  },
  cardLabel: { color: SpotOnColors.navyMuted, fontSize: 12, fontWeight: '700', letterSpacing: 0.5 },
  headline: { fontSize: 18, fontWeight: '800' },
  detail: { color: SpotOnColors.navyMuted, fontSize: 14 },
  strip: { gap: 6 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  compass: { width: 14, textAlign: 'center', color: SpotOnColors.navy, fontSize: 14, fontWeight: '800' },
  barWrap: { flex: 1, height: 26, justifyContent: 'center' },
  bar: {
    height: 14,
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: SpotOnColors.border,
    borderWidth: 1,
    borderColor: 'rgba(15, 42, 74, 0.2)',
  },
  segment: { position: 'absolute', top: 0, bottom: 0 },
  marker: {
    position: 'absolute',
    width: 16,
    height: 16,
    marginLeft: -8,
    borderRadius: 8,
    backgroundColor: SpotOnColors.navy,
    borderWidth: 3,
    borderColor: 'white',
  },
  ends: { flexDirection: 'row', justifyContent: 'space-between', marginHorizontal: 22 },
  endLabel: { color: SpotOnColors.navyMuted, fontSize: 12, fontWeight: '600' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  swatch: { width: 12, height: 12, borderRadius: 3, borderWidth: 1, borderColor: 'rgba(15, 42, 74, 0.2)' },
  legendText: { color: SpotOnColors.navyMuted, fontSize: 12 },
});
