import { describe, expect, it } from 'vitest';
import { createCanonicalExpressAdapter } from './express-adapter.js';

describe('canonical Express adapter', () => {
  it('enables case-sensitive and strict routing before route registration', () => {
    const adapter = createCanonicalExpressAdapter();
    expect(adapter.getInstance().get('case sensitive routing')).toBe(true);
    expect(adapter.getInstance().get('strict routing')).toBe(true);
  });
});
