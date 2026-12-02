import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SpotOnColors } from '@/constants/colors';

type Props = {
  visible: boolean;
  /** Nearby streets from the server, nearest first. */
  candidates: string[];
  /** The street the current result is for (DataSF spelling, e.g. "Chestnut St"). */
  current: string | null;
  /** True when the user picked the street by hand, rather than it being detected. */
  overridden: boolean;
  onSelect: (name: string) => void;
  onAutoDetect: () => void;
  onClose: () => void;
};

/** "Not this street?" list. A modal rather than Alert.alert: Android's alert shows
 * at most three buttons and silently drops the rest, which hid streets (including the
 * one you'd want to go back to). */
export function StreetPicker({ visible, candidates, current, overridden, onSelect, onAutoDetect, onClose }: Props) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <SafeAreaView edges={['bottom']} style={styles.sheet}>
        <Text style={styles.title}>Which street are you on?</Text>
        <ScrollView style={styles.list}>
          {overridden && (
            <Option
              label="Auto-detect from my location"
              detail="Go back to the street your phone detected"
              onPress={onAutoDetect}
            />
          )}
          {candidates.map((name) => (
            <Option key={name} label={name} selected={name === current} onPress={() => onSelect(name)} />
          ))}
        </ScrollView>
        <Pressable style={styles.cancel} onPress={onClose}>
          <Text style={styles.cancelText}>Cancel</Text>
        </Pressable>
      </SafeAreaView>
    </Modal>
  );
}

function Option({
  label,
  detail,
  selected = false,
  onPress,
}: {
  label: string;
  detail?: string;
  selected?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={({ pressed }) => [styles.option, pressed && styles.optionPressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}>
      <View style={styles.optionTextColumn}>
        <Text style={[styles.optionLabel, selected && styles.optionLabelSelected]}>{label}</Text>
        {detail && <Text style={styles.optionDetail}>{detail}</Text>}
      </View>
      {selected && <Text style={styles.check}>✓</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15, 42, 74, 0.35)' },
  sheet: {
    backgroundColor: SpotOnColors.background,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingTop: 18,
    paddingHorizontal: 20,
    maxHeight: '70%',
  },
  title: { color: SpotOnColors.navy, fontSize: 18, fontWeight: '700', marginBottom: 8 },
  list: { flexGrow: 0 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: SpotOnColors.border,
  },
  optionPressed: { backgroundColor: SpotOnColors.surface },
  optionTextColumn: { flex: 1, gap: 2 },
  optionLabel: { color: SpotOnColors.navy, fontSize: 16 },
  optionLabelSelected: { fontWeight: '700' },
  optionDetail: { color: SpotOnColors.navyMuted, fontSize: 13 },
  check: { color: SpotOnColors.highlight, fontSize: 18, fontWeight: '700' },
  cancel: { alignItems: 'center', paddingVertical: 16 },
  cancelText: { color: SpotOnColors.highlight, fontSize: 16, fontWeight: '600' },
});
