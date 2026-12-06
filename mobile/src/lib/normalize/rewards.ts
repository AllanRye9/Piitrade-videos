import type {
  PointEntry,
  PointsSummary,
  PromotionApplication,
  PromotionConfig,
  PromotionDetail,
  PromotionPackage,
  PromotionPayment,
} from '../../types';
import { bool, collect, isObj, normalizeCursor, num, oneOf, rows, str, strOrNull, timestamp } from './primitives';

// ------------------------------------------------------------------ points
const POINT_KINDS = ['earn', 'spend', 'refund', 'reversal', 'adjust'] as const;
const POINT_STATUSES = ['pending', 'available', 'posted', 'void'] as const;

function normalizePointEntry(e: unknown): PointEntry | null {
  if (!isObj(e)) return null;
  const id = str(e.id).trim();
  if (!id) return null;
  return {
    id,
    kind: oneOf(POINT_KINDS, e.kind) ?? 'adjust',
    points: num(e.points),
    status: oneOf(POINT_STATUSES, e.status) ?? 'posted',
    availableAt: strOrNull(e.availableAt),
    note: str(e.note),
    applicationId: strOrNull(e.applicationId),
    createdAt: timestamp(e.createdAt),
  };
}

export const normalizePointEntries = (raw: unknown): PointEntry[] => collect(raw, normalizePointEntry, (e) => e.id);

/** Never throws: a missing balance/rules block becomes zeros so the Points sheet always renders. */
export function normalizePointsSummary(raw: unknown): PointsSummary {
  const r = isObj(raw) ? raw : {};
  const b = isObj(r.balance) ? r.balance : {};
  const rules = isObj(r.rules) ? r.rules : {};
  return {
    enabled: r.enabled === undefined ? true : bool(r.enabled),
    balance: { available: num(b.available), pending: num(b.pending), lifetimeEarned: num(b.lifetimeEarned), lifetimeSpent: num(b.lifetimeSpent) },
    rules: { redeemThreshold: num(rules.redeemThreshold), holdDays: num(rules.holdDays), minPointsPerSale: num(rules.minPointsPerSale), unitsPerPoint: num(rules.unitsPerPoint, 1) },
    canRedeem: bool(r.canRedeem),
    entries: normalizePointEntries(r.entries),
    nextCursor: normalizeCursor(r.nextCursor),
  };
}

// ------------------------------------------------------------------ promotions
const PROMOTION_STATUSES = ['pending_review', 'approved', 'rejected', 'active', 'suspended', 'completed', 'cancelled', 'lapsed'] as const;
const PAYMENT_STATUSES = ['initiated', 'pending', 'successful', 'failed', 'expired', 'cancelled'] as const;
const PAID_WITH = ['momo', 'points', 'free', 'manual'] as const;

function normalizePackage(raw: unknown): PromotionPackage | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id).trim();
  if (!id) return null;
  return { id, name: str(raw.name, 'Package'), description: str(raw.description), durationDays: num(raw.durationDays), feeUgx: num(raw.feeUgx), pointsCost: num(raw.pointsCost) };
}

export function normalizePromotionConfig(raw: unknown): PromotionConfig {
  const r = isObj(raw) ? raw : {};
  const networks = isObj(r.networks) ? r.networks : {};
  const points = isObj(r.points) ? r.points : {};
  return {
    enabled: r.enabled === undefined ? true : bool(r.enabled),
    packages: collect(r.packages, normalizePackage),
    networks: { mtn: bool(networks.mtn), airtel: bool(networks.airtel) },
    points: { enabled: bool(points.enabled), redeemThreshold: num(points.redeemThreshold) },
    payWindowHours: num(r.payWindowHours),
  };
}

export function normalizePromotionApplication(raw: unknown): PromotionApplication | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id).trim();
  if (!id) return null;
  return {
    id,
    ref: str(raw.ref),
    // An unknown status is kept as sent (the screens show a neutral label for it) rather than guessed.
    status: (oneOf(PROMOTION_STATUSES, raw.status) ?? str(raw.status, 'pending_review')) as PromotionApplication['status'],
    title: str(raw.title),
    description: str(raw.description),
    productUrl: str(raw.productUrl),
    shop: isObj(raw.shop) ? { name: str(raw.shop.name), slug: str(raw.shop.slug) } : null,
    package: normalizePackage(raw.package),
    feeUgx: num(raw.feeUgx),
    pointsCost: num(raw.pointsCost),
    payBy: strOrNull(raw.payBy),
    paidWith: oneOf(PAID_WITH, raw.paidWith) ?? null,
    paidAt: strOrNull(raw.paidAt),
    startsAt: strOrNull(raw.startsAt),
    endsAt: strOrNull(raw.endsAt),
    reviewNote: str(raw.reviewNote),
    clicks: num(raw.clicks),
    createdAt: timestamp(raw.createdAt),
  };
}

export const normalizePromotionApplications = (raw: unknown): PromotionApplication[] =>
  collect(raw, normalizePromotionApplication, (a) => a.id);

function normalizePayment(raw: unknown): PromotionPayment | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id).trim();
  if (!id) return null;
  return {
    id,
    ref: str(raw.ref),
    provider: str(raw.provider),
    phone: str(raw.phone),
    amountUgx: num(raw.amountUgx),
    status: (oneOf(PAYMENT_STATUSES, raw.status) ?? 'failed') as PromotionPayment['status'],
    failureReason: str(raw.failureReason),
    expiresAt: timestamp(raw.expiresAt),
    createdAt: timestamp(raw.createdAt),
  };
}

/** `null` when there is no usable application in the response; the API layer turns that into a readable error. */
export function normalizePromotionDetail(raw: unknown): PromotionDetail | null {
  const r = isObj(raw) ? raw : {};
  const application = normalizePromotionApplication(r.application);
  if (!application) return null;
  const points = isObj(r.points) ? r.points : {};
  const detail: PromotionDetail = {
    application,
    events: rows(r.events).map((e) => ({
      id: str(e.id),
      type: str(e.type),
      label: str(e.label),
      actor: str(e.actor),
      detail: str(e.detail),
      createdAt: timestamp(e.createdAt),
    })),
    payments: collect(r.payments, normalizePayment),
    points: { available: num(points.available), redeemThreshold: num(points.redeemThreshold), canPay: bool(points.canPay) },
  };
  const payment = normalizePayment(r.payment);
  if (payment) detail.payment = payment;
  if (r.unconfirmed !== undefined) detail.unconfirmed = bool(r.unconfirmed);
  return detail;
}
