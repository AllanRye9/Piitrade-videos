import { Router, Response } from 'express';
import { prisma } from '../../db';
import { AuthedRequest, requirePermission } from '../../middleware/requireAdmin';

/**
 * GET /api/admin/traffic?days=30 — who visits and what they do, from the pings in VisitEvent / Visitor.
 * Everything is counted from the start of the chosen window (UTC days).
 */
const router = Router();
const DAY = 24 * 60 * 60 * 1000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const n = (v: unknown) => Number(v ?? 0);

const ACTIONS = ['video_view', 'like', 'comment', 'share', 'follow', 'search', 'upload_start', 'upload_done', 'signin_open', 'signup', 'app_popup_shown', 'app_popup_dismiss', 'app_download', 'outbound'];

router.get('/', requirePermission('traffic.view'), async (req: AuthedRequest, res: Response) => {
  const days = Math.min(90, Math.max(1, Math.round(Number(req.query.days) || 30)));
  const today = new Date(`${iso(new Date())}T00:00:00Z`);
  const start = new Date(today.getTime() - (days - 1) * DAY);
  const prevStart = new Date(start.getTime() - days * DAY);
  const q = <T = any>(sql: string, ...args: unknown[]) => prisma.$queryRawUnsafe(sql, ...args) as Promise<T[]>;

  const [totals, prevTotals, newVisitors, perDay, pages, refs, devices, systems, browsers, countries, actions, topVideos, live, visitLen, bounces, funnel] = await Promise.all([
    q(`SELECT count(DISTINCT "visitorId")::int AS visitors, count(DISTINCT "visitId")::int AS visits, count(*) FILTER (WHERE type='pageview')::int AS pageviews FROM "VisitEvent" WHERE "createdAt" >= $1`, start),
    q(`SELECT count(DISTINCT "visitorId")::int AS visitors, count(DISTINCT "visitId")::int AS visits, count(*) FILTER (WHERE type='pageview')::int AS pageviews FROM "VisitEvent" WHERE "createdAt" >= $1 AND "createdAt" < $2`, prevStart, start),
    q(`SELECT count(*)::int AS n FROM "Visitor" WHERE "firstSeen" >= $1`, start),
    q(`SELECT date_trunc('day', "createdAt")::date AS day, count(DISTINCT "visitorId")::int AS visitors, count(*) FILTER (WHERE type='pageview')::int AS pageviews FROM "VisitEvent" WHERE "createdAt" >= $1 GROUP BY 1`, start),
    q(`SELECT p.path, p.views::int, p.visitors::int, COALESCE(l.avg,0)::int AS "avgSeconds" FROM (SELECT path, count(*) AS views, count(DISTINCT "visitorId") AS visitors FROM "VisitEvent" WHERE type='pageview' AND "createdAt" >= $1 GROUP BY path) p LEFT JOIN (SELECT path, avg(seconds) AS avg FROM "VisitEvent" WHERE type='leave' AND "createdAt" >= $1 GROUP BY path) l ON l.path = p.path ORDER BY p.views DESC LIMIT 12`, start),
    q(`SELECT CASE WHEN ref = '' THEN 'direct' ELSE ref END AS name, count(DISTINCT "visitId")::int AS visits FROM "VisitEvent" WHERE type='pageview' AND "createdAt" >= $1 AND "visitId" IN (SELECT "visitId" FROM "VisitEvent" WHERE type='pageview' AND "createdAt" >= $1 GROUP BY "visitId") GROUP BY 1 ORDER BY 2 DESC LIMIT 10`, start),
    q(`SELECT device AS name, count(DISTINCT "visitorId")::int AS visitors FROM "VisitEvent" WHERE "createdAt" >= $1 AND device <> '' GROUP BY 1 ORDER BY 2 DESC`, start),
    q(`SELECT os AS name, count(DISTINCT "visitorId")::int AS visitors FROM "VisitEvent" WHERE "createdAt" >= $1 AND os <> '' GROUP BY 1 ORDER BY 2 DESC LIMIT 8`, start),
    q(`SELECT browser AS name, count(DISTINCT "visitorId")::int AS visitors FROM "VisitEvent" WHERE "createdAt" >= $1 AND browser <> '' GROUP BY 1 ORDER BY 2 DESC LIMIT 8`, start),
    q(`SELECT CASE WHEN country = '' THEN 'Unknown' ELSE country END AS name, count(DISTINCT "visitorId")::int AS visitors FROM "VisitEvent" WHERE "createdAt" >= $1 GROUP BY 1 ORDER BY 2 DESC LIMIT 10`, start),
    q(`SELECT type, count(*)::int AS events, count(DISTINCT "visitorId")::int AS visitors FROM "VisitEvent" WHERE "createdAt" >= $1 AND type = ANY($2) GROUP BY 1`, start, ACTIONS),
    q(`SELECT e."videoId" AS id, COALESCE(v.title, '(deleted video)') AS title, count(*)::int AS views, count(DISTINCT e."visitorId")::int AS visitors FROM "VisitEvent" e LEFT JOIN "Video" v ON v.id = e."videoId" WHERE e.type='video_view' AND e."createdAt" >= $1 AND e."videoId" IS NOT NULL GROUP BY e."videoId", v.title ORDER BY 3 DESC LIMIT 8`, start),
    q(`SELECT count(DISTINCT "visitorId") FILTER (WHERE "createdAt" >= now() - interval '5 minutes')::int AS now5, count(DISTINCT "visitorId") FILTER (WHERE "createdAt" >= now() - interval '24 hours')::int AS last24 FROM "VisitEvent" WHERE "createdAt" >= now() - interval '24 hours'`),
    q(`SELECT COALESCE(avg(t.s),0)::int AS avg FROM (SELECT "visitId", sum(seconds) AS s FROM "VisitEvent" WHERE type='leave' AND "createdAt" >= $1 GROUP BY "visitId") t`, start),
    q(`SELECT count(*)::int AS n FROM (SELECT "visitId" FROM "VisitEvent" WHERE "createdAt" >= $1 GROUP BY "visitId" HAVING count(*) FILTER (WHERE type='pageview') <= 1 AND count(*) FILTER (WHERE type NOT IN ('pageview','leave')) = 0) b`, start),
    q(`SELECT count(DISTINCT "visitorId")::int AS visitors, count(DISTINCT "visitorId") FILTER (WHERE type='video_view')::int AS watched, count(DISTINCT "visitorId") FILTER (WHERE type IN ('like','comment','share','follow'))::int AS engaged, count(DISTINCT "visitorId") FILTER (WHERE type IN ('signup'))::int AS signedUp, count(DISTINCT "visitorId") FILTER (WHERE type IN ('upload_done'))::int AS uploaded FROM "VisitEvent" WHERE "createdAt" >= $1`, start),
  ]);

  const byDay = new Map<string, { visitors: number; pageviews: number }>(perDay.map((r: any) => [iso(new Date(r.day)), { visitors: n(r.visitors), pageviews: n(r.pageviews) }]));
  const series = Array.from({ length: days }, (_, i) => {
    const day = iso(new Date(start.getTime() + i * DAY));
    return { day, visitors: byDay.get(day)?.visitors ?? 0, pageviews: byDay.get(day)?.pageviews ?? 0 };
  });
  const t = totals[0] || {};
  const visits = n(t.visits);
  const visitors = n(t.visitors);
  const newV = Math.min(visitors, n(newVisitors[0]?.n));
  const actionMap = new Map<string, { events: number; visitors: number }>(actions.map((a: any) => [a.type, { events: n(a.events), visitors: n(a.visitors) }]));

  res.json({
    days,
    totals: {
      visitors,
      newVisitors: newV,
      returningVisitors: Math.max(0, visitors - newV),
      visits,
      pageviews: n(t.pageviews),
      pagesPerVisit: visits ? Math.round((n(t.pageviews) / visits) * 10) / 10 : 0,
      avgVisitSeconds: n(visitLen[0]?.avg),
      bounceRate: visits ? Math.round((n(bounces[0]?.n) / visits) * 100) : 0,
      previous: { visitors: n(prevTotals[0]?.visitors), visits: n(prevTotals[0]?.visits), pageviews: n(prevTotals[0]?.pageviews) },
    },
    live: { last5Minutes: n(live[0]?.now5), last24Hours: n(live[0]?.last24) },
    series,
    pages: pages.map((r: any) => ({ path: r.path, views: n(r.views), visitors: n(r.visitors), avgSeconds: n(r.avgSeconds) })),
    referrers: refs.map((r: any) => ({ name: r.name, visits: n(r.visits) })),
    devices: devices.map((r: any) => ({ name: r.name, visitors: n(r.visitors) })),
    systems: systems.map((r: any) => ({ name: r.name, visitors: n(r.visitors) })),
    browsers: browsers.map((r: any) => ({ name: r.name, visitors: n(r.visitors) })),
    countries: countries.map((r: any) => ({ name: r.name, visitors: n(r.visitors) })),
    actions: ACTIONS.map((type) => ({ type, events: actionMap.get(type)?.events ?? 0, visitors: actionMap.get(type)?.visitors ?? 0 })),
    topVideos: topVideos.map((r: any) => ({ id: r.id, title: r.title, views: n(r.views), visitors: n(r.visitors) })),
    funnel: {
      visitors: n(funnel[0]?.visitors),
      watched: n(funnel[0]?.watched),
      engaged: n(funnel[0]?.engaged),
      signedUp: n(funnel[0]?.signedup ?? funnel[0]?.signedUp),
      uploaded: n(funnel[0]?.uploaded),
    },
  });
});

export default router;
