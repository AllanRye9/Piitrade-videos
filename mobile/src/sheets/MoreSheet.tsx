import React, { useState } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { api } from '../api';
import { errorMessage } from '../lib/errors';
import { embedSnippet } from '../lib/products';
import type { Video } from '../types';
import Sheet from '../components/Sheet';
import { Icon } from '../components/ui';
import { useApp } from '../state/AppContext';
import { colors, radius, space } from '../theme';

const REASONS: { id: 'spam' | 'inappropriate' | 'copyright' | 'other'; label: string }[] = [
  { id: 'spam', label: 'Spam or misleading' },
  { id: 'inappropriate', label: 'Inappropriate content' },
  { id: 'copyright', label: 'Copyright infringement' },
  { id: 'other', label: 'Something else' },
];

export default function MoreSheet({ video, onDeleted }: { video: Video; onDeleted?: () => void }) {
  const { closeSheet, openSheet, requireAuth } = useApp();
  const [step, setStep] = useState<'menu' | 'report' | 'done' | 'confirmDelete'>('menu');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [failMessage, setFailMessage] = useState('');

  async function removeVideo() {
    setBusy(true);
    setFailed(false);
    try {
      await api.deleteVideo(video.id);
      onDeleted?.();
      closeSheet();
    } catch (e) {
      // Show the server's own reason (sign in again, not your video, too many requests…) instead of a bare "try again".
      setFailMessage(errorMessage(e, ''));
      setFailed(true);
      setBusy(false);
    }
  }

  async function notInterested() {
    setBusy(true);
    setFailed(false);
    try {
      await api.notInterested(video.id);
      onDeleted?.(); // drops it from the list on screen
      closeSheet();
    } catch (e) {
      setFailMessage(errorMessage(e, ''));
      setFailed(true);
      setBusy(false);
    }
  }

  async function report(reason: (typeof REASONS)[number]['id']) {
    setBusy(true);
    setFailed(false);
    try {
      await api.reportVideo(video.id, reason);
      setStep('done');
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={step === 'report' ? 'Report video' : step === 'confirmDelete' ? 'Delete video?' : 'More'} onClose={closeSheet} maxHeight={0.7}>
      <View style={styles.body}>
        {step === 'menu' && video.uploader?.isOwn && (
          <Pressable style={styles.item} onPress={() => openSheet({ type: 'products', video })}>
            <Icon name="bag-handle-outline" />
            <Text style={styles.itemText}>Pin products to this video</Text>
          </Pressable>
        )}
        {step === 'menu' && video.uploader?.isOwn && (
          <Pressable style={styles.item} onPress={() => Share.share({ message: embedSnippet(video.id) }).catch(() => {})}>
            <Icon name="code-slash-outline" />
            <Text style={styles.itemText}>Share embed code</Text>
          </Pressable>
        )}
        {step === 'menu' && video.uploader?.isOwn && (
          <Pressable style={styles.item} onPress={() => setStep('confirmDelete')}>
            <Icon name="trash-outline" color={colors.danger} />
            <Text style={[styles.itemText, { color: colors.danger }]}>Delete my video</Text>
          </Pressable>
        )}
        {step === 'menu' && !video.uploader?.isOwn && (
          <Pressable style={[styles.item, busy && { opacity: 0.5 }]} disabled={busy} onPress={notInterested}>
            <Icon name="eye-off-outline" />
            <Text style={styles.itemText}>Not interested</Text>
          </Pressable>
        )}
        {step === 'menu' && !video.uploader?.isOwn && failed && <Text style={styles.err}>{failMessage || 'Could not save that — try again.'}</Text>}
        {step === 'menu' && !video.uploader?.isOwn && (
          <Pressable style={styles.item} onPress={() => requireAuth('Sign in to report a video.', () => setStep('report'))}>
            <Icon name="flag-outline" color={colors.danger} />
            <Text style={[styles.itemText, { color: colors.danger }]}>Report video</Text>
          </Pressable>
        )}
        {step === 'confirmDelete' && (
          <View style={{ gap: space.md }}>
            <Text style={styles.itemText}>This permanently removes the video, its comments and likes. This can’t be undone.</Text>
            <Pressable style={[styles.item, { backgroundColor: colors.danger }, busy && { opacity: 0.5 }]} disabled={busy} onPress={removeVideo}>
              <Text style={[styles.itemText, { color: '#fff' }]}>{busy ? 'Deleting…' : 'Yes, delete it'}</Text>
            </Pressable>
            <Pressable style={styles.item} disabled={busy} onPress={() => setStep('menu')}>
              <Text style={styles.itemText}>Cancel</Text>
            </Pressable>
            {failed && <Text style={styles.err}>{failMessage || 'Could not delete the video — try again.'}</Text>}
          </View>
        )}
        {step === 'report' &&
          REASONS.map((r) => (
            <Pressable key={r.id} style={[styles.item, busy && { opacity: 0.5 }]} disabled={busy} onPress={() => report(r.id)}>
              <Text style={styles.itemText}>{r.label}</Text>
              <Icon name="chevron-forward" size={18} color={colors.textFaint} />
            </Pressable>
          ))}
        {step === 'report' && failed && <Text style={styles.err}>Could not send the report — try again.</Text>}
        {step === 'done' && (
          <View style={{ alignItems: 'center', gap: space.md, paddingVertical: space.xl }}>
            <Icon name="checkmark-circle" size={44} color={colors.success} />
            <Text style={styles.itemText}>Thanks — we’ll review this video.</Text>
          </View>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { padding: space.lg, gap: space.sm },
  item: { flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: colors.surfaceRaised, padding: space.lg, borderRadius: radius.md, justifyContent: 'space-between' },
  itemText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  err: { color: colors.danger, textAlign: 'center' },
});
