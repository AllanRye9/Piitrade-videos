-- Stored frame size, so the apps know a video's shape before it loads (no zoomed-then-shrunk first frame).
ALTER TABLE "Video" ADD COLUMN "width" INTEGER;
ALTER TABLE "Video" ADD COLUMN "height" INTEGER;
