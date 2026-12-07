import { describe, expect, it } from 'vitest';
import {
  DEPENDENCY_SQLSTATES,
  TRANSIENT_SQLSTATES,
  classifySqlState,
  readDatabaseError,
} from './database-errors.js';

describe('readDatabaseError', () => {
  it('extracts a SQLSTATE and constraint', () => {
    expect(readDatabaseError({ code: '23505', constraint: 'audit_events_eventId_key' })).toEqual({
      code: '23505',
      constraint: 'audit_events_eventId_key',
    });
  });

  it('omits an absent constraint', () => {
    expect(readDatabaseError({ code: '08006' })).toEqual({ code: '08006' });
  });

  it.each([
    ['a non-object', 42],
    ['null', null],
    ['a missing code', {}],
    ['a non-string code', { code: 23505 }],
  ])('returns undefined for %s', (_label, error) => {
    expect(readDatabaseError(error)).toBeUndefined();
  });
});

describe('classifySqlState', () => {
  it('classifies transaction_timeout (25P04) as a dependency failure', () => {
    expect(classifySqlState('25P04')).toBe('dependency_unavailable');
  });

  it('classifies only the enumerated transient codes as transient', () => {
    for (const code of TRANSIENT_SQLSTATES) {
      expect(classifySqlState(code)).toBe('transient');
    }
    for (const code of DEPENDENCY_SQLSTATES) {
      expect(classifySqlState(code)).toBe('dependency_unavailable');
    }
    expect(classifySqlState('99999')).toBe('dependency_unavailable');
    expect(classifySqlState(undefined)).toBe('dependency_unavailable');
  });
});
