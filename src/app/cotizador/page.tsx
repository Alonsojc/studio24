'use client';

import { useState, useRef } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Download, MessageCircle, ShoppingBag, Trash2 } from 'lucide-react';
import { formatCurrency } from '@/lib/helpers';
import { prepareQuote } from '@/lib/quote';
import { whatsappUrl } from '@/lib/whatsapp';
import { BUSINESS_TIME_ZONE } from '@/lib/business-date';
import { v4 as uuid } from 'uuid';
import { getClientes, getConfig, getCotizaciones, getProductos, KEYS } from '@/lib/store';
import { cloudGetClientes, cloudGetConfig, cloudGetCotizaciones, cloudGetProductos } from '@/lib/store-cloud';
import { addCotizacion, updateCotizacion, getNextFolioAsync } from '@/lib/store-sync';
import type { Cotizacion, Producto } from '@/lib/types';
import { useCloudStore, useCloudStoreOne } from '@/lib/useCloudStore';
import CustomerSelect from '@/components/CustomerSelect';
import PageHeader from '@/components/PageHeader';
import Modal from '@/components/Modal';
import { btnPrimary, inputClass, labelClass } from '@/lib/styles';
import { convertQuote, orderPath } from '@/lib/sales-cloud';

type LineItem = Cotizacion['items'][number] & { id: string };
type Action = 'save' | 'pdf' | 'copy';
type Draft = { kind: 'new' } | { kind: 'editing'; original: Cotizacion } | { kind: 'saved'; contents: string };

export default function CotizadorPage() {
  const nextIdRef = useRef(2);
  const { data: productos } = useCloudStore(getProductos, cloudGetProductos, KEYS.productos);
  const { data: clientes } = useCloudStore(getClientes, cloudGetClientes, KEYS.clientes);
  const { data: config } = useCloudStoreOne(getConfig, cloudGetConfig, KEYS.config);
  const { data: cotizacionesRaw, reload: reloadCotizaciones } = useCloudStore(
    getCotizaciones,
    cloudGetCotizaciones,
    KEYS.cotizaciones,
  );
  const allProductos = productos.filter((p) => p.activo);
  const cotizaciones = [...cotizacionesRaw].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const [clienteId, setClienteId] = useState('');
  const [clienteNombre, setClienteNombre] = useState('');
  const [clienteEmpresa, setClienteEmpresa] = useState('');
  const [items, setItems] = useState<LineItem[]>([{ id: '1', descripcion: '', cantidad: 1, precioUnitario: 0 }]);
  const [selBordado, setSelBordado] = useState<Producto | null>(null);
  const [selPrenda, setSelPrenda] = useState<Producto | null>(null);
  const [conIVA, setConIVA] = useState(false);
  const [rate, setRate] = useState<number | null>(null);
  const [notas, setNotas] = useState('');
  const [busy, setBusy] = useState<Action | null>(null);
  const [notice, setNotice] = useState<{ type: 'status' | 'alert'; text: string } | null>(null);
  const [createdPedidoMsg, setCreatedPedidoMsg] = useState('');
  const [convertedOrders, setConvertedOrders] = useState<Record<string, string>>({});
  const [quoteToConvert, setQuoteToConvert] = useState<Cotizacion | null>(null);
  const [conversionClient, setConversionClient] = useState('');
  const [conversionError, setConversionError] = useState('');
  const [converting, setConverting] = useState(false);
  const conversionInFlight = useRef(false);
  const [draft, setDraft] = useState<Draft>({ kind: 'new' });
  const [showHistorial, setShowHistorial] = useState(false);
  const editing = draft.kind === 'editing' ? draft.original : null;
  const existing = editing && cotizaciones.find((c) => c.id === editing.id);
  const editingConverted = Boolean(editing && (convertedOrders[editing.id] || existing?.pedidoId || editing.pedidoId));

  const presetsBordado = allProductos.filter((p) => p.categoria === 'bordado');
  const presetsPrenda = allProductos.filter((p) => p.categoria === 'prenda');
  const presetsServicios = allProductos.filter((p) => p.categoria === 'servicio' || p.categoria === 'otro');

  const addItem = (descripcion = '', precioUnitario = 0) => {
    setNotice(null);
    const item = { id: String(nextIdRef.current++), descripcion, cantidad: 1, precioUnitario };
    const last = items.at(-1);
    const replaceBlank = descripcion && last && !last.descripcion && !last.precioUnitario && last.cantidad === 1;
    setItems([...(replaceBlank ? items.slice(0, -1) : items), item]);
  };

  const combination = [selPrenda?.nombre, selBordado?.nombre].filter(Boolean).join(' + ');
  const combinedPrice = Math.round(((selPrenda?.precio || 0) + (selBordado?.precio || 0)) * 100) / 100;

  const removeItem = (id: string) => {
    if (items.length <= 1) return;
    setNotice(null);
    setItems(items.filter((i) => i.id !== id));
  };

  const updateItem = <K extends keyof Cotizacion['items'][number]>(id: string, field: K, value: LineItem[K]) => {
    setItems(items.map((i) => (i.id === id ? { ...i, [field]: value } : i)));
  };

  const quote = prepareQuote(items, conIVA, rate);
  const data =
    quote.kind === 'ready'
      ? { ...quote.amounts, clienteId: clienteId || null, clienteNombre, clienteEmpresa, notas }
      : null;
  const unchanged = draft.kind === 'saved' && draft.contents === JSON.stringify(data);
  const disabled = !data || busy !== null;
  const business = config.nombreNegocio || 'Studio 24';
  const bank = [
    config.titular,
    config.banco,
    config.numeroCuenta && `Cuenta: ${config.numeroCuenta}`,
    config.clabe && `CLABE: ${config.clabe}`,
  ].filter(Boolean);
  const payment = bank.length ? ['Datos para transferencia', ...bank] : [];
  const today = new Date().toLocaleDateString('es-MX', {
    timeZone: BUSINESS_TIME_ZONE,
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });

  const run = async (action: Action) => {
    if (quote.kind !== 'ready' || !data || busy) return;
    const { amounts, reference } = quote;
    setBusy(action);
    setNotice(null);
    try {
      switch (action) {
        case 'save': {
          if (unchanged) return;
          if (editing && !editingConverted && (!existing || editing.updatedAt !== existing.updatedAt)) {
            setNotice({ type: 'alert', text: 'La cotización cambió. Revisa el historial o guarda una copia.' });
            return;
          }
          const saved =
            existing && !editingConverted
              ? updateCotizacion({ ...existing, ...data })
              : addCotizacion({
                  ...data,
                  id: uuid(),
                  folio: await getNextFolioAsync('COT'),
                  createdAt: new Date().toISOString(),
                });
          setDraft({ kind: 'saved', contents: JSON.stringify(data) });
          reloadCotizaciones();
          setNotice({ type: 'status', text: `${saved.folio} guardada en este dispositivo.` });
          break;
        }
        case 'pdf': {
          const { downloadQuote } = await import('@/lib/quote-pdf');
          await downloadQuote({ amounts, reference, business, today, clienteNombre, clienteEmpresa, payment, notas });
          break;
        }
        case 'copy': {
          const { items, subtotal, iva, total } = amounts;
          const text = [
            `*${business} · Cotización en MXN*`,
            today,
            clienteNombre,
            clienteEmpresa,
            ...items.map(
              (i) =>
                `${i.descripcion} · ${i.cantidad} × ${formatCurrency(i.precioUnitario)} = ${formatCurrency(i.cantidad * i.precioUnitario)}`,
            ),
            `Subtotal: ${formatCurrency(subtotal)}`,
            conIVA && `IVA (16%): ${formatCurrency(iva)}`,
            `*Total: ${formatCurrency(total)} MXN*`,
            reference,
            ...payment,
            notas,
          ]
            .filter(Boolean)
            .join('\n');
          await navigator.clipboard.writeText(text);
          setNotice({ type: 'status', text: 'Cotización copiada.' });
          break;
        }
        default:
          action satisfies never;
      }
    } catch {
      const errors = {
        save: 'No se pudo guardar. Revisa el historial antes de reintentar.',
        pdf: 'No se pudo descargar el PDF.',
        copy: 'No se pudo copiar el texto. Revisa el permiso del portapapeles.',
      };
      setNotice({ type: 'alert', text: errors[action] });
    } finally {
      setBusy(null);
    }
  };

  const loadCotizacion = (c: Cotizacion) => {
    setNotice(null);
    setRate(null);
    setDraft({ kind: 'editing', original: c });
    setClienteId(c.clienteId || '');
    setClienteNombre(c.clienteNombre);
    setClienteEmpresa(c.clienteEmpresa);
    setItems(c.items.map((i) => ({ id: String(nextIdRef.current++), ...i })));
    setConIVA(c.conIVA);
    setNotas(c.notas);
    setShowHistorial(false);
  };

  const openConversion = (quote: Cotizacion) => {
    setConversionClient(quote.clienteId || '');
    setConversionError('');
    setQuoteToConvert(quote);
  };
  const crearPedidoDesdeCotizacion = async () => {
    if (!quoteToConvert || !conversionClient || conversionInFlight.current) return;
    conversionInFlight.current = true;
    setConverting(true);
    setConversionError('');
    try {
      const current = cotizaciones.find((quote) => quote.id === quoteToConvert.id);
      if (!current) throw new Error('La cotización no está disponible.');
      if (current.updatedAt !== quoteToConvert.updatedAt) {
        setQuoteToConvert(current);
        setConversionClient(current.clienteId || '');
        throw new Error('La cotización cambió. Revisa los datos antes de continuar.');
      }
      const result = await convertQuote(current, conversionClient);
      setConvertedOrders((prev) => ({ ...prev, [current.id]: result.order.id }));
      setCreatedPedidoMsg(
        result.created ? `Pedido creado desde ${current.folio}.` : `${current.folio} ya tiene un pedido.`,
      );
      setQuoteToConvert(null);
    } catch (error) {
      setConversionError(error instanceof Error ? error.message : 'No se pudo confirmar el pedido.');
    } finally {
      reloadCotizaciones();
      conversionInFlight.current = false;
      setConverting(false);
    }
  };

  const enviarWhatsApp = () => {
    if (quote.kind !== 'ready') return;
    const nombre = clienteNombre.trim().split(/\s+/)[0];
    const msg = [
      `Hola${nombre ? ' ' + nombre : ''}. Te comparto la cotización de ${business}.`,
      `*Total: ${formatCurrency(quote.amounts.total)} MXN*`,
      quote.reference,
      ...payment,
      'Avísame si tienes alguna duda.',
    ]
      .filter(Boolean)
      .join('\n');
    window.open(whatsappUrl('', msg), '_blank', 'noopener,noreferrer');
  };

  return (
    <div>
      <PageHeader
        title="Cotizador"
        action={
          (editing || unchanged) && (
            <button
              disabled={Boolean(busy)}
              className="text-sm font-semibold text-[#a82207]"
              onClick={() => {
                setDraft({ kind: 'new' });
                setNotice(null);
              }}
            >
              Preparar una copia
            </button>
          )
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-8">
        {/* Form */}
        <fieldset disabled={Boolean(busy)} onChange={() => setNotice(null)} className="min-w-0 lg:col-span-3 space-y-5">
          {/* Cliente - selector from registered clients */}
          <div className="bg-white rounded-2xl border border-neutral-100 p-4 sm:p-6">
            <div className="mb-4">
              <CustomerSelect
                label="Seleccionar cliente"
                clientes={clientes}
                value={clienteId}
                placeholder="Escribir manualmente"
                initialName={clienteId ? '' : clienteNombre}
                onSelect={(c) => {
                  setClienteId(c?.id || '');
                  setClienteNombre(c?.nombre || '');
                  setClienteEmpresa(c?.direccion || '');
                }}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="quote-nombre" className={labelClass + ' text-neutral-600'}>
                  Nombre
                </label>
                <input
                  type="text"
                  id="quote-nombre"
                  value={clienteNombre}
                  onChange={(e) => {
                    setClienteNombre(e.target.value);
                    setClienteId('');
                  }}
                  placeholder="Nombre del contacto"
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="quote-empresa" className={labelClass + ' text-neutral-600'}>
                  Empresa / Dirección
                </label>
                <input
                  type="text"
                  id="quote-empresa"
                  value={clienteEmpresa}
                  onChange={(e) => setClienteEmpresa(e.target.value)}
                  placeholder="Nombre de la empresa"
                  className={inputClass}
                />
              </div>
            </div>
          </div>

          {allProductos.length > 0 && (
            <div className="space-y-4 bg-white rounded-2xl border border-neutral-100 p-4 sm:p-6">
              {(
                [
                  ['Bordado', presetsBordado, selBordado, setSelBordado, 'Sin bordado'],
                  ['Prenda', presetsPrenda, selPrenda, setSelPrenda, 'Cliente trae prenda'],
                ] as const
              ).map(
                ([label, options, selected, select, none]) =>
                  options.length > 0 && (
                    <div key={label}>
                      <h3 className={labelClass + ' text-neutral-600'}>{label}</h3>
                      <div className="flex flex-wrap gap-2">
                        {[...options, null].map((product) => (
                          <button
                            key={product?.id || 'none'}
                            type="button"
                            aria-pressed={selected?.id === product?.id}
                            onClick={() => select(selected?.id === product?.id ? null : product)}
                            className="min-h-10 max-w-full break-words rounded-xl border border-neutral-200 px-3 py-2 text-left text-xs font-semibold aria-pressed:border-[#c72a09] aria-pressed:bg-[#c72a09]/10"
                          >
                            {product ? `${product.nombre} · ${formatCurrency(product.precio)}` : none}
                          </button>
                        ))}
                      </div>
                    </div>
                  ),
              )}
              {combination && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm break-words">
                    {combination} · <strong>{formatCurrency(combinedPrice)}</strong>
                  </span>
                  <button
                    className={btnPrimary}
                    onClick={() => {
                      addItem(combination, combinedPrice);
                      setSelPrenda(null);
                      setSelBordado(null);
                    }}
                  >
                    Agregar
                  </button>
                </div>
              )}
              {presetsServicios.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {presetsServicios.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => addItem(p.nombre, p.precio)}
                      className="min-h-10 max-w-full break-words rounded-xl border border-neutral-200 px-3 py-2 text-xs font-semibold"
                    >
                      + {p.nombre} · {formatCurrency(p.precio)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="bg-white rounded-2xl border border-neutral-100 p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-bold">Conceptos · MXN</h3>
              <button
                onClick={() => addItem()}
                className="bg-[#0a0a0a] text-white px-3 min-h-10 rounded-xl text-xs font-bold"
              >
                + Línea manual
              </button>
            </div>
            {items.map((item, idx) => (
              <div key={item.id} className="grid grid-cols-2 gap-3 border-t border-neutral-100 py-3">
                <label className="col-span-2">
                  <span className="block text-xs font-medium text-neutral-600 mb-1">Descripción</span>
                  <input
                    value={item.descripcion}
                    onChange={(e) => updateItem(item.id, 'descripcion', e.target.value)}
                    placeholder="Ej: Gorras Premium"
                    className={inputClass}
                  />
                </label>
                <label>
                  <span className="block text-xs font-medium text-neutral-600 mb-1">Cantidad</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min="1"
                    step="1"
                    value={item.cantidad || ''}
                    onChange={(e) => updateItem(item.id, 'cantidad', Number(e.target.value))}
                    className={inputClass}
                  />
                </label>
                <label>
                  <span className="block text-xs font-medium text-neutral-600 mb-1">Precio unitario</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0.01"
                    step="0.01"
                    value={item.precioUnitario || ''}
                    onChange={(e) => updateItem(item.id, 'precioUnitario', Number(e.target.value))}
                    className={inputClass}
                  />
                </label>
                <div className="col-span-2 flex flex-wrap items-center justify-between gap-2">
                  {items.length > 1 && (
                    <button
                      onClick={() => removeItem(item.id)}
                      aria-label={`Quitar concepto ${idx + 1}`}
                      className="grid size-10 place-items-center rounded-lg text-neutral-500 hover:text-red-600"
                    >
                      <Trash2 size={17} aria-hidden />
                    </button>
                  )}
                  <span className="ml-auto text-sm font-bold tabular-nums">
                    {formatCurrency(item.cantidad * item.precioUnitario)}
                  </span>
                </div>
              </div>
            ))}
          </div>
          <div className="bg-white rounded-2xl border border-neutral-100 space-y-4 p-4 sm:p-6">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="flex items-center gap-2.5 text-sm font-semibold">
                <input
                  type="checkbox"
                  checked={conIVA}
                  onChange={(e) => setConIVA(e.target.checked)}
                  className="size-4 accent-[#c72a09]"
                />
                Incluir IVA (16%)
              </label>
              {quote.kind === 'ready' && (
                <a
                  href="#resumen"
                  className="inline-flex min-h-10 items-center font-bold text-sm text-[#a82207] tabular-nums lg:hidden"
                >
                  Total MXN {formatCurrency(quote.amounts.total)}
                </a>
              )}
            </div>
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-sm">Referencia en dólares</span>
              <div className="flex rounded-xl border border-neutral-200 overflow-hidden">
                {(['MXN', 'USD'] as const).map((code) => (
                  <button
                    key={code}
                    aria-pressed={code === 'MXN' ? rate === null : rate !== null}
                    className="px-3 min-h-10 text-xs font-bold aria-pressed:bg-[#0a0a0a] aria-pressed:text-white"
                    onClick={() => setRate(code === 'USD' ? (rate ?? 0) : null)}
                  >
                    {code}
                  </button>
                ))}
              </div>
              {rate !== null && (
                <label className="w-full text-sm">
                  Tipo de cambio (MXN por USD)
                  <input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min="0"
                    value={rate || ''}
                    onChange={(e) => setRate(Number(e.target.value))}
                    className={inputClass + ' mt-1'}
                  />
                </label>
              )}
            </div>
            <label className="block">
              <span className={labelClass + ' text-neutral-600'}>Notas</span>
              <textarea
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                rows={2}
                placeholder="Condiciones, tiempo de entrega..."
                className={inputClass}
              />
            </label>
          </div>
        </fieldset>

        <div className="min-w-0 lg:col-span-2">
          <div className="lg:sticky lg:top-8 space-y-3">
            <section
              id="resumen"
              aria-label="Resumen de la cotización"
              className="bg-white rounded-2xl border border-neutral-100 p-4 sm:p-6 break-words"
            >
              <h2 className="text-xl font-black tracking-tight uppercase">Cotización</h2>
              <p className="mt-1 mb-3 text-xs text-neutral-500">{today}</p>
              {clienteNombre && <p className="font-semibold text-sm">{clienteNombre}</p>}
              {clienteEmpresa && <p className="text-sm text-neutral-600">{clienteEmpresa}</p>}
              {quote.kind === 'ready' ? (
                <>
                  <div className="my-4 space-y-2 border-y border-neutral-200 py-4">
                    {quote.amounts.items.map((item, i) => (
                      <div key={i} className="flex justify-between gap-3 text-sm">
                        <span className="min-w-0">
                          {item.descripcion} × {item.cantidad}
                        </span>
                        <span className="font-semibold tabular-nums">
                          {formatCurrency(item.cantidad * item.precioUnitario)}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-2 text-sm tabular-nums">
                    <p className="flex justify-between gap-2">
                      Subtotal <span>{formatCurrency(quote.amounts.subtotal)}</span>
                    </p>
                    {conIVA && (
                      <p className="flex justify-between gap-2">
                        IVA (16%) <span>{formatCurrency(quote.amounts.iva)}</span>
                      </p>
                    )}
                    <p className="flex flex-wrap items-baseline justify-between gap-2 border-t border-neutral-200 pt-3 font-bold">
                      Total MXN{' '}
                      <span className="text-xl font-black text-[#c72a09]">{formatCurrency(quote.amounts.total)}</span>
                    </p>
                    {quote.reference && <p className="text-right text-xs text-neutral-600">{quote.reference}</p>}
                  </div>
                </>
              ) : (
                <p role="status" className="mt-3 text-sm text-neutral-600">
                  {quote.kind === 'invalid' ? quote.message : 'Agrega un concepto y su precio.'}
                </p>
              )}
            </section>

            <button
              disabled={disabled || unchanged}
              onClick={() => run('save')}
              className={btnPrimary + ' w-full min-h-11 disabled:opacity-50'}
            >
              {busy === 'save'
                ? 'Guardando…'
                : unchanged
                  ? 'Guardada'
                  : editingConverted
                    ? 'Guardar como nueva cotización'
                    : editing
                      ? `Actualizar ${editing.folio}`
                      : 'Guardar Cotización'}
            </button>
            {notice && (
              <p role={notice.type} className="text-sm">
                {notice.text}
              </p>
            )}
            {createdPedidoMsg && (
              <p role="status" className="rounded-xl bg-green-50 px-3.5 py-2.5 text-xs font-semibold text-green-600">
                {createdPedidoMsg}
              </p>
            )}

            <button
              onClick={() => setShowHistorial(!showHistorial)}
              className={`w-full py-3 rounded-xl text-xs font-bold tracking-[0.05em] uppercase transition-colors border ${showHistorial ? 'bg-[#0a0a0a] text-white border-[#0a0a0a]' : 'bg-white text-neutral-500 border-neutral-200 hover:border-neutral-400'}`}
            >
              Historial ({cotizaciones.length})
            </button>

            {showHistorial && cotizaciones.length > 0 && (
              <div className="bg-white rounded-xl border border-neutral-100 max-h-60 overflow-y-auto">
                {cotizaciones.map((c) => {
                  const pedidoId = c.pedidoId || convertedOrders[c.id];
                  return (
                    <div key={c.id} className="border-b border-neutral-50 last:border-0 px-4 py-3">
                      <button
                        disabled={Boolean(busy)}
                        onClick={() => loadCotizacion(c)}
                        className="w-full text-left hover:opacity-80"
                      >
                        <div className="flex justify-between items-center">
                          <span className="text-[10px] font-bold text-[#c72a09]">{c.folio}</span>
                          <span className="text-xs font-bold">{formatCurrency(c.total)}</span>
                        </div>
                        <p className="text-xs text-neutral-600 mt-0.5">{c.clienteNombre || 'Sin cliente'}</p>
                        <p className="text-[10px] text-neutral-300">
                          {new Date(c.createdAt).toLocaleDateString('es-MX', { timeZone: BUSINESS_TIME_ZONE })}
                        </p>
                      </button>
                      <div className="mt-1 flex justify-end">
                        {pedidoId ? (
                          <Link
                            href={orderPath(pedidoId)}
                            className="inline-flex min-h-10 items-center gap-1 text-xs font-semibold text-[#c72a09]"
                          >
                            Ver pedido <ArrowUpRight size={14} aria-hidden />
                          </Link>
                        ) : (
                          <button
                            disabled={Boolean(busy)}
                            onClick={() => openConversion(c)}
                            className="inline-flex min-h-10 items-center gap-1 text-xs font-semibold text-[#c72a09]"
                          >
                            <ShoppingBag size={14} aria-hidden /> Crear pedido
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                disabled={disabled}
                onClick={() => run('pdf')}
                className="flex flex-auto min-h-11 px-3 bg-[#0a0a0a] text-white rounded-xl text-xs font-semibold items-center justify-center gap-2 disabled:opacity-50"
              >
                <Download size={16} aria-hidden />
                {busy === 'pdf' ? 'Preparando…' : 'Descargar PDF'}
              </button>
              <button
                disabled={disabled}
                onClick={enviarWhatsApp}
                className="flex flex-auto min-h-11 px-3 border border-green-700 rounded-xl text-xs text-green-800 font-semibold items-center justify-center gap-2 disabled:opacity-50"
              >
                <MessageCircle size={16} aria-hidden />
                WhatsApp
              </button>
              <button
                disabled={disabled}
                onClick={() => run('copy')}
                className="flex-auto min-h-11 px-3 text-xs font-semibold rounded-xl border border-neutral-200 disabled:opacity-50"
              >
                {busy === 'copy' ? 'Copiando…' : 'Copiar texto'}
              </button>
            </div>
          </div>
        </div>
      </div>
      {quoteToConvert && (
        <Modal
          open
          onClose={() => !conversionInFlight.current && setQuoteToConvert(null)}
          title={`Crear pedido · ${quoteToConvert.folio}`}
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 border-b border-neutral-100 pb-4">
              <div>
                <p className={labelClass + ' text-neutral-600'}>Piezas</p>
                <p className="font-semibold">{quoteToConvert.items.reduce((sum, item) => sum + item.cantidad, 0)}</p>
              </div>
              <div>
                <p className={labelClass + ' text-neutral-600'}>Total del pedido</p>
                <p className="font-semibold">{formatCurrency(quoteToConvert.total)}</p>
              </div>
            </div>
            {quoteToConvert.clienteId ? (
              <div>
                <span className={labelClass + ' text-neutral-600'}>Clienta de la cotización</span>
                <span className="block break-words text-sm font-medium">
                  {clientes.find((client) => client.id === quoteToConvert.clienteId)?.nombre ||
                    quoteToConvert.clienteNombre}
                </span>
              </div>
            ) : (
              <CustomerSelect
                label="Clienta de la cotización"
                clientes={clientes}
                value={conversionClient}
                placeholder={quoteToConvert.clienteNombre || 'Confirmar clienta'}
                initialName={quoteToConvert.clienteNombre}
                onSelect={(c) => setConversionClient(c?.id || '')}
                disabled={converting}
              />
            )}
            {conversionError && (
              <p role="alert" className="text-sm text-red-600">
                {conversionError}
              </p>
            )}
            <div className="flex flex-wrap justify-end">
              <button
                onClick={crearPedidoDesdeCotizacion}
                disabled={!conversionClient || converting}
                className={`${btnPrimary} disabled:opacity-50`}
              >
                {converting ? 'Confirmando…' : 'Crear pedido'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
