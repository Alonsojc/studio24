'use client';

import { useState } from 'react';
import { ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, Legend } from 'recharts';
import { getIngresos, getEgresos, getClientes, getItems } from '@/lib/store';
import {
  cloudGetIngresosByYear,
  cloudGetEgresosByYear,
  cloudGetClientes,
  cloudGetAdvanceReport,
  cloudGetFinanceEntries,
} from '@/lib/store-cloud';
import { useCloudStore, useCloudResource } from '@/lib/useCloudStore';
import { operatingReport, type AdvanceReportMonth } from '@/lib/operating-report';
import { formatCurrency, categoriaLabel, conceptoLabel, todayString } from '@/lib/helpers';
import { calcApartadoUtilidad } from '@/lib/utilidad';
import PageHeader from '@/components/PageHeader';
import StatCard from '@/components/StatCard';
import { apartadoStatuses, getFinanceEntries, saveFinanceEntry, type ApartadoKind } from '@/lib/finance-entries';

function Breakdown({ title, rows, total }: { title: string; rows: [string, number][]; total: number }) {
  const amounts = new Map<string, number>();
  for (const [label, value] of rows) amounts.set(label, (amounts.get(label) || 0) + value);

  return (
    <section aria-label={title} className="bg-white rounded-2xl border border-neutral-100 p-4 sm:p-6">
      <h3 className="text-sm font-bold mb-4">{title}</h3>
      {!amounts.size && <p className="text-sm text-neutral-500">Sin datos</p>}
      <ul className="space-y-4">
        {[...amounts]
          .sort((a, b) => b[1] - a[1])
          .map(([label, value]) => {
            const share = total > 0 ? (value / total) * 100 : null;
            return (
              <li key={label}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
                  <span className="[overflow-wrap:anywhere]">{label}</span>
                  <span className="ml-auto tabular-nums font-semibold">
                    {formatCurrency(value)}
                    {share !== null && (
                      <span className="ml-2 text-xs font-normal text-neutral-600">{Math.round(share)}%</span>
                    )}
                  </span>
                </div>
                {share !== null && (
                  <div aria-hidden className="mt-1.5 h-1 rounded-full bg-neutral-100">
                    <div
                      className="h-full rounded-full bg-[#c72a09]"
                      style={{ width: Math.min(100, Math.max(0, share)) + '%' }}
                    />
                  </div>
                )}
              </li>
            );
          })}
      </ul>
    </section>
  );
}

function StatusButton({
  active,
  disabled,
  onClick,
  children,
  title,
}: {
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase tracking-[0.04em] transition-colors ${
        active
          ? 'bg-green-100 text-green-700'
          : disabled
            ? 'bg-neutral-100 text-neutral-300 cursor-not-allowed'
            : 'bg-neutral-100 text-neutral-500 hover:bg-neutral-200'
      }`}
    >
      {active ? 'Separado' : children}
    </button>
  );
}

export default function ReportesPage() {
  const todayYear = Number(todayString().slice(0, 4));
  const [year, setYear] = useState(todayYear);
  const [mesInicio, setMesInicio] = useState(0);
  const [mesFin, setMesFin] = useState(11);
  const { data: ingresos } = useCloudStore(getIngresos, () => cloudGetIngresosByYear(year), 'bordados_ingresos', [
    year,
  ]);
  const { data: egresos } = useCloudStore(getEgresos, () => cloudGetEgresosByYear(year), 'bordados_egresos', [year]);
  const { data: clientesList } = useCloudStore(getClientes, cloudGetClientes, 'bordados_clientes');
  const totalClientes = clientesList.length;
  const { data: financeEntries } = useCloudStore(getFinanceEntries, cloudGetFinanceEntries, 'bordados_finance_entries');
  const advanceKey = `bordados_advance_report:${year}`;
  const advanceReport = useCloudResource(
    () => getItems<AdvanceReportMonth>(advanceKey),
    () => cloudGetAdvanceReport(year),
    advanceKey,
    [year],
  );
  const periodStart = `${year}-${String(mesInicio + 1).padStart(2, '0')}-01`;
  const periodEnd = mesFin === 11 ? `${year + 1}-01-01` : `${year}-${String(mesFin + 2).padStart(2, '0')}-01`;
  const operation = operatingReport(ingresos, egresos, advanceReport.data, periodStart, periodEnd);
  const annualOperation = operatingReport(ingresos, egresos, advanceReport.data, `${year}-01-01`, `${year + 1}-01-01`);
  const apartadoStatus = apartadoStatuses(financeEntries);
  const apartadoDetail = (period: string, kind: ApartadoKind) => {
    const entry = financeEntries.find((item) => item.period === period && item.kind === kind && item.separated);
    if (!entry) return undefined;
    return entry.separatedAt
      ? `${formatCurrency(entry.amount)} · ${new Date(entry.separatedAt).toLocaleDateString('es-MX')}`
      : 'Registro anterior sin importe ni fecha';
  };

  const years = Array.from(
    new Set([
      ...ingresos.map((i) => parseInt(i.fecha.substring(0, 4), 10)),
      ...egresos.map((e) => parseInt(e.fecha.substring(0, 4), 10)),
      todayYear,
    ]),
  )
    .sort()
    .reverse();

  const inRange = (fecha: string) => {
    const y = parseInt(fecha.substring(0, 4), 10);
    const m = parseInt(fecha.substring(5, 7), 10) - 1;
    return y === year && m >= mesInicio && m <= mesFin;
  };
  const ingresosYear = ingresos.filter((i) => inRange(i.fecha));
  const egresosYear = egresos.filter((e) => inRange(e.fecha));
  // Exclude soloFiscal egresos from business reports (they only count in Fiscal)
  const egresosNegocio = egresosYear.filter((e) => !e.soloFiscal);

  const totalIngresosYear = ingresosYear.reduce((s, i) => s + i.montoTotal, 0);
  const totalEgresosYear = egresosNegocio.reduce((s, e) => s + e.montoTotal, 0);
  const gananciaYear = totalIngresosYear - totalEgresosYear;
  const apartadoPeriodo = calcApartadoUtilidad(operation.operatingResult);
  const apartadoAnual = calcApartadoUtilidad(annualOperation.operatingResult);
  const ivaCobradoYear = ingresosYear.filter((i) => i.factura).reduce((s, i) => s + i.iva, 0);
  const ivaPagadoYear = egresosYear.filter((e) => e.factura).reduce((s, e) => s + e.iva, 0);
  const facturadoIngresos = ingresosYear.filter((i) => i.factura).reduce((s, i) => s + i.montoTotal, 0);
  const noFacturadoIngresos = totalIngresosYear - facturadoIngresos;

  const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const monthlyData = monthNames.map((name, idx) => {
    const ms = String(idx + 1).padStart(2, '0');
    const ing = ingresosYear.filter((i) => i.fecha.substring(5, 7) === ms).reduce((s, i) => s + i.montoTotal, 0);
    const eg = egresosNegocio.filter((e) => e.fecha.substring(5, 7) === ms).reduce((s, e) => s + e.montoTotal, 0);
    return { name, Ingresos: ing, Egresos: eg, Flujo: ing - eg };
  });
  const monthlyUtilityData = monthNames.map((name, idx) => {
    const ms = String(idx + 1).padStart(2, '0');
    const next = idx === 11 ? `${year + 1}-01-01` : `${year}-${String(idx + 2).padStart(2, '0')}-01`;
    const utilidad = operatingReport(ingresos, egresos, advanceReport.data, `${year}-${ms}-01`, next).operatingResult;
    return { name, key: `${year}-${ms}`, ...calcApartadoUtilidad(utilidad) };
  });
  const annualStatusKey = `${year}-anual`;
  const periodLabel =
    mesInicio === 0 && mesFin === 11 ? String(year) : `${monthNames[mesInicio]} - ${monthNames[mesFin]} ${year}`;

  const toggleApartado = (key: string, kind: ApartadoKind) => {
    const amounts = key === annualStatusKey ? apartadoAnual : monthlyUtilityData.find((item) => item.key === key);
    if (amounts) saveFinanceEntry(kind, key, amounts[kind], !apartadoStatus[key]?.[kind]);
  };

  const bestMonth = monthlyData.reduce(
    (best, m, idx) => (m.Ingresos > (monthlyData[best]?.Ingresos || 0) ? idx : best),
    0,
  );

  return (
    <div>
      <PageHeader
        title="Reportes"
        action={
          <div className="flex gap-2 items-center flex-wrap">
            <select
              value={year}
              onChange={(e) => {
                setYear(Number(e.target.value));
                setMesInicio(0);
                setMesFin(11);
              }}
              className="border border-neutral-200 rounded-xl px-3.5 py-2.5 text-xs font-bold bg-white focus:outline-none focus:border-[#c72a09]"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <select
              value={mesInicio}
              onChange={(e) => {
                const v = Number(e.target.value);
                setMesInicio(v);
                if (v > mesFin) setMesFin(v);
              }}
              className="border border-neutral-200 rounded-xl px-3 py-2.5 text-xs font-bold bg-white focus:outline-none focus:border-[#c72a09]"
            >
              {monthNames.map((m, i) => (
                <option key={i} value={i}>
                  {m}
                </option>
              ))}
            </select>
            <span className="text-xs text-neutral-400">a</span>
            <select
              value={mesFin}
              onChange={(e) => {
                const v = Number(e.target.value);
                setMesFin(v);
                if (v < mesInicio) setMesInicio(v);
              }}
              className="border border-neutral-200 rounded-xl px-3 py-2.5 text-xs font-bold bg-white focus:outline-none focus:border-[#c72a09]"
            >
              {monthNames.map((m, i) => (
                <option key={i} value={i}>
                  {m}
                </option>
              ))}
            </select>
          </div>
        }
      />

      <div className="grid grid-cols-1 min-[390px]:grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4 mb-10">
        <StatCard
          label={`Ingresos ${mesInicio === 0 && mesFin === 11 ? 'Anuales' : `${monthNames[mesInicio]}–${monthNames[mesFin]}`}`}
          value={formatCurrency(totalIngresosYear)}
          subtitle={`${ingresosYear.length} ingreso${ingresosYear.length === 1 ? '' : 's'}`}
          color="green"
        />
        <StatCard
          label={`Egresos ${mesInicio === 0 && mesFin === 11 ? 'Anuales' : `${monthNames[mesInicio]}–${monthNames[mesFin]}`}`}
          value={formatCurrency(totalEgresosYear)}
          subtitle={`${egresosNegocio.length} gasto${egresosNegocio.length === 1 ? '' : 's'}`}
          color="red"
        />
        <StatCard
          label={`Flujo de caja ${mesInicio === 0 && mesFin === 11 ? 'Anual' : `${monthNames[mesInicio]}–${monthNames[mesFin]}`}`}
          value={formatCurrency(gananciaYear)}
          subtitle="Cobros menos pagos, incluido IVA"
          color={gananciaYear >= 0 ? 'green' : 'red'}
        />
        <StatCard
          label="IVA por Pagar"
          value={formatCurrency(ivaCobradoYear - ivaPagadoYear)}
          subtitle="Anual acumulado"
        />
      </div>

      <section className="grid grid-cols-1 sm:grid-cols-3 gap-5 border-y border-neutral-200 py-5 mb-8">
        <div>
          <p className="text-xs text-neutral-500">Adelantos recibidos en el periodo</p>
          <p className="text-xl font-bold mt-1">{formatCurrency(operation.receivedAdvances)}</p>
        </div>
        <div>
          <p className="text-xs text-neutral-500">Saldo de adelantos por aplicar al cierre</p>
          <p className="text-xl font-bold mt-1">{formatCurrency(operation.availableAdvances)}</p>
        </div>
        <div>
          <p className="text-xs text-neutral-500">Adelantos en pedidos por entregar al cierre</p>
          <p className="text-xl font-bold mt-1">{formatCurrency(operation.assignedAdvances)}</p>
        </div>
      </section>
      <div className="border-y border-neutral-200 py-6 mb-8">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
          <div>
            <h3 className="text-[10px] font-bold tracking-[0.12em] text-neutral-400 uppercase">Apartado de utilidad</h3>
            <p className="text-xs text-neutral-400 mt-1">Reinversión 10% · Donación 2% no fiscal · Disponible 88%</p>
            <p className="text-xs text-neutral-500 mt-1">
              Resultado de cobros sin IVA; adelantos reconocidos al entregar el pedido.
            </p>
          </div>
          <span className="px-3 py-1 rounded-lg bg-neutral-100 text-[10px] font-bold text-neutral-500 uppercase">
            {periodLabel}
          </span>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
          <div>
            <p className="text-[10px] font-bold tracking-[0.1em] text-neutral-400 uppercase">Utilidad periodo</p>
            <p
              className={`text-xl font-black mt-1 ${apartadoPeriodo.utilidad >= 0 ? 'text-[#0a0a0a]' : 'text-red-600'}`}
            >
              {formatCurrency(apartadoPeriodo.utilidad)}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-bold tracking-[0.1em] text-green-600 uppercase">Reinversión 10%</p>
            <p className="text-xl font-black text-green-600 mt-1">{formatCurrency(apartadoPeriodo.reinversion)}</p>
          </div>
          <div>
            <p className="text-[10px] font-bold tracking-[0.1em] text-blue-600 uppercase">Donación 2% no fiscal</p>
            <p className="text-xl font-black text-blue-600 mt-1">{formatCurrency(apartadoPeriodo.donacion)}</p>
          </div>
          <div>
            <p className="text-[10px] font-bold tracking-[0.1em] text-neutral-400 uppercase">Disponible</p>
            <p className="text-xl font-black text-[#0a0a0a] mt-1">{formatCurrency(apartadoPeriodo.disponible)}</p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[760px]">
            <thead>
              <tr className="border-b border-neutral-100">
                <th className="py-3 text-left text-[10px] font-bold tracking-[0.1em] text-neutral-400 uppercase">
                  Mes
                </th>
                <th className="py-3 text-right text-[10px] font-bold tracking-[0.1em] text-neutral-400 uppercase">
                  Utilidad
                </th>
                <th className="py-3 text-right text-[10px] font-bold tracking-[0.1em] text-green-600 uppercase">
                  Reinversión
                </th>
                <th className="py-3 text-right text-[10px] font-bold tracking-[0.1em] text-blue-600 uppercase">
                  Donación no fiscal
                </th>
                <th className="py-3 text-right text-[10px] font-bold tracking-[0.1em] text-neutral-400 uppercase">
                  Seguimiento
                </th>
              </tr>
            </thead>
            <tbody>
              {monthlyUtilityData.map((m) => {
                const status = apartadoStatus[m.key] || {};
                const disabled = m.utilidad <= 0 || advanceReport.syncing || Boolean(advanceReport.error);
                return (
                  <tr key={m.key} className="border-b border-neutral-50">
                    <td className="py-3 font-bold text-[#0a0a0a]">{m.name}</td>
                    <td className={`py-3 text-right font-bold ${m.utilidad >= 0 ? 'text-[#0a0a0a]' : 'text-red-600'}`}>
                      {formatCurrency(m.utilidad)}
                    </td>
                    <td className="py-3 text-right text-green-600 font-semibold">{formatCurrency(m.reinversion)}</td>
                    <td className="py-3 text-right text-blue-600 font-semibold">{formatCurrency(m.donacion)}</td>
                    <td className="py-3">
                      <div className="flex justify-end gap-2">
                        <StatusButton
                          active={status.reinversion}
                          title={apartadoDetail(m.key, 'reinversion')}
                          disabled={disabled}
                          onClick={() => toggleApartado(m.key, 'reinversion')}
                        >
                          Reinversión
                        </StatusButton>
                        <StatusButton
                          active={status.donacion}
                          title={apartadoDetail(m.key, 'donacion')}
                          disabled={disabled}
                          onClick={() => toggleApartado(m.key, 'donacion')}
                        >
                          Donación
                        </StatusButton>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td className="py-4 font-black text-[#0a0a0a]">Total {year}</td>
                <td
                  className={`py-4 text-right font-black ${apartadoAnual.utilidad >= 0 ? 'text-[#0a0a0a]' : 'text-red-600'}`}
                >
                  {formatCurrency(apartadoAnual.utilidad)}
                </td>
                <td className="py-4 text-right font-black text-green-600">
                  {formatCurrency(apartadoAnual.reinversion)}
                </td>
                <td className="py-4 text-right font-black text-blue-600">{formatCurrency(apartadoAnual.donacion)}</td>
                <td className="py-4">
                  <div className="flex justify-end gap-2">
                    <StatusButton
                      active={apartadoStatus[annualStatusKey]?.reinversion}
                      title={apartadoDetail(annualStatusKey, 'reinversion')}
                      disabled={apartadoAnual.utilidad <= 0 || advanceReport.syncing || Boolean(advanceReport.error)}
                      onClick={() => toggleApartado(annualStatusKey, 'reinversion')}
                    >
                      Reinversión anual
                    </StatusButton>
                    <StatusButton
                      active={apartadoStatus[annualStatusKey]?.donacion}
                      title={apartadoDetail(annualStatusKey, 'donacion')}
                      disabled={apartadoAnual.utilidad <= 0 || advanceReport.syncing || Boolean(advanceReport.error)}
                      onClick={() => toggleApartado(annualStatusKey, 'donacion')}
                    >
                      Donación anual
                    </StatusButton>
                  </div>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Monthly Chart */}
      <div className="bg-white rounded-2xl border border-neutral-100 p-6 mb-8">
        <h3 className="text-[10px] font-bold tracking-[0.12em] text-neutral-400 uppercase mb-6">
          Ingresos vs Egresos por Mes
        </h3>
        <ComposedChart responsive style={{ width: '100%', height: 320 }} data={monthlyData} barGap={2}>
          <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#a3a3a3' }} axisLine={false} tickLine={false} />
          <YAxis
            tick={{ fontSize: 11, fill: '#a3a3a3' }}
            axisLine={false}
            tickLine={false}
            tickFormatter={(v: number) => (Math.abs(v) < 1000 ? `$${v}` : `$${Number((v / 1000).toFixed(1))}k`)}
          />
          <Tooltip
            formatter={(value) => formatCurrency(Number(value))}
            contentStyle={{
              borderRadius: '12px',
              border: '1px solid #e5e5e5',
              boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
            }}
          />
          <Legend wrapperStyle={{ fontSize: '12px' }} />
          <Bar dataKey="Ingresos" fill="#16a34a" radius={[6, 6, 0, 0]} />
          <Bar dataKey="Egresos" fill="#dc2626" radius={[6, 6, 0, 0]} />
          <Line type="monotone" dataKey="Flujo" stroke="#2563eb" strokeWidth={2} dot={{ r: 3 }} />
        </ComposedChart>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
        <Breakdown
          title="Ingresos por concepto"
          rows={ingresosYear.map((row) => [conceptoLabel(row.concepto), row.montoTotal])}
          total={totalIngresosYear}
        />
        <Breakdown
          title="Egresos por categoría"
          rows={egresosNegocio.map((row) => [categoriaLabel(row.categoria), row.montoTotal])}
          total={totalEgresosYear}
        />
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div className="bg-[#0a0a0a] rounded-2xl p-6">
          <h3 className="text-[10px] font-bold tracking-[0.12em] text-white/50 uppercase mb-5">
            Resumen fiscal · {periodLabel}
          </h3>
          <div className="space-y-4">
            <div className="flex justify-between">
              <span className="text-sm text-white/50">Facturado (Ingresos)</span>
              <span className="text-sm font-bold text-white">{formatCurrency(facturadoIngresos)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-white/50">No Facturado</span>
              <span className="text-sm font-bold text-white/40">{formatCurrency(noFacturadoIngresos)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-white/50">IVA Cobrado</span>
              <span className="text-sm font-bold text-green-400">{formatCurrency(ivaCobradoYear)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-white/50">IVA Pagado</span>
              <span className="text-sm font-bold text-red-400">{formatCurrency(ivaPagadoYear)}</span>
            </div>
            <div className="border-t border-white/10 pt-4 flex justify-between">
              <span className="text-sm font-bold text-white">IVA Neto</span>
              <span className="text-lg font-black text-[#c72a09]">
                {formatCurrency(ivaCobradoYear - ivaPagadoYear)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm font-bold text-white">Flujo / cobros</span>
              <span className="text-lg font-black text-white">
                {totalIngresosYear > 0 ? `${((gananciaYear / totalIngresosYear) * 100).toFixed(1)}%` : '—'}
              </span>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-neutral-100 p-6">
          <h3 className="text-[10px] font-bold tracking-[0.12em] text-neutral-400 uppercase mb-5">Estadísticas</h3>
          <div className="space-y-4">
            <div className="flex justify-between">
              <span className="text-sm text-neutral-500">Ingreso promedio</span>
              <span className="text-sm font-bold">
                {ingresosYear.length > 0 ? formatCurrency(totalIngresosYear / ingresosYear.length) : '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-neutral-500">Ingresos del periodo</span>
              <span className="text-sm font-bold">{ingresosYear.length}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-neutral-500">Gastos del periodo</span>
              <span className="text-sm font-bold">{egresosNegocio.length}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-neutral-500">Total Clientes</span>
              <span className="text-sm font-bold">{totalClientes}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-neutral-500">% de ingresos con factura</span>
              <span className="text-sm font-bold">
                {ingresosYear.length > 0
                  ? `${((ingresosYear.filter((i) => i.factura).length / ingresosYear.length) * 100).toFixed(0)}%`
                  : '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-neutral-500">Mes con más ingresos</span>
              <span className="text-sm font-bold text-[#c72a09]">
                {totalIngresosYear > 0 ? monthNames[bestMonth] : '—'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
