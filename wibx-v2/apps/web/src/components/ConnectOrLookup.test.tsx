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

test('ConnectOrLookup renders the heading, the stage and the labelled lookup form', () => {
  const { input } = setup();
  const button = screen.queryByRole('button', { name: 'Consultar endereço' });
  const got = [
    screen.queryByRole('heading', { level: 1, name: 'Consulte quanto você pode migrar' }) !== null,
    document.querySelector('.stage-tag')?.textContent,
    document.querySelector('.rail [aria-current="step"] .rail-title')?.textContent,
    input?.placeholder,
    input?.getAttribute('type'),
    input?.getAttribute('autocomplete'),
    input?.getAttribute('spellcheck'),
    screen.queryByText('Cole o endereço público da sua carteira para ver quanto pode migrar. Nada é assinado e nada sai da sua carteira.') !== null,
    button?.className,
    button?.getAttribute('type'),
    input?.form !== null && input?.form === button?.closest('form'),
  ];
  expect(ser(got)).toBe(ser([true, 'Etapa 2 · ConsultarNada é assinado', 'Consultar', '0x…', 'text', 'off', 'false', true, 'btn btn-primary', 'submit', true]));
});

test('ConnectOrLookup rejects 0x123 with lookup.invalid linked by aria-describedby and does not call onLookup', () => {
  const { onLookup, input, submit } = setup();
  submit('0x123');
  const err = screen.queryByText(INVALID);
  const hint = screen.queryByText('Cole o endereço público da sua carteira para ver quanto pode migrar. Nada é assinado e nada sai da sua carteira.');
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
  expect(ser([before, document.activeElement?.tagName, document.activeElement?.textContent])).toBe(ser(['BODY', 'H1', 'Consulte quanto você pode migrar']));
});

test('ConnectOrLookup does not move focus when autoFocus turns true after mount (no screen change)', () => {
  const onLookup = vi.fn();
  const onConnect = vi.fn();
  const { rerender } = render(<ConnectOrLookup onLookup={onLookup} onConnect={onConnect} autoFocus={false} />);
  rerender(<ConnectOrLookup onLookup={onLookup} onConnect={onConnect} autoFocus />);
  expect(ser([document.activeElement?.tagName])).toBe(ser(['BODY']));
});

test('ConnectOrLookup puts the next step, a secondary Conectar carteira that calls onConnect, after the lookup', () => {
  const { onConnect } = setup();
  const b = screen.queryByRole('button', { name: 'Conectar carteira' });
  const submit = screen.queryByRole('button', { name: 'Consultar endereço' });
  const next = screen.queryByRole('heading', { level: 2, name: 'Próximo: conectar a carteira' });
  const after = (a: Element | null, x: Element | null) => !!a && !!x && !!(a.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING);
  if (b) fireEvent.click(b);
  expect(ser([b?.className, b?.getAttribute('type'), after(submit, next), after(next, b), onConnect.mock.calls.length])).toBe(ser(['btn btn-secondary', 'button', true, true, 1]));
});

test('ConnectOrLookup with a wallet already connected offers Voltar ao painel instead of a connect', () => {
  const onPanel = vi.fn();
  render(<ConnectOrLookup onLookup={vi.fn()} onConnect={vi.fn()} onPanel={onPanel} />);
  fireEvent.click(screen.getByRole('button', { name: 'Voltar ao painel' }));
  expect(ser([onPanel.mock.calls.length, screen.queryByRole('button', { name: 'Conectar carteira' })])).toBe(ser([1, null]));
});

test('ConnectOrLookup ends with the phone tip naming the official address', () => {
  setup();
  const tip = screen.queryByText('Para abrir pelo celular, digite o endereço migracao.wibx.io no navegador da sua carteira. Não clique em links recebidos.');
  const connect = screen.queryByRole('button', { name: 'Conectar carteira' });
  expect(!!tip && !!connect && !!(connect.compareDocumentPosition(tip) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
});

test('ConnectOrLookup renders the alert prop directly under the h1', () => {
  setup(false, { k: 'rejected' });
  const h1 = screen.queryByRole('heading', { level: 1 });
  expect(ser([h1?.nextElementSibling?.getAttribute('role'), screen.queryByRole('alert')?.querySelector('.alert-title')?.textContent])).toBe(
    ser(['alert', 'Você cancelou na carteira']),
  );
});

test('ConnectOrLookup opens the rehearsal from its link, before the connect button; no link without one', () => {
  const name = /Primeira vez\? Veja o passo a passo/;
  setup();
  const none = screen.queryByRole('button', { name });
  cleanup();
  const onRehearse = vi.fn();
  render(<ConnectOrLookup onLookup={() => {}} onConnect={() => {}} onRehearse={onRehearse} />);
  const link = screen.getByRole('button', { name });
  fireEvent.click(link);
  const before = !!(link.compareDocumentPosition(screen.getByRole('button', { name: 'Conectar carteira' })) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(ser([none, onRehearse.mock.calls.length, before])).toBe(ser([null, 1, true]));
});
