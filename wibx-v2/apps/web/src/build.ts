// Typed view of the build constants vite.config.ts bakes in as __BUILD__, plus the chain and explorer helpers.
import { foundry, mainnet, type Chain } from 'viem/chains';
import type { Build } from './inputs.ts';

declare const __BUILD__: Build;
export const BUILD: Build = __BUILD__;

export function chainFor(id: 1 | 31337): Chain {
  return id === 1 ? mainnet : foundry;
}

export const chain = chainFor(BUILD.chainId);

// C-15: etherscan.io on chain 1; the fork has no explorer, so callers show the bare value.
export function explorerUrl(chainId: number, kind: 'tx' | 'address' | 'block', value: string): string | null {
  return chainId === 1 ? `https://etherscan.io/${kind}/${value}` : null;
}
