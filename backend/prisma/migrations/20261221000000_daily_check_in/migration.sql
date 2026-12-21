-- Daily check-in points: one earn line per person per Kampala day, with the consecutive-day count.
ALTER TABLE "PointEntry" ADD COLUMN "dayKey" TEXT;
ALTER TABLE "PointEntry" ADD COLUMN "streak" INTEGER NOT NULL DEFAULT 0;
-- NULLs are distinct in PostgreSQL, so every non-check-in line (dayKey NULL) is unaffected.
CREATE UNIQUE INDEX "PointEntry_sessionId_dayKey_key" ON "PointEntry"("sessionId", "dayKey");
