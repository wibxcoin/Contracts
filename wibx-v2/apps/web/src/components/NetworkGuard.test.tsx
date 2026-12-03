import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { foundry, mainnet } from 'viem/chains';
import { useConnection } from 'wagmi';
import { afterEach, expect, test, vi } from 'vitest';
import { BUILD } from '../build.ts';
import { renderWithWagmi } from '../test/rpc.ts';
import { NetworkGuard, useWrongNetwork } from './NetworkGuard.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const MB = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00';
const STATE = { root: BUILD.root };
// The mock connector starts on chains[0]: mainnet first puts the wallet on chain 1 while the build is 31337.
const ON_MAINNET = [mainnet, foundry] as const;

function Probe() {
  const { status, chainId } = useConnection();
  return <output>{`${status}:${chainId ?? '-'}:${useWrongNetwork()}`}</output>;
}
const probe = () => document.querySelector('output')?.textContent;
const title = () => screen.queryByRole('alert')?.querySelector('.alert-title')?.textContent ?? null;
const switchButton = () => screen.queryByRole('button', { name: 'Trocar para rede de teste local (chain 31337)' });

test('useWrongNetwork is false when disconnected', async () => {
  renderWithWagmi(<Probe />, { state: STATE });
  await waitFor(() => expect(probe()).toBe('disconnected:-:false'));
});

test('useWrongNetwork is false when connected on the build chain 31337', async () => {
  renderWithWagmi(<Probe />, { state: STATE, connected: MB });
  await waitFor(() => expect(probe()).toBe('connected:31337:false'));
});

test('useWrongNetwork is true when the wallet is connected on chain 1', async () => {
  renderWithWagmi(<Probe />, { state: STATE, connected: MB, chains: ON_MAINNET });
  await waitFor(() => expect(probe()).toBe('connected:1:true'));
});

test('NetworkGuard on the wrong chain shows Rede errada with the 31337 body and switch action', async () => {
  renderWithWagmi(<NetworkGuard />, { state: STATE, connected: MB, chains: ON_MAINNET });
  await waitFor(() => expect(title()).toBe('Rede errada'));
  expect(screen.queryByRole('alert')?.textContent).toBe(
    'Nada foi enviadoRede erradaSua carteira está conectada a outra rede. A migração só funciona na rede de teste local (chain 31337).Trocar para rede de teste local (chain 31337)O que isso quer dizer?Rede é a blockchain que a carteira está usando. A mesma carteira pode usar várias redes, e o WBX desta migração existe só na rede de teste local (chain 31337). O botão abaixo pede à carteira para trocar de rede; nada é enviado.',
  );
});

test('NetworkGuard switch asks the wallet for chain 31337 and disappears once the wallet reports it', async () => {
  renderWithWagmi(
    <>
      <NetworkGuard />
      <Probe />
    </>,
    { state: STATE, connected: MB, chains: ON_MAINNET },
  );
  await waitFor(() => expect(switchButton()).not.toBeNull());
  fireEvent.click(switchButton()!);
  await waitFor(() => expect(probe()).toBe('connected:31337:false'));
  expect(screen.queryByRole('alert')).toBeNull();
});

test('NetworkGuard shows Você cancelou na carteira in place of the wrong-network alert after a rejected switch, keeping the switch button', async () => {
  renderWithWagmi(<NetworkGuard />, {
    state: STATE,
    connected: MB,
    chains: ON_MAINNET,
    features: { defaultConnected: true, reconnect: true, switchChainError: true },
  });
  await waitFor(() => expect(switchButton()).not.toBeNull());
  fireEvent.click(switchButton()!);
  await waitFor(() => expect(title()).toBe('Você cancelou na carteira'));
  expect([screen.queryByText('Rede errada'), switchButton() !== null].join()).toBe(',true');
});

test('NetworkGuard renders nothing on the build chain', async () => {
  const { container } = renderWithWagmi(
    <>
      <NetworkGuard />
      <Probe />
    </>,
    { state: STATE, connected: MB },
  );
  await waitFor(() => expect(probe()).toBe('connected:31337:false'));
  expect(container.querySelectorAll('[role="alert"], button').length).toBe(0);
});
