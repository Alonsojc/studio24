import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { addCalendarDays, todayString } from '../src/lib/business-date';

const id = '10000000-0000-0000-0000-000000000001';
const version = '2026-09-13T12:00:00Z';
async function isolate(page: Page, role: 'admin' | 'operador' | 'contador' = 'admin') {
  const user = {
    id,
    aud: 'authenticated',
    role: 'authenticated',
    email: 'test@example.invalid',
    app_metadata: {},
    user_metadata: {},
  };
  const session = {
    access_token: 'test-token',
    refresh_token: 'test-refresh',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: 'bearer',
    user,
  };
  await page.route('**/*.supabase.co/**', async (route) => {
    const url = new URL(route.request().url());
    const table = url.pathname.split('/').pop();
    let data: unknown = [];
    if (url.pathname.endsWith('/auth/v1/token')) data = session;
    else if (url.pathname.endsWith('/auth/v1/user')) data = user;
    else if (table === 'profiles') data = { id, email: user.email, role, nombre: 'Prueba' };
    else if (table === 'team_members') data = url.searchParams.has('team_id') ? [] : { role, team_id: 'team-test' };
    else if (table === 'config') data = { nombre_negocio: 'Studio 24 Test', updated_at: version };
    else if (table === 'get_order_summary') data = { activeCount: 0, activeTotal: 0, statuses: {}, payments: {} };
    else if (table === 'get_customer_directory') data = { rows: [], total: 0, registered: 0 };
    else if (table === 'get_collections')
      data = { rows: [], total: 0, totalPending: 0, overduePending: 0, overdueCount: 0, followupCount: 0 };
    else if (table === 'get_advance_report')
      data = Array.from({ length: 12 }, (_, index) => ({
        month: `2026-${String(index + 1).padStart(2, '0')}`,
        received: 0,
        receivedNet: 0,
        appliedNet: 0,
        available: 0,
        assigned: 0,
      }));
    else if (table === 'finance_entries' && !url.searchParams.has('id'))
      data = [
        { id: 'finance-test', kind: 'donacion', period: '2026-09', amount: 20, separated: true, updated_at: version },
      ];
    else if (table === 'get_public_pedido_tracking')
      data = {
        pedido: {
          descripcion: 'Pedido publico de prueba',
          concepto: 'solo_bordado',
          piezas: 1,
          montoTotal: 100,
          montoPagado: 0,
          estadoPago: 'pendiente',
          estado: 'pendiente',
          fechaPedido: '2026-09-13',
        },
        cliente: { nombre: 'Cliente' },
        config: { nombreNegocio: 'Studio 24 Test' },
      };
    else if (table === 'sync_write_record') {
      const body = route.request().postDataJSON();
      data = { ...body.p_record, updated_at: new Date().toISOString() };
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'content-range': '0-0/0', 'access-control-expose-headers': 'content-range' },
      body: JSON.stringify(data),
    });
  });
  // Tests never send events or writes to external systems.
  await page.route('**/*.sentry.io/**', (route) => route.fulfill({ status: 200, body: '{}' }));
  await page.addInitScript(() => {
    localStorage.setItem('bordados_cloud_migrated', '1');
  });
}
async function login(page: Page, role: 'admin' | 'operador' | 'contador' = 'admin') {
  await isolate(page, role);
  await page.goto('./');
  await page.getByPlaceholder('Email').fill('test@example.invalid');
  await page.getByPlaceholder('Contraseña').fill('isolated-test-password');
  await page.getByRole('button', { name: /iniciar sesión/i }).click();
  await expect(page.getByRole('link', { name: /^ajustes$/i })).toBeVisible();
}

const salesClient = {
  id: 'fixture-client-a',
  nombre: 'Clienta de prueba A',
  telefono: '+52 55 1234 5678',
  updated_at: version,
};
const salesItems = [
  { descripcion: 'Gorras de prueba', cantidad: 4, precioUnitario: 100 },
  { descripcion: 'Playeras de prueba', cantidad: 3, precioUnitario: 200 },
];
function salesOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'fixture-order',
    cliente_id: salesClient.id,
    descripcion: 'Pedido de prueba A',
    concepto: 'bordado_y_prenda',
    piezas: 7,
    precio_unitario: 1160 / 7,
    monto_total: 1160,
    monto_pagado: 0,
    estado: 'pendiente',
    estado_pago: 'pendiente',
    fecha_pedido: todayString(),
    fecha_entrega: '',
    fecha_entrega_real: '',
    urgente: false,
    checklist: {},
    pagos: [],
    fotos: [],
    costo_materiales: 0,
    notas: '',
    created_at: version,
    updated_at: version,
    tracking_token: 'b'.repeat(64),
    partidas_cotizacion: salesItems,
    ...overrides,
  };
}

async function mockSalesList(page: Page, table: string, rows: () => Record<string, unknown>[]) {
  await page.route(`**/rest/v1/${table}?*`, async (route) => {
    const idFilter = new URL(route.request().url()).searchParams.get('id');
    const items = idFilter?.startsWith('gt.')
      ? []
      : idFilter?.startsWith('eq.')
        ? rows().filter((item) => item.id === idFilter.slice(3))
        : rows();
    await route.fulfill({
      json: items,
      headers: { 'content-range': `0-0/${items.length}`, 'access-control-expose-headers': 'content-range' },
    });
  });
}

test('a double tap while the quote number is pending saves one quote', async ({ page }) => {
  await login(page);
  const writes: Record<string, unknown>[] = [];
  await mockSalesList(page, 'cotizaciones', () => writes);
  await page.route('**/rest/v1/rpc/sync_write_record', async (route) => {
    const body = route.request().postDataJSON();
    const row = { ...body.p_record, updated_at: new Date().toISOString() };
    if (body.p_table === 'cotizaciones') writes.push(row);
    await route.fulfill({ json: row });
  });
  let requests = 0;
  const pending = Promise.withResolvers<void>();
  await page.route('**/rest/v1/rpc/next_folio', async (route) => {
    const number = ++requests;
    await pending.promise;
    await route.fulfill({ json: `COT-${number}` });
  });
  await page.goto('cotizador');
  await page.getByPlaceholder('Ej: Gorras Premium').fill('Gorras');
  await page.getByRole('spinbutton').nth(1).fill('100');
  await page.getByRole('button', { name: 'Guardar Cotización', exact: true }).dblclick();
  try {
    await expect.poll(() => requests).toBeGreaterThan(0);
    await expect(page.getByRole('button', { name: /Guardando/ })).toBeDisabled({ timeout: 2000 });
  } finally {
    pending.resolve();
  }
  await expect(page.getByRole('button', { name: 'Historial (1)' })).toBeVisible();
  expect(requests).toBe(1);
  await expect.poll(() => writes.length).toBe(1);
  await expect(page.getByRole('button', { name: 'Guardada', exact: true })).toBeDisabled({ timeout: 2000 });
  await page.getByPlaceholder('Nombre del contacto').fill('Segunda clienta');
  await page.getByRole('button', { name: 'Guardar Cotización', exact: true }).click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].id).not.toBe(writes[0].id);
  expect(writes.map((q) => q.folio)).toEqual(['COT-1', 'COT-2']);
  await page.getByRole('button', { name: 'Historial (2)' }).click();
  await page.getByRole('button', { name: /COT-1/ }).click();
  await page.getByRole('spinbutton').nth(1).fill('125');
  await page.getByRole('button', { name: /Actualizar COT-1/ }).click();
  await expect.poll(() => writes.length).toBe(3);
  expect(writes[2]).toMatchObject({ id: writes[0].id, total: 125, folio: 'COT-1' });
  expect(requests).toBe(2);
});

test('the dashboard and calendar agree on deliveries across Mexico City midnight', async ({ page }) => {
  await login(page);
  await page.clock.setFixedTime(new Date('2026-12-12T05:59:59Z'));
  const day = '2026-12-11';
  const orders = [-1, 0, 1].map((offset) =>
    salesOrder({
      id: `delivery-${offset}`,
      descripcion: `Entrega ${offset}`,
      fecha_entrega: addCalendarDays(day, offset),
    }),
  );
  await mockSalesList(page, 'pedidos', () => orders);
  await page.goto('./');
  await expect(page.getByText('1 pedido vencido', { exact: true })).toBeVisible({ timeout: 3000 });
  await expect(page.getByText(/Entrega 0 · Entrega:/)).toBeVisible();
  await page.goto('agenda');
  await expect(page.getByText(/3 entregas programadas · 1 vencida/)).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  const today = page.getByRole('button', { name: 'Hoy', exact: true });
  await expect(today).toBeInViewport({ ratio: 1 });
  const delivery = page.getByRole('link', { name: /Entrega 0/ });
  await expect(delivery).toHaveAttribute('href', /pedidos\?pedido=delivery-0/, { timeout: 2000 });
  await page.getByRole('button', { name: 'Mes siguiente' }).click();
  await expect(page.getByText('Enero 2027')).toBeVisible();
  await today.click();
  await expect(page.getByRole('button', { name: /11 de diciembre.*1 entrega/i })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await delivery.click();
  await expect(page).toHaveURL(/pedidos\?pedido=delivery-0/);
  await page.clock.setFixedTime(new Date('2026-12-12T06:00:00Z'));
  await page.goto('./');
  await expect(page.getByText('2 pedidos vencidos', { exact: true })).toBeVisible();
});

test('a single linked order shows its actual balance without empty portfolio totals', async ({ page }) => {
  await login(page);
  const order = salesOrder({ monto_pagado: 600, estado_pago: 'parcial' });
  await mockSalesList(page, 'pedidos', () => [order]);
  await page.goto('pedidos?pedido=fixture-order');
  await page.setViewportSize({ width: 320, height: 844 });
  await expect(page.getByRole('button', { name: 'Más acciones' })).toBeInViewport({ ratio: 1, timeout: 2000 });
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.getByRole('button', { name: 'Pagos', exact: true }).click();
  await expect(page.getByRole('cell', { name: '$560.00', exact: true })).toBeVisible();
  await expect(page.getByText('0 pedidos', { exact: true })).toHaveCount(0, { timeout: 2000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText('Por cobrar: $560.00', { exact: true })).toBeInViewport();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const amount of ['$1,160.00', '$600.00', '$560.00']) {
      await expect(page.locator('tbody td').filter({ hasText: amount })).toBeInViewport({ ratio: 1 });
    }
    await page.getByRole('button', { name: 'Más acciones' }).click();
    await expect(page.getByRole('button', { name: 'Imprimir orden' })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
  }
});

test('converts the saved quote, not the customer currently selected in the form', async ({ page }) => {
  await login(page);
  const quote = {
    id: 'fixture-quote',
    folio: 'COT-TEST',
    cliente_id: salesClient.id,
    cliente_nombre: salesClient.nombre,
    items: salesItems,
    subtotal: 1000,
    con_iva: true,
    iva: 160,
    total: 1160,
    created_at: version,
    updated_at: version,
    pedido_id: null as string | null,
  };
  const order = salesOrder();
  await mockSalesList(page, 'clientes', () => [
    salesClient,
    { id: 'fixture-client-b', nombre: 'Clienta de prueba B', updated_at: version },
  ]);
  await mockSalesList(page, 'cotizaciones', () => [quote]);
  await mockSalesList(page, 'pedidos', () => [order]);
  let conversions = 0;
  await page.route('**/rest/v1/rpc/convert_quote_to_order', async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      p_quote: quote.id,
      p_client: salesClient.id,
      p_expected: version,
    });
    conversions++;
    quote.pedido_id = order.id;
    await route.fulfill({ json: { quote: { ...quote, updated_at: '2026-11-18T12:00:00Z' }, order, created: true } });
  });
  await page.goto('cotizador');
  await page.getByRole('combobox').first().selectOption('fixture-client-b');
  await page.getByRole('button', { name: /historial \(1\)/i }).click();
  await page.getByRole('button', { name: 'Crear pedido', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Crear pedido · COT-TEST' });
  await expect(dialog.getByText(salesClient.nombre)).toBeVisible();
  await dialog.getByRole('button', { name: 'Crear pedido', exact: true }).click();
  await page.getByRole('link', { name: 'Ver pedido', exact: true }).click();
  await expect(page).toHaveURL(/pedidos\?pedido=fixture-order/);
  await expect(page.getByText('Pedido de prueba A', { exact: true }).first()).toBeVisible();
  expect(conversions).toBe(1);
});

test('waits for a new customer before converting a quote with a handwritten name', async ({ page }) => {
  await login(page, 'operador');
  const quote = {
    id: 'manual',
    folio: 'COT-MANUAL',
    cliente_nombre: 'Ana Luna',
    cliente_id: null,
    items: salesItems,
    subtotal: 1000,
    con_iva: true,
    iva: 160,
    total: 1160,
    created_at: version,
    updated_at: version,
  };
  await mockSalesList(page, 'cotizaciones', () => [quote]);
  const pending = Promise.withResolvers<void>();
  let customerId = '';
  const calls: string[] = [];
  await page.route('**/rest/v1/rpc/sync_write_record', async (route) => {
    const { p_record, p_table } = route.request().postDataJSON();
    if (p_table === 'clientes') {
      customerId = p_record.id;
      await pending.promise;
      calls.push('customer');
    }
    await route.fulfill({ json: { ...p_record, updated_at: version } });
  });
  await page.route('**/rest/v1/rpc/convert_quote_to_order', async (route) => {
    calls.push('order');
    expect(customerId).toBeTruthy();
    expect(route.request().postDataJSON().p_client).toBe(customerId);
    await route.fulfill({ json: { quote, order: salesOrder({ cliente_id: customerId }), created: true } });
  });
  await page.goto('cotizador');
  await page.getByRole('button', { name: 'Historial (1)' }).click();
  await page.getByRole('button', { name: 'Crear pedido', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /Crear pedido/ });
  await dialog.getByRole('combobox').selectOption('__new__');
  const customer = page.getByRole('dialog', { name: 'Nuevo cliente' });
  await expect(customer.getByLabel('Nombre')).toHaveValue('Ana Luna');
  await customer.getByRole('button', { name: 'Agregar cliente' }).click();
  try {
    await dialog.getByRole('button', { name: 'Crear pedido' }).click();
    await expect(dialog.getByRole('button', { name: /Confirmando/ })).toBeDisabled({ timeout: 2000 });
    expect(calls).toEqual([]);
  } finally {
    pending.resolve();
  }
  await expect(page.getByRole('link', { name: 'Ver pedido' })).toBeVisible();
  expect(calls).toEqual(['customer', 'order']);
});

test('links a receipt already counted on the order without registering cash again', async ({ page }) => {
  await login(page);
  const income = {
    id: 'fixture-income',
    cliente_id: salesClient.id,
    pedido_id: '',
    fecha: todayString(),
    descripcion: 'Ingreso existente de prueba',
    concepto: 'otro',
    monto: 86.21,
    iva: 13.79,
    monto_total: 100,
    forma_pago: 'tarjeta',
    factura: false,
    updated_at: version,
  };
  const order = salesOrder({ monto_pagado: 600, estado_pago: 'parcial' });
  await mockSalesList(page, 'clientes', () => [salesClient]);
  await mockSalesList(page, 'ingresos', () => [income]);
  await page.route('**/rest/v1/rpc/get_customer_account', (route) =>
    route.fulfill({
      json: { cliente: salesClient, pedidos: [order], ingresos: [income], advances: [], movements: [] },
    }),
  );
  let links = 0;
  await page.route('**/rest/v1/rpc/link_order_income', async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      p_income: income.id,
      p_order: order.id,
      p_counted: true,
      p_expected: version,
      p_order_version: version,
    });
    links++;
    income.pedido_id = order.id;
    await route.fulfill({ json: { income: { ...income, pedido_vinculo: 'existente' }, order } });
  });
  const regularWrites: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/rpc/sync_write_record')) regularWrites.push(request.postDataJSON().p_table);
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('ingresos');
  await page.getByRole('button', { name: 'Vincular a un pedido' }).click();
  const dialog = page.getByRole('dialog', { name: 'Vincular a un pedido' });
  await dialog.getByRole('combobox').selectOption(order.id);
  await dialog.getByRole('radio', { name: 'Sí, ya está incluido en lo pagado' }).check();
  await expect(dialog.getByText('$560.00', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Vincular ingreso' }).click();
  await expect(page.getByText('Ingreso vinculado. No se registró otro cobro.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Pedido vinculado' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Ingreso existente de prueba' })).toHaveCount(1);
  expect(links).toBe(1);
  expect(regularWrites).not.toContain('ingresos');
});

test('previews IVA inside the collected amount before recording an older payment', async ({ page }) => {
  await login(page);
  const order = salesOrder({
    monto_pagado: 1160,
    estado_pago: 'pagado',
    pagos: [{ id: 'receipt', monto: 1160, formaPago: 'efectivo', fecha: todayString() }],
  });
  await mockSalesList(page, 'pedidos', () => [order]);
  await page.route('**/rest/v1/rpc/register_order_income', async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      p_order: order.id,
      p_iva: true,
      p_legacy_date: null,
      p_legacy_method: null,
    });
    await route.fulfill({
      json: {
        rows: [
          { id: 'fixture-income', pedido_id: order.id, monto_total: 1160, monto: 1000, iva: 160, updated_at: version },
        ],
        created: true,
      },
    });
  });
  await page.goto('pedidos');
  await page.getByRole('button', { name: 'Pagos', exact: true }).click();
  await page.getByRole('button', { name: 'Registrar ingreso', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/efectivo/i)).toBeVisible();
  await expect(dialog.getByText('$1,160.00')).toBeVisible();
  await dialog.getByRole('checkbox', { name: /iva del 16% ya incluido/i }).check();
  await expect(dialog.getByText('$160.00')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Registrar ingreso' })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /no están registrados/i }).check();
  await dialog.getByRole('button', { name: 'Registrar ingreso' }).click();
  await expect(page.getByText('Ingreso registrado.', { exact: true })).toBeVisible();
});

test('a fresh login loads confirmed dashboard balances without waiting for recurring history', async ({ page }) => {
  await isolate(page);
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/rest/v1/recurrentes_log?*', async (route) => {
    await delayed;
    await route.fulfill({ json: [] });
  });
  await mockSalesList(page, 'ingresos', () => [
    {
      id: 'new-device-income',
      fecha: todayString(),
      monto_total: 114841.15,
      monto: 114841.15,
      iva: 0,
      cliente_id: '',
      descripcion: 'Ingreso de primera carga',
      updated_at: version,
    },
  ]);
  try {
    await page.goto('./');
    await page.getByPlaceholder('Email').fill('test@example.invalid');
    await page.getByPlaceholder('Contraseña').fill('isolated-test-password');
    await page.getByRole('button', { name: /iniciar sesión/i }).click();
    await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible();
    const amount = page.getByText('$114,841.15', { exact: true }).first();
    await expect(amount).toBeVisible();
    for (const width of [320, 390, 1024, 1280]) {
      await page.setViewportSize({ width, height: 850 });
      expect(await amount.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
  } finally {
    release();
  }
});

test('only offers a WhatsApp link after confirming the order in the cloud', async ({ page }) => {
  await login(page);
  const order = salesOrder();
  await mockSalesList(page, 'clientes', () => [salesClient]);
  await mockSalesList(page, 'pedidos', () => [order]);
  let published = false;
  await page.route('**/rest/v1/pedidos?*', async (route) => {
    const idFilter = new URL(route.request().url()).searchParams.get('id') || '';
    if (!idFilter.startsWith('eq.')) return route.fallback();
    await route.fulfill({ json: published ? [order] : [] });
  });
  await page.goto('pedidos');
  await expect(page.getByText(order.descripcion)).toBeVisible();
  await page.getByRole('button', { name: 'Más acciones' }).first().click();
  await page.getByRole('button', { name: 'Enviar seguimiento' }).click();
  const dialog = page.getByRole('dialog', { name: 'Compartir seguimiento' });
  await expect(dialog.getByRole('alert')).toContainText('no está disponible');
  await expect(dialog.getByRole('link', { name: 'Abrir WhatsApp' })).toHaveCount(0);
  published = true;
  await dialog.getByRole('button', { name: 'Reintentar' }).click();
  await expect(dialog.getByRole('link', { name: 'Abrir WhatsApp' })).toHaveAttribute(
    'href',
    /^https:\/\/wa\.me\/525512345678\?text=/,
  );
});
test('static build renders login without runtime exceptions', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await isolate(page);
  await page.goto('./');
  await expect(page.getByPlaceholder('Email')).toBeVisible();
  expect(errors).toEqual([]);
});

for (const { path, marker, heading } of [
  { path: 'egresos', marker: 'Egresos Recurrentes', heading: 'Egresos' },
  { path: 'fiscal', marker: 'Resumen mensual para el SAT', heading: 'Declaración Fiscal' },
]) {
  test(`a direct visit to ${path} finishes syncing before its page script arrives`, async ({ page }) => {
    await isolate(page, 'contador');
    const release = Promise.withResolvers<void>();
    let waiting = false;
    // Identify the page by its own copy, independent of Turbopack's generated chunk names.
    await page.route('**/_next/static/chunks/*.js', async (route) => {
      const response = await route.fetch();
      if ((await response.text()).includes(marker)) {
        waiting = true;
        await release.promise;
      }
      await route.fulfill({ response });
    });
    try {
      const session = '#access_token=test-token&refresh_token=test-refresh&expires_in=3600&token_type=bearer';
      await page.goto(path + session, { waitUntil: 'commit' });
      await page.waitForFunction((userId) => sessionStorage.getItem('bordados_boot_synced_' + userId) === '1', id, {
        timeout: 5000,
      });
      expect(waiting).toBe(true);
    } finally {
      release.resolve();
    }
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  });
}

test('pressing Enter twice during login starts only one session', async ({ page }) => {
  await isolate(page);
  const release = Promise.withResolvers<void>();
  let attempts = 0;
  await page.route('**/auth/v1/token?*', async (route) => {
    attempts++;
    await release.promise;
    await route.fallback();
  });
  await page.goto('./');
  await page.getByPlaceholder('Email').fill('test@example.invalid');
  const password = page.getByPlaceholder('Contraseña');
  await password.fill('isolated-test-password');
  try {
    await password.press('Enter');
    await expect(page.getByRole('button', { name: /Cargando/ })).toBeDisabled({ timeout: 3000 });
    await password.press('Enter');
  } finally {
    release.resolve();
  }
  await expect(page.getByRole('link', { name: /^ajustes$/i })).toBeVisible();
  expect(attempts).toBe(1);
});
test('operator can add a customer without leaving an order, a quote or a design', async ({ page }) => {
  await login(page, 'operador');
  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of ['pedidos', 'cotizador', 'disenos']) {
    await page.goto(route);
    if (route === 'pedidos') await page.getByRole('button', { name: '+ Nuevo', exact: true }).click();
    if (route === 'disenos') await page.getByRole('button', { name: /Nuevo Diseño/i }).click();
    const description = page.getByPlaceholder(/Ej: 20 playeras|Ej: Gorras Premium|Ej: Logo Empresa ABC/);
    await description.fill('Gorras para el equipo');
    const customers = page.getByRole('combobox', { name: /^(Seleccionar cliente|Cliente)$/i });
    await customers.selectOption('__new__');
    const dialog = page.getByRole('dialog', { name: 'Nuevo cliente', exact: true });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await customers.selectOption('__new__');
    const name = 'Clienta de ' + route;
    await dialog.getByLabel('Nombre').fill(name);
    await dialog.getByLabel(/Teléfono/).fill('5550100');
    await dialog.getByRole('button', { name: 'Agregar cliente' }).click();
    await expect(customers.locator('option:checked')).toContainText(name);
    await expect(description).toHaveValue('Gorras para el equipo');
    expect(page.context().pages()).toHaveLength(1);
  }
  await page.goto('clientes');
  await expect(page.getByText('No tienes permiso para abrir esta sección')).toBeVisible();
});

test('an empty account makes no invoice success claim and keeps one way to add income', async ({ page }) => {
  await login(page, 'contador');
  await expect(page.getByText(/Todos los registros mayores/)).toHaveCount(0, { timeout: 2000 });
  await page.goto('ingresos');
  const add = page.getByRole('button', { name: /(Nuevo|Agregar) ingreso/i });
  await expect(add).toHaveCount(1, { timeout: 2000 });
  await add.click();
  await page.getByRole('combobox', { name: 'Cliente', exact: true }).selectOption('__new__');
  await expect(page.getByRole('dialog', { name: 'Nuevo cliente' })).toBeVisible();
});

test('operator cannot enter financial pages', async ({ page }) => {
  await login(page, 'operador');
  await page.goto('ingresos');
  await expect(page.getByText('No tienes permiso para abrir esta sección')).toBeVisible();
});
test('accountant cannot enter production pages', async ({ page }) => {
  await login(page, 'contador');
  await page.goto('pedidos');
  await expect(page.getByText('No tienes permiso para abrir esta sección')).toBeVisible();
});
test('public tracking renders without login', async ({ page }) => {
  await isolate(page);
  await page.goto('seguimiento?t=' + 'a'.repeat(48));
  await expect(page.getByText('Pedido publico de prueba')).toBeVisible();
  await expect(page.getByPlaceholder('Contraseña')).toHaveCount(0);
});

test('recovery stays outside business screens and updates the password before returning', async ({
  page,
}, testInfo) => {
  await login(page);
  await page.evaluate((user) => sessionStorage.setItem('studio24_password_recovery_user', user), id);
  let updated = false;
  await page.route('**/auth/v1/user', async (route) => {
    if (route.request().method() === 'PUT') {
      expect(route.request().postDataJSON().password).toBe('synthetic-new-password');
      updated = true;
    }
    await route.fulfill({
      json: {
        id,
        aud: 'authenticated',
        role: 'authenticated',
        email: 'test@example.invalid',
        app_metadata: {},
        user_metadata: {},
      },
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('ajustes');
  await expect(page.getByRole('heading', { name: 'Nueva contrasena' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^ajustes$/i })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('recovery-mobile.png'), fullPage: true });
  await page.getByLabel('Contrasena nueva', { exact: true }).fill('synthetic-new-password');
  await page.getByLabel('Confirmar contrasena', { exact: true }).fill('synthetic-new-password');
  await page.getByRole('button', { name: 'Guardar contrasena' }).click();
  await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('studio24_password_recovery_user'))).toBeNull();
  expect(updated).toBe(true);
});

test('a fresh recovery link opens the password form without loading business data', async ({ page }) => {
  await isolate(page);
  const businessReads: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/rest/v1/')) businessReads.push(request.url());
  });
  await page.goto(
    'ajustes#access_token=test-token&refresh_token=test-refresh&expires_in=3600&token_type=bearer&type=recovery',
  );
  await expect(page.getByRole('heading', { name: 'Nueva contrasena' })).toBeVisible();
  expect(businessReads).toEqual([]);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Nueva contrasena' })).toBeVisible();
  expect(businessReads).toEqual([]);
});

test('invoice linking requires a choice and imports global IVA only once', async ({ page }) => {
  await login(page);
  const date = new Date().toISOString().slice(0, 10);
  const record = {
    id: '30000000-0000-0000-0000-000000000001',
    fecha: date,
    descripcion: 'Gasto sin factura',
    monto: 1000,
    iva: 160,
    monto_total: 1160,
    categoria: 'otro',
    subcategoria: '',
    proveedor_id: '',
    forma_pago: 'transferencia',
    factura: false,
    updated_at: version,
  };
  let releaseRecords!: () => void;
  const recordsReady = new Promise<void>((resolve) => (releaseRecords = resolve));
  await page.route('**/rest/v1/egresos?*', async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.getAll('fecha').includes(`gte.${date.slice(0, 4)}-01-01`)) await recordsReady;
    await route.fulfill({ json: query.has('id') ? [] : [record] });
  });
  const writes: Record<string, unknown>[] = [];
  await page.route('**/rest/v1/rpc/sync_write_record', async (route) => {
    const body = route.request().postDataJSON();
    writes.push(body.p_record);
    await route.fulfill({ json: { ...body.p_record, updated_at: new Date().toISOString() } });
  });
  await page.goto('facturas');
  await expect(page.locator('input[type="file"]')).toBeDisabled();
  releaseRecords();
  await expect(page.locator('input[type="file"]')).toBeEnabled();
  const xml = `<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Fecha="${date}T10:00:00" SubTotal="1000" Total="1160" Moneda="MXN" TipoDeComprobante="I" FormaPago="03">
  <cfdi:Emisor Rfc="SUPPLIER" Nombre="Proveedor"/><cfdi:Receptor Rfc="BUSINESS" Nombre="Negocio" UsoCFDI="G03"/>
  <cfdi:Conceptos><cfdi:Concepto Descripcion="Bordado sintetico"><cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Impuesto="002" Importe="160"/></cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto></cfdi:Conceptos>
  <cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Impuesto="002" Importe="160"/></cfdi:Traslados></cfdi:Impuestos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="AAAAAAAA-1111-2222-3333-BBBBBBBBBBBB"/></cfdi:Complemento></cfdi:Comprobante>`;
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: 'synthetic.xml', mimeType: 'application/xml', buffer: Buffer.from(xml) });
  await expect(page.getByRole('button', { name: 'Procesar todas' })).toBeDisabled();
  await page.getByLabel('Vincular factura').selectOption(record.id);
  await page.getByRole('button', { name: 'Procesar todas' }).click();
  await expect.poll(() => writes.length).toBe(1);
  await expect(page.getByRole('button', { name: /Procesar todas|Procesando/ })).toHaveCount(0);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ id: record.id, iva: 160, monto_total: 1160 });
  // With no available candidates, a second invoice still needs an explicit choice.
  await page.locator('input[type="file"]').setInputFiles({
    name: 'another.xml',
    mimeType: 'application/xml',
    buffer: Buffer.from(xml.replace('AAAAAAAA-1111-2222-3333-BBBBBBBBBBBB', 'CCCCCCCC-1111-2222-3333-DDDDDDDDDDDD')),
  });
  await expect(page.getByRole('button', { name: 'Procesar todas' })).toBeDisabled();
  await page.getByLabel('Vincular factura').selectOption('new');
  await expect(page.getByRole('button', { name: 'Procesar todas' })).toBeEnabled();
});

test('direct collection retries the same operation after a lost response', async ({ page }, testInfo) => {
  await login(page);
  const cliente = { id: 'collection-client', nombre: 'Clienta de prueba', updated_at: version };
  const pedido = {
    id: 'collection-order',
    cliente_id: cliente.id,
    descripcion: 'Pedido de prueba',
    monto_total: 100,
    monto_pagado: 0,
    pagos: [],
    estado: 'pendiente',
    estado_pago: 'pendiente',
    fecha_pedido: '2026-10-22',
    updated_at: version,
  };
  let account: Record<string, unknown> = { cliente, pedidos: [pedido], ingresos: [], advances: [], movements: [] };
  await page.route('**/rest/v1/rpc/get_customer_account', (route) => route.fulfill({ json: account }));
  const calls: {
    p_operation: string;
    p_data: { applicationId: string; amount: number; pedidoId: string; fecha: string };
  }[] = [];
  const genericWrites: unknown[] = [];
  await page.route('**/rest/v1/rpc/sync_write_record', (route) => {
    genericWrites.push(route.request().postDataJSON());
    return route.fulfill({ status: 400, json: { message: 'Use the atomic collection command' } });
  });
  await page.route('**/rest/v1/rpc/collect_order_payment', async (route) => {
    const body = route.request().postDataJSON();
    calls.push(body);
    expect(body.p_data).toMatchObject({ amount: 50, pedidoId: pedido.id, clienteId: cliente.id });
    const advance = {
      id: body.p_operation,
      cliente_id: cliente.id,
      ingreso_id: 'collection-income',
      source: 'new',
      fecha: body.p_data.fecha,
      amount: 50,
      forma_pago: 'transferencia',
      referencia: '',
      notas: '',
      voided_at: null,
    };
    const movement = {
      cliente_id: cliente.id,
      advance_id: advance.id,
      fecha: advance.fecha,
      amount: 50,
      referencia: '',
      notas: '',
    };
    account = {
      cliente,
      pedidos: [
        {
          ...pedido,
          monto_pagado: 50,
          estado_pago: 'parcial',
          pagos: [{ id: body.p_data.applicationId, monto: 50, origen: 'saldo_cliente' }],
        },
      ],
      ingresos: [
        {
          id: advance.ingreso_id,
          cliente_id: cliente.id,
          fecha: advance.fecha,
          descripcion: 'Cobro de prueba',
          monto: 50,
          iva: 0,
          monto_total: 50,
        },
      ],
      advances: [advance],
      movements: [
        { ...movement, id: 'deposit', sequence: 1, kind: 'deposit', operation_id: body.p_operation, pedido_id: null },
        {
          ...movement,
          id: 'application',
          sequence: 2,
          kind: 'apply',
          operation_id: body.p_data.applicationId,
          pedido_id: pedido.id,
          pedido_descripcion: pedido.descripcion,
        },
      ],
    };
    if (calls.length === 1) await route.abort('failed');
    else await route.fulfill({ json: account });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`clientes/cuenta?cliente=${cliente.id}&accion=cobro&pedido=${pedido.id}`);
  const dialog = page.getByRole('dialog', { name: 'Registrar cobro de pedido' });
  await expect(dialog.getByLabel('Importe (MXN)')).toBeEnabled();
  await dialog.getByLabel('Importe (MXN)').fill('50');
  await dialog.getByRole('checkbox').check();
  await page.screenshot({ path: testInfo.outputPath('collection-mobile.png'), fullPage: true });
  await dialog.getByRole('button', { name: 'Confirmar movimiento' }).click();
  await dialog.getByRole('button', { name: 'Reintentar confirmacion' }).click();
  await expect(dialog).toHaveCount(0);
  expect(calls).toHaveLength(2);
  expect(calls[1]).toEqual(calls[0]);
  expect(genericWrites).toEqual([]);
  await expect(page.locator('dl > div').filter({ hasText: 'Total ingresado' }).locator('dd')).toHaveText('$50.00');
  await expect(page.locator('dl > div').filter({ hasText: 'Saldo a favor disponible' }).locator('dd')).toHaveText(
    '$0.00',
  );
  await expect(page.locator('dl > div').filter({ hasText: 'Pendiente de pedidos' }).locator('dd')).toHaveText('$50.00');
  await page.getByRole('tab', { name: 'Ingresos', exact: true }).click();
  await expect(page.getByText('Cobro de prueba', { exact: true })).toHaveCount(1);
});

test('customer directory paginates aggregates and fits desktop and mobile', async ({ page }, testInfo) => {
  await login(page);
  const pages: number[] = [];
  await page.route('**/rest/v1/rpc/get_customer_directory', async (route) => {
    const query = route.request().postDataJSON();
    pages.push(query.p_page);
    await route.fulfill({
      json: {
        total: 51,
        registered: 60,
        rows: Array.from({ length: query.p_page ? 1 : 50 }, (_, i) => ({
          id: `directory-${query.p_page * 50 + i}`,
          nombre: `Clienta ${query.p_page * 50 + i + 1}`,
          telefono: '',
          email: '',
          created_at: version,
          updated_at: version,
          income_count: 3,
          income_cents: 395000,
          order_count: 2,
          active_order_count: 1,
          pending_cents: 10000,
        })),
      },
    });
  });
  await page.goto('clientes');
  await expect(page.getByRole('article')).toHaveCount(50);
  await page.getByRole('button', { name: 'Página siguiente' }).click();
  await expect(page.getByRole('article', { name: 'Clienta 51' })).toBeVisible();
  expect(pages).toContain(1);
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.getByRole('link', { name: 'Registrar adelanto', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`directory-${width}.png`), fullPage: true });
  }
});
test('PDF exports remain available after dependency security updates', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await login(page);
  const cliente = { id: 'pdf-client', nombre: 'Cliente PDF', telefono: '', email: '', updated_at: version };
  const pedido = {
    id: 'pdf-order',
    cliente_id: cliente.id,
    descripcion: 'Uniformes de prueba',
    concepto: 'solo_bordado',
    piezas: 2,
    precio_unitario: 50,
    monto_total: 100,
    monto_pagado: 0,
    costo_materiales: 0,
    estado: 'pendiente',
    estado_pago: 'pendiente',
    pagos: [],
    fotos: [],
    inventario_usado: [],
    maquina: '',
    archivo_diseno: '',
    checklist: {},
    fecha_pedido: '2026-10-22',
    fecha_entrega: '2026-10-25',
    fecha_entrega_real: '',
    urgente: false,
    notas: '',
    updated_at: version,
  };
  // List readers continue until the cursor reaches an empty page.
  await page.route('**/rest/v1/clientes?*', (route) => {
    const after = new URL(route.request().url()).searchParams.get('id')?.startsWith('gt.');
    return route.fulfill({ json: after ? [] : [cliente] });
  });
  await page.route('**/rest/v1/pedidos?*', (route) => {
    const after = new URL(route.request().url()).searchParams.get('id')?.startsWith('gt.');
    return route.fulfill({
      json: after ? [] : [pedido],
      headers: { 'content-range': after ? '*/1' : '0-0/1', 'access-control-expose-headers': 'content-range' },
    });
  });
  await page.route('**/rest/v1/rpc/get_order_summary', (route) =>
    route.fulfill({
      json: {
        activeCount: 1,
        activeTotal: 100,
        statuses: { pendiente: 1 },
        payments: { pendiente: { count: 1, total: 100, paid: 0 } },
      },
    }),
  );
  await page.route('**/rest/v1/rpc/get_customer_account', (route) =>
    route.fulfill({
      json: { cliente, advances: [], movements: [], ingresos: [], pedidos: [pedido] },
    }),
  );
  const downloadPdf = async (name: string, action: () => Promise<void>) => {
    const pending = page.waitForEvent('download');
    await action();
    const download = await pending;
    expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
    const path = testInfo.outputPath(`${name}.pdf`);
    await download.saveAs(path);
    const bytes = await readFile(path);
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(1000);
  };
  await page.goto('cotizador');
  const download = page.getByRole('button', { name: 'Descargar PDF', exact: true });
  await expect(download).toBeDisabled({ timeout: 2500 });
  await page.getByPlaceholder('Ej: Gorras Premium').fill('Gorras bordadas');
  await page.getByRole('spinbutton').nth(0).fill('10');
  await page.getByRole('spinbutton').nth(1).fill('100');
  await page.getByRole('checkbox', { name: /Incluir IVA/ }).check();
  await page.getByRole('button', { name: 'USD', exact: true }).click();
  const rate = page.getByRole('spinbutton').last();
  await rate.fill('0');
  await expect(download).toBeDisabled();
  await expect(page.getByText(/∞|NaN/)).toHaveCount(0);
  await rate.fill('17.5');
  await page.setViewportSize({ width: 320, height: 800 });
  for (const name of ['Cantidad', 'Precio']) {
    const field = page.getByRole('spinbutton', { name });
    expect(await field.evaluate((el) => el.clientWidth >= el.scrollWidth && el.clientWidth > 0)).toBe(true);
  }
  await expect(page.getByText(/USD.*66[.]29/).first()).toBeVisible();
  await page.getByPlaceholder('Ej: Gorras Premium').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const amountLink = page.getByRole('link', { name: /Total MXN.*1,160.00/ });
  await expect(amountLink).toBeInViewport({ ratio: 1, timeout: 2000 });
  await amountLink.click();
  await expect(download).toBeInViewport({ ratio: 1 });
  await downloadPdf('cotizacion', () => download.click());
  const content = (await readFile(testInfo.outputPath('cotizacion.pdf'))).toString('latin1');
  for (const word of ['Gorras bordadas', '1,000.00', '160.00', '1,160.00', 'MXN', 'USD', '66.29', '17.5'])
    expect(content).toContain(word);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          document.body.dataset.copied = text;
        },
      },
    });
    window.open = (url) => {
      document.body.dataset.draft = new URL(String(url)).searchParams.get('text') || '';
      return null;
    };
  });
  await page.getByRole('button', { name: 'Copiar texto' }).click();
  await page.getByRole('button', { name: 'WhatsApp', exact: true }).click();
  for (const key of ['copied', 'draft']) {
    const message = await page.locator('body').getAttribute('data-' + key);
    expect(message).toContain('Total: $1,160.00 MXN');
    expect(message).toContain('Referencia USD $66.29 · 17.5 MXN/USD');
    expect(message).not.toMatch(/adjunt|PDF/i);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('fiscal');
  await downloadPdf('fiscal', () => page.getByRole('button', { name: 'PDF', exact: true }).click());
  await page.goto('pedidos');
  await page.getByRole('button', { name: 'Más acciones', exact: true }).click();
  await downloadPdf('orden', () => page.getByRole('button', { name: 'Imprimir orden', exact: true }).click());
  await page.goto(`clientes/cuenta?cliente=${cliente.id}`);
  await expect(page.getByRole('heading', { name: 'Cliente PDF', exact: true })).toBeVisible();
  await downloadPdf('estado-cuenta', () => page.getByRole('button', { name: 'PDF', exact: true }).click());
  expect(errors).toEqual([]);
});
test('cached records survive navigation without repeating the auth screen', async ({ page }) => {
  await login(page);
  await page.goto('egresos');
  await expect(page.getByRole('heading', { name: /^egresos$/i })).toBeVisible();
  await expect(page.getByRole('button', { name: 'FINANZAS', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('link', { name: /^ingresos$/i }).click();
  await expect(page.getByRole('heading', { name: /^ingresos$/i })).toBeVisible();
  await expect(page.getByText('Conectando con Studio 24...')).toHaveCount(0);
});

test('conflicts remain visible and require an explicit choice', async ({ page }, testInfo) => {
  await login(page);
  await page.evaluate(() => {
    const item = { id: 'local-test', nombre: 'Cambio pendiente' };
    localStorage.setItem('bordados_clientes', JSON.stringify([item]));
    localStorage.setItem(
      'bordados_sync_queue',
      JSON.stringify([
        {
          id: 'conflict-test-operation',
          table: 'clientes',
          localKey: 'bordados_clientes',
          action: 'upsert',
          recordId: item.id,
          payload: item,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          attempts: 1,
          lastError: 'CONFLICT: registro eliminado',
        },
      ]),
    );
    window.dispatchEvent(new Event('studio24:sync-queue'));
  });
  await page.getByRole('button', { name: /Revisar clientes/ }).click();
  await expect(page.getByRole('dialog', { name: 'Conflicto de sincronizacion' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Usar cambio local' })).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath('conflict-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath('conflict-mobile.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Usar nube' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('bordados_sync_queue') || '[]').length)).toBe(0);
});

test('a cold financial query failure does not display unconfirmed zero balances', async ({ page }) => {
  await login(page);
  await page.evaluate(() => localStorage.removeItem('bordados_egresos'));
  await page.route('**/rest/v1/egresos?*', (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"isolated outage"}' }),
  );
  await page.goto('egresos');
  await expect(page.getByText(/Datos sin confirmar/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reintentar consulta' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^egresos$/i })).toBeHidden();
});

test('collections includes delivered debts and prepares a WhatsApp draft on mobile', async ({ page }, testInfo) => {
  await login(page);
  await page.route('**/rest/v1/rpc/get_collections', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        total: 2,
        totalPending: 630,
        overduePending: 600,
        overdueCount: 1,
        followupCount: 1,
        rows: [
          {
            id: 'collection-order',
            cliente_id: 'client',
            cliente_nombre: 'Clienta de prueba',
            cliente_telefono: '4441234567',
            descripcion: 'Uniformes entregados',
            estado: 'entregado',
            monto_total: 1000,
            monto_pagado: 400,
            pending: 600,
            payment_due_date: '2026-10-01',
            next_followup_date: '2026-10-10',
            collection_notes: 'Confirmar fecha de pago',
            pagos: [],
            fecha_pedido: '2026-09-01',
            updated_at: version,
          },
          {
            id: 'orphan-order',
            cliente_id: 'missing-client',
            cliente_nombre: null,
            cliente_telefono: null,
            descripcion: 'Pedido con cliente no disponible',
            estado: 'aprobado',
            monto_total: 30,
            monto_pagado: 0,
            pending: 30,
            pagos: [],
            fecha_pedido: '2026-09-01',
            updated_at: version,
          },
        ],
      }),
    }),
  );
  await page.goto('cobranza');
  await expect(page.getByRole('heading', { name: 'Cobranza' })).toBeVisible();
  await expect(page.getByText('Uniformes entregados')).toBeVisible();
  await expect(page.getByText('Cliente no disponible', { exact: true })).toBeVisible();
  await expect(page.locator('a[href*="missing-client"]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'WhatsApp a Clienta de prueba' })).toHaveAttribute(
    'href',
    /wa.me\/524441234567/,
  );
  await page.getByRole('button', { name: 'Seguimiento de Uniformes entregados' }).click();
  await expect(page.getByLabel('Vencimiento de pago')).toHaveValue('2026-10-01');
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath('collections-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Abrir menú' })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'WhatsApp a Clienta de prueba' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Seguimiento de Uniformes entregados' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('collections-mobile.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('order pagination requests only the selected server page and preserves global totals', async ({ page }) => {
  await login(page);
  const offsets: number[] = [];
  await page.route('**/rest/v1/pedidos?*', async (route) => {
    const url = new URL(route.request().url());
    const offset = Number(url.searchParams.get('offset') || 0);
    offsets.push(offset);
    const rows = Array.from({ length: Math.min(50, 52 - offset) }, (_, index) => ({
      id: `order-${offset + index}`,
      cliente_id: '',
      descripcion: `Pedido paginado ${offset + index + 1}`,
      piezas: 1,
      precio_unitario: 1000,
      monto_total: 1000,
      monto_pagado: 0,
      pagos: [],
      estado: 'pendiente',
      estado_pago: 'pendiente',
      urgente: false,
      fecha_pedido: '2026-10-01',
      updated_at: version,
    }));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: {
        'content-range': `${offset}-${offset + rows.length - 1}/52`,
        'access-control-expose-headers': 'content-range',
      },
      body: JSON.stringify(rows),
    });
  });
  await page.route('**/rest/v1/rpc/get_order_summary', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        activeCount: 52,
        activeTotal: 52000,
        statuses: { pendiente: 52 },
        payments: { pendiente: { count: 52, total: 52000, paid: 0 } },
      }),
    }),
  );
  await page.goto('pedidos');
  await page.getByRole('button', { name: 'Lista', exact: true }).click();
  await expect(page.getByText('1–50 de 52')).toBeVisible();
  expect(offsets).not.toContain(50);
  await page.getByRole('button', { name: 'Página siguiente' }).click();
  await expect(page.getByText('51–52 de 52')).toBeVisible();
  await expect(page.getByText('Pedido paginado 52', { exact: true })).toBeVisible();
  expect(offsets).toContain(50);
});

test('reports reserve only earned net receipts and show outstanding advances separately', async ({
  page,
}, testInfo) => {
  await login(page);
  const year = new Date().getFullYear();
  const fecha = `${year}-10-02`;
  const income = [
    {
      id: 'advance-income',
      descripcion: 'Adelanto',
      fecha,
      monto: 1000,
      monto_total: 1000,
      iva: 0,
      factura: false,
      concepto: 'otro',
    },
    {
      id: 'sale-income',
      descripcion: 'Venta',
      fecha,
      monto: 500,
      monto_total: 500,
      iva: 0,
      factura: false,
      concepto: 'otro',
    },
  ];
  const expense = [
    {
      id: 'expense',
      descripcion: 'Materiales',
      fecha,
      monto: 100,
      monto_total: 116,
      iva: 16,
      factura: true,
      categoria: 'insumos',
    },
  ];
  for (const [table, rows] of [
    ['ingresos', income],
    ['egresos', expense],
  ] as const) {
    await page.route(`**/rest/v1/${table}?*`, async (route) => {
      const url = new URL(route.request().url());
      const after = url.searchParams.get('id')?.replace(/^gt\./, '') || '';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(rows.filter((row) => row.id > after)),
      });
    });
  }
  await page.route('**/rest/v1/rpc/get_advance_report', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        Array.from({ length: 12 }, (_, index) => ({
          month: `${year}-${String(index + 1).padStart(2, '0')}`,
          received: index === 9 ? 1000 : 0,
          receivedNet: index === 9 ? 1000 : 0,
          appliedNet: 0,
          available: index >= 9 ? 1000 : 0,
          assigned: 0,
        })),
      ),
    }),
  );
  await page.goto('reportes');
  await expect(page.getByText('Adelantos recibidos en el periodo')).toBeVisible();
  await expect(page.getByText('$1,500.00', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('$400.00', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('$40.00', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('$8.00', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('2 ingresos', { exact: true })).toBeVisible({ timeout: 2000 });
  await expect(page.getByText(/ventas del año|promedio por venta/i)).toHaveCount(0);
  await expect(page.getByText('Ingreso promedio')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('operating-report-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath('operating-report-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 320, height: 844 });
  for (const title of ['Ingresos por concepto', 'Egresos por categoría']) {
    const section = page.getByRole('region', { name: title });
    await section.scrollIntoViewIfNeeded();
    await expect(section.getByText('100%')).toBeInViewport({ ratio: 1 });
    await expect(section.getByText(title.startsWith('I') ? '$1,500.00' : '$116.00')).toBeInViewport({ ratio: 1 });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
