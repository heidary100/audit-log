# Retention, Archival and Backup Policy

> **Document status:** Proposed — authoritative for hot retention, the
> archival design and the backup-versus-archive distinction. Last revised
> 2026-12-06 (documentation review: recovery consequence stated, §8 open
> questions added; no policy change).

No partitioning, archival or deletion job is part of the MVP
([mvp-scope.md](mvp-scope.md)). Legal retention requirements and compliance
holds are **[OPEN] organizational questions** (O3); nothing here decides
them. A lifecycle diagram is in the
[technical-team review §13](technical-team-review.md#13-retention-archival-and-recovery).

## 1. Policy summary

- **Hot window:** 90 days, measured from **`receivedAt`** (server receipt
  time, database clock). Events in hot storage are served by the REST API.
- **Archival:** after the window, events move to cold storage (target
  **[OPEN]**).
- **Verified archival:** hot rows are deleted **only after** the archive copy
  is verified.
- **Backups are not archives** (§5).

## 2. Lifecycle anchor

- **`receivedAt`, not `occurredAt`.** `occurredAt` is producer-controlled
  input: an event claiming `2099-01-01` would never age out, and one claiming
  `1970-01-01` would be archived immediately. `receivedAt` is assigned by the
  service from the database clock and cannot be influenced by producers.
- `occurredAt` remains the field for business chronology, filtering and
  display. The Phase 1 late-arrival grace rule is no longer needed: a late
  event's `receivedAt` is recent by definition.
- An event is **archive-eligible** when `receivedAt < now − 90 days`.
- **Batches move together:** the items of one `(producerId, batchId)` are
  archived together, when the *newest* item is eligible, so a batch result is
  never computed over a half-archived batch.
- `ingestion_rejections` have **explicit retention** on the same
  `receivedAt`-anchored 90-day hot-window rule as events. They are removed
  only through the verified archival/retention lifecycle (or an
  operations-approved rejection-specific window) by `audit_archiver`, never
  by the application role. Parseable rejection payloads are stored only after
  mandatory recursive deny-list masking; unparseable ones are metadata +
  permitted hash only ([security.md §4.1](security.md),
  [data-model.md §3.1](data-model.md)). Legal retention and holds remain
  **[OPEN]**.

## 3. Hot-window query behaviour

- The API returns whatever is still in hot storage; there is **no
  query-time cut-off at 90 days** (that would hide rows that have not been
  archived yet). An event is therefore queryable for at least 90 days after
  receipt and until the archival job has verified and removed it.
- Archived events are not returned by the v1 API. Whether archived data must
  be searchable through the API is **[OPEN]**.

## 4. Archival job (future; proposed design)

1. **Select** eligible rows in bounded keyset batches ordered by
   (`receivedAt`, `id`), respecting the batch-together rule.
2. **Export** to the archive target with a manifest: `receivedAt` range,
   row count, per-object checksums, schema versions included, producer IDs.
3. **Verify** by reading the archive back and comparing counts and
   checksums with the source rows. Mismatch → quarantine the window, alert,
   **no deletion**.
4. **Delete** the verified rows from hot storage as `audit_archiver`, in the
   same bounded batches; resumable and idempotent.
5. **Record** an archival run record (window, counts, manifest reference,
   verification result, job identity).

Failure handling: export failure → retry, no deletion; verification mismatch
→ quarantine and alert; interrupted deletion → resume.

Archive target candidates (undecided): S3-compatible object storage with
JSONL/Parquet + manifests; cold PostgreSQL schema; compressed file exports.
Requirements on any target: idempotent writes, manifests, encryption at rest,
access restricted like hot data, restore tooling.

## 5. Backup versus archive

| | Backup | Archive |
|---|---|---|
| Purpose | Disaster recovery of the live database | Lifecycle tier for data past the hot window |
| Content | Point-in-time copies of hot storage (incl. rows later archived and deleted) | Verified, manifest-described exports of eligible rows |
| Retention | Operations backup policy — **[OPEN]** | Legal/compliance retention — **[OPEN]** |
| Deletion trigger | Backup expiry | Not defined (legal question) |

Consequences: backups are never used as the archive, and archive
verification never relies on backups. Data deleted from hot storage persists
in backups until they expire. This matters for personal data and any future
data-subject requests, and the backup retention period must be set with it
in mind.

**Recovery consequence.** The broker releases a message once its event is
committed and acknowledged, so the database is the only copy of a recent
event. A restore to an earlier point in time therefore **permanently loses
acknowledged events** committed after that point, and at-least-once delivery
cannot recover them. No backup mechanism, RPO or RTO is defined yet
(**[OPEN]**, T7, R-03).

## 6. Data protection

- Archived data keeps the protection level of hot data.
- IP addresses, user agents and actor identifiers are archived and deleted
  under the same policy.
- **Legal hold** (blocking deletion) is **[OPEN]**; if introduced, the
  archival job must honour it before deleting hot rows or expiring archives.

## 7. Non-goals for the MVP

No partitioning, no archive implementation, no deletion jobs. A fresh demo
database cannot contain rows older than 90 days by `receivedAt`.

## 8. Open questions

Tracked in the [decision register](decision-register.md):

- **O3:** legal retention, legal holds and data-subject obligations.
- **T3:** archive target, and whether archived data must be searchable.
- **T7 / R-03:** backup retention, backup mechanism (for example continuous
  WAL archiving with point-in-time recovery), RPO and RTO.
- **R-04:** the batch-together rule (§2) covers a batch's stored items but
  not the rejections attributed to the batch, which the batch result also
  reads ([data-model.md §4](data-model.md#4-batch-result-derivation-no-stored-summary)).
  If attributed rejections age out first, a batch result can change, for
  example from `INTEGRITY_ERROR` to `COMPLETE`. The open decision is whether
  to archive them together with the batch or to exclude archived rejections
  from derivation.
- **Archival run records:** §4 step 5 records each run, but no table for
  this is defined in [data-model.md](data-model.md). It is to be designed
  with the archival job.
