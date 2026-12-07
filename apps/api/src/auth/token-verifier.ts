import { errors, jwtVerify, type JWTPayload } from 'jose';
import type { JwtAlgorithm } from '../config/env.validation.js';
import { AuthenticationError, AuthenticationUnavailableError } from './errors.js';
import type { RoleSource } from './role-extraction.js';
import { extractRoles } from './role-extraction.js';

export interface TokenVerifierConfig {
  readonly issuer: string;
  readonly audience: string;
  readonly clientId: string;
  readonly roleSource: RoleSource;
  readonly roleName: string;
  readonly tokenType: string;
  readonly clockToleranceSeconds: number;
  readonly allowedAlgorithms: readonly JwtAlgorithm[];
}

export interface Principal {
  readonly subject: string;
  readonly roles: readonly string[];
}

export interface KeySetProvider {
  getKeySet(forceRefresh?: boolean): Promise<{ readonly keySet: Parameters<typeof jwtVerify>[1] }>;
}

class NoMatchingKeyError extends Error {}

/**
 * Bearer-token verification with `jose@6.3.0`. Every JWT failure maps to a
 * generic 401; a JWKS/discovery failure maps to a closed 503. Neither the
 * token nor any claim set is logged.
 */
export class OidcTokenVerifier {
  private readonly config: TokenVerifierConfig;

  private readonly keys: KeySetProvider;

  constructor(config: TokenVerifierConfig, keys: KeySetProvider) {
    this.config = config;
    this.keys = keys;
  }

  async verify(token: string): Promise<Principal> {
    let payload: JWTPayload;
    try {
      payload = await this.attempt(token, false);
    } catch (error) {
      if (error instanceof NoMatchingKeyError) {
        try {
          payload = await this.attempt(token, true);
        } catch (retryError) {
          if (retryError instanceof NoMatchingKeyError) {
            throw new AuthenticationError('invalid_token', 'The bearer token is invalid.');
          }
          throw retryError;
        }
      } else {
        throw error;
      }
    }

    if (payload['typ'] !== this.config.tokenType) {
      throw new AuthenticationError('invalid_token', 'The bearer token is invalid.');
    }
    const subject = payload['sub'];
    if (typeof subject !== 'string' || subject === '') {
      throw new AuthenticationError('invalid_token', 'The bearer token is invalid.');
    }

    return {
      subject,
      roles: extractRoles(payload, this.config.roleSource, this.config.clientId),
    };
  }

  private async attempt(token: string, forceRefresh: boolean): Promise<JWTPayload> {
    let keySet: Parameters<typeof jwtVerify>[1];
    try {
      keySet = (await this.keys.getKeySet(forceRefresh)).keySet;
    } catch (error) {
      if (error instanceof AuthenticationUnavailableError) {
        throw error;
      }
      throw new AuthenticationUnavailableError();
    }

    try {
      const result = await jwtVerify(token, keySet, {
        issuer: this.config.issuer,
        audience: this.config.audience,
        algorithms: [...this.config.allowedAlgorithms],
        clockTolerance: this.config.clockToleranceSeconds,
        requiredClaims: ['exp'],
      });
      return result.payload;
    } catch (error) {
      if (error instanceof errors.JWKSNoMatchingKey) {
        throw new NoMatchingKeyError();
      }
      throw new AuthenticationError('invalid_token', 'The bearer token is invalid.');
    }
  }
}
