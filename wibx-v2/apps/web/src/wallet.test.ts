import { mainnet } from 'viem/chains';
import { afterEach, expect, test, vi } from 'vitest';
import { errOf, ser } from './test/rpc.ts';
import { openAccount, openConnect, wagmiConfig } from './wallet.ts';

// AppKit is mocked: the injected branch must never call it, the AppKit branch must call it with exactly these options.
const m = vi.hoisted(() => ({
  createAppKit: vi.fn(),
  adapter: vi.fn(),
  open: vi.fn(async (_o?: unknown) => {}),
  theme: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
}));
vi.mock('@reown/appkit/react-core', () => ({
  createAppKit: (o: unknown) => {
    m.createAppKit(o);
    return { open: m.open, setThemeMode: m.theme };
  },
}));
vi.mock('@reown/appkit-adapter-wagmi', () => ({
  WagmiAdapter: class {
    wagmiConfig = { tag: 'adapter-config' };
    constructor(p: unknown) {
      m.adapter(p);
    }
  },
}));
vi.mock('wagmi/actions', async (orig) => ({ ...(await orig<typeof import('wagmi/actions')>()), connect: m.connect, disconnect: m.disconnect }));

afterEach(() => {
  vi.clearAllMocks();
  vi.doUnmock('./build.ts');
  vi.resetModules();
});

const FONT = '"Red Hat Display", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

test('wallet.ts without a projectId has exactly one injected connector and never builds AppKit', () => {
  expect(ser([wagmiConfig.connectors.map((c) => c.type), m.createAppKit.mock.calls.length, m.adapter.mock.calls.length])).toBe(ser([['injected'], 0, 0]));
});

test('openConnect without a projectId connects the injected connector', async () => {
  m.connect.mockResolvedValueOnce({ accounts: [], chainId: 31337 });
  await openConnect();
  const [config, args] = m.connect.mock.calls[0] ?? [];
  expect(ser([m.connect.mock.calls.length, config === wagmiConfig, args?.connector === wagmiConfig.connectors[0]])).toBe(ser([1, true, true]));
});

test('openConnect rejects when the wallet rejects the connect', async () => {
  m.connect.mockRejectedValueOnce(new Error('rejected in wallet'));
  expect(await errOf(openConnect())).toBe('rejected in wallet');
});

test('openAccount without a projectId disconnects', async () => {
  m.disconnect.mockResolvedValueOnce(undefined);
  await openAccount();
  expect(ser([m.disconnect.mock.calls.length, m.disconnect.mock.calls[0]?.[0] === wagmiConfig, m.open.mock.calls.length])).toBe(ser([1, true, 0]));
});

test('wallet.ts with a projectId builds the hardened AppKit modal and uses its wagmi config', async () => {
  vi.resetModules();
  vi.doMock('./build.ts', async (orig) => {
    const b = await orig<typeof import('./build.ts')>();
    return { ...b, BUILD: { ...b.BUILD, chainId: 1, projectId: 'test-project', rpcUrl: 'https://rpc.example' }, chain: mainnet };
  });
  const w = await import('./wallet.ts');
  const p = m.adapter.mock.calls[0]?.[0] as { projectId: string; networks: { id: number }[]; transports: Record<string, (x: unknown) => { value?: { url?: string } }> } | undefined;
  const o = m.createAppKit.mock.calls[0]?.[0] as Record<string, any> | undefined;
  expect(
    ser([
      m.adapter.mock.calls.length,
      p?.projectId,
      p?.networks.map((n) => n.id),
      Object.keys(p?.transports ?? {}),
      p?.transports[1]?.({ chain: mainnet }).value?.url,
      m.createAppKit.mock.calls.length,
      o?.adapters?.length,
      o?.adapters?.[0]?.wagmiConfig === w.wagmiConfig,
      o?.networks?.map((n: { id: number }) => n.id),
      o?.projectId,
      o?.themeMode,
      o?.features,
      o?.enableCoinbase,
      o?.themeVariables?.['--w3m-accent'],
      o?.themeVariables?.['--w3m-border-radius-master'],
      o?.themeVariables?.['--w3m-font-family'] === FONT,
      o?.metadata?.url === location.origin,
      (w.wagmiConfig as unknown as { tag?: string }).tag,
    ]),
  ).toBe(
    ser([
      1,
      'test-project',
      [1],
      ['1'],
      'https://rpc.example',
      1,
      1,
      true,
      [1],
      'test-project',
      'light',
      { email: false, socials: false, swaps: false, onramp: false, analytics: false },
      false,
      '#007a35',
      '2px',
      true,
      true,
      'adapter-config',
    ]),
  );
});

// WEB-14: the real AppKit WagmiAdapter (not the mock above) given wallet.ts's chain-1 arguments serves chain 1 only,
// through our RPC first and the WalletConnect RPC proxy as its fallback (pre-existing since Phase 7, accepted).
test('the real WagmiAdapter builds a chain-1-only wagmi config with our RPC first', async () => {
  const { WagmiAdapter } = await vi.importActual<typeof import('@reown/appkit-adapter-wagmi')>('@reown/appkit-adapter-wagmi');
  const { http } = await import('wagmi');
  const fetch = vi.spyOn(globalThis, 'fetch');
  const c = new WagmiAdapter({ projectId: 'test-project', networks: [mainnet], transports: { [mainnet.id]: http('https://rpc.example') } }).wagmiConfig;
  const t = c._internal.transports[1]?.({ chain: mainnet }) as unknown as { config: { type: string }; value: { transports: { value: { url: string } }[] } };
  const calls = fetch.mock.calls.length;
  fetch.mockRestore();
  expect(ser([c.chains.map((x) => x.id), Object.keys(c._internal.transports), t.config.type, t.value.transports.map((s) => s.value.url), calls])).toBe(
    ser([[1], ['1'], 'fallback', ['https://rpc.example', 'https://rpc.walletconnect.org/v1/?chainId=eip155%3A1&projectId=test-project'], 0]),
  );
});

test('with a projectId openConnect opens the modal and openAccount opens the Account view, each in the page theme', async () => {
  vi.resetModules();
  vi.doMock('./build.ts', async (orig) => {
    const b = await orig<typeof import('./build.ts')>();
    return { ...b, BUILD: { ...b.BUILD, chainId: 1, projectId: 'test-project', rpcUrl: 'https://rpc.example' }, chain: mainnet };
  });
  const w = await import('./wallet.ts');
  document.documentElement.dataset.theme = 'dark';
  await w.openConnect();
  document.documentElement.dataset.theme = 'light';
  await w.openAccount();
  expect(ser([m.open.mock.calls, m.theme.mock.calls, m.connect.mock.calls.length, m.disconnect.mock.calls.length])).toBe(ser([[[], [{ view: 'Account' }]], [['dark'], ['light']], 0, 0]));
});
