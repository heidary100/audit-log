import { describe, expect, it } from 'vitest';
import { EventValidationError } from './errors.js';

describe('EventValidationError', () => {
  it('uses the reason as the default message and an empty detail list', () => {
    const error = new EventValidationError('MALFORMED_JSON');

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('EventValidationError');
    expect(error.message).toBe('MALFORMED_JSON');
    expect(error.reason).toBe('MALFORMED_JSON');
    expect(error.detail).toEqual([]);
  });

  it('keeps an explicit message and bounded detail', () => {
    const detail = [{ path: '/a', keyword: 'type' }];
    const error = new EventValidationError('SCHEMA_VIOLATION', 'safe detail', detail);

    expect(error.message).toBe('safe detail');
    expect(error.detail).toBe(detail);
  });
});
