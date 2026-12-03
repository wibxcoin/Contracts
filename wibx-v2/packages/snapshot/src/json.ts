// Canonical JSON for every committed artifact: keys sorted recursively (code-unit order,
// which is Foundry's sorted-key order for lowercase keys), arrays keep order, 2-space indent,
// one trailing newline. A bigint here is a bug upstream: amounts must already be decimal strings.
export function toJson(value: unknown): string {
  const sort = (x: unknown): unknown => {
    if (typeof x === 'bigint') throw new TypeError('bigint must be a decimal string');
    if (Array.isArray(x)) return x.map(sort);
    if (x !== null && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      return Object.fromEntries(Object.keys(o).sort().map((k) => [k, sort(o[k])]));
    }
    return x;
  };
  return `${JSON.stringify(sort(value), null, 2)}\n`;
}
