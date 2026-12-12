import { jsPDF } from 'jspdf';
import { formatCurrency } from './helpers';
import { todayString } from './business-date';
import type { QuoteAmounts } from './quote';

interface QuoteDocument {
  amounts: QuoteAmounts;
  reference: string;
  business: string;
  today: string;
  clienteNombre: string;
  clienteEmpresa: string;
  payment: string[];
  notas: string;
}

export function downloadQuote(quote: QuoteDocument) {
  const { amounts, reference, business, today, clienteNombre, clienteEmpresa, payment, notas } = quote;
  const doc = new jsPDF('p', 'mm', 'letter');
  const left = 18;
  const right = doc.internal.pageSize.getWidth() - left;
  const bottom = doc.internal.pageSize.getHeight() - 18;
  let y = 22;
  const font = (size: number, bold = false) =>
    doc
      .setFont('helvetica', bold ? 'bold' : 'normal')
      .setFontSize(size)
      .setTextColor(25);
  const rule = () => doc.setDrawColor(209).line(left, y, right, y);
  function header() {
    font(9, true);
    doc.text('DESCRIPCIÓN', left, y);
    doc.text('CANT.', 106, y, { align: 'right' });
    doc.text('PRECIO', 149, y, { align: 'right' });
    doc.text('IMPORTE', right, y, { align: 'right' });
    y += 3;
    rule();
    y += 6;
  }
  function space(height: number, table = false) {
    if (y + height <= bottom) return;
    doc.addPage();
    y = 22;
    if (table) header();
  }
  function paragraph(text: string, bold = false) {
    font(10, bold);
    for (const line of doc.splitTextToSize(text, right - left) as string[]) {
      space(5);
      doc.text(line, left, y);
      y += 5;
    }
  }

  font(22, true).text('Cotización', left, y);
  font(10).text(today, right, y, { align: 'right' });
  y += 9;
  paragraph(business, true);
  if (clienteNombre || clienteEmpresa) {
    y += 4;
    paragraph('Para ' + [clienteNombre, clienteEmpresa].filter(Boolean).join(' · '));
  }
  y += 4;
  space(24);
  paragraph('Importes en pesos mexicanos (MXN)');
  y += 4;
  header();
  for (const item of amounts.items) {
    font(10);
    const lines = doc.splitTextToSize(item.descripcion, 68) as string[];
    space(Math.min(lines.length * 5 + 5, bottom - 32), true);
    font(10);
    doc.text(String(item.cantidad), 106, y, { align: 'right' });
    doc.text(formatCurrency(item.precioUnitario), 149, y, { align: 'right' });
    doc.text(formatCurrency(item.cantidad * item.precioUnitario), right, y, { align: 'right' });
    for (const line of lines) {
      space(5, true);
      font(10).text(line, left, y);
      y += 5;
    }
    y += 1;
    rule();
    y += 6;
  }
  space(32);
  const amount = (title: string, value: number, bold = false) => {
    font(bold ? 13 : 10, bold);
    doc.text(title, 141, y, { align: 'right' });
    doc.text(formatCurrency(value), right, y, { align: 'right' });
    y += 8;
  };
  amount('Subtotal', amounts.subtotal);
  if (amounts.conIVA) amount('IVA (16%)', amounts.iva);
  amount('Total MXN', amounts.total, true);
  if (reference) font(10).text(reference, right, y, { align: 'right' });
  y += 10;
  if (notas) paragraph(notas);
  if (payment.length) {
    space(8 + payment.length * 5);
    y += 5;
    payment.forEach((line, index) => paragraph(line, index === 0));
  }
  const name = clienteNombre.trim().replace(/\s+/g, '_').toLowerCase() || 'studio24';
  return doc.save(`cotizacion_${name}_${todayString()}.pdf`, { returnPromise: true });
}
