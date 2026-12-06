# ADR-0010: Grafana for monitoring integration

| | |
|---|---|
| **Status** | Proposed — awaiting technical-team review and owner approval |
| **Dates** | Proposed 2026-12-05 (Phase 1); revised 2026-12-05 (Phase 1.5); restructured 2026-12-06 (documentation review, decision unchanged) |
| **Related** | [messaging.md §9](../messaging.md#9-metrics-grafana-integration), [api.md §2](../api.md#2-endpoints) |

## Context and problem

Operations needs visibility into ingestion health, query behaviour and
pipeline failures (FR-15, NFR-09). Per the project brief, the team
standardizes on Grafana. An audit pipeline that fails silently is
unacceptable.

## Decision

The service exposes **Prometheus-format metrics** at `/metrics`, plus health
endpoints, as the integration point for **Grafana**. The metrics cover:

- ingestion results and rejections by reason (alerting on conflicts and on
  identity or authorization failures);
- consumer pause state and receipt lag;
- redactions;
- incomplete and integrity-error batch gauges;
- query latency.

Queue and DLQ depth come from RabbitMQ's own Prometheus endpoint, not from
the service. Metrics exposition is in the MVP. Dashboard and alert
provisioning is deferred.

Grafana reads metrics through a Prometheus-compatible data source. That
operations runs a collector to scrape the service and the broker is an
**Assumption** (Q-15 in the
[technical-team review](../technical-team-review.md#19-questions-for-the-technical-team)).

## Alternatives considered

| Option | Outcome | Reason recorded |
|---|---|---|
| Custom metrics pushed directly to Grafana | Rejected | Vendor lock-in; no standard scrape path |
| No monitoring in the MVP | Rejected | An unobservable audit pipeline is an unacceptable failure mode |

## Rationale

The Prometheus exposition format is standard and cheap to implement, and it
leaves dashboards to operations.

## Consequences

- **Positive:** standard format; dashboards owned by operations; low
  implementation cost.
- **Negative:** dashboards and alerts must be created separately. Metric
  names and labels become a contract once dashboards exist.

## Security and operational implications

- `/metrics` is unauthenticated and must be reachable only from the
  monitoring network.
- Label values are bounded (reasons, results, registered producers only) to
  prevent cardinality blow-up and the leakage of payload data.

## Dependencies

A Prometheus-compatible collector (assumption) and Grafana (operations);
RabbitMQ's Prometheus plugin for broker metrics.

## Open questions

Q-15 (collector availability); T9 (alert thresholds); dashboards and alerts
(deferred).

## Revision history

- Phase 1.5: findings F-30 and F-36. The metric set was extended, and broker
  metrics are now sourced from the broker.
- 2026-12-06: restructured; the collector dependency recorded as an
  assumption (finding R-08). The finding reference corrected from F-37
  (batch archival) to F-36 (broker metrics), per the Phase 1.5 report.
