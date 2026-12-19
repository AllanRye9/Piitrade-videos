-- "Not interested": a video the viewer dismissed is never offered to them again in Trending or For You.
ALTER TABLE "UserVideoState" ADD COLUMN "dismissed" BOOLEAN NOT NULL DEFAULT false;
