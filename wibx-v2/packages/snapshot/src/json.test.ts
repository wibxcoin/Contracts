import { describe, expect, it } from 'vitest';
import { toJson } from './json.ts';

describe('toJson', () => {
  it('sorts keys recursively, keeps array order, 2-space indent, one trailing newline', () => {
    const text = toJson({ b: 1, a: { d: [2, 1], c: 'x' } });
    expect(
      text ===
        ('{\n  "a": {\n    "c": "x",\n    "d": [\n      2,\n      1\n    ]\n  },\n  "b": 1\n}\n'),
    ).toBe(true);
  });

  it('throws TypeError on a nested bigint', () => {
    expect(() => toJson({ a: [{ b: 1n }] })).toThrow(TypeError);
  });
});
