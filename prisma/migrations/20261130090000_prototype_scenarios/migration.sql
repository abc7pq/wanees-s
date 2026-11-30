-- Wanees V9.2 — prototype mode (context-aware scenario generation).
-- "simulated": the row itself was created by the scenario engine (packages/engine/src/prototype.ts).
-- "prototype": simulated completions for a row (a missing price or duration, offerings) and their basis.
-- Organizer columns are never overwritten; with WANEES_FEATURE_PROTOTYPE_SCENARIOS off neither column is read.
-- Rollback: DELETE FROM "Activity" WHERE "simulated"; then drop both columns. No organizer data is lost;
-- an itinerary that holds a simulated stop keeps its other stops (delete those ItineraryItem rows first).
ALTER TABLE "Activity"
  ADD COLUMN "simulated" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "prototype" JSONB;

ALTER TABLE "Activity" ADD CONSTRAINT "Activity_prototype_object_check"
  CHECK ("prototype" IS NULL OR jsonb_typeof("prototype") = 'object');

-- A generated row always says which generator made it and on what basis.
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_simulated_has_basis_check"
  CHECK (NOT "simulated" OR ("prototype" IS NOT NULL AND "prototype" ? 'generator' AND "prototype" ? 'basis'));

CREATE INDEX "Activity_catalogVersionId_simulated_idx" ON "Activity"("catalogVersionId", "simulated");
