import { Inject, Injectable } from '@nestjs/common';
import type { AuditReadScopeGrant } from '../auth/principal-request.js';
import { forbidden, notFound } from '../http/problem-details.js';
import { rethrowQueryDatabaseError } from './database-errors.js';
import { deriveBatchResult } from './batch-derivation.js';
import { loadBatchAggregate } from './batch-repository.js';
import type { BatchResult } from './batch-types.js';
import { QUERY_DB } from './query.tokens.js';
import type { QueryDatabase } from './sql-database.js';

export interface BatchQueryConfig {
  readonly staleAfterSeconds: number;
  readonly requireExplicitScope?: boolean;
}

@Injectable()
export class BatchQueryService {
  constructor(
    @Inject(QUERY_DB) private readonly db: QueryDatabase,
    @Inject('BATCH_QUERY_CONFIG') private readonly config: BatchQueryConfig,
  ) {}

  async get(
    producerId: string,
    batchId: string,
    scope?: AuditReadScopeGrant,
  ): Promise<BatchResult> {
    if (scope === undefined && this.config.requireExplicitScope) {
      throw forbidden();
    }
    if (scope?.mode === 'scoped' && !scope.allowedProducerIds.includes(producerId)) {
      throw forbidden();
    }

    try {
      const aggregate = await loadBatchAggregate(
        this.db,
        producerId,
        batchId,
        this.config.staleAfterSeconds,
      );
      const result = deriveBatchResult(producerId, batchId, aggregate);
      if (result === null) {
        throw notFound('The batch was not found in hot storage.');
      }
      return result;
    } catch (error) {
      rethrowQueryDatabaseError(error);
    }
  }
}
