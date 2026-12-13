import type { RejectionReason } from '../validation/errors.js';
import {
  connectionLossRedeliveriesTotal,
  deliveryCount as deliveryCountHistogram,
  eventReceiptLagSeconds,
  ingestDependencyOutagesTotal,
  ingestInternalFailuresTotal,
  ingestMessagesTotal,
  ingestPaused,
  ingestProcessingSeconds,
  ingestRejectionsTotal,
  redactionsTotal,
  rejectionDuplicatesTotal,
  rejectionStoreBudgetRatio,
  rejectionStoreRows,
  type IngestResult,
} from './metrics.registry.js';

export interface IngestMetrics {
  recordResult(result: IngestResult): void;
  recordRejection(reason: RejectionReason): void;
  recordRejectionDuplicate(): void;
  recordRedactions(count: number): void;
  recordProcessing(seconds: number): void;
  recordReceiptLag(seconds: number): void;
  recordPause(paused: boolean): void;
  recordDependencyOutage(): void;
  recordConnectionLossRedelivery(): void;
  recordDeliveryCount(count: number): void;
  recordInternalFailure(): void;
  syncRejectionBudget(rows: number, ratio: number): void;
}

export class PrometheusIngestMetrics implements IngestMetrics {
  recordResult(result: IngestResult): void {
    ingestMessagesTotal.inc({ result });
  }

  recordRejection(reason: RejectionReason): void {
    ingestRejectionsTotal.inc({ reason });
  }

  recordRejectionDuplicate(): void {
    rejectionDuplicatesTotal.inc();
  }

  recordRedactions(count: number): void {
    redactionsTotal.inc(count);
  }

  recordProcessing(seconds: number): void {
    ingestProcessingSeconds.observe(seconds);
  }

  recordReceiptLag(seconds: number): void {
    eventReceiptLagSeconds.observe(seconds);
  }

  recordPause(paused: boolean): void {
    ingestPaused.set(paused ? 1 : 0);
  }

  recordDependencyOutage(): void {
    ingestDependencyOutagesTotal.inc();
  }

  recordConnectionLossRedelivery(): void {
    connectionLossRedeliveriesTotal.inc();
  }

  recordDeliveryCount(count: number): void {
    deliveryCountHistogram.observe(count);
  }

  recordInternalFailure(): void {
    ingestInternalFailuresTotal.inc();
  }

  syncRejectionBudget(rows: number, ratio: number): void {
    rejectionStoreRows.set(rows);
    rejectionStoreBudgetRatio.set(ratio);
  }
}
