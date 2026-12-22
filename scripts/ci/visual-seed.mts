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
    if (r.status === 200) rep.ok++; else rep.fallos.push(`${proc}: ${r.status} ${r.text.slice(0, 220)}`);
    console.log(`[seed] ${r.status === 200 ? "ok   " : "FALLA"} ${proc} ${r.status}`);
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
    const roomId = (room?.id ?? (await first("SELECT id FROM dining_rooms LIMIT 1"))) as number | undefined;
    if (roomId) for (const [i, code] of ["M1", "M2", "M3"].entries()) await m("restaurantNet.createTable", { roomId, code, shape: i === 1 ? "round" : "square", capacity: 4, posX: 60 + i * 120, posY: 80 });
    await m("restaurantNet.upsertMenuItem", { restaurantId: restId, name: "[LAB] Ensalada de la casa", description: "Dato de laboratorio", category: "Entrantes", price: 9.5, taxRate: 10, station: "frio" });
    await m("restaurantNet.upsertMenuItem", { restaurantId: restId, name: "[LAB] Arroz del día", description: "Dato de laboratorio", category: "Principales", price: 16, taxRate: 10, station: "caliente" });
    await m("restaurantNet.upsertStation", { restaurantId: restId, name: "frio", tone: "neutral", slaMinutes: 10 });
    await m("restaurantNet.upsertStation", { restaurantId: restId, name: "caliente", tone: "neutral", slaMinutes: 15 });
    const mesa = await first("SELECT id FROM dining_tables ORDER BY id LIMIT 1");
    if (mesa) await m("restaurantNet.openOrder", { tableId: mesa, guests: 2, customerName: "[LAB] Mesa de laboratorio" });
  }

  // ── Marketing: cupón, consulta GEO, palabra clave SEO y canal multicanal ──────────────────────
  await m("discounts.create", { code: "LAB10", name: "[LAB] Cupón del 10 %", description: "Dato de laboratorio", discountPercent: 10, maxUses: 100 });
  await m("geoControl.upsertQuery", { queryText: "[LAB] mejor escuela de esquí del valle", intent: "non_branded", priority: 2 });
  await m("seoControl.upsertKeyword", { keyword: "[LAB] clases de esquí", targetUrl: null });
  await m("multichannel.upsertChannel", { name: "[LAB] Canal de ejemplo", kind: "marketplace", provider: "generic", commissionPct: 15, commissionFixedCents: 0, settlementDays: 7 });
  // ── Tanda 2: venta de referencia (reserva pagada + factura + operativa + transacción, sin pasarela ni correo) y Configuración ──
  const prod = await first("SELECT id FROM experiences ORDER BY id LIMIT 1");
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
  await seedTanda3({ ess, co, ck, rep, m, sql, first, dia, hoy, periodo, prod });
  return rep;
}

/**
 * Tanda 3 (laboratorio A, solo con LAB_DATOS_MINIMOS=true): resto de módulos con la vía real del producto.
 * Reglas: nada que envíe correo, cobre o llame a un tercero (sin `integrations.test`, `sendNow`, `sendEmail`, pasarela, IA ni IMAP).
 * Todo con la marca [LAB] y correos @lab.invalid. Mejor esfuerzo: un alta que falla se cuenta y se avisa, no tumba la pila.
 */
async function seedTanda3(c: { ess: Ess; co: "a" | "b"; ck: string; rep: { ok: number; fallos: string[] }; m: (p: string, i: unknown) => Promise<any>; sql: (w: string, q: string, p?: unknown[]) => Promise<void>; first: (q: string) => Promise<number | undefined>; dia: (d: number) => string; hoy: Date; periodo: string; prod?: number }) {
  const { m, sql, first, dia, prod } = c;
  const idOf = (r: any) => (r?.id ?? r?.insertId ?? r?.[0]?.id) as number | undefined;
  const cat = await first("SELECT id FROM categories ORDER BY id LIMIT 1");
  const loc = await first("SELECT id FROM locations ORDER BY id LIMIT 1");

  // ── CRM: etiquetas, propuesta, presupuesto directo (sin enviar), factura directa, anulación manual ─────────
  await m("crmTags.create", { name: "[LAB] VIP", color: "azul" });
  await m("crmTags.create", { name: "[LAB] Grupo", color: "verde" });
  const lead = await first("SELECT id FROM leads ORDER BY id LIMIT 1");
  if (lead) await m("proposals.create", { leadId: lead, title: "[LAB] Propuesta de ejemplo", mode: "configurable", items: [{ description: "Servicio de laboratorio", quantity: 1, unitPrice: 100, total: 100 }], subtotal: 82.64, tax: 17.36, total: 100, currency: "EUR" });
  const quoteId = idOf(await m("crm.quotes.createDirect", { clientName: "[LAB] Cliente presupuesto", clientEmail: "presupuesto-lab@lab.invalid", title: "[LAB] Presupuesto de ejemplo", items: [{ description: "Servicio de laboratorio", quantity: 1, unitPrice: 100, total: 100, taxRate: 21 }], subtotal: 82.64, discount: 0, taxRate: 21, total: 100, sendNow: false }));
  if (quoteId) await m("crm.pendingPayments.create", { quoteId, clientName: "[LAB] Cliente presupuesto", clientEmail: "presupuesto-lab@lab.invalid", productName: "[LAB] Servicio pendiente", amountCents: 5000, dueDate: dia(-7), reason: "Resto del pago" });
  await m("crm.invoices.createDirect", { client: { name: "[LAB] Cliente directo", email: "directo-lab@lab.invalid", nif: "B00000055" }, lines: [{ description: "Servicio de laboratorio", quantity: 1, unitPrice: 100, taxRate: 21 }], pricesIncludeTax: false });
  await m("cancellations.createManualRequest", { fullName: "[LAB] Cliente anulación", email: "anulacion-lab@lab.invalid", activityDate: dia(-5), reason: "otra" });

  // ── Tienda → Pedidos: solo alta pública con pasarela; SQL de laboratorio con canal ONLINE_DIRECTO ─────────
  if (prod) {
    const ahora = Date.now();
    for (const [i, st] of (["paid", "pending_payment", "cancelled"] as const).entries()) {
      await sql(`reservations online ${i}`, "INSERT INTO reservations (product_id, product_name, booking_date, people, amount_total, amount_paid, status, customer_name, customer_email, merchant_order, reservation_number, channel, created_at, updated_at) VALUES (?, ?, ?, 2, 4840, ?, ?, ?, ?, ?, ?, 'ONLINE_DIRECTO', ?, ?)", [prod, "Producto de laboratorio", dia(-7 - i), st === "paid" ? 4840 : 0, st, `[LAB] Pedido tienda ${i + 1}`, `tienda-lab-${i + 1}@lab.invalid`, `LAB00000000${i + 1}`, `RES-LAB-${i + 1}`, ahora - i * 3_600_000, ahora - i * 3_600_000]);
    }
  }

  // ── TPV: producto presencial, caja, sesión abierta y una venta en efectivo con importe ≠ 0 ────────────
  if (cat && loc) await m("products.create", { slug: "producto-tpv-lab", title: "[LAB] Producto TPV", categoryId: cat, locationId: loc, basePrice: "12.10", taxRate: "21", productType: "own", isPresentialSale: true });
  const tpvProd = await first("SELECT id FROM experiences WHERE slug = 'producto-tpv-lab'");
  const reg = idOf(await m("tpv.createRegister", { name: "[LAB] Caja principal" }));
  let ses: number | undefined;
  if (reg) {
    const s = await m("tpv.openSession", { registerId: reg, openingAmount: 100, idempotencyKey: "lab-open-0001" });
    ses = idOf(s) ?? s?.sessionId;
  }
  if (ses && tpvProd) {
    await m("tpv.createSale", { sessionId: ses, items: [{ productType: "experience", productId: tpvProd, productName: "[LAB] Producto TPV", quantity: 2, unitPrice: 12.1, participants: 2 }], payments: [{ method: "cash", amount: 24.2 }], idempotencyKey: "lab-sale-0001" });
    await m("tpvAdvanced.startShift", { sessionId: ses, openingCash: 100, idempotencyKey: "lab-shift-0001" });
    await m("tpvAdvanced.createCount", { sessionId: ses, kind: "intermediate", denominations: { "20": 2, "10": 3 }, idempotencyKey: "lab-count-0001" });
    await m("tpvAdvanced.setRule", { kind: "discount", enabled: true, threshold: 10 });
  }

  // ── Personal: remesa cerrada, saldo y solicitud de vacaciones (SQL: la solicitud es del empleado) ────────
  const emp = await first("SELECT id FROM monitors ORDER BY id LIMIT 1");
  if (emp) {
    await m("hr.leaves.setBalance", { employeeId: emp, year: c.hoy.getFullYear(), accruedDays: 22 });
    await sql("hr_leave_requests", "INSERT INTO hr_leave_requests (employee_id, type, from_date, to_date, days, status, reason) VALUES (?, 'vacaciones', ?, ?, 3, 'pendiente', '[LAB] Solicitud de laboratorio'), (?, 'asuntos_propios', ?, ?, 1, 'aprobada', '[LAB] Asunto propio')", [emp, dia(12), dia(10), emp, dia(30), dia(30)]);
  }

  // Remesa del mes: se cierra para vincular las nóminas (crea los gastos automáticos de nómina y SS)
  const remesa = await first("SELECT id FROM hr_payroll_batches ORDER BY id LIMIT 1");
  if (remesa) await m("hr.batches.closeMonth", { id: remesa });

  // ── Contabilidad general: cuenta, asiento y sincronización de las ventas/gastos ─────────────────────
  await m("accountingGeneral.createAccount", { code: "5720001", name: "[LAB] Banco" });
  await m("accountingGeneral.createAccount", { code: "7000001", name: "[LAB] Ventas" });
  await m("accountingGeneral.createEntry", { date: dia(1), journal: "GEN", description: "[LAB] Asiento de laboratorio", lines: [{ accountCode: "5720001", debitCents: 12100, creditCents: 0 }, { accountCode: "7000001", debitCents: 0, creditCents: 12100 }] });
  await m("accountingGeneral.sync", { origin: "manual" });

  // ── REAV y Travel ────────────────────────────────────────────────────────────────────────────────
  const reav = await m("reav.create", { serviceDescription: "[LAB] Viaje de ejemplo", serviceDate: dia(-30), destination: "Destino Lab", numberOfPax: 2, saleAmountTotal: "1000.00", providerCostEstimated: "700.00", agencyMarginEstimated: "300.00" });
  const reavId = idOf(reav) ?? (await first("SELECT id FROM reav_expedients ORDER BY id LIMIT 1"));
  if (reavId) { await m("reav.addCost", { expedientId: reavId, description: "[LAB] Hotel", amount: "700.00", category: "alojamiento", providerName: "[LAB] Proveedor" }); await m("reav.recalculate", { id: reavId }); }
  const sup = idOf(await m("travel.createSupplier", { fiscalName: "[LAB] Proveedor de Viajes SL", connectionMode: "manual", serviceKinds: ["alojamiento"] }));
  const file = idOf(await m("travel.createFile", { title: "[LAB] Viaje de ejemplo", clientName: "[LAB] Cliente de viaje", clientEmail: "viaje-lab@lab.invalid", startDate: dia(-35), endDate: dia(-40), adults: 2, fiscalRegime: "reav", taxRateBp: 2100 }));
  if (file && sup) {
    await m("travel.addService", { fileId: file, service: { kind: "alojamiento", source: "proveedor", supplierId: sup, title: "[LAB] Hotel", quantity: 1, pricingMode: "neto", amountCents: 100000, netCents: 70000 } });
    await m("travel.generateQuote", { id: file });
    // El presupuesto nace en borrador y solo sale con el envío del CRM (correo): en el laboratorio se marca enviado por SQL, sin enviar nada
    await sql("quotes enviado", "UPDATE quotes SET status = 'enviado' WHERE status = 'borrador' ORDER BY id DESC LIMIT 1");
    await m("travel.convertToReservation", { id: file });
  }

  // ── Marketing: cupones (ticketing), plataformas y liquidaciones, GEO/SEO con observaciones ──────────
  await m("ticketing.createProduct", { name: "[LAB] Producto cupón", provider: "Groupon", expectedPrice: "30.00" });
  for (const [i, code] of ["LAB-CUP-0001", "LAB-CUP-0002"].entries()) await m("ticketing.createManualRedemption", { provider: "Groupon", customerName: `[LAB] Cliente cupón ${i + 1}`, email: `cupon-lab-${i + 1}@lab.invalid`, couponCode: code, participants: 2, requestedDate: dia(-10 - i), channelEntry: "manual" });
  const plat = idOf(await m("ticketing.createPlatform", { name: "[LAB] Plataforma", slug: "plataforma-lab", commissionPct: "20.00", settlementFrequency: "mensual" }));
  if (plat) {
    await m("ticketing.createPlatformProduct", { platformId: plat, externalProductName: "[LAB] Pack", pvpPrice: "50.00", netPrice: "40.00" });
    await m("ticketing.createSettlement", { platformId: plat, periodLabel: "[LAB] Periodo", periodFrom: dia(40), periodTo: dia(10), totalCoupons: 2, totalAmount: "100.00", netTotal: "80.00" });
  }
  await m("geoControl.saveSettings", { brandName: "[LAB] Marca", domain: "lab.invalid", sector: "Turismo", zone: "Ciudad Ejemplo" });
  const q = await first("SELECT id FROM geo_queries ORDER BY id LIMIT 1");
  if (q) await m("geoControl.recordObservation", { queryId: q, surface: "CHATGPT", observedOn: dia(2), brandMentioned: true, domainCited: false });
  const kw = await first("SELECT id FROM seo_keywords ORDER BY id LIMIT 1");
  if (kw) { await m("seoControl.recordPosition", { keywordId: kw, observedOn: dia(1), position: 7 }); await m("seoControl.recordPosition", { keywordId: kw, observedOn: dia(8), position: 9 }); }

  // ── Proveedores y liquidaciones ───────────────────────────────────────────────────────────────────
  const prv = idOf(await m("suppliers.create", { fiscalName: "[LAB] Proveedor liquidable SL", commercialName: "[LAB] Prov", nif: "B00000044", adminEmail: "prov-liq@lab.invalid", standardCommissionPercent: 20, settlementFrequency: "mensual" }));
  if (prv) await m("settlements.create", { supplierId: prv, periodFrom: dia(40), periodTo: dia(10), lines: [{ productName: "[LAB] Producto", paxCount: 2, saleAmount: 100, commissionPercent: 20, costType: "comision_sobre_venta" }] });

  // ── Hotel y Spa ───────────────────────────────────────────────────────────────────────────────────
  const rt = idOf(await m("hotel.adminCreateRoomType", { slug: "doble-lab", name: "[LAB] Habitación doble", basePrice: "90.00", maxAdults: 2, maxOccupancy: 2, totalUnits: 3, fiscalRegime: "general", productType: "own" }));
  if (rt) {
    const room = idOf(await m("hotel.adminCreateRoom", { roomTypeId: rt, code: "101" }));
    await m("hotel.adminCreateRateSeason", { name: "[LAB] Temporada", startDate: `${c.hoy.getFullYear()}-01-01`, endDate: `${c.hoy.getFullYear() + 1}-12-31` });
    const rsv = await m("hotel.adminCreateReservation", { roomTypeId: rt, checkIn: dia(0), checkOut: dia(-2), adults: 2, totalEuros: 180, channel: "MANUAL", customerName: "[LAB] Huésped de ejemplo", customerEmail: "huesped-lab@lab.invalid", ...(room ? { hotelRoomId: room } : {}) });
    const rid = idOf(rsv) ?? rsv?.reservationId;
    if (rid) { await m("hotel.adminCheckIn", { reservationId: rid }); await m("hotel.adminSaveStayGuest", { reservationId: rid, isLead: true, guest: { firstName: "[LAB] Huésped", lastName: "Ejemplo", nationality: "España", email: "huesped-lab@lab.invalid", phone: "600000001" } }); }
    await m("hotel.adminCreateReservation", { roomTypeId: rt, checkIn: dia(-10), checkOut: dia(-12), adults: 2, totalEuros: 180, channel: "MANUAL", customerName: "[LAB] Huésped futuro", customerEmail: "huesped2-lab@lab.invalid" });
  }
  const spaCat = idOf(await m("spa.adminCreateCategory", { slug: "masajes-lab", name: "[LAB] Masajes" }));
  let carePack: number | undefined;
  const spaTr = spaCat ? idOf(await m("spa.adminCreateTreatment", { slug: "masaje-lab", name: "[LAB] Masaje", categoryId: spaCat, durationMinutes: 60, price: "60.00", fiscalRegime: "general" })) : undefined;
  await m("spa.adminCreateResource", { type: "cabina", name: "[LAB] Cabina 1" });
  if (spaTr) {
    for (const d of [0, 1, 2, 3, 4, 5, 6]) await m("spa.adminCreateTemplate", { treatmentId: spaTr, dayOfWeek: d, startTime: "10:00", endTime: "14:00", capacity: 1, slotIntervalMinutes: 60 });
    await m("spa.adminGenerateSlots", { treatmentId: spaTr, startDate: dia(0), endDate: dia(-14) });
    carePack = idOf(await m("careNet.upsertPack", { name: "[LAB] Bono 5 sesiones", sessions: 5, validityDays: 180, price: 200, treatmentIds: [spaTr], categoryIds: [] }));
  }

  if (carePack && ses) {
    const cl = await first("SELECT id FROM clients ORDER BY id LIMIT 1");
    const compra = cl ? await m("careNet.sellPack", { packId: carePack, clientId: cl, sessionId: ses, payments: [{ method: "cash", amount: 200 }], requestKey: "lab-pack-0001" }) : undefined;
    const slot = await first("SELECT id FROM spa_slots ORDER BY id LIMIT 1");
    if (cl && slot) await m("careNet.counterAppointment", { clientId: cl, slotId: slot, persons: 1, ...(compra ? { purchaseId: idOf(compra) ?? compra.purchaseId } : {}) });
  }

  { // Diagnóstico de Care-net (se imprime en stack.log)
    const f = await c.ess.q(c.co, "careNet.spaReservations", { from: dia(7), to: dia(-21) }, c.ck).catch((e: unknown) => ({ status: 0, text: String(e), json: null }) as any);
    const sl = await c.ess.sql(c.co, "SELECT id, date, startTime, status FROM spa_slots ORDER BY id LIMIT 2").catch(() => []);
    console.log(`[diag] careNet.spaReservations -> ${f.status} ${String(f.text).slice(0, 220)} | slots ${JSON.stringify(sl)}`);
  }

  // ── Restaurantes: turno y reserva sin pago ──────────────────────────────────────────────────────────
  const restId = await first("SELECT id FROM restaurants WHERE slug = 'restaurante-lab'");
  if (restId) {
    const sh = idOf(await m("restaurants.adminCreateShift", { restaurantId: restId, name: "[LAB] Comida", startTime: "13:00", endTime: "16:00", maxCapacity: 40 }));
    if (sh) await m("restaurants.adminCreateBooking", { restaurantId: restId, shiftId: sh, date: dia(-1), time: "13:30", guests: 2, guestName: "[LAB] Comensal", guestEmail: "comensal-lab@lab.invalid", requiresPayment: false });
    const ord = await first("SELECT id FROM hospo_orders ORDER BY id LIMIT 1");
    const mi = await first("SELECT id FROM restaurant_menu_items ORDER BY id LIMIT 1");
    if (ord && mi) { await m("restaurantNet.addItem", { orderId: ord, menuItemId: mi, quantity: 2 }); await m("restaurantNet.fireItems", { orderId: ord }); }
    // Segunda comanda, con platos marchados y SIN cobrar: es la que ve la pantalla de cocina
    const mesa2 = await first("SELECT id FROM dining_tables ORDER BY id DESC LIMIT 1");
    if (mesa2 && mi) {
      await m("restaurantNet.openOrder", { tableId: mesa2, guests: 2, customerName: "[LAB] Mesa cocina" });
      const ord2 = await first("SELECT id FROM hospo_orders ORDER BY id DESC LIMIT 1");
      if (ord2 && ord2 !== ord) { await m("restaurantNet.addItem", { orderId: ord2, menuItemId: mi, quantity: 1 }); await m("restaurantNet.fireItems", { orderId: ord2 }); }
    }
    if (ord && ses) await m("restaurantNet.checkout", { orderId: ord, sessionId: ses, payments: [{ method: "cash", amount: 19 }] });
  }

  // ── Fidelización, comunidades, Life Net ─────────────────────────────────────────────────────────────
  await m("loyalty.saveProgram", { enabled: true, pointsName: "[LAB] Puntos", eqPoints: 100, eqEuros: 1, expiryMonths: 12 });
  await m("loyalty.saveRule", { id: null, rule: { name: "[LAB] Compra", trigger: "purchase", actionKey: null, scope: "all", scopeId: null, calc: "per_euro", rate: 1, fixedPoints: null, minSpend: null, maxPoints: null, limitCount: null, limitPeriod: null, priority: 0, active: true, startsAt: null, endsAt: null } });
  const cli = await first("SELECT id FROM clients ORDER BY id LIMIT 1");
  if (cli) await m("loyalty.adjust", { clientId: cli, direction: "credit", amount: 500, reason: "[LAB] Siembra", key: "lab-loy-0001" });
  const com = idOf(await m("communities.admin.create", { name: "[LAB] Comunidad", visibility: "open", allowMemberPosts: true, postModeration: "none" }));
  if (com) await m("communities.admin.posts.create", { communityId: com, title: "[LAB] Publicación", body: "Dato de laboratorio", announcement: true });
  await m("lifeNet.saveHousehold", { householdName: "[LAB] Hogar", holderFirstName: "Titular", holderLastName: "Lab" });
  const mem = idOf(await m("lifeNet.upsertMember", { displayName: "[LAB] Miembro", relationship: "hijo", color: "azul", userId: null }));
  if (mem) await m("lifeNet.upsertTask", { title: "[LAB] Tarea", dueDate: dia(-2), assigneeIds: [mem] });

  // ── Contratos ───────────────────────────────────────────────────────────────────────────────────────
  const tpl = idOf(await m("contractsEsign.saveTemplate", { title: "[LAB] Plantilla de contrato", body: "Contrato de {{cliente.nombre}} con {{empresa.nombre}} por {{importe}} el {{fecha}} (dato de laboratorio)." }));
  if (tpl && cli) await m("contractsEsign.create", { templateId: tpl, clientId: cli, amount: 100 });

  // ── Automatizaciones, plantillas de correo, buzón comercial (cuenta sin sincronizar + mensajes por SQL) ──
  await m("automations.createFromTemplate", { key: "recordatorio-reserva" });
  await m("emailTemplates.create", { id: "lab-bienvenida", name: "[LAB] Bienvenida", subject: "Hola", bodyHtml: "<p>Hola</p>" });
  // Buzón comercial: NO se siembra cuenta (la pantalla abre el IMAP al cargar y una cuenta de laboratorio provoca un 500 de red; ver excepciones.json)
  // Copilot: conversación por SQL (la alta real exige IA central)
  await sql("copilot_conversations", "INSERT INTO copilot_conversations (user_id, kind, title) VALUES (1, 'chat', '[LAB] Conversación de ejemplo')");

  // ── Numeración de documentos ─────────────────────────────────────────────────────────────────────────
  await m("documentNumbers.updatePrefix", { documentType: "factura", year: c.hoy.getFullYear(), newPrefix: "LAB-F" });

  // ── Configuración: integraciones con credenciales FALSAS (nunca `test`), Postmark y buzón de tickets ───
  await m("integrations.save", { provider: "imap_tpv", values: { host: "imap.lab.invalid", port: "993", secure: "true", user: "tickets-lab@lab.invalid", pass: "labfalsa-0000-0000", allowedSender: "copia@lab.invalid" } });
  await m("postmarkTenant.save", { serverToken: "labfalsa0000000000000000", messageStream: "outbound", fromEmail: "reservas-lab@lab.invalid" });
}
