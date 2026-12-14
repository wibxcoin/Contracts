// The single wallet layer (C-01, C-02): components use wagmi hooks over `wagmiConfig` plus openConnect/openAccount,
// and never import AppKit. With a Reown projectId (chain-1 builds) the hardened AppKit modal from react-core (no
// remote feature override; email/socials off so no new-address embedded wallet). Without one (fork and E2E builds)
// plain injected(): the AppKit modal is empty without a real projectId, so those builds must never use it.
import { WagmiAdapter } from '@reown/appkit-adapter-wagmi';
import { createAppKit } from '@reown/appkit/react-core';
import { createConfig, http, type Config } from 'wagmi';
import { connect, disconnect } from 'wagmi/actions';
import { injected } from 'wagmi/connectors';
import { BUILD, chain } from './build.ts';
import { currentTheme } from './theme.ts';

const FONT = '"Red Hat Display", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const transports = { [chain.id]: http(BUILD.rpcUrl) };

function appKit(projectId: string) {
  // react-core injects only the basic scaffold (WalletConnect QR views), so its default Connect view renders empty.
  // The base scaffold adds the connector list (injected/EIP-6963, WalletConnect); email/socials/swaps stay unloaded.
  void import('@reown/appkit-scaffold-ui');
  const adapter = new WagmiAdapter({ projectId, networks: [chain], transports });
  const modal = createAppKit({
    adapters: [adapter],
    networks: [chain],
    projectId,
    themeMode: 'light',
    metadata: { name: 'Wibx', description: 'Migração Wibx', url: location.origin, icons: [] },
    features: { email: false, socials: false, swaps: false, onramp: false, analytics: false },
    enableCoinbase: false,
    themeVariables: { '--w3m-accent': '#007a35', '--w3m-border-radius-master': '2px', '--w3m-font-family': FONT },
  });
  return { config: adapter.wagmiConfig, modal };
}

const kit = BUILD.projectId ? appKit(BUILD.projectId) : null;

export const wagmiConfig: Config =
  kit?.config ?? createConfig({ chains: [chain], connectors: [injected()], multiInjectedProviderDiscovery: false, transports });

// Injected (fork/E2E builds): rejects when the wallet rejects (map with errorKey). AppKit (chain-1 builds): resolves
// once the modal opens, so a connect rejection surfaces inside the modal, never as the app's `rejected` alert (IN-04).
export async function openConnect(): Promise<void> {
  kit?.modal.setThemeMode(currentTheme());
  if (kit) await kit.modal.open();
  else await connect(wagmiConfig, { connector: wagmiConfig.connectors[0]! });
}

export async function openAccount(): Promise<void> {
  kit?.modal.setThemeMode(currentTheme());
  if (kit) await kit.modal.open({ view: 'Account' });
  else await disconnect(wagmiConfig);
}
