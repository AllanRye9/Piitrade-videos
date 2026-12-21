import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from '../api';
import type { PointEntry, PointsSummary } from '../types';
import Sheet from '../components/Sheet';
import { Button, ErrorText } from '../components/ui';
import { useApp } from '../state/AppContext';
import { colors, radius, space } from '../theme';
import { errorMessage } from '../lib/errors';
import { formatNumber, shortDay } from '../lib/format';


/** Words for one ledger line. Positive = points in, negative = points out. */
function describe(e: PointEntry): { title: string; detail: string; tone: 'in' | 'out' | 'muted' } {
  if (e.kind === 'earn') {
    if (e.note.startsWith('Daily check-in')) return { title: e.note, detail: 'Ready to use', tone: 'in' };
    if (e.status === 'pending') return { title: e.note || 'Sale', detail: e.availableAt ? `On hold until ${shortDay(e.availableAt)}` : 'On hold', tone: 'muted' };
    if (e.status === 'void') return { title: e.note || 'Sale', detail: 'Cancelled (the order was refunded)', tone: 'muted' };
    return { title: e.note || 'Sale', detail: 'Ready to use', tone: 'in' };
  }
  if (e.kind === 'spend') return { title: 'Used for a promotion', detail: e.note, tone: 'out' };
  if (e.kind === 'refund') return { title: 'Points returned', detail: e.note, tone: 'in' };
  if (e.kind === 'reversal') return { title: 'Taken back', detail: e.note || 'The order was refunded', tone: 'out' };
  return { title: e.points >= 0 ? 'Added by Piitrade' : 'Removed by Piitrade', detail: e.note, tone: e.points >= 0 ? 'in' : 'out' };
}

/** A creator's points: what they can use now, what is on hold, how close they are to the threshold, and the history. */
export default function PointsSheet() {
  const { closeSheet, openSheet } = useApp();
  const [data, setData] = useState<PointsSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [checking, setChecking] = useState(false);
  const [gained, setGained] = useState<number | null>(null);

  const checkIn = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      const r = await api.checkInToday();
      setGained(r.earned);
      setData(await api.getPoints());
    } catch (e) {
      setError(errorMessage(e, 'Could not check in'));
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    api.getPoints().then(setData).catch((e) => setError(errorMessage(e, 'Could not load your points')));
  }, []);

  const loadMore = useCallback(async () => {
    if (!data?.nextCursor) return;
    setMore(true);
    try {
      const next = await api.getPoints(data.nextCursor);
      setData({ ...next, entries: [...data.entries, ...next.entries] });
    } catch (e) {
      setError(errorMessage(e, 'Could not load more'));
    } finally {
      setMore(false);
    }
  }, [data]);

  const b = data?.balance;
  const threshold = data?.rules.redeemThreshold ?? 0;
  const toGo = Math.max(0, threshold - (b?.available ?? 0));
  const progress = threshold > 0 ? Math.min(1, Math.max(0, (b?.available ?? 0) / threshold)) : 1;

  return (
    <Sheet title="Points" onClose={closeSheet} maxHeight={0.88}>
      <ScrollView contentContainerStyle={styles.body}>
        {!data && !error && <ActivityIndicator color={colors.textMuted} style={{ marginTop: 30 }} />}
        <ErrorText>{error}</ErrorText>
        {data && b && (
          <>
            {!data.enabled && <Text style={styles.paused}>Earning points is paused right now. Points you already have are safe.</Text>}
            {data.checkIn.enabled && (
              <View style={styles.card}>
                <Text style={styles.cardLabel}>DAILY CHECK-IN</Text>
                {data.checkIn.checkedInToday ? (
                  <>
                    <Text style={styles.checked}>{gained ? `+${formatNumber(gained)} ${gained === 1 ? 'point' : 'points'} earned. ` : ''}You're checked in today</Text>
                    <Text style={styles.sub}>{data.checkIn.streak} {data.checkIn.streak === 1 ? 'day' : 'days'} in a row. Come back tomorrow{data.checkIn.daysToBonus > 0 ? ` — a bonus of ${formatNumber(data.checkIn.rules.streakBonus)} points is ${data.checkIn.daysToBonus === 1 ? 'tomorrow' : `${data.checkIn.daysToBonus} days away`}` : ''}.</Text>
                  </>
                ) : (
                  <>
                    <Text style={styles.sub}>
                      {data.checkIn.streak > 0 ? `${data.checkIn.streak} ${data.checkIn.streak === 1 ? 'day' : 'days'} in a row. Keep it going.` : 'Check in once a day to earn points.'}
                      {data.checkIn.rules.streakDays > 0 && data.checkIn.rules.streakBonus > 0 ? ` Every ${data.checkIn.rules.streakDays} days in a row adds a bonus of ${formatNumber(data.checkIn.rules.streakBonus)}.` : ''}
                    </Text>
                    <Button title={`Check in  +${formatNumber(data.checkIn.nextPoints)}`} icon="calendar-outline" busy={checking} onPress={checkIn} style={{ marginTop: space.sm }} />
                  </>
                )}
              </View>
            )}
            <View style={styles.card}>
              <Text style={styles.cardLabel}>YOU CAN USE</Text>
              <Text style={styles.big}>{formatNumber(b.available)} <Text style={styles.unit}>{b.available === 1 ? 'point' : 'points'}</Text></Text>
              {b.pending > 0 && <Text style={styles.sub}>+ {formatNumber(b.pending)} on hold{data.rules.holdDays > 0 ? ` (usable ${data.rules.holdDays} days after the sale)` : ''}</Text>}

              {threshold > 0 && (
                <View style={{ gap: 6, marginTop: space.sm }}>
                  <View style={styles.track}><View style={[styles.fill, { width: `${Math.round(progress * 100)}%` }]} /></View>
                  <Text style={styles.sub}>
                    {data.canRedeem ? `You have reached ${formatNumber(threshold)} points, so you can use them.` : `${formatNumber(toGo)} more to reach ${formatNumber(threshold)}, when you can start using points.`}
                  </Text>
                </View>
              )}
              <Button title="Promote a product" icon="megaphone-outline" variant={data.canRedeem ? 'primary' : 'secondary'} onPress={() => openSheet({ type: 'promotions' })} style={{ marginTop: space.md }} />
            </View>

            <View style={styles.stats}>
              <View style={styles.stat}><Text style={styles.statNum}>{formatNumber(b.lifetimeEarned)}</Text><Text style={styles.statLabel}>earned in total</Text></View>
              <View style={styles.stat}><Text style={styles.statNum}>{formatNumber(b.lifetimeSpent)}</Text><Text style={styles.statLabel}>used</Text></View>
            </View>

            {data.entries.length === 0 ? (
              <Text style={styles.empty}>
                No points yet. Check in each day, or earn at least {formatNumber(data.rules.minPointsPerSale)} for every sale when someone buys from a shop after tapping a product in your video.
              </Text>
            ) : (
              <View style={{ gap: space.sm }}>
                <Text style={styles.section}>History</Text>
                {data.entries.map((e) => {
                  const d = describe(e);
                  return (
                    <View key={e.id} style={styles.entry}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.entryTitle} numberOfLines={1}>{d.title}</Text>
                        <Text style={styles.entryDetail} numberOfLines={2}>{[shortDay(e.createdAt), d.detail].filter(Boolean).join(' · ')}</Text>
                      </View>
                      <Text style={[styles.entryPoints, d.tone === 'in' && { color: colors.success }, d.tone === 'out' && { color: colors.danger }, d.tone === 'muted' && { color: colors.textMuted }]}>
                        {e.points > 0 ? '+' : ''}{formatNumber(e.points)}
                      </Text>
                    </View>
                  );
                })}
                {data.nextCursor && <Button title="Show more" variant="ghost" busy={more} onPress={loadMore} />}
              </View>
            )}
            <Text style={styles.note}>Points are held for a few days after a sale in case the order is refunded. Click tracking is described in our Privacy Policy.</Text>
          </>
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { padding: space.xl, paddingTop: space.sm, gap: space.lg },
  paused: { color: colors.brandSoft, fontSize: 13, lineHeight: 18 },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: space.lg, gap: 4 },
  cardLabel: { color: colors.textMuted, fontSize: 12, fontWeight: '800', letterSpacing: 1 },
  big: { color: colors.text, fontSize: 38, fontWeight: '800' },
  unit: { fontSize: 16, fontWeight: '600', color: colors.textMuted },
  checked: { color: colors.success, fontSize: 16, fontWeight: '700' },
  sub: { color: colors.textMuted, fontSize: 13, lineHeight: 18 },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.surfaceHigh, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4, backgroundColor: colors.brand },
  stats: { flexDirection: 'row', gap: space.md },
  stat: { flex: 1, backgroundColor: colors.surface, borderRadius: radius.md, padding: space.md, gap: 2 },
  statNum: { color: colors.text, fontSize: 18, fontWeight: '800' },
  statLabel: { color: colors.textMuted, fontSize: 12 },
  section: { color: colors.textMuted, fontSize: 12, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' },
  empty: { color: colors.textMuted, fontSize: 14, lineHeight: 20, textAlign: 'center', marginVertical: space.lg },
  entry: { flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: colors.surface, borderRadius: radius.md, padding: space.md },
  entryTitle: { color: colors.text, fontSize: 14, fontWeight: '600' },
  entryDetail: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
  entryPoints: { color: colors.text, fontSize: 16, fontWeight: '800' },
  note: { color: colors.textFaint, fontSize: 12, lineHeight: 17 },
});
