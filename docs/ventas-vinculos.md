# De la cotización al cobro

Cada cobro se registra una vez. Para explicar un saldo, abre la cuenta de la clienta y revisa los movimientos.

1. **Cotiza en pesos.** Captura cantidad y precio unitario. Si usas USD, escribe los pesos por dólar. El PDF y el texto muestran esa referencia. El historial guarda el importe en MXN. Al volver a abrir la cotización, captura de nuevo el tipo de cambio si lo necesitas.
2. **Crea el pedido desde Historial.** Confirma la clienta. Puedes darla de alta con su nombre y un teléfono opcional sin salir del formulario. Si ya hay pedido, usa **Ver pedido**. Para cambiar la cotización original antes de convertirla, ábrela desde el historial y verifica el folio del botón **Actualizar**.
3. **Revisa Ingresos antes de registrar un cobro.** Si ya aparece, vincúlalo al pedido. Indica si ese monto ya figura en lo pagado. Si falta aplicarlo, bajará el saldo pendiente. Para utilizar un adelanto, abre [Cuenta y movimientos](customer-accounts.md).
4. **En Pedidos → Pagos**, registra únicamente cobros previos que falten en Ingresos. Conserva fecha y método. Si el cobro de $1,160 incluye IVA al 16 %, el desglose es $1,000 más $160. Esta acción no emite un CFDI.

## Publicación y recuperación

Pages y Supabase se actualizan por separado. En una instalación nueva, verifica el respaldo y aplica [la migración de vínculos](../supabase/migrations/20261118192033_quote_orders_and_income_links.sql) antes de publicar la interfaz. Ensaya con PostgreSQL y el navegador aislado. Después de publicar, comprueba las rutas con una sesión real sin insertar cobros de prueba.

La migración conserva los registros e importes históricos. Cada vínculo requiere confirmación. Si un respaldo contiene vínculos que faltan en la base, sigue el [procedimiento de restauración del esquema compatible](business-backups.md). Reimportar cobros individuales puede duplicarlos.
