-- Additive M3 query index justified by EXPLAIN (ANALYZE, BUFFERS) for
-- `batchId` without `producerId`: the existing partial
-- (producerId, batchId, batchSequence) index can find batch rows but requires
-- a sort by occurredAt/id. This index preserves the default ordering.
CREATE INDEX "audit_events_batchId_occurredAt_id_idx"
  ON "audit_events" ("batchId", "occurredAt" DESC, "id" DESC);
