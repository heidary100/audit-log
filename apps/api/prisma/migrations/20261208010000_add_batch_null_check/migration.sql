-- M3 QA hardening: a stored batch item must carry a complete, in-range
-- position. Non-batch events (batchId NULL) remain unconstrained. The existing
-- `batchSequence < batchTotal` check is retained.
ALTER TABLE "audit_events"
  ADD CONSTRAINT "audit_events_batch_fields_check" CHECK (
    "batchId" IS NULL
    OR (
      "batchSequence" IS NOT NULL
      AND "batchTotal" IS NOT NULL
      AND "batchSequence" >= 0
      AND "batchTotal" >= 1
      AND "batchSequence" < "batchTotal"
    )
  );
