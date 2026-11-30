import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ser } from '../test/rpc.ts';
import { ConnectOrLookup } from './ConnectOrLookup.tsx';

afterEach(cleanup);

const MB = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00';
const INVALID = 'Endereço inválido. Cole um endereço Ethereum completo, que começa com 0x e tem 42 caracteres.';

const setup = (autoFocus?: boolean, alert?: Parameters<typeof ConnectOrLookup>[0]['alert']) => {
  const onLookup = vi.fn();
  const onConnect = vi.fn();
  render(<ConnectOrLookup onLookup={onLookup} onConnect={onConnect} autoFocus={autoFocus} alert={alert} />);
  const input = screen.queryByRole('textbox', { name: 'Endereço da carteira' }) as HTMLInputElement | null;
  // Null-tolerant so a missing form fails on the test's assertion, not on the event helper.
  const submit = (v: string) => {
    const button = screen.queryByRole('button', { name: 'Consultar endereço' });
    if (input) fireEvent.change(input, { target: { value: v } });
    if (button) fireEvent.click(button);
  };
  return { onLookup, onConnect, input, submit };
};

test('ConnectOrLookup renders the empty state and the labelled lookup form', () => {
  const { input } = setup();
  const button = screen.queryByRole('button', { name: 'Consultar endereço' });
  const got = [
    screen.queryByRole('heading', { level: 1, name: 'Migre seu WBX' }) !== null,
    screen.queryByText('Conecte a carteira que tinha WBX antigo no bloco 26438039 para ver quanto pode migrar. O WBX novo vale 1 para 1.') !== null,
    screen.queryByRole('heading', { level: 2, name: 'Só quer consultar?' }) !== null,
    input?.placeholder,
    input?.getAttribute('type'),
    input?.getAttribute('autocomplete'),
    input?.getAttribute('spellcheck'),
    screen.queryByText('Consulta sem conectar a carteira. Nada é assinado.')?.className,
    button?.className,
    button?.getAttribute('type'),
    input?.form !== null && input?.form === button?.closest('form'),
  ];
  expect(ser(got)).toBe(ser([true, true, true, '0x…', 'text', 'off', 'false', 'hint', 'btn btn-secondary', 'submit', true]));
});

test('ConnectOrLookup rejects 0x123 with lookup.invalid linked by aria-describedby and does not call onLookup', () => {
  const { onLookup, input, submit } = setup();
  submit('0x123');
  const err = screen.queryByText(INVALID);
  const hint = screen.queryByText('Consulta sem conectar a carteira. Nada é assinado.');
  const ids = (input?.getAttribute('aria-describedby') ?? '').split(' ');
  expect(ser([err?.className, input?.getAttribute('aria-invalid'), ids.includes(hint?.id ?? '-'), ids.includes(err?.id ?? '-'), onLookup.mock.calls.length])).toBe(
    ser(['field-error', 'true', true, true, 0]),
  );
});

test('ConnectOrLookup rejects a wrong mixed-case checksum', () => {
  const { onLookup, submit } = setup();
  submit('0x8ce13C17B9C9caE9193538DC2a64ca7be07E2C00');
  expect(ser([screen.queryByText(INVALID) !== null, onLookup.mock.calls.length])).toBe(ser([true, 0]));
});

test('ConnectOrLookup calls onLookup with the checksummed address for an all-lowercase input', () => {
  const { onLookup, submit } = setup();
  submit(`  ${MB.toLowerCase()} `);
  expect(ser(onLookup.mock.calls)).toBe(ser([[MB]]));
});

test('ConnectOrLookup submits on form submit (Enter) and clears a previous error', () => {
  const { onLookup, input, submit } = setup();
  submit('0x123');
  fireEvent.change(input!, { target: { value: MB } });
  fireEvent.submit(input!.form!);
  expect(ser([onLookup.mock.calls, screen.queryByText(INVALID), input?.getAttribute('aria-invalid')])).toBe(ser([[[MB]], null, 'false']));
});

test('ConnectOrLookup focuses its h1 only with autoFocus', () => {
  setup();
  const before = document.activeElement?.tagName;
  cleanup();
  setup(true);
  expect(ser([before, document.activeElement?.tagName, document.activeElement?.textContent])).toBe(ser(['BODY', 'H1', 'Migre seu WBX']));
});

test('ConnectOrLookup does not move focus when autoFocus turns true after mount (no screen change)', () => {
  const onLookup = vi.fn();
  const onConnect = vi.fn();
  const { rerender } = render(<ConnectOrLookup onLookup={onLookup} onConnect={onConnect} autoFocus={false} />);
  rerender(<ConnectOrLookup onLookup={onLookup} onConnect={onConnect} autoFocus />);
  expect(ser([document.activeElement?.tagName])).toBe(ser(['BODY']));
});

test('ConnectOrLookup has a primary Conectar carteira before the divider that calls onConnect', () => {
  const { onConnect } = setup();
  const b = screen.queryByRole('button', { name: 'Conectar carteira' });
  const hr = document.querySelector('hr.divider');
  const beforeDivider = !!b && !!hr && !!(b.compareDocumentPosition(hr) & Node.DOCUMENT_POSITION_FOLLOWING);
  if (b) fireEvent.click(b);
  expect(ser([b?.className, b?.getAttribute('type'), beforeDivider, onConnect.mock.calls.length])).toBe(ser(['btn btn-primary', 'button', true, 1]));
});

test('ConnectOrLookup renders the alert prop directly under the h1', () => {
  setup(false, { k: 'rejected' });
  const h1 = screen.queryByRole('heading', { level: 1 });
  expect(ser([h1?.nextElementSibling?.getAttribute('role'), screen.queryByRole('alert')?.querySelector('.alert-title')?.textContent])).toBe(
    ser(['alert', 'Você cancelou na carteira']),
  );
});

test('ConnectOrLookup sits in a section.card holding the h1, the alert right under it and the level-2 lookup form', () => {
  setup(false, { k: 'rejected' });
  const h1 = screen.queryByRole('heading', { level: 1, name: 'Migre seu WBX' });
  const card = h1?.parentElement;
  const form = screen.queryByRole('heading', { level: 2, name: 'Só quer consultar?' });
  expect(ser([card?.tagName, card?.className, h1?.nextElementSibling?.getAttribute('role'), !!form && !!card?.contains(form)])).toBe(ser(['SECTION', 'card', 'alert', true]));
});

test('ConnectOrLookup links the step-by-step wallet guide in a new tab, before the connect button', () => {
  setup();
  const link = screen.queryByRole('link', { name: /Primeira vez\? Veja o passo a passo/ });
  const connect = screen.queryByRole('button', { name: 'Conectar carteira' });
  expect(
    ser([
      link?.getAttribute('href'),
      link?.getAttribute('target'),
      link?.getAttribute('rel'),
      !!link && !!connect && !!(link.compareDocumentPosition(connect) & Node.DOCUMENT_POSITION_FOLLOWING),
    ]),
  ).toBe(ser(['/guia/', '_blank', 'noopener', true]));
});
