import type { Request } from 'express';
import type { Principal } from './token-verifier.js';

/** Only `{ subject, roles }` is attached to an authenticated request. */
export interface AuthenticatedRequest extends Request {
  principal?: Principal;
}
