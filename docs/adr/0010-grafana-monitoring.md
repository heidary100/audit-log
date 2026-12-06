# ADR-0010: Grafana for monitoring integration

- **Status:** Proposed (architect working baseline; developer approval pending). Revised in Phase 1.5 — the revision is a proposal, not an approval.
- **Date:** 2026-12-05

## Context

Operations needs visibility into ingestion health, query behavior, and
pipeline failures. The team standardizes on Grafana.

## Decision

The service exposes **Prometheus-style metrics** — ingestion results,
rejections by reason (alerting on conflicts and identity/authorization
failures), consumer pause state, receipt lag, redactions, incomplete and
integrity-error batch gauges, query latency — plus health endpoints, as the
integration point for **Grafana**. Queue and DLQ depth come from RabbitMQ's
own Prometheus endpoint, not from the service (docs/messaging.md §9).

Metrics exposition is in the MVP; dashboard and alert provisioning is
deferred.

## Consequences

- **Positive:** standard exposition format; dashboards are operations-owned
  rather than application-owned; low implementation cost.
- **Negative:** dashboards/alerts must be created separately; the metrics
  contract (names, labels) must stay stable once dashboards exist.

## Alternatives considered

- Custom metrics pushed directly to Grafana: rejected — vendor lock-in and
  no standard scrape path.
- No monitoring in the MVP: rejected — an unobservable audit pipeline is an
  unacceptable failure mode; the metrics endpoint is cheap insurance.

## Phase 1.5 revision

Findings F-30, F-37: metric set extended; broker metrics sourced from the
broker.
