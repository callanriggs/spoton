import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useHere } from '@/hooks/use-here';
import { formatMeter, formatRegulation, formatSweeping } from '@/lib/format-rules';

function Section({ title, bullets, emptyText }: { title: string; bullets: string[]; emptyText: string }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {bullets.length === 0 ? (
        <Text style={styles.emptyText}>{emptyText}</Text>
      ) : (
        bullets.map((bullet, i) => (
          <Text key={i} style={styles.bullet}>
            {'• '}
            {bullet}
          </Text>
        ))
      )}
    </View>
  );
}

export default function HereScreen() {
  const { state, data, street, lowAccuracy, error, refresh } = useHere();

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      {(state === 'requesting-permission' || state === 'locating' || state === 'loading') && (
        <View style={styles.centered}>
          <ActivityIndicator size="large" />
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

      {state === 'ready' && data && (
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.corridor}>{street ?? 'Unknown street'}</Text>
          <Text style={styles.subtitle}>Here's what applies right where you're standing</Text>
          {lowAccuracy && (
            <Text style={styles.warningText}>
              {'Low GPS accuracy — go outside or near a window for a more reliable result.'}
            </Text>
          )}

          <Section
            title="Street Cleaning"
            bullets={formatSweeping(data.sweeping)}
            emptyText="No street cleaning schedule found nearby."
          />
          <Section
            title="Regulations"
            bullets={data.regulations.map(formatRegulation)}
            emptyText="No time limit or permit regulation found nearby."
          />
          <Section
            title="Metered Parking"
            bullets={data.meters.map(formatMeter)}
            emptyText="No meter found nearby — likely unmetered, but check signage."
          />

          <Pressable style={styles.refreshButton} onPress={refresh}>
            <Text style={styles.refreshButtonText}>Refresh</Text>
          </Pressable>

          <Text style={styles.disclaimer}>
            Based on SF open data. Always check posted street signage — this can be out of date or
            incomplete.
          </Text>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0B0F14' },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, paddingHorizontal: 32 },
  statusText: { color: '#AAB4BE', fontSize: 15 },
  errorText: { color: '#FF8A80', fontSize: 15, textAlign: 'center' },
  retryButton: { backgroundColor: '#1E66F5', paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10 },
  retryButtonText: { color: 'white', fontWeight: '600' },
  content: { padding: 20, gap: 8 },
  corridor: { color: 'white', fontSize: 30, fontWeight: '700' },
  subtitle: { color: '#AAB4BE', fontSize: 14, marginBottom: 12 },
  warningText: { color: '#F4B740', fontSize: 13, marginBottom: 12 },
  section: { marginBottom: 20 },
  sectionTitle: { color: '#8FD3A8', fontSize: 13, fontWeight: '700', textTransform: 'uppercase', marginBottom: 6 },
  bullet: { color: 'white', fontSize: 15, lineHeight: 22 },
  emptyText: { color: '#6B7684', fontSize: 14, fontStyle: 'italic' },
  refreshButton: {
    alignSelf: 'center',
    backgroundColor: '#1A2129',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
    marginTop: 8,
  },
  refreshButtonText: { color: 'white', fontWeight: '600' },
  disclaimer: { color: '#6B7684', fontSize: 11, textAlign: 'center', marginTop: 20 },
});
