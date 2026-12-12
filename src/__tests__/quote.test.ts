import { expect, it } from 'vitest';
import { prepareQuote } from '@/lib/quote';

const line = { descripcion: ' Gorras ', cantidad: 10, precioUnitario: 100 };
const empty = { descripcion: '', cantidad: 1, precioUnitario: 0 };

it('keeps one peso total and shows the exchange rate only as a reference', () => {
  const quote = prepareQuote([empty, line], true, 17.5);
  expect(quote).toEqual({
    kind: 'ready',
    amounts: { items: [{ ...line, descripcion: 'Gorras' }], conIVA: true, subtotal: 1000, iva: 160, total: 1160 },
    reference: 'Referencia USD $66.29 · 17.5 MXN/USD',
  });
  expect(prepareQuote([line], false, null)).toMatchObject({
    kind: 'ready',
    amounts: { total: 1000, iva: 0 },
    reference: '',
  });
  expect(prepareQuote([empty], true, null).kind).toBe('empty');
});

it('never silently omits a partially priced line or shares an invalid rate', () => {
  for (const invalid of [
    { descripcion: '  ' },
    { cantidad: 0 },
    { cantidad: 1.5 },
    { cantidad: 1_000_001 },
    { precioUnitario: -1 },
    { precioUnitario: 1.005 },
    { precioUnitario: Infinity },
    { precioUnitario: NaN },
  ])
    expect(prepareQuote([line, { ...line, ...invalid }], false, null).kind).toBe('invalid');
  for (const rate of [0, -1, Infinity, NaN]) expect(prepareQuote([line], true, rate).kind).toBe('invalid');
  expect(prepareQuote(Array(501).fill(line), false, null).kind).toBe('invalid');
  expect(prepareQuote([{ ...line, precioUnitario: 999999999999.99 }], false, null).kind).toBe('invalid');
});

it('agrees with integer arithmetic across 100 different multi-line quotes', () => {
  for (let n = 1; n <= 100; n++) {
    const items = [1, 2, 3].map((i) => ({ ...line, cantidad: n + i, precioUnitario: (n * 37 + i) / 100 }));
    const net = [1, 2, 3].reduce((sum, i) => sum + (n + i) * (n * 37 + i), 0);
    const tax = Math.floor((net * 16 + 50) / 100);
    expect(prepareQuote(items, true, null)).toMatchObject({
      kind: 'ready',
      amounts: { subtotal: net / 100, iva: tax / 100, total: (net + tax) / 100 },
    });
  }
});
