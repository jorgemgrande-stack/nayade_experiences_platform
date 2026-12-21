/**
 * Datos sintéticos MÍNIMOS para las pantallas que el laboratorio A medía como «sin datos» (solo CI / laboratorio; nunca producción).
 * Se activan con LAB_DATOS_MINIMOS=true (entrada `datos_minimos` del flujo). Todo lleva la marca [LAB] y no hay datos reales.
 * Vía real del producto (mutaciones tRPC) siempre que existe una alta de interfaz; SQL de laboratorio solo para lo que en producto
 * entra por importación de ficheros (movimientos bancarios, operaciones de datáfono). Mejor esfuerzo: un alta que falla se cuenta y se avisa,
 * y no tumba la pila. La BD del laboratorio es nueva en cada ejecución, así que no hay colisiones.
 *
 * Tandas: 1 = Contabilidad, Personal, Restaurant-net, Marketing. Las siguientes tandas se añaden como funciones nuevas.
 */
type R = { status: number; text: string; json: any };
type Ess = { m(co: any, proc: string, input?: unknown, cookie?: string): Promise<R>; q(co: any, proc: string, input?: unknown, cookie?: string): Promise<R>; sql(co: any, q: string, params?: unknown[]): Promise<any[]> };

export async function seedMinimos(ess: Ess, co: "a" | "b", ck: string) {
  const rep = { ok: 0, fallos: [] as string[] };
  const out = (r: R) => r.json?.result?.data?.json;
  const m = async (proc: string, input: unknown) => {
    const r = await ess.m(co, proc, input, ck);
    if (r.status === 200) rep.ok++; else rep.fallos.push(`${proc}: ${r.status} ${r.text.slice(0, 160)}`);
    return r.status === 200 ? out(r) : undefined;
  };
  const sql = async (what: string, q: string, params: unknown[] = []) => {
    try { await ess.sql(co, q, params); rep.ok++; } catch (e) { rep.fallos.push(`SQL ${what}: ${String(e).slice(0, 160)}`); }
  };
  const first = async (q: string) => (await ess.sql(co, q).catch(() => []))[0]?.id as number | undefined;
  const hoy = new Date();
  const dia = (d: number) => new Date(hoy.getTime() - d * 86_400_000).toISOString().slice(0, 10);
  const periodo = hoy.toISOString().slice(0, 7);

  // ── Contabilidad: centros de coste, categorías, proveedores, gastos y recurrentes ─────────────
  const cc = await m("financial.costCenters.create", { name: "[LAB] Centro de coste general", description: "Dato de laboratorio" });
  const cat = await m("financial.categories.create", { name: "[LAB] Suministros", description: "Dato de laboratorio" });
  const prov = await m("financial.suppliers.create", { name: "[LAB] Proveedor de ejemplo", fiscalName: "Proveedor de Ejemplo SL", vatNumber: "B00000099", email: "proveedor-lab@lab.invalid" });
  if (cc?.id && cat?.id) {
    const gastos = [["[LAB] Factura de suministros", "121.00", "transfer", "justified"], ["[LAB] Material de oficina", "36.30", "card", "pending"], ["[LAB] Pago en efectivo", "18.15", "cash", "accounted"]] as const;
    for (const [i, [concepto, importe, metodo, estado]] of gastos.entries()) {
      await m("financial.expenses.create", { date: dia(3 + i * 9), concept: concepto, amount: importe, categoryId: cat.id, costCenterId: cc.id, supplierId: prov?.id ?? null, paymentMethod: metodo, status: estado, taxRate: "21", isOperational: true });
    }
    await m("financial.recurring.create", { concept: "[LAB] Alquiler mensual", amount: "450.00", categoryId: cat.id, costCenterId: cc.id, supplierId: prov?.id ?? null, recurrenceType: "monthly", nextExecutionDate: dia(-20), isOperational: true });
  }
  // Movimientos bancarios y operaciones de datáfono: en el producto entran por importación de ficheros; aquí, SQL de laboratorio
  await sql("bank_movements", "INSERT INTO bank_movements (import_id, fecha, fecha_valor, movimiento, mas_datos, importe, saldo, duplicate_key, status, conciliation_status) VALUES (1, ?, ?, '[LAB] Transferencia recibida', 'Dato de laboratorio', 242.00, 5242.00, 'lab-bm-1', 'pendiente', 'pendiente'), (1, ?, ?, '[LAB] Recibo suministros', 'Dato de laboratorio', -121.00, 5121.00, 'lab-bm-2', 'pendiente', 'pendiente')", [dia(5), dia(5), dia(2), dia(2)]);
  await sql("card_terminal_operations", "INSERT INTO card_terminal_operations (operation_datetime, operation_number, commerce_code, terminal_code, operation_type, amount, card, authorization_code, linked_entity_type, status, duplicate_key) VALUES (NOW(), 'LAB-0001', 'LAB', 'T1', 'VENTA', 60.50, '************1111', 'LAB001', 'none', 'pendiente', 'lab-ct-1'), (NOW(), 'LAB-0002', 'LAB', 'T1', 'VENTA', 24.20, '************2222', 'LAB002', 'none', 'pendiente', 'lab-ct-2')");
  await sql("card_terminal_batches", "INSERT INTO card_terminal_batches (batch_date, commerce_code, terminal_code, total_sales, total_net, operation_count, status) VALUES (?, 'LAB', 'T1', 84.70, 84.70, 2, 'pending')", [dia(1)]);

  // ── Personal: empleado, nómina, bonus, fichaje y remesa del mes ───────────────────────────────
  const emp = await m("hr.employees.create", { fullName: "[LAB] Empleada de ejemplo", dni: "00000000T", email: "empleada-lab@lab.invalid", phone: "600000000", contractType: "indefinido", contractStart: dia(200), position: "Recepción", department: "Operaciones", weeklyHours: 40, irpfPercent: 12, isActive: true });
  const empId = emp?.id ?? (await first("SELECT id FROM hr_employees LIMIT 1"));
  if (empId) {
    await m("hr.payslips.upsert", { employeeId: empId, period: periodo, grossSalary: 1800, irpfAmount: 216, ssEmployee: 114.3, notes: "[LAB] Nómina de laboratorio" });
    await m("hr.bonus.create", { employeeId: empId, type: "bonus", amount: 100, irpfAmount: 12, concept: "[LAB] Bonus de laboratorio" });
    await m("hr.timeClock.adminCreate", { employeeId: empId, clockInAt: new Date(hoy.getTime() - 9 * 3_600_000).toISOString(), clockOutAt: new Date(hoy.getTime() - 1 * 3_600_000).toISOString(), notes: "[LAB]" });
  }
  await m("hr.batches.openMonth", { period: periodo });

  // ── Restaurant-net: restaurante, sala, mesas, carta y partidas de cocina ──────────────────────
  const rest = await m("restaurants.adminCreate", { slug: "restaurante-lab", name: "[LAB] Restaurante de ejemplo", shortDesc: "Dato de laboratorio", cuisine: "Mediterránea", acceptsOnlineBooking: false });
  const restId = (rest?.id ?? rest?.restaurantId ?? (await first("SELECT id FROM restaurants WHERE slug = 'restaurante-lab'"))) as number | undefined;
  if (restId) {
    const room = await m("restaurantNet.createRoom", { restaurantId: restId, name: "[LAB] Salón principal", kind: "salon" });
    const roomId = (room?.id ?? (await first("SELECT id FROM restaurant_rooms LIMIT 1"))) as number | undefined;
    if (roomId) for (const [i, code] of ["M1", "M2", "M3"].entries()) await m("restaurantNet.createTable", { roomId, code, shape: i === 1 ? "round" : "square", capacity: 4, posX: 60 + i * 120, posY: 80 });
    await m("restaurantNet.upsertMenuItem", { restaurantId: restId, name: "[LAB] Ensalada de la casa", description: "Dato de laboratorio", category: "Entrantes", price: 9.5, taxRate: 10, station: "frio" });
    await m("restaurantNet.upsertMenuItem", { restaurantId: restId, name: "[LAB] Arroz del día", description: "Dato de laboratorio", category: "Principales", price: 16, taxRate: 10, station: "caliente" });
    await m("restaurantNet.upsertStation", { restaurantId: restId, name: "frio", tone: "neutral", slaMinutes: 10 });
    await m("restaurantNet.upsertStation", { restaurantId: restId, name: "caliente", tone: "neutral", slaMinutes: 15 });
    const mesa = await first("SELECT id FROM restaurant_tables ORDER BY id LIMIT 1");
    if (mesa) await m("restaurantNet.openOrder", { tableId: mesa, guests: 2, customerName: "[LAB] Mesa de laboratorio" });
  }

  // ── Marketing: cupón, consulta GEO, palabra clave SEO y canal multicanal ──────────────────────
  await m("discounts.create", { code: "LAB10", name: "[LAB] Cupón del 10 %", description: "Dato de laboratorio", discountPercent: 10, maxUses: 100 });
  await m("geoControl.upsertQuery", { queryText: "[LAB] mejor escuela de esquí del valle", intent: "non_branded", priority: 2 });
  await m("seoControl.upsertKeyword", { keyword: "[LAB] clases de esquí", targetUrl: null });
  await m("multichannel.upsertChannel", { name: "[LAB] Canal de ejemplo", kind: "marketplace", provider: "generic", commissionPct: 15, commissionFixedCents: 0, settlementDays: 7 });
  // ── Tanda 2: venta de referencia (reserva pagada + factura + operativa + transacción, sin pasarela ni correo) y Configuración ──
  const prod = await first("SELECT id FROM products ORDER BY id LIMIT 1");
  if (prod) {
    for (const [i, metodo] of (["efectivo", "transferencia", "otro"] as const).entries()) {
      await m("crm.reservations.createManual", { customerName: `[LAB] Cliente venta ${i + 1}`, customerEmail: `venta-lab-${i + 1}@lab.invalid`, productId: prod, productName: "Producto de laboratorio", bookingDate: dia(-i * 3), people: 2, amountTotal: 48.4, amountPaid: 48.4, paymentMethod: metodo, channel: "VENTA_DELEGADA", sendConfirmationEmail: false });
    }
  }
  await m("hr.settings.update", { ssCompanyPercent: 31.4, defaultHolidayDays: 22, defaultWeeklyHours: 40, irpfDefaultPercent: 15 });
  await m("crm.leads.setConsentPolicy", { retentionMonths: 24, destinations: { newsletter: true, analytics: false } });
  await m("cms.updateSiteSettings", { settings: { businessName: "Empresa Lab SL", businessPhone: "+34000000000", businessEmail: "info@lab.invalid", businessAddress: "Calle Ejemplo 1", paymentVat: "21" } });
  // Credenciales FALSAS en la bóveda (nunca se llama a integrations.test: no sondea a ningún proveedor)
  await m("integrations.save", { provider: "brevo_marketing", values: { apiKey: "xkeysib-labfalsa0000000000000000" } });
  return rep;
}
