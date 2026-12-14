import type { Request } from 'express';
import type { Principal } from './token-verifier.js';

export type AuditReadScopeGrant =
  | { readonly mode: 'global' }
  | { readonly mode: 'scoped'; readonly allowedProducerIds: readonly string[] };

/**
 * Only `{ subject, roles }` and the resolved read scope grant are attached to
 * an authenticated request.
 */
export interface AuthenticatedRequest extends Request {
  principal?: Principal;
  auditReadScope?: AuditReadScopeGrant;
}
