'use client';

import { useRef } from 'react';
import { v4 as uuid } from 'uuid';
import { emptyCliente } from '@/lib/helpers';
import { addCliente } from '@/lib/store-sync';
import { btnPrimary, btnSecondary, inputClass, labelClass } from '@/lib/styles';
import type { Cliente } from '@/lib/types';

interface Props {
  label: string;
  clientes: Cliente[];
  value: string;
  onSelect: (client?: Cliente) => void;
  placeholder: string;
  disabled?: boolean;
  initialName?: string;
}

export default function CustomerSelect({
  label,
  clientes,
  value,
  onSelect,
  placeholder,
  disabled,
  initialName = '',
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <label className="block">
        <span className={labelClass + ' text-neutral-600'}>{label}</span>
        <select
          className={inputClass}
          value={value}
          disabled={disabled}
          onChange={(event) => {
            const id = event.target.value;
            if (id === '__new__') {
              dialog.current?.querySelector('form')?.reset();
              dialog.current?.showModal();
            } else onSelect(clientes.find((c) => c.id === id));
          }}
        >
          <option value="">{placeholder}</option>
          <option value="__new__">+ Nuevo cliente</option>
          {clientes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nombre}
              {c.telefono && ' · ' + c.telefono}
            </option>
          ))}
        </select>
      </label>
      <dialog
        ref={dialog}
        aria-label="Nuevo cliente"
        className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl bg-white text-[var(--foreground)] backdrop:bg-black/50"
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
      >
        <form
          className="space-y-4 p-5"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const nombre = String(fields.get('nombre')).trim();
            const telefono = String(fields.get('telefono')).trim();
            if (!nombre) return;
            const created = addCliente({
              ...emptyCliente(),
              id: uuid(),
              nombre,
              telefono,
              createdAt: new Date().toISOString(),
            });
            onSelect(created);
            dialog.current?.close();
          }}
        >
          <h2 className="font-bold">Nuevo cliente</h2>
          <label className="block">
            <span className={labelClass + ' text-neutral-600'}>Nombre</span>
            <input name="nombre" className={inputClass} required pattern=".*\S.*" defaultValue={initialName} />
          </label>
          <label className="block">
            <span className={labelClass + ' text-neutral-600'}>Teléfono (opcional)</span>
            <input name="telefono" type="tel" className={inputClass} />
          </label>
          <div className="flex flex-wrap justify-end">
            <button
              type="button"
              className={btnSecondary + ' text-neutral-600'}
              onClick={() => dialog.current?.close()}
            >
              Cancelar
            </button>
            <button type="submit" className={btnPrimary}>
              Agregar cliente
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
