// Injected EIP-1193 test wallet for E2E: page.addInitScript(installTestWallet, { rpc, account, chainId }). Playwright
// serializes the function, so it must be self-contained. Like a real wallet: no accounts before consent, consent
// survives a reload in the same tab (sessionStorage), chain switches emit chainChanged. Everything else goes to the
// anvil fork, which signs eth_sendTransaction for the impersonated account. `atomic` (07-06) adds EIP-5792: atomic
// support on 0x7a69, wallet_sendCalls (refused unless atomicRequired is true, which proves forceAtomic, and unless it
// names chainId 0x7a69, which proves the batch is pinned to the fork) forwards each
// call as eth_sendTransaction, and wallet_getCallsStatus reports 100/200/500 from the receipts. Without it, -32601.
export function installTestWallet({ rpc, account, chainId = '0x7a69', atomic = false }: { rpc: string; account: string; chainId?: string; atomic?: boolean }) {
  const AUTH = 'wibx.e2e.authorized';
  let chain = chainId;
  let id = 0;
  const batches: Record<string, string[]> = {};
  const listeners: Record<string, Set<(...args: unknown[]) => void>> = {};
  const emit = (event: string, ...args: unknown[]) => listeners[event]?.forEach((f) => f(...args));
  const rpcError = (message: string, code: number, data?: unknown) => Object.assign(new Error(message), { code, data });
  const forward = async (method: string, params: unknown[]) => {
    const r = await fetch(rpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    });
    const j = (await r.json()) as { result?: unknown; error?: { message: string; code: number; data?: unknown } };
    if (j.error) throw rpcError(j.error.message, j.error.code, j.error.data);
    return j.result;
  };
  (window as unknown as { ethereum: unknown }).ethereum = {
    async request({ method, params = [] }: { method: string; params?: unknown[] }) {
      switch (method) {
        case 'eth_requestAccounts':
          sessionStorage.setItem(AUTH, '1');
          return [account];
        case 'eth_accounts':
          return sessionStorage.getItem(AUTH) ? [account] : [];
        case 'eth_chainId':
          return chain;
        case 'wallet_switchEthereumChain':
          chain = (params[0] as { chainId: string }).chainId;
          emit('chainChanged', chain);
          return null;
        case 'wallet_revokePermissions':
          sessionStorage.removeItem(AUTH);
          return null;
        case 'wallet_watchAsset':
          return true;
        case 'wallet_getCapabilities':
          if (!atomic) throw rpcError('The method does not exist / is not available.', -32601);
          return { '0x7a69': { atomic: { status: 'supported' } } };
        case 'wallet_sendCalls': {
          if (!atomic) throw rpcError('The method does not exist / is not available.', -32601);
          const req = params[0] as { atomicRequired?: boolean; chainId?: string; calls: { to: string; data?: string; value?: string }[] };
          if (req.atomicRequired !== true) throw rpcError('test wallet: batch without atomicRequired', -32602);
          if (req.chainId !== '0x7a69') throw rpcError(`test wallet: batch for chain ${req.chainId}, not 0x7a69`, -32602);
          const hashes: string[] = [];
          for (const c of req.calls) hashes.push((await forward('eth_sendTransaction', [{ from: account, to: c.to, data: c.data, value: c.value }])) as string);
          const bid = `0x${[...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
          batches[bid] = hashes;
          return { id: bid };
        }
        case 'wallet_getCallsStatus': {
          if (!atomic) throw rpcError('The method does not exist / is not available.', -32601);
          const hashes = batches[params[0] as string];
          if (!hashes) throw rpcError('Unknown bundle id', 5730);
          const rs = (await Promise.all(hashes.map((h) => forward('eth_getTransactionReceipt', [h])))) as ({ status: string } | null)[];
          const status = rs.some((r) => !r) ? 100 : rs.every((r) => r!.status === '0x1') ? 200 : 500;
          return { version: '2.0.0', id: params[0], chainId: '0x7a69', atomic: true, status, receipts: rs.filter(Boolean) };
        }
        default:
          return forward(method, params);
      }
    },
    on(event: string, f: (...args: unknown[]) => void) {
      (listeners[event] ??= new Set()).add(f);
    },
    removeListener(event: string, f: (...args: unknown[]) => void) {
      listeners[event]?.delete(f);
    },
    emit,
  };
}
