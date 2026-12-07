import { describe, expect, it } from 'vitest';
import type { JsonValue } from '../validation/json.js';
import { parseStrictJson } from '../validation/strict-json.js';
import { canonicalizeJson, contentHashOf, sha256Digest } from './canonicalize.js';

describe('canonicalizeJson', () => {
  it('canonicalizes the RFC 8785 section 3.2.2 example', () => {
    const input = JSON.parse(
      '{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],"string":"\\u20ac$\\u000F\\u000aA\'\\u0042\\u0022\\u005c\\\\\\"\\/","literals":[null,true,false]}',
    ) as JsonValue;

    expect(canonicalizeJson(input)).toBe(
      '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}',
    );
  });

  it('sorts the RFC 8785 UTF-16 property-name vector', () => {
    const input: JsonValue = {
      '\u20ac': 'Euro Sign',
      '\r': 'Carriage Return',
      '\ufb33': 'Hebrew Letter Dalet With Dagesh',
      '1': 'One',
      '\ud83d\ude00': 'Emoji: Grinning Face',
      '\u0080': 'Control',
      '\u00f6': 'Latin Small Letter O With Diaeresis',
    };
    const canonical = canonicalizeJson(input);
    const keys = [...canonical.matchAll(/"((?:\\.|[^"\\])*)":/g)].map((match) =>
      JSON.parse(`"${match[1] as string}"`) as string,
    );

    expect(keys).toEqual(['\r', '1', '\u0080', '\u00f6', '\u20ac', '\ud83d\ude00', '\ufb33']);
  });

  it.each([
    [0, '0'],
    [-0, '0'],
    [5e-324, '5e-324'],
    [-5e-324, '-5e-324'],
    [Number.MAX_VALUE, '1.7976931348623157e+308'],
    [-Number.MAX_VALUE, '-1.7976931348623157e+308'],
    [9007199254740992, '9007199254740992'],
    [-9007199254740992, '-9007199254740992'],
    [295147905179352830000, '295147905179352830000'],
    [9.999999999999997e22, '9.999999999999997e+22'],
    [1e23, '1e+23'],
    [1.0000000000000001e23, '1.0000000000000001e+23'],
    [999999999999999700000, '999999999999999700000'],
    [999999999999999900000, '999999999999999900000'],
    [1e21, '1e+21'],
    [9.999999999999997e-7, '9.999999999999997e-7'],
    [0.000001, '0.000001'],
    [333333333.3333332, '333333333.3333332'],
    [333333333.33333325, '333333333.33333325'],
    [333333333.3333333, '333333333.3333333'],
    [333333333.3333334, '333333333.3333334'],
    [333333333.33333343, '333333333.33333343'],
    [-0.0000033333333333333333, '-0.0000033333333333333333'],
    [1424953923781206.2, '1424953923781206.2'],
  ])('serializes the RFC number vector %s', (value, expected) => {
    expect(canonicalizeJson(value)).toBe(expected);
  });

  it('uses ECMAScript string escaping and keeps Unicode as-is', () => {
    const value = '\u0000\u0008\u0009\u000a\u000c\u000d"\\/\u20ac\ud83d\ude00';
    expect(canonicalizeJson(value)).toBe(JSON.stringify(value));
  });

  it('is invariant to key order and whitespace-equivalent values', () => {
    const first = JSON.parse('{"b":2,"a":{"d":4,"c":3}}') as JsonValue;
    const second = JSON.parse('{ "a": { "c": 3, "d": 4 }, "b": 2 }') as JsonValue;
    expect(canonicalizeJson(first)).toBe('{"a":{"c":3,"d":4},"b":2}');
    expect(canonicalizeJson(second)).toBe(canonicalizeJson(first));
  });

  it('rejects duplicate keys before the canonicalizer can see them', () => {
    expect(() => parseStrictJson('{"a":1,"a":2}')).toThrow(/Duplicate object key/);
    expect(() => parseStrictJson('{"\\u0061":1,"a":2}')).toThrow(/Duplicate object key/);
  });

  it('rejects non-JSON input and forbidden values', () => {
    expect(() => canonicalizeJson(undefined as never)).toThrow(/cannot be canonicalized/);
    expect(() => canonicalizeJson(Number.NaN)).toThrow(/NaN/);
    expect(() => canonicalizeJson(Number.POSITIVE_INFINITY)).toThrow(/Infinity/);
    expect(() => canonicalizeJson('\ud800')).toThrow(/Lone surrogate/);
  });
});

describe('content hashing', () => {
  it('hashes the canonical UTF-8 bytes with SHA-256', () => {
    expect(contentHashOf({ b: 1, a: 2 })).toEqual(
      sha256Digest(Buffer.from('{"a":2,"b":1}', 'utf8')),
    );
  });

  it('is stable across key order and changes when a value changes', () => {
    expect(contentHashOf({ b: 2, a: 1 })).toEqual(contentHashOf({ a: 1, b: 2 }));
    expect(contentHashOf({ a: 1, b: 2 })).not.toEqual(contentHashOf({ a: 1, b: 3 }));
  });

  it('accepts strings and byte arrays', () => {
    expect(sha256Digest('abc')).toEqual(sha256Digest(new TextEncoder().encode('abc')));
  });
});
