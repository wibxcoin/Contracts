import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ser } from '../test/rpc.ts';
import { Lookup } from './Lookup.tsx';

afterEach(cleanup);

const MB = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00';
const INVALID = 'Endereço inválido. Cole um endereço Ethereum completo, que começa com 0x e tem 42 caracteres.';

const setup = () => {
  const onLookup = vi.fn();
  const onExit = vi.fn();
  render(
    <Lookup onLookup={onLookup} onExit={onExit}>
      <output>resultado</output>
    </Lookup>,
  );
  const input = screen.getByRole('textbox', { name: 'Endereço da carteira' }) as HTMLInputElement;
  const submit = (v: string) => {
    fireEvent.change(input, { target: { value: v } });
    fireEvent.click(screen.getByRole('button', { name: 'Consultar endereço' }));
  };
  return { onLookup, onExit, input, submit };
};

test('Lookup: the read-only band with its way out, the labelled form, the result below, and nothing that connects', () => {
  const { onExit, input } = setup();
  const button = screen.getByRole('button', { name: 'Consultar endereço' });
  fireEvent.click(screen.getByRole('button', { name: 'Sair da consulta' }));
  const got = [
    screen.getByRole('heading', { level: 1 }).textContent,
    document.querySelector('.mode')?.className,
    [input.placeholder, input.getAttribute('type'), input.getAttribute('autocomplete'), input.getAttribute('spellcheck')],
    [button.className, button.getAttribute('type'), input.form === button.closest('form')],
    onExit.mock.calls.length,
    document.querySelector('output') !== null,
    screen.queryByRole('button', { name: /Conect/ }),
  ];
  expect(ser(got)).toBe(ser(['Quanto você pode migrar?', 'mode mode-lookup', ['0x…', 'text', 'off', 'false'], ['btn btn-neutral', 'submit', true], 1, true, null]));
});

test('Lookup rejects 0x123 with lookup.invalid linked by aria-describedby and does not call onLookup', () => {
  const { onLookup, input, submit } = setup();
  submit('0x123');
  const err = screen.queryByText(INVALID);
  const ids = (input.getAttribute('aria-describedby') ?? '').split(' ');
  expect(ser([err?.className, input.getAttribute('aria-invalid'), ids.length, ids.every((x) => document.getElementById(x)), ids.includes(err?.id ?? '-'), onLookup.mock.calls.length])).toBe(
    ser(['field-error', 'true', 2, true, true, 0]),
  );
});

test('Lookup rejects a wrong mixed-case checksum', () => {
  const { onLookup, submit } = setup();
  submit('0x8ce13C17B9C9caE9193538DC2a64ca7be07E2C00');
  expect(ser([screen.queryByText(INVALID) !== null, onLookup.mock.calls.length])).toBe(ser([true, 0]));
});

test('Lookup calls onLookup with the checksummed address for an all-lowercase input', () => {
  const { onLookup, submit } = setup();
  submit(`  ${MB.toLowerCase()} `);
  expect(ser(onLookup.mock.calls)).toBe(ser([[MB]]));
});

test('Lookup submits on form submit (Enter) and clears a previous error', () => {
  const { onLookup, input, submit } = setup();
  submit('0x123');
  fireEvent.change(input, { target: { value: MB } });
  fireEvent.submit(input.form!);
  expect(ser([onLookup.mock.calls, screen.queryByText(INVALID), input.getAttribute('aria-invalid')])).toBe(ser([[[MB]], null, 'false']));
});
