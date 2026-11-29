-- V9.1 (proactive intelligence): what is sold or offered inside an activity (a dish, a product, a small
-- shop or a short experience) and an organizer-set «trending» mark, so WANEES can point at something
-- worth a stop inside a big zone. Both columns are optional: existing rows stay valid and unchanged.
-- "offerings" is a JSON array validated by packages/engine/src/offerings.ts (at most 12 per activity;
-- a trending item must say what the claim rests on). WANEES never sets "trending" by itself.
-- Rollback: ALTER TABLE "Activity" DROP CONSTRAINT "Activity_offerings_array_check",
--           DROP COLUMN "offerings", DROP COLUMN "trending";  (no other table refers to them)
ALTER TABLE "Activity" ADD COLUMN "offerings" JSONB,
  ADD COLUMN "trending" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Activity" ADD CONSTRAINT "Activity_offerings_array_check"
  CHECK ("offerings" IS NULL OR (jsonb_typeof("offerings") = 'array' AND jsonb_array_length("offerings") <= 12));
