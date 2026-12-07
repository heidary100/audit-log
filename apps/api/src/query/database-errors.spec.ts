import { describe, expect, it } from 'vitest';
import { DEPENDENCY_SQLSTATES, TRANSIENT_SQLSTATES } from '../persistence/database-errors.js';
import {
  NETWORK_DEPENDENCY_CODES,
  PRISMA_DEPENDENCY_CODES,
  isQueryDatabaseUnavailable,
} from './database-errors.js';

describe('isQueryDatabaseUnavailable', () => {
  it.each([...DEPENDENCY_SQLSTATES])('classifies dependency SQLSTATE %s', (code) => {
    expect(isQueryDatabaseUnavailable({ code })).toBe(true);
  });

  it.each([...TRANSIENT_SQLSTATES])('classifies transient SQLSTATE %s', (code) => {
    expect(isQueryDatabaseUnavailable({ code })).toBe(true);
  });

  it('classifies the transaction-timeout SQLSTATE 25P04', () => {
    expect(isQueryDatabaseUnavailable({ code: '25P04' })).toBe(true);
  });

  it.each([...PRISMA_DEPENDENCY_CODES])('classifies Prisma code %s', (code) => {
    expect(isQueryDatabaseUnavailable({ code })).toBe(true);
  });

  it.each([...NETWORK_DEPENDENCY_CODES])('classifies network code %s', (code) => {
    expect(isQueryDatabaseUnavailable({ code })).toBe(true);
  });

  it('classifies a Prisma initialization failure', () => {
    expect(isQueryDatabaseUnavailable({ name: 'PrismaClientInitializationError' })).toBe(true);
  });

  it.each([
    ['a business SQLSTATE', { code: '23505' }],
    ['an unexpected Error', new Error('boom')],
    ['a non-object', 42],
    ['null', null],
  ])('leaves %s as an unexpected error', (_label, error) => {
    expect(isQueryDatabaseUnavailable(error)).toBe(false);
  });
});
