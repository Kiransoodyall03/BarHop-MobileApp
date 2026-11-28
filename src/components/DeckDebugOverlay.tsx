// __DEV__-only "why this card" overlay (plan 1e). Owner: D (DECK UI). Shows the
// top card's explain() lines, the next 5 cards and the last flush time. I opens it
// from a long-press on the logo and never renders it outside __DEV__.

import React from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { explain } from '../deck/explain';
import { inkScrim } from '../theme/colors';
import type { ScoredCard, SessionDebug } from '../deck/types';

export interface DeckDebugOverlayProps {
  visible: boolean;
  debug: SessionDebug | null;
  /** Duration of the last flush in ms, measured by the hook around session.flush. */
  flushMs: number | null;
  onClose: () => void;
}

function cardLine(card: ScoredCard): string {
  return `${card.venue.name}  ${card.score.toFixed(3)}${card.chip ? `  [${card.chip.text}]` : ''}`;
}

export default function DeckDebugOverlay({ visible, debug, flushMs, onClose }: DeckDebugOverlayProps) {
  const top = debug?.top ?? null;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <View style={styles.panel}>
          <ScrollView>
            <Text style={styles.heading}>
              Deck debug · flush {flushMs != null ? `${flushMs.toFixed(1)} ms` : 'n/a'}
              {debug?.fallback ? ' · FALLBACK' : ''}
            </Text>
            {top ? (
              <>
                <Text style={styles.heading}>{cardLine(top)}</Text>
                {explain(top).map((line, i) => (
                  <Text key={i} style={styles.line}>
                    {line}
                  </Text>
                ))}
              </>
            ) : (
              <Text style={styles.line}>No scored top card (ad, fallback or empty).</Text>
            )}
            <Text style={styles.heading}>Next</Text>
            {(debug?.next ?? []).map((card) => (
              <Text key={card.venue.id} style={styles.line}>
                {cardLine(card)}
              </Text>
            ))}
            <Text style={styles.hint}>Tap anywhere to close</Text>
          </ScrollView>
        </View>
      </Pressable>
    </Modal>
  );
}

// Dev-only tool: fixed light-on-ink colours, no theming.
const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: inkScrim(0.6), justifyContent: 'center', padding: 16 },
  panel: { maxHeight: '85%', backgroundColor: inkScrim(0.94), borderRadius: 12, padding: 14 },
  heading: { color: '#FFFFFF', fontSize: 13, fontWeight: '700', marginTop: 8 },
  line: {
    color: 'rgba(255, 255, 255, 0.85)',
    fontSize: 11,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  hint: { color: 'rgba(255, 255, 255, 0.6)', fontSize: 11, marginTop: 12 },
});
