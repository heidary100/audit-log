import { Controller, Get, Param } from '@nestjs/common';
import { BatchQueryService } from './batch-query.service.js';
import type { BatchResult } from './batch-types.js';
import { parseBatchPath } from './query-params.js';

@Controller('v1/producers')
export class BatchesController {
  constructor(private readonly batches: BatchQueryService) {}

  @Get(':producerId/batches/:batchId')
  get(
    @Param('producerId') rawProducerId: string,
    @Param('batchId') rawBatchId: string,
  ): Promise<BatchResult> {
    const { producerId, batchId } = parseBatchPath(rawProducerId, rawBatchId);
    return this.batches.get(producerId, batchId);
  }
}
