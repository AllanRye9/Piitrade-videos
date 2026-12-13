import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

// Identity here is whatever X-Session-Id the caller sends, not IP —
// this app is anonymous-by-default (see SessionProfile), so limiting
// by session is what actually stops one abusive session from hammering
// an endpoint, without punishing everyone behind the same NAT/CGNAT IP
// (common on mobile networks in the app's target market). Falls back
// to IP only for requests with no session header at all.
function keyBySession(req: { header(name: string): string | undefined; ip?: string }): string {
  // ipKeyGenerator groups an IPv6 client's whole /56 together, so rotating
  // addresses inside one allocation can't be used to dodge the limit.
  return req.header('x-session-id')?.trim() || (req.ip ? ipKeyGenerator(req.ip) : 'unknown');
}

// Video uploads: expensive (transcode + storage) and the clearest
// spam/abuse vector on an otherwise-unauthenticated endpoint.
export const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyBySession,
  message: { error: 'Too many uploads — please try again later.' },
});

// Comments/reports/handle claims: cheap individually but easy to
// script against an anonymous session.
export const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyBySession,
  message: { error: 'Too many requests — please slow down and try again shortly.' },
});

// Recording that a video was watched. The app sends one of these for every video the viewer lingers on, so it
// must NOT share writeLimiter's budget (60 per 15 min): scrolling through the feed used up that budget and then
// deleting a video, liking or commenting failed with 429 even though nothing was wrong.
export const viewLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 600,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyBySession,
  message: { error: 'Too many requests — please slow down and try again shortly.' },
});

// Signup/login: brute-force/credential-stuffing protection. Keyed by
// IP (not session) since the whole point of login is to arrive from a
// session that doesn't yet know the account's real identity.
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.ip ? ipKeyGenerator(req.ip) : 'unknown'),
  message: { error: 'Too many attempts — please try again later.' },
});

// Outbound product redirects (/go): public, unauthenticated, hit by embeds and widgets on
// third-party pages, so limit by IP. Generous enough for real browsing, tight enough that the
// click log can't be flooded.
export const redirectLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.ip ? ipKeyGenerator(req.ip) : 'unknown'),
  message: { error: 'Too many requests — please slow down.' },
});

// Shop → us conversion postbacks. Authenticated by HMAC signature; this only caps abuse of the endpoint itself.
export const postbackLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.ip ? ipKeyGenerator(req.ip) : 'unknown'),
  message: { error: 'Too many requests.' },
});

// Analytics batches from the app (one every ~10 s while watching). Keyed by session like the other
// write limiters; generous for normal use, tight enough that nobody can flood the stats tables.
export const eventsLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.header('x-session-id')?.trim() || (req.ip ? ipKeyGenerator(req.ip) : 'unknown'),
  message: { error: 'Too many requests.' },
});

// Typed and visual product search. Each call can fan out to every connected shop (and visual search also
// calls the AI model), so one session gets a modest allowance: plenty for real browsing, not for scripting.
export const searchLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyBySession,
  message: { error: 'Too many searches — please wait a moment and try again.' },
});

// Partner applications: public, unauthenticated, and each one makes the server call the applicant's URL,
// so keep it to a handful per IP per hour.
export const partnerApplyLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 6,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.ip ? ipKeyGenerator(req.ip) : 'unknown'),
  message: { error: 'Too many applications from this network — please try again later.' },
});

// Status checks by application id + token.
export const partnerStatusLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.ip ? ipKeyGenerator(req.ip) : 'unknown'),
  message: { error: 'Too many requests — please try again shortly.' },
});

// Visitor tracking pings: anonymous by design (no session header), so keyed by IP. Generous — a normal visit sends a few.
export const trackLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.ip ? ipKeyGenerator(req.ip) : 'unknown'),
  message: { error: 'Too many requests.' },
});
