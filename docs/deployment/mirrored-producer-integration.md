# v0.1 Pilot Mirrored Producer Integration Contract & Reference Adapter

**Status:** Receiving-side contract, integration requirements, and TypeScript reference adapter only. **The main product repository is not present in this workspace; main-software integration is NOT implemented or tested.**

## 1. Non-Authoritative Pilot Boundaries

1. **Authoritative path unchanged:** The existing audit/logging mechanism in the main product remains authoritative for v0.1.
2. **Feature-flagged mirror:** Audit mirroring to this service MUST be controlled by an explicit kill switch (`AUDIT_MIRROR_ENABLED`, default `false`). Disabling the flag MUST stop all mirror publishing without modifying or destabilizing the existing audit path.
3. **Business transaction isolation:** Failure to connect, publish, or receive a broker confirm from RabbitMQ MUST NOT fail, roll back, or block the originating business transaction.
4. **Bounded timeouts and retries:** Publishing MUST use bounded connect/confirm timeouts and bounded retries (reusing the same `eventId` and `messageId` across retries).
5. **No silent drops:** Every mirror failure MUST be operationally visible via a dedicated counter metric and a sanitized structured log (never logging payload bodies, credentials, tokens, or connection URLs).
6. **Data minimization:** Send only fields defined in [`docs/schemas/event.v1.schema.json`](../schemas/event.v1.schema.json). Strip secrets, tokens, passwords, and unnecessary PII before serializing.
7. **Honest delivery semantics:**
   - **Once accepted by RabbitMQ:** at-least-once delivery; each `eventId` is stored at most once.
   - **Before RabbitMQ (v0.1 mirror):** best-effort without a Transactional Outbox (`O5` remains open); if the producer crashes after committing its business transaction or exhausts bounded retries while the broker is down, the mirrored event is not captured in this service (while the authoritative local audit log remains intact). Never claim exactly-once delivery or complete capture.

## 2. Receiving-Side AMQP & Schema Contract

Producers publishing to the centralized audit service must satisfy:

| Requirement | Specification | Reference |
|---|---|---|
| Event schema | JSON matching [`docs/schemas/event.v1.schema.json`](../schemas/event.v1.schema.json) (`schemaVersion: "1.0"`, strict `additionalProperties: false`) | `apps/api/src/validation/event-schema.ts` |
| Payload size & depth | Max `65536` bytes (`MAX_EVENT_PAYLOAD_BYTES`); max JSON nesting depth `32`; broker hard cap `1048576` bytes (`RABBITMQ_MAX_MESSAGE_SIZE`) | `apps/api/src/config/env.validation.ts` |
| Exchange | `audit.events` (topic, durable) | `docs/messaging.md` §3 |
| Routing key | `audit.event.v1` | `docs/messaging.md` §3 |
| AMQP properties | `deliveryMode: 2` (`persistent: true`), `contentType: "application/json"`, `messageId: <eventId>`, `userId: <broker username>` | `apps/api/src/producer/publisher.ts` |
| Publish flags & listeners | `mandatory: true`, publisher confirms (`basic.ack`/`basic.nack`), and `basic.return` listener | `docs/messaging.md` §8 |
| Broker identity (`T1`) | Producer account has write permission `^audit\.events$` only, no `impersonator` tag, and `userId` matches connection username | `apps/api/src/broker/bootstrap.ts` |
| Source authorization | Producer registry maps `brokerUserId` → `producerId` and authorizes `(source.product, source.environment)` | `apps/api/src/ingestion/producer-registry.ts` |

> **Current blocker note (`T1`):** `apps/api/src/ingestion/producer-registry.ts` currently enforces `developmentOnly: true` and refuses `NODE_ENV=production` until `T1` (production broker accounts & registry mechanism) is approved and implemented.

## 3. Reference Non-Authoritative Mirror Adapter (TypeScript)

The repository already includes a confirm/return-aware low-level publisher in [`apps/api/src/producer/publisher.ts`](../../apps/api/src/producer/publisher.ts) (`EventPublisher`). A main product integrating v0.1 mirroring wraps its publish call in a feature-flagged, non-throwing boundary:

```typescript
import { randomUUID } from 'node:crypto';
import type { EventPublisher } from './publisher.js';

export interface MirrorMetrics {
  incrementMirrorSuccess(): void;
  incrementMirrorFailure(reason: string): void;
}

export interface MirrorLogger {
  warn(entry: { event: 'audit_mirror_failed'; eventId: string; reason: string }): void;
}

export interface MirrorConfig {
  readonly enabled: boolean; // AUDIT_MIRROR_ENABLED (default false)
  readonly exchange: string; // 'audit.events'
  readonly routingKey: string; // 'audit.event.v1'
  readonly brokerUserId: string;
  readonly overallTimeoutMs: number; // e.g. 2000 ms cap so business path stays bounded
}

/**
 * Non-authoritative v0.1 mirror emitter.
 * Must NEVER throw into the caller's business transaction; must NEVER silently
 * ignore failures (every failure increments a metric and logs a sanitized record).
 */
export class MirroredAuditEmitter {
  constructor(
    private readonly publisherFactory: () => Promise<EventPublisher>,
    private readonly config: MirrorConfig,
    private readonly metrics: MirrorMetrics,
    private readonly logger: MirrorLogger,
  ) {}

  async mirrorBestEffort(eventPayload: Record<string, unknown>): Promise<void> {
    if (!this.config.enabled) {
      return;
    }

    const eventId =
      typeof eventPayload['eventId'] === 'string' ? eventPayload['eventId'] : randomUUID();
    const body = Buffer.from(JSON.stringify(eventPayload), 'utf8');

    try {
      const publisher = await Promise.race([
        this.publisherFactory(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('mirror_timeout')), this.config.overallTimeoutMs),
        ),
      ]);

      await Promise.race([
        publisher.publish({
          exchange: this.config.exchange,
          routingKey: this.config.routingKey,
          eventId,
          body,
          userId: this.config.brokerUserId,
          contentType: 'application/json',
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('mirror_timeout')), this.config.overallTimeoutMs),
        ),
      ]);

      this.metrics.incrementMirrorSuccess();
    } catch (error) {
      const reason = error instanceof Error ? error.name : 'unknown_error';
      this.metrics.incrementMirrorFailure(reason);
      // Sanitized log only: never log body, credentials, tokens, or AMQP URLs.
      this.logger.warn({ event: 'audit_mirror_failed', eventId, reason });
    }
  }
}
```

### Bounded Retry Policy Guidance for `EventPublisher`

For a live mirror path inside a product request/job, keep total blocking small (or dispatch asynchronously after business commit with bounded queue memory):
- `confirmTimeoutMs`: `1500`–`3000` ms
- `maxAttempts`: `2`–`3` (reusing the exact same `eventId` and `messageId`)
- `backoff`: `initialMs: 100`, `maxMs: 500`
- Overall cap (`overallTimeoutMs`): `<= 5000` ms.

## 4. Contract-Valid Payload Examples

### Single Entity Event

```json
{
  "schemaVersion": "1.0",
  "eventId": "b4c3d2e1-f5a6-4b7c-8d9e-0a1b2c3d4e5f",
  "occurredAt": "2026-12-13T16:00:00.000Z",
  "source": {
    "product": "admin-console",
    "environment": "staging"
  },
  "category": "ENTITY",
  "action": "UPDATE",
  "outcome": "SUCCESS",
  "actor": {
    "type": "USER",
    "id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
    "identifier": "operator.example"
  },
  "entity": {
    "type": "role",
    "id": "role-42"
  },
  "change": {
    "before": { "status": "inactive" },
    "after": { "status": "active" }
  },
  "context": {
    "requestId": "req-41bd2",
    "correlationId": "corr-9a0c3"
  }
}
```

### Partial Batch Item (Failure Item with `sequence < total`)

Every item of a bulk operation (succeeded or failed) must share the same `batchId` and `total`, with a distinct zero-based `sequence` (`0 <= sequence < total`):

```json
{
  "schemaVersion": "1.0",
  "eventId": "c5d4e3f2-a6b7-4c8d-9e0f-1a2b3c4d5e6f",
  "occurredAt": "2026-12-13T16:00:01.000Z",
  "source": {
    "product": "admin-console",
    "environment": "staging"
  },
  "category": "ENTITY",
  "action": "CREATE",
  "outcome": "FAILURE",
  "actor": {
    "type": "USER",
    "id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
    "identifier": "operator.example"
  },
  "entity": {
    "type": "user",
    "id": null
  },
  "change": {
    "attempted": { "username": "duplicate.user" }
  },
  "error": {
    "code": "ENTITY_ALREADY_EXISTS",
    "message": "A user with this username already exists."
  },
  "batch": {
    "batchId": "0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a",
    "sequence": 1,
    "total": 3
  }
}
```
