import type { ReceivedCapsule } from '@tc/contracts';
import { useCallback } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CapsuleRow } from '../../../src/components/capsule-row';
import { EmptyState } from '../../../src/components/empty-state';
import { ErrorState } from '../../../src/components/error-state';
import { LoadingState } from '../../../src/components/loading-state';
import { fromReceivedCapsule } from '../../../src/lib/capsule-row-model';
import { colors, fontSize, fontWeight, space } from '../../../src/lib/tokens';
import { useReceivedCapsules } from '../../../src/lib/use-received-capsules';

/**
 * Section order and headings match web's Received page exactly
 * (apps/web/src/app/(app)/received/page.tsx's `SECTION_HEADING` and
 * `sections` array) — not invented here. A section with no items is
 * omitted entirely rather than shown empty, same as web.
 */
const SECTION_ORDER: ReceivedCapsule['section'][] = ['waiting', 'upcoming', 'opened'];
const SECTION_HEADING: Record<ReceivedCapsule['section'], string> = {
  waiting: 'Ready to open',
  upcoming: 'Still sealed',
  opened: 'Opened',
};

/**
 * `GET /received` is deliberately unpaginated (returns the caller's
 * complete inbox in one response — see use-received-capsules.ts), so a
 * plain `ScrollView` over the mapped rows is enough; there is no next page
 * to fetch and no list large enough here to need `FlatList`'s
 * virtualization. This also keeps the screen renderable end-to-end under
 * react-test-renderer with the project's existing minimal `react-native`
 * mock, with no separate mock needed for a virtualized list component.
 */
export default function ReceivedTab() {
  const insets = useSafeAreaInsets();
  const { state, retry } = useReceivedCapsules();
  /**
   * There is nothing to navigate to: a received capsule opens only through its
   * recipient link, which holds the access token and the key. The API stores
   * neither, and `/capsules/:id` is for the owner. Web's Received offers no
   * "open" either.
   */
  const explainOpening = useCallback(() => {
    Alert.alert(
      'Open it with your link',
      'This capsule opens from the link the sender gave you. The link holds the key, so it cannot be opened from this list.',
    );
  }, []);

  return (
    <View style={styles.container}>
      <Text style={[styles.title, { paddingTop: insets.top + space[6] }]} accessibilityRole="header">
        Received
      </Text>

      {state.status === 'loading' && <LoadingState message="Loading what's been sent to you…" />}

      {state.status === 'error' && <ErrorState message="We couldn't load what's been sent to you." onRetry={retry} />}

      {state.status === 'ready' && state.items.length === 0 && (
        <EmptyState title="Nothing has been sent to you yet." />
      )}

      {state.status === 'ready' && state.items.length > 0 && (
        <ScrollView contentContainerStyle={styles.list}>
          {SECTION_ORDER.map((section) => {
            const sectionItems = state.items.filter((item) => item.section === section);
            if (sectionItems.length === 0) return null;
            return (
              <View key={section}>
                <Text style={styles.sectionHeading} accessibilityRole="header">
                  {SECTION_HEADING[section]}
                </Text>
                {sectionItems.map((item) => (
                  <CapsuleRow key={item.recipientId} item={fromReceivedCapsule(item)} onPress={explainOpening} />
                ))}
              </View>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.ground },
  title: {
    fontSize: fontSize.title,
    fontWeight: fontWeight.semibold,
    color: colors.ink,
    padding: space[6],
    paddingBottom: space[2],
  },
  list: {
    paddingBottom: space[6],
  },
  sectionHeading: {
    fontSize: fontSize.caption,
    fontWeight: fontWeight.semibold,
    color: colors.muted,
    textTransform: 'uppercase',
    paddingHorizontal: space[4],
    paddingTop: space[4],
    paddingBottom: space[1],
  },
});
