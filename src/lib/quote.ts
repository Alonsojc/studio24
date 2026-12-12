import type { Cotizacion } from './types';
import { calcIVA, formatCurrency } from './helpers';

export type QuoteAmounts = Pick<Cotizacion, 'items' | 'subtotal' | 'iva' | 'conIVA' | 'total'>;
type Quote =
  | { kind: 'empty' }
  | { kind: 'invalid'; message: string }
  | { kind: 'ready'; amounts: QuoteAmounts; reference: string };

// Stored quotes and converted orders use pesos. Convert only the final total for display.
export function prepareQuote(lines: Cotizacion['items'], conIVA: boolean, rate: number | null): Quote {
  const items: Cotizacion['items'] = [];
  let cents = 0;
  for (const [index, line] of lines.entries()) {
    const descripcion = line.descripcion.trim();
    const { cantidad, precioUnitario } = line;
    if (!descripcion && precioUnitario === 0 && cantidad === 1) continue;
    const price = Math.round(precioUnitario * 100);
    if (
      !descripcion ||
      !Number.isInteger(cantidad) ||
      cantidad < 1 ||
      cantidad > 1_000_000 ||
      !Number.isSafeInteger(price) ||
      price < 1 ||
      price / 100 !== precioUnitario
    ) {
      return {
        kind: 'invalid',
        message: `Revisa el concepto ${index + 1}. Escribe una descripción, una cantidad entera y un precio positivo con hasta dos decimales.`,
      };
    }
    items.push({ descripcion, cantidad, precioUnitario });
    cents += cantidad * price;
  }
  if (!items.length) return { kind: 'empty' };
  const subtotal = cents / 100;
  const iva = conIVA ? calcIVA(subtotal) : 0;
  const total = (cents + Math.round(iva * 100)) / 100;
  // Match convert_quote_to_order so a saved quote can become an order.
  if (items.length > 500 || total > 999_999_999_999.99)
    return { kind: 'invalid', message: 'La cotización supera el límite de conceptos o importe por pedido.' };
  if (rate !== null && (!Number.isFinite(rate) || rate <= 0 || !Number.isFinite(total / rate)))
    return { kind: 'invalid', message: 'Escribe un tipo de cambio mayor a cero.' };
  const reference = rate === null ? '' : `Referencia USD ${formatCurrency(total / rate)} · ${rate} MXN/USD`;
  return { kind: 'ready', amounts: { items, conIVA, subtotal, iva, total }, reference };
}
