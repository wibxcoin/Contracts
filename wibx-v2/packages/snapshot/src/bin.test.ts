import { afterEach, expect, it, vi } from 'vitest';

vi.mock('./main.ts', () => ({ run: vi.fn(async () => 7) }));

const saved = process.exitCode;
afterEach(() => {
  process.exitCode = saved;
});

it('importing bin.ts sets process.exitCode to the value run() resolved', async () => {
  await import('./bin.ts');
  expect(process.exitCode).toBe(7);
});
