import type { ValueNode } from '@humanwhocodes/momoa';
import { describe, expect, it } from 'vitest';
import { EventValidationError } from './errors.js';
import { materializeJsonNode, parseStrictJson } from './strict-json.js';

function expectMalformed(action: () => unknown): void {
  try {
    action();
    expect.unreachable('expected MALFORMED_JSON');
  } catch (error) {
    expect(error).toBeInstanceOf(EventValidationError);
    expect((error as EventValidationError).reason).toBe('MALFORMED_JSON');
  }
}

describe('parseStrictJson', () => {
  it.each([
    ['null', 'null', null],
    ['true', 'true', true],
    ['false', 'false', false],
    ['an integer', '42', 42],
    ['a fraction', '1.25', 1.25],
    ['an exponent', '1e3', 1000],
    ['a string', '"hello"', 'hello'],
    ['an empty array', '[]', []],
    ['an empty object', '{}', {}],
  ])('parses %s', (_label, source, expected) => {
    expect(parseStrictJson(source)).toEqual(expected);
  });

  it('preserves negative zero as a finite number', () => {
    const parsed = parseStrictJson('[-0]');
    expect(Object.is((parsed as number[])[0], -0)).toBe(true);
  });

  it('parses nested arrays and objects', () => {
    expect(parseStrictJson('{"a":[1,{"b":true}],"c":null}')).toEqual({
      a: [1, { b: true }],
      c: null,
    });
  });

  it('accepts well-formed astral surrogate pairs', () => {
    expect(parseStrictJson('"\\ud83d\\ude00"')).toBe('😀');
    expect(parseStrictJson('{"\\ud83d\\ude00":1}')).toEqual({ '😀': 1 });
  });

  it('materializes null-prototype objects and keeps proto keys as data', () => {
    const parsed = parseStrictJson('{"__proto__":{"polluted":true},"constructor":1}') as Record<
      string,
      unknown
    >;
    expect(Object.getPrototypeOf(parsed)).toBeNull();
    expect(parsed['__proto__']).toEqual({ polluted: true });
    expect(parsed['constructor']).toBe(1);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it.each([
    ['a duplicate root key', '{"a":1,"a":2}'],
    ['a duplicate nested key', '{"a":{"b":1,"b":2}}'],
    ['a duplicate array-object key', '[{"a":1,"a":2}]'],
    ['a duplicate spelled through a Unicode escape', '{"a":1,"\\u0061":2}'],
    ['a duplicate with different escape casing', '{"a":1,"\\u0061":2,"\\u0061":3}'],
  ])('rejects %s', (_label, source) => {
    expectMalformed(() => parseStrictJson(source));
  });

  it.each([
    ['a lone high surrogate value', '"\\ud800"'],
    ['a lone low surrogate value', '"\\udc00"'],
    ['a lone high surrogate key', '{"\\ud800":1}'],
    ['a lone low surrogate key', '{"\\udc00":1}'],
  ])('rejects %s', (_label, source) => {
    expectMalformed(() => parseStrictJson(source));
  });

  it.each([
    ['positive overflow', '1e400'],
    ['negative overflow', '-1e400'],
    ['overflow in an object', '{"a":1e400}'],
  ])('rejects non-finite numeric %s', (_label, source) => {
    expectMalformed(() => parseStrictJson(source));
  });

  it.each([
    ['empty input', ''],
    ['a trailing comma', '{"a":1,}'],
    ['single quotes', "{'a':1}"],
    ['a BOM', '\uFEFF{}'],
    ['a bare NaN literal', 'NaN'],
    ['a bare Infinity literal', 'Infinity'],
    ['unquoted keys', '{a:1}'],
  ])('rejects invalid JSON syntax: %s', (_label, source) => {
    expectMalformed(() => parseStrictJson(source));
  });

  it('rejects an unsupported AST node defensively', () => {
    const fake = { type: 'Identifier', name: 'x' } as unknown as ValueNode;
    expectMalformed(() => materializeJsonNode(fake));
  });
});
