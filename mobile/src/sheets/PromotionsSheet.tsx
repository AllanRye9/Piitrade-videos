import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from '../api';
import type { PromotionApplication, PromotionConfig, PromotionDetail, PromotionStatus } from '../types';
import Sheet from '../components/Sheet';
import { Button, ErrorText, SectionLabel, TextField } from '../components/ui';
import { useApp } from '../state/AppContext';
import { colors, radius, space } from '../theme';
import { errorMessage } from '../lib/errors';
import { dayTime, shortDay } from '../lib/format';


const STATUS: Record<PromotionStatus, { label: string; color: string }> = {
  pending_review: { label: 'Under review', color: '#F5B041' },
  approved: { label: 'Approved · pay to go live', color: '#5DADE2' },
  rejected: { label: 'Not approved', color: colors.danger },
  active: { label: 'Live', color: colors.success },
  suspended: { label: 'Paused', color: '#F5B041' },
  completed: { label: 'Finished', color: colors.textMuted },
  cancelled: { label: 'Cancelled', color: colors.textMuted },
  lapsed: { label: 'Payment window closed', color: colors.textMuted },
};

/** A status this version of the app does not know (added later on the server) gets a neutral label, never a crash. */
const statusInfo = (s: string): { label: string; color: string } => (STATUS as Record<string, { label: string; color: string }>)[s] ?? { label: 'Updated', color: colors.textMuted };

/** One line saying what happens next. */
function nextStep(a: PromotionApplication): string {
  switch (a.status) {
    case 'pending_review': return 'We will review it and tell you here.';
    case 'approved': return `Pay ${points(a.pointsCost)} by ${dayTime(a.payBy)}.`;
    case 'rejected': return a.reviewNote || 'It was not approved.';
    case 'active': return `Live until ${shortDay(a.endsAt)} · ${a.clicks.toLocaleString()} click${a.clicks === 1 ? '' : 's'} so far.`;
    case 'suspended': return 'Paused by the Piitrade team. The time paused is added back when it resumes.';
    case 'completed': return `Ran until ${shortDay(a.endsAt)} · ${a.clicks.toLocaleString()} click${a.clicks === 1 ? '' : 's'}.`;
    case 'lapsed': return 'It was not paid in time. You can apply again.';
    default: return '';
  }
}

const points = (n: number) => `${n.toLocaleString()} point${n === 1 ? '' : 's'}`;

type View_ = { name: 'list' } | { name: 'new' } | { name: 'detail'; id: string };

/** Apply to have a product promoted, follow the application, and pay for it with your points. */
export default function PromotionsSheet() {
  const { closeSheet } = useApp();
  const [view, setView] = useState<View_>({ name: 'list' });
  const [config, setConfig] = useState<PromotionConfig | null>(null);
  const [apps, setApps] = useState<PromotionApplication[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshList = useCallback(() => api.listPromotions().then((r) => setApps(r.applications)).catch((e) => setError(errorMessage(e, 'Could not load your applications'))), []);
  useEffect(() => {
    api.getPromotionConfig().then(setConfig).catch(() => {});
    refreshList();
  }, [refreshList]);

  const title = view.name === 'new' ? 'New application' : view.name === 'detail' ? 'Application' : 'Promote a product';
  const back = view.name === 'list' ? undefined : () => { setView({ name: 'list' }); refreshList(); };

  return (
    <Sheet title={title} onClose={back ?? closeSheet} maxHeight={0.92}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {view.name === 'list' && <List apps={apps} config={config} error={error} onNew={() => setView({ name: 'new' })} onOpen={(id) => setView({ name: 'detail', id })} />}
        {view.name === 'new' && config && <NewApplication config={config} onDone={(id) => setView({ name: 'detail', id })} />}
        {view.name === 'new' && !config && <ActivityIndicator color={colors.textMuted} style={{ marginTop: 30 }} />}
        {view.name === 'detail' && <Detail id={view.id} />}
      </ScrollView>
    </Sheet>
  );
}

function List({ apps, config, error, onNew, onOpen }: { apps: PromotionApplication[] | null; config: PromotionConfig | null; error: string | null; onNew: () => void; onOpen: (id: string) => void }) {
  return (
    <>
      <Text style={styles.intro}>
        Have a product from a partner shop shown first in product search. Apply, wait for approval, then pay with the points you earn when shops sell products from your videos.
      </Text>
      {config && !config.enabled ? <Text style={styles.paused}>Promotions are paused right now. Please check back later.</Text> : <Button title="New application" icon="add" onPress={onNew} />}
      <ErrorText>{error}</ErrorText>
      {!apps && !error && <ActivityIndicator color={colors.textMuted} />}
      {apps && apps.length === 0 && <Text style={styles.empty}>You have not applied yet.</Text>}
      {apps?.map((a) => (
        <Pressable key={a.id} style={styles.card} onPress={() => onOpen(a.id)}>
          <View style={styles.row}>
            <Text style={styles.cardTitle} numberOfLines={1}>{a.title}</Text>
            <Text style={[styles.badge, { color: statusInfo(a.status).color }]}>{statusInfo(a.status).label}</Text>
          </View>
          <Text style={styles.sub} numberOfLines={2}>{nextStep(a)}</Text>
          <Text style={styles.ref}>{a.ref}{a.shop ? ` · ${a.shop.name}` : ''}</Text>
        </Pressable>
      ))}
    </>
  );
}

function NewApplication({ config, onDone }: { config: PromotionConfig; onDone: (id: string) => void }) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [pkg, setPkg] = useState(config.packages[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.applyForPromotion({ productUrl: url.trim(), title: name.trim(), description: desc.trim(), packageId: pkg });
      onDone(r.application.id);
    } catch (e) {
      setError(errorMessage(e, 'Could not send your application'));
      setBusy(false);
    }
  }

  if (config.packages.length === 0) return <Text style={styles.empty}>No promotion packages are available yet.</Text>;
  return (
    <>
      <TextField label="Link to the product" value={url} onChangeText={setUrl} placeholder="https://…" autoCapitalize="none" autoCorrect={false} keyboardType="url" />
      <Text style={styles.hint}>It must be a product page on one of our partner shops.</Text>
      <TextField label="Title" value={name} onChangeText={setName} placeholder="What buyers will see" maxLength={80} />
      <TextField label="Description (optional)" value={desc} onChangeText={setDesc} multiline maxLength={500} />
      <SectionLabel>Package</SectionLabel>
      {config.packages.map((p) => (
        <Pressable key={p.id} style={[styles.pack, pkg === p.id && styles.packOn]} onPress={() => setPkg(p.id)}>
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>{p.name} · {p.durationDays} days</Text>
            {!!p.description && <Text style={styles.sub}>{p.description}</Text>}
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.price}>{p.pointsCost > 0 ? points(p.pointsCost) : 'Free'}</Text>
          </View>
        </Pressable>
      ))}
      <Text style={styles.hint}>You pay only after we approve it. No points are used now.</Text>
      <ErrorText>{error}</ErrorText>
      <Button title="Send application" busy={busy} disabled={!url.trim() || name.trim().length < 3 || !pkg} onPress={submit} />
    </>
  );
}

function Detail({ id }: { id: string }) {
  const [d, setD] = useState<PromotionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => { api.getPromotion(id).then(setD).catch((e) => setError(errorMessage(e, 'Could not load this application'))); }, [id]);

  async function run(key: string, fn: () => Promise<PromotionDetail>) {
    setBusy(key);
    setError(null);
    try { setD(await fn()); } catch (e) { setError(errorMessage(e, 'Something went wrong')); } finally { setBusy(null); }
  }

  if (!d) return error ? <ErrorText>{error}</ErrorText> : <ActivityIndicator color={colors.textMuted} style={{ marginTop: 30 }} />;
  const a = d.application;
  const canCancel = a.status === 'pending_review' || a.status === 'approved';

  return (
    <>
      <View style={styles.card}>
        <View style={styles.row}>
          <Text style={styles.cardTitle} numberOfLines={2}>{a.title}</Text>
          <Text style={[styles.badge, { color: statusInfo(a.status).color }]}>{statusInfo(a.status).label}</Text>
        </View>
        <Text style={styles.sub}>{nextStep(a)}</Text>
        <Text style={styles.ref}>{a.ref}{a.package ? ` · ${a.package.name}, ${a.package.durationDays} days` : ''}</Text>
      </View>

      {a.status === 'approved' && (
        <>
          <SectionLabel>Pay with points</SectionLabel>
          <View style={styles.card}>
            <Text style={styles.sub}>
              {d.points.canPay
                ? `You have ${d.points.available.toLocaleString()} points. This uses ${points(a.pointsCost)}.`
                : d.points.available < d.points.redeemThreshold
                  ? `Points can be used once you have ${d.points.redeemThreshold.toLocaleString()}. You have ${d.points.available.toLocaleString()}.`
                  : `This needs ${points(a.pointsCost)}. You have ${d.points.available.toLocaleString()}.`}
            </Text>
            <Button
              title={`Use ${points(a.pointsCost)}`}
              disabled={!d.points.canPay}
              busy={busy === 'points'}
              onPress={() => Alert.alert('Use points?', `${points(a.pointsCost)} will be used and the promotion goes live right away.`, [
                { text: 'Not now', style: 'cancel' },
                { text: 'Use points', onPress: () => run('points', () => api.payPromotionWithPoints(id)) },
              ])}
            />
          </View>
        </>
      )}

      <SectionLabel>What has happened</SectionLabel>
      {[...d.events].reverse().map((e) => (
        <View key={e.id} style={styles.event}>
          <View style={styles.dot} />
          <View style={{ flex: 1 }}>
            <Text style={styles.eventTitle}>{e.label}</Text>
            {!!e.detail && <Text style={styles.sub}>{e.detail}</Text>}
            <Text style={styles.ref}>{dayTime(e.createdAt)}</Text>
          </View>
        </View>
      ))}

      <ErrorText>{error}</ErrorText>
      {canCancel && (
        <Button title="Cancel application" variant="danger" busy={busy === 'cancel'} onPress={() => Alert.alert('Cancel this application?', 'You can apply again later.', [
          { text: 'Keep it', style: 'cancel' },
          { text: 'Cancel application', style: 'destructive', onPress: () => run('cancel', () => api.cancelPromotion(id)) },
        ])} />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  body: { padding: space.xl, paddingTop: space.sm, gap: space.md },
  intro: { color: colors.textMuted, fontSize: 14, lineHeight: 20 },
  paused: { color: colors.brandSoft, fontSize: 14, lineHeight: 20 },
  empty: { color: colors.textMuted, fontSize: 14, textAlign: 'center', marginVertical: space.xl },
  hint: { color: colors.textFaint, fontSize: 12, lineHeight: 17 },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  cardTitle: { color: colors.text, fontSize: 15, fontWeight: '700', flex: 1 },
  badge: { fontSize: 12, fontWeight: '800' },
  sub: { color: colors.textMuted, fontSize: 13, lineHeight: 18 },
  ref: { color: colors.textFaint, fontSize: 11 },
  pack: { flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: colors.surface, borderRadius: radius.md, padding: space.md, borderWidth: 1, borderColor: 'transparent' },
  packOn: { borderColor: colors.brand },
  price: { color: colors.text, fontSize: 15, fontWeight: '800' },
  event: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  eventTitle: { color: colors.text, fontSize: 14, fontWeight: '600' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.brand, marginTop: 6 },
});
