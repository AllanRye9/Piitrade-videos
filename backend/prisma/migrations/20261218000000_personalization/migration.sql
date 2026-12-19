-- Watch signal on the per-session video state, and the per-session interest profile behind the For You feed.
ALTER TABLE "UserVideoState" ADD COLUMN "watchMs" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "UserVideoState" ADD COLUMN "completed" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "UserVideoState_sessionId_viewedAt_idx" ON "UserVideoState"("sessionId", "viewedAt");

CREATE TABLE "SessionInterest" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "weight" DOUBLE PRECISION NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SessionInterest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SessionInterest_sessionId_kind_key_key" ON "SessionInterest"("sessionId", "kind", "key");
CREATE INDEX "SessionInterest_sessionId_idx" ON "SessionInterest"("sessionId");
