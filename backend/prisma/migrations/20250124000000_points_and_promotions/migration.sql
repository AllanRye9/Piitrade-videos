-- Points ledger, paid product promotion and mobile-money payments (docs/POINTS_AND_PROMOTIONS.md).
-- The old cash ledger (PayoutEntry) and Site.commissionPct are left in place: nothing is dropped, so this can be rolled back.

ALTER TABLE "Site" ADD COLUMN "unitsPerPoint" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Conversion" ADD COLUMN "orderedAt" TIMESTAMP(3);
ALTER TABLE "Conversion" ADD COLUMN "reversedAt" TIMESTAMP(3);

CREATE TABLE "PointEntry" (
  "id"            TEXT NOT NULL,
  "sessionId"     TEXT NOT NULL,
  "kind"          TEXT NOT NULL,
  "points"        INTEGER NOT NULL,
  "status"        TEXT NOT NULL DEFAULT 'posted',
  "availableAt"   TIMESTAMP(3),
  "conversionId"  TEXT,
  "applicationId" TEXT,
  "refEntryId"    TEXT,
  "note"          TEXT NOT NULL DEFAULT '',
  "adminEmail"    TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PointEntry_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PointEntry_conversionId_key" ON "PointEntry"("conversionId");
CREATE UNIQUE INDEX "PointEntry_refEntryId_kind_key" ON "PointEntry"("refEntryId", "kind");
CREATE INDEX "PointEntry_sessionId_status_idx" ON "PointEntry"("sessionId", "status");
CREATE INDEX "PointEntry_sessionId_createdAt_idx" ON "PointEntry"("sessionId", "createdAt");
CREATE INDEX "PointEntry_status_availableAt_idx" ON "PointEntry"("status", "availableAt");
CREATE INDEX "PointEntry_applicationId_idx" ON "PointEntry"("applicationId");

CREATE TABLE "PromotionPackage" (
  "id"           TEXT NOT NULL,
  "name"         TEXT NOT NULL,
  "description"  TEXT NOT NULL DEFAULT '',
  "durationDays" INTEGER NOT NULL,
  "feeUgx"       INTEGER NOT NULL,
  "pointsCost"   INTEGER NOT NULL DEFAULT 0,
  "active"       BOOLEAN NOT NULL DEFAULT true,
  "sortOrder"    INTEGER NOT NULL DEFAULT 0,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PromotionPackage_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PromotionApplication" (
  "id"          TEXT NOT NULL,
  "ref"         TEXT NOT NULL,
  "sessionId"   TEXT NOT NULL,
  "siteId"      TEXT NOT NULL,
  "productUrl"  TEXT NOT NULL,
  "urlKey"      TEXT NOT NULL,
  "title"       TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "packageId"   TEXT NOT NULL,
  "status"      TEXT NOT NULL DEFAULT 'pending_review',
  "feeUgx"      INTEGER NOT NULL DEFAULT 0,
  "pointsCost"  INTEGER NOT NULL DEFAULT 0,
  "payBy"       TIMESTAMP(3),
  "paidWith"    TEXT,
  "paidAt"      TIMESTAMP(3),
  "startsAt"    TIMESTAMP(3),
  "endsAt"      TIMESTAMP(3),
  "reviewNote"  TEXT NOT NULL DEFAULT '',
  "reviewedBy"  TEXT,
  "reviewedAt"  TIMESTAMP(3),
  "remindedAt"  TIMESTAMP(3),
  "clicks"      INTEGER NOT NULL DEFAULT 0,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PromotionApplication_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PromotionApplication_ref_key" ON "PromotionApplication"("ref");
CREATE INDEX "PromotionApplication_status_createdAt_idx" ON "PromotionApplication"("status", "createdAt");
CREATE INDEX "PromotionApplication_sessionId_createdAt_idx" ON "PromotionApplication"("sessionId", "createdAt");
CREATE INDEX "PromotionApplication_status_endsAt_idx" ON "PromotionApplication"("status", "endsAt");
CREATE INDEX "PromotionApplication_status_payBy_idx" ON "PromotionApplication"("status", "payBy");
CREATE INDEX "PromotionApplication_urlKey_status_idx" ON "PromotionApplication"("urlKey", "status");

CREATE TABLE "PromotionEvent" (
  "id"            TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "type"          TEXT NOT NULL,
  "actor"         TEXT NOT NULL,
  "detail"        TEXT NOT NULL DEFAULT '',
  "internal"      BOOLEAN NOT NULL DEFAULT false,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PromotionEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PromotionEvent_applicationId_createdAt_idx" ON "PromotionEvent"("applicationId", "createdAt");

CREATE TABLE "MomoPayment" (
  "id"                 TEXT NOT NULL,
  "ref"                TEXT NOT NULL,
  "applicationId"      TEXT NOT NULL,
  "sessionId"          TEXT NOT NULL,
  "provider"           TEXT NOT NULL,
  "msisdn"             TEXT NOT NULL,
  "amountUgx"          INTEGER NOT NULL,
  "currency"           TEXT NOT NULL DEFAULT 'UGX',
  "status"             TEXT NOT NULL DEFAULT 'initiated',
  "providerRef"        TEXT,
  "failureCode"        TEXT NOT NULL DEFAULT '',
  "failureReason"      TEXT NOT NULL DEFAULT '',
  "manual"             BOOLEAN NOT NULL DEFAULT false,
  "followUp"           TEXT NOT NULL DEFAULT '',
  "followUpResolvedAt" TIMESTAMP(3),
  "expiresAt"          TIMESTAMP(3) NOT NULL,
  "lastCheckedAt"      TIMESTAMP(3),
  "settledAt"          TIMESTAMP(3),
  "createdAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MomoPayment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MomoPayment_ref_key" ON "MomoPayment"("ref");
CREATE INDEX "MomoPayment_status_createdAt_idx" ON "MomoPayment"("status", "createdAt");
CREATE INDEX "MomoPayment_applicationId_idx" ON "MomoPayment"("applicationId");
CREATE INDEX "MomoPayment_sessionId_createdAt_idx" ON "MomoPayment"("sessionId", "createdAt");
CREATE INDEX "MomoPayment_provider_status_idx" ON "MomoPayment"("provider", "status");
CREATE INDEX "MomoPayment_followUp_followUpResolvedAt_idx" ON "MomoPayment"("followUp", "followUpResolvedAt");

CREATE TABLE "MomoPaymentEvent" (
  "id"        TEXT NOT NULL,
  "paymentId" TEXT NOT NULL,
  "type"      TEXT NOT NULL,
  "actor"     TEXT NOT NULL DEFAULT 'system',
  "detail"    TEXT NOT NULL DEFAULT '',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MomoPaymentEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "MomoPaymentEvent_paymentId_createdAt_idx" ON "MomoPaymentEvent"("paymentId", "createdAt");

ALTER TABLE "PromotionApplication" ADD CONSTRAINT "PromotionApplication_siteId_fkey"    FOREIGN KEY ("siteId")        REFERENCES "Site"("id")             ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PromotionApplication" ADD CONSTRAINT "PromotionApplication_packageId_fkey" FOREIGN KEY ("packageId")     REFERENCES "PromotionPackage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PromotionEvent"       ADD CONSTRAINT "PromotionEvent_applicationId_fkey"   FOREIGN KEY ("applicationId") REFERENCES "PromotionApplication"("id") ON DELETE CASCADE  ON UPDATE CASCADE;
ALTER TABLE "MomoPayment"          ADD CONSTRAINT "MomoPayment_applicationId_fkey"      FOREIGN KEY ("applicationId") REFERENCES "PromotionApplication"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MomoPaymentEvent"     ADD CONSTRAINT "MomoPaymentEvent_paymentId_fkey"     FOREIGN KEY ("paymentId")     REFERENCES "MomoPayment"("id")         ON DELETE CASCADE  ON UPDATE CASCADE;

-- Starter packages (an admin can edit or switch these off in Admin → Promotions → Packages).
INSERT INTO "PromotionPackage" ("id", "name", "description", "durationDays", "feeUgx", "pointsCost", "sortOrder") VALUES
  ('pkg_starter', 'Starter',  '7 days of promoted placement in product search.',  7,  20000, 100, 1),
  ('pkg_standard','Standard', '14 days of promoted placement in product search.', 14, 35000, 175, 2),
  ('pkg_boost',   'Boost',    '30 days of promoted placement in product search.', 30, 60000, 300, 3);
