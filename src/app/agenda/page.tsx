'use client';

import { useState } from 'react';
import Link from 'next/link';
import { getPedidos, getClientes, KEYS } from '@/lib/store';
import { cloudGetPedidos, cloudGetClientes } from '@/lib/store-cloud';
import { useCloudStore } from '@/lib/useCloudStore';
import { Pedido, Cliente } from '@/lib/types';
import { formatCurrency, estadoPedidoLabel, estadoPedidoColor } from '@/lib/helpers';
import PageHeader from '@/components/PageHeader';
import { orderPath } from '@/lib/sales-cloud';
import { isPedidoOverdue } from '@/lib/production-capacity';
import { addCalendarDays, todayString } from '@/lib/business-date';

const MONTH_NAMES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];
const DAY_NAMES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

export default function AgendaPage() {
  const { data: pedidos } = useCloudStore<Pedido>(getPedidos, cloudGetPedidos, KEYS.pedidos);
  const { data: clientes } = useCloudStore<Cliente>(getClientes, cloudGetClientes, KEYS.clientes);

  const today = todayString();
  const [todayYear, todayMonth, todayDay] = today.split('-').map(Number);
  const [selected, setSelected] = useState(() => new Date(todayYear, todayMonth - 1, todayDay));
  const year = selected.getFullYear();
  const month = selected.getMonth();
  const selectedDay = selected.getDate();

  const clienteName = (id: string) => clientes.find((c) => c.id === id)?.nombre || '';

  // Calendar math
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const daysInMonth = lastDay.getDate();
  // Monday = 0, Sunday = 6
  let startDow = firstDay.getDay() - 1;
  if (startDow < 0) startDow = 6;

  const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}-`;
  const isToday = (d: number) => d === todayDay && month + 1 === todayMonth && year === todayYear;
  const overdue = (p: Pedido) => isPedidoOverdue(p, today);

  // Pedidos by day (entrega)
  const pedidosByDay = new Map<number, Pedido[]>();
  const activePedidos = pedidos.filter((p) => p.estado !== 'cancelado');
  for (const p of activePedidos) {
    if (p.fechaEntrega?.startsWith(monthPrefix)) {
      const day = Number(p.fechaEntrega.slice(8, 10));
      if (!pedidosByDay.has(day)) pedidosByDay.set(day, []);
      pedidosByDay.get(day)!.push(p);
    }
  }

  const moveMonth = (step: number) => setSelected(new Date(year, month + step, 1));

  // Build calendar grid
  const cells: (number | null)[] = [];
  for (let i = 0; i < startDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);

  const selectedPedidos = pedidosByDay.get(selectedDay) || [];
  const selectedDate = monthPrefix + String(selectedDay).padStart(2, '0');
  const selectedStarts = activePedidos.filter((p) => p.fechaPedido === selectedDate && p.fechaEntrega !== selectedDate);

  const exportarICS = () => {
    const events = activePedidos
      .filter((p) => p.fechaEntrega)
      .map((p) => {
        const d = p.fechaEntrega.replace(/-/g, '');
        const name = clienteName(p.clienteId);
        return [
          'BEGIN:VEVENT',
          `DTSTART;VALUE=DATE:${d}`,
          `DTEND;VALUE=DATE:${addCalendarDays(p.fechaEntrega, 1).replace(/-/g, '')}`,
          `SUMMARY:${p.urgente ? '🔴 ' : ''}${p.descripcion}`,
          `DESCRIPTION:${name ? `Cliente: ${name}\\n` : ''}Piezas: ${p.piezas}\\nTotal: ${formatCurrency(p.montoTotal)}\\nEstado: ${estadoPedidoLabel(p.estado)}`,
          `STATUS:${p.estado === 'entregado' ? 'COMPLETED' : 'CONFIRMED'}`,
          'END:VEVENT',
        ].join('\r\n');
      });

    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Studio24//Entregas//ES',
      'CALSCALE:GREGORIAN',
      'X-WR-CALNAME:Studio 24 - Entregas',
      ...events,
      'END:VCALENDAR',
    ].join('\r\n');

    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `studio24_entregas_${year}-${String(month + 1).padStart(2, '0')}.ics`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Stats
  const entregas = [...pedidosByDay.values()].flat();
  const vencidos = entregas.filter(overdue);

  return (
    <div>
      <PageHeader
        title="Agenda de Entregas"
        description={`${entregas.length} ${entregas.length === 1 ? 'entrega programada' : 'entregas programadas'}${vencidos.length > 0 ? ` · ${vencidos.length} vencida${vencidos.length === 1 ? '' : 's'}` : ''}`}
        action={
          <button
            onClick={exportarICS}
            className="px-4 py-2.5 rounded-xl text-xs font-bold tracking-[0.05em] uppercase border border-neutral-200 text-neutral-500 hover:border-[#c72a09] hover:text-[#c72a09] transition-colors flex items-center gap-2"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3"
              />
            </svg>
            Exportar .ics
          </button>
        }
      />

      {/* Month navigation */}
      <div className="flex flex-wrap items-center justify-between gap-1 mb-4">
        <div className="flex items-center gap-1 sm:gap-3">
          <button
            aria-label="Mes anterior"
            onClick={() => moveMonth(-1)}
            className="w-9 h-9 rounded-xl border border-neutral-200 flex items-center justify-center text-neutral-400 hover:text-[#0a0a0a] hover:border-neutral-400 transition-colors"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" />
            </svg>
          </button>
          <h2 className="text-base sm:text-lg font-black text-[#0a0a0a] sm:min-w-[200px] text-center">
            {MONTH_NAMES[month]} {year}
          </h2>
          <button
            aria-label="Mes siguiente"
            onClick={() => moveMonth(1)}
            className="w-9 h-9 rounded-xl border border-neutral-200 flex items-center justify-center text-neutral-400 hover:text-[#0a0a0a] hover:border-neutral-400 transition-colors"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" />
            </svg>
          </button>
        </div>
        <button
          onClick={() => setSelected(new Date(todayYear, todayMonth - 1, todayDay))}
          className="px-3 py-2 rounded-xl text-xs font-bold tracking-[0.05em] uppercase border border-neutral-200 text-neutral-500 hover:border-[#c72a09] hover:text-[#c72a09] transition-colors"
        >
          Hoy
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 lg:gap-6">
        {/* Calendar */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-neutral-100 p-2 sm:p-5">
          {/* Day headers */}
          <div className="grid grid-cols-7 gap-1 sm:mb-2">
            {DAY_NAMES.map((d) => (
              <div
                key={d}
                className="text-center text-[10px] font-bold tracking-[0.1em] text-neutral-600 uppercase py-1 sm:py-2"
              >
                {d}
              </div>
            ))}
          </div>
          {/* Days */}
          <div className="grid grid-cols-7 gap-1">
            {cells.map((day, i) => {
              if (day === null) return <div key={i} />;
              const entregas = pedidosByDay.get(day) || [];
              const urgent = entregas.some((p) => p.urgente);
              const vencido = entregas.some(overdue);
              const isSelected = selectedDay === day;
              return (
                <button
                  key={i}
                  aria-pressed={isSelected}
                  aria-current={isToday(day) ? 'date' : undefined}
                  aria-label={`${day} de ${MONTH_NAMES[month]}, ${entregas.length} entrega${entregas.length === 1 ? '' : 's'}`}
                  onClick={() => setSelected(new Date(year, month, day))}
                  className={`relative rounded-lg min-h-12 sm:min-h-[70px] p-0.5 sm:p-2 flex flex-col items-center sm:items-start transition-colors border ${
                    isSelected
                      ? 'border-[#c72a09] bg-[#c72a09]/5'
                      : isToday(day)
                        ? 'border-[#c72a09]/30 bg-[#c72a09]/[0.03]'
                        : 'border-transparent hover:border-neutral-200 hover:bg-neutral-50/50'
                  }`}
                >
                  <span className={`text-sm font-bold ${isToday(day) ? 'text-[#c72a09]' : 'text-[#0a0a0a]'}`}>
                    {day}
                  </span>
                  {entregas.length > 0 && (
                    <>
                      <span
                        className={`sm:hidden text-[11px] min-w-5 rounded-full leading-5 font-bold ${vencido || urgent ? 'bg-red-100 text-red-700' : 'bg-neutral-100 text-neutral-700'}`}
                      >
                        {entregas.length}
                      </span>
                      <div className="hidden sm:block w-full text-left mt-1 space-y-0.5">
                        {entregas.slice(0, 2).map((p) => (
                          <div
                            key={p.id}
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded truncate ${overdue(p) ? 'bg-red-100 text-red-600' : p.urgente ? 'bg-[#c72a09]/10 text-[#c72a09]' : 'bg-neutral-100 text-neutral-600'}`}
                          >
                            {p.descripcion}
                          </div>
                        ))}
                        {entregas.length > 2 && (
                          <p className="text-[8px] text-neutral-400 font-bold">+{entregas.length - 2} más</p>
                        )}
                      </div>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Detail panel */}
        <div className="bg-white rounded-2xl border border-neutral-100 p-5">
          <h3 className="text-sm font-bold mb-2">
            {isToday(selectedDay) && 'Hoy · '}
            {selectedDay} de {MONTH_NAMES[month]}
          </h3>
          {selectedPedidos.length === 0 && selectedStarts.length === 0 ? (
            <p className="text-sm text-neutral-500 py-4">Sin pedidos este día</p>
          ) : (
            <div className="space-y-3">
              {selectedPedidos.length > 0 && (
                <>
                  <p className="text-[9px] font-bold tracking-[0.1em] text-[#c72a09] uppercase">Entregas</p>
                  {selectedPedidos.map((p) => (
                    <Link
                      key={p.id}
                      href={orderPath(p.id)}
                      className="block border border-neutral-100 hover:border-neutral-300 rounded-xl p-3 [overflow-wrap:anywhere]"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold text-[#0a0a0a]">{p.descripcion}</p>
                          <p className="text-xs text-neutral-400 mt-0.5">
                            {clienteName(p.clienteId) || 'Sin cliente'} &middot; {p.piezas} pzas
                          </p>
                        </div>
                        <span className="text-sm font-bold text-[#0a0a0a] shrink-0">
                          {formatCurrency(p.montoTotal)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 mt-2">
                        <span
                          className={`px-2 py-0.5 rounded-lg text-[9px] font-bold uppercase ${estadoPedidoColor(p.estado)}`}
                        >
                          {estadoPedidoLabel(p.estado)}
                        </span>
                        {p.urgente && <span className="text-[9px] font-bold text-[#c72a09] uppercase">Urgente</span>}
                      </div>
                    </Link>
                  ))}
                </>
              )}
              {selectedStarts.length > 0 && (
                <>
                  <p className="text-[9px] font-bold tracking-[0.1em] text-neutral-400 uppercase mt-2">
                    Iniciados este día
                  </p>
                  {selectedStarts.map((p) => (
                    <Link
                      key={p.id}
                      href={orderPath(p.id)}
                      className="block border border-neutral-100 rounded-xl p-3 [overflow-wrap:anywhere]"
                    >
                      <p className="text-sm font-semibold text-neutral-600">{p.descripcion}</p>
                      <p className="text-xs text-neutral-400 mt-0.5">
                        {clienteName(p.clienteId)} &middot; {p.piezas} pzas
                      </p>
                    </Link>
                  ))}
                </>
              )}
            </div>
          )}
          {/* Quick link */}
          <div className="border-t border-neutral-100 mt-4 pt-4">
            <Link
              href="/pedidos"
              className="text-[10px] font-bold tracking-[0.08em] text-[#c72a09] uppercase hover:underline"
            >
              Ver todos los pedidos
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
