import { useState } from 'react';
import { Activity, Clock, Eye, Globe2, MousePointerClick, Smartphone, UserCheck, Users } from 'lucide-react';
import { adminApi } from '../adminApi';
import { useFetch } from '../hooks';
import { BarList, Delta, Funnel, LineChart } from '../charts';
import { Badge, Card, ErrorState, PageHeader, Select, Spinner, fmtNum } from '../ui';

const ACTION_LABELS: Record<string, string> = {
  video_view: 'Watched a video', like: 'Liked', comment: 'Commented', share: 'Shared', follow: 'Followed a creator', search: 'Searched',
  upload_start: 'Started an upload', upload_done: 'Finished an upload', signin_open: 'Saw the sign-in box', signup: 'Created an account',
  app_popup_shown: 'App pop-up shown', app_popup_dismiss: 'App pop-up closed', app_download: 'Tapped “Download the app”', outbound: 'Opened a shop link',
};

const dur = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`);

function Stat({ label, icon: Icon, value, sub }: { label: string; icon: typeof Users; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between text-fg-muted"><span className="text-xs font-medium uppercase tracking-wide">{label}</span><Icon size={15} /></div>
      <div className="mt-2 text-fg text-3xl font-extrabold tracking-tight tabular-nums">{value}</div>
      {sub && <div className="mt-1 text-xs text-fg-muted">{sub}</div>}
    </Card>
  );
}
function Panel({ title, children, hint }: { title: string; children: React.ReactNode; hint?: string }) {
  return (
    <Card className="p-5">
      <h2 className="text-white font-semibold">{title}</h2>
      {hint && <p className="text-fg-faint text-xs mb-3">{hint}</p>}
      <div className={hint ? '' : 'mt-3'}>{children}</div>
    </Card>
  );
}

/** Admin → Visitors: who comes, from where, on what, and what they do. */
export default function TrafficPage() {
  const [days, setDays] = useState(30);
  const { data, loading, error, reload } = useFetch(() => adminApi.getTraffic(days), [days]);
  if (loading && !data) return <Spinner />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;
  const t = data.totals;
  const empty = t.visitors === 0;
  const rows = (list: Array<{ name: string; visitors: number }>) => list.map((r) => ({ key: r.name, label: r.name, value: r.visitors }));

  return (
    <>
      <PageHeader
        title="Visitors & behaviour"
        subtitle="Anonymous: no IP address, name or e-mail is stored. Turn tracking off or change how long it is kept in Settings → Privacy & analytics."
        actions={
          <Select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
            <option value={1}>Last 24 hours</option>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </Select>
        }
      />
      {empty && (
        <Card className="p-4 mb-4 text-sm text-fg-muted">
          No visits recorded in this period yet. Tracking starts as soon as people open the website — if you just deployed, give it a few minutes. If it stays empty, check that
          tracking is on in Settings and that the latest database migration ran.
        </Card>
      )}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat label="Visitors" icon={Users} value={fmtNum(t.visitors)} sub={<><Delta now={t.visitors} previous={t.previous.visitors} /> vs previous</>} />
        <Stat label="Page views" icon={Eye} value={fmtNum(t.pageviews)} sub={<><Delta now={t.pageviews} previous={t.previous.pageviews} /> · {t.pagesPerVisit} per visit</>} />
        <Stat label="Avg. time on site" icon={Clock} value={dur(t.avgVisitSeconds)} sub={`${fmtNum(t.visits)} visits`} />
        <Stat label="Bounce rate" icon={MousePointerClick} value={`${t.bounceRate}%`} sub="left after one page, no action" />
        <Stat label="New visitors" icon={UserCheck} value={fmtNum(t.newVisitors)} sub={`${fmtNum(t.returningVisitors)} returning`} />
        <Stat label="Online now" icon={Activity} value={fmtNum(data.live.last5Minutes)} sub="last 5 minutes" />
        <Stat label="Last 24 hours" icon={Globe2} value={fmtNum(data.live.last24Hours)} sub="visitors" />
        <Stat label="App downloads" icon={Smartphone} value={fmtNum(data.actions.find((a) => a.type === 'app_download')?.visitors ?? 0)} sub="people who tapped download" />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2 items-start">
        <Panel title="Visitors per day"><LineChart label="Visitors" data={data.series.map((d) => ({ day: d.day, value: d.visitors }))} /></Panel>
        <Panel title="Page views per day"><LineChart label="Page views" data={data.series.map((d) => ({ day: d.day, value: d.pageviews }))} /></Panel>

        <Panel title="What visitors do" hint="People who did each thing at least once in this period.">
          <BarList empty="No actions yet." rows={data.actions.filter((a) => a.events > 0).sort((a, b) => b.visitors - a.visitors).map((a) => ({ key: a.type, label: ACTION_LABELS[a.type] ?? a.type, value: a.visitors, sub: `${fmtNum(a.events)} times` }))} />
        </Panel>
        <Panel title="From visit to contribution">
          <Funnel steps={[{ label: 'Visited', value: data.funnel.visitors }, { label: 'Watched a video', value: data.funnel.watched }, { label: 'Liked, commented, shared or followed', value: data.funnel.engaged }, { label: 'Created an account', value: data.funnel.signedUp }, { label: 'Uploaded a video', value: data.funnel.uploaded }]} />
        </Panel>

        <Panel title="Top pages">
          <BarList empty="No page views yet." rows={data.pages.map((p) => ({ key: p.path, label: p.path, value: p.views, sub: `${dur(p.avgSeconds)} avg` }))} />
        </Panel>
        <Panel title="Most watched videos">
          <BarList empty="No video views yet." rows={data.topVideos.map((v) => ({ key: v.id, label: v.title, value: v.views, sub: `${fmtNum(v.visitors)} people` }))} />
        </Panel>

        <Panel title="Where visits come from"><BarList empty="No data yet." rows={data.referrers.map((r) => ({ key: r.name, label: r.name === 'direct' ? 'Direct / unknown' : r.name, value: r.visits }))} /></Panel>
        <Panel title="Countries" hint={data.countries.length === 1 && data.countries[0].name === 'Unknown' ? 'Needs a host that tells us the visitor country (Cloudflare, Vercel…).' : undefined}><BarList empty="No data yet." rows={rows(data.countries)} /></Panel>

        <Panel title="Devices"><BarList empty="No data yet." rows={rows(data.devices)} /></Panel>
        <div className="grid gap-4 sm:grid-cols-2">
          <Panel title="Systems"><BarList empty="—" rows={rows(data.systems)} /></Panel>
          <Panel title="Browsers"><BarList empty="—" rows={rows(data.browsers)} /></Panel>
        </div>
      </div>
      <p className="mt-4 text-xs text-fg-faint flex items-center gap-2"><Badge tone="neutral">UTC</Badge> Days are counted in UTC. Visitors are counted per browser, so one person on two devices counts twice.</p>
    </>
  );
}
