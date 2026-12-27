/**
 * Fixtures SINTÉTICAS y deterministas para Clientes (listado y ficha) de Admin 2.0.
 * SOLO para laboratorio local y pruebas visuales: nunca se importan desde client/ ni server/.
 * Exportan un objeto por procedimiento tRPC (clave = "router.procedimiento"), listo para el mock `**\/api/trpc/**`.
 * Reloj fijo (REF_NOW) para que las capturas no varíen entre ejecuciones.
 */
const DAY = 86_400_000;
export const REF_NOW = Date.UTC(2026, 11, 26, 10, 0, 0);
const iso = (daysAgo: number) => new Date(REF_NOW - daysAgo * DAY).toISOString();

const PEOPLE: Array<[string, string, string | null, string]> = [
  ["Marta López", "marta.lopez", "+34 600 111 222", "Sevilla"], ["Carlos Martín", "carlos.martin", "+34 611 222 333", "Madrid"],
  ["Clara Vega", "clara.vega", "+34 622 333 444", "Cádiz"], ["Lucía Pérez", "lucia.perez", null, "Málaga"],
  ["Álvaro Gil", "alvaro.gil", "+34 633 444 555", "Granada"], ["Carmen Soto", "carmen.soto", "+34 644 555 666", "Córdoba"],
  ["Andrés Molina", "andres.molina", "+49 170 555 0101", "München"], ["Julia Hartmann", "julia.hartmann", null, "Berlin"],
  ["Pablo Navarro", "pablo.navarro", "+34 655 666 777", "Valencia"], ["Elena Ruiz", "elena.ruiz", "+34 666 777 888", "Zahora"],
];
const COMPANIES: Array<[string, string, string]> = [
  ["Estudio Norte SL", "hola@estudionorte.example", "Bilbao"], ["Sierra Digital SA", "info@sierradigital.example", "Granada"],
  ["Arce Diseño SC", "estudio@arcedisenio.example", "Sevilla"], ["Monte Alto Hostelería SL", "reservas@montealto.example", "Cádiz"],
  ["Retiros del Sur SC", "info@retirosdelsur.example", "Conil"], ["Alba Verde Consultores SL", "hola@albaverde.example", "Cádiz"],
];
const rows: Array<Record<string, unknown>> = [];
for (let i = 0; i < 48; i++) {
  if (i % 4 === 3) {
    const c = COMPANIES[(i >> 2) % COMPANIES.length];
    rows.push({ id: i + 1, name: PEOPLE[i % 10][0], email: c[1], phone: i % 8 === 3 ? null : `+34 95${i % 10} 000 ${300 + i}`, company: c[0] + (i >= 24 ? ` ${i}` : ""), nif: `B1234${String(500 + i)}`, city: c[2], createdAt: iso(2 + i * 3) });
  } else {
    const p = PEOPLE[i % 10];
    rows.push({ id: i + 1, name: p[0] + (i >= 10 ? ` ${String.fromCharCode(65 + (i % 26))}.` : ""), email: `${p[1]}${i >= 10 ? i : ""}@ejemplo.invalid`, phone: p[2], company: null, nif: i % 5 === 0 ? `${12345000 + i}Z` : null, city: p[3], createdAt: iso(2 + i * 3) });
  }
}

export const clientesMocks: Record<string, unknown> = {
  "crm.clients.list": { items: rows.slice(0, 50), total: 120 },
  "crm.clients.stats": { total: 120, companies: 30, individuals: 90, newThisMonth: 9 },
  "crmTags.list": [{ id: 1, name: "VIP", color: "#b99a73" }, { id: 2, name: "Retiro 2027", color: "#4f8ef7" }, { id: 3, name: "Newsletter", color: "#40d6aa" }],
  "crmTags.forEntities": { 1: [{ id: 1, name: "VIP", color: "#b99a73" }], 2: [{ id: 2, name: "Retiro 2027", color: "#4f8ef7" }], 4: [{ id: 1, name: "VIP", color: "#b99a73" }, { id: 3, name: "Newsletter", color: "#40d6aa" }], 8: [{ id: 2, name: "Retiro 2027", color: "#4f8ef7" }] },
  "crm.clients.getHistory": {
    client: { ...rows[3], id: 4, address: "Calle del Mar 12", postalCode: "11004", country: "ES", leadId: null, notes: "Prefiere contacto por correo. Facturar a la sociedad. Cliente desde el primer retiro de 2024." },
    quotes: [
      { id: 31, quoteNumber: "PRES-2026-0031", title: "Retiro de bienestar · 5 noches", total: "1890.00", status: "enviado", createdAt: iso(3) },
      { id: 28, quoteNumber: "PRES-2026-0028", title: "Taller de respiración consciente", total: "450.00", status: "aceptado", createdAt: iso(40) },
      { id: 19, quoteNumber: "PRES-2026-0019", title: "Escapada de otoño", total: "1290.00", status: "rechazado", createdAt: iso(95) },
    ],
    reservations: [
      { id: 12, reservationNumber: "RES-0012", productName: "Retiro de primavera", amountTotal: 94500, amountPaid: 94500, status: "paid", channel: "ONLINE_ASISTIDO", paymentMethod: "transferencia", createdAt: iso(12), paidAt: iso(11) },
      { id: 9, reservationNumber: "RES-0009", productName: "Sesión individual", amountTotal: 9000, amountPaid: 0, status: "pending_payment", channel: "TELEFONO", paymentMethod: null, createdAt: iso(30), paidAt: null },
    ],
    invoices: [
      { id: 5, invoiceNumber: "FAC-2026-0005", total: "945.00", status: "cobrada", reservationId: 12, issuedAt: iso(11), createdAt: iso(11), paymentMethod: "transferencia" },
      { id: 4, invoiceNumber: "FAC-2026-0004", total: "450.00", status: "emitida", reservationId: null, issuedAt: iso(38), createdAt: iso(38), paymentMethod: "transferencia" },
    ],
    tpvTickets: {},
    emails: [
      { id: 1, subject: "Confirmación de su reserva", recipientEmail: "lucia.perez@ejemplo.invalid", status: "sent", createdAt: iso(12) },
      { id: 2, subject: "Su presupuesto PRES-2026-0031", recipientEmail: "lucia.perez@ejemplo.invalid", status: "sent", createdAt: iso(3) },
    ],
    lead: null,
  },
  "crm.clients.notes": { available: true, items: [
    { id: 1, body: "Interesada en el retiro de otoño; llamar la semana que viene.", authorName: "Jorge Grande", createdAt: iso(5) },
    { id: 2, body: "Pide factura a nombre de la sociedad.\nConfirmar NIF antes de emitir.", authorName: "Marta Ruiz", createdAt: iso(21) },
  ] },
  "crmTasks.list": { rows: [
    { id: 1, title: "Enviar propuesta del retiro de otoño", status: "pendiente", dueDate: iso(-2) },
    { id: 2, title: "Llamar para confirmar alojamiento", status: "pendiente", dueDate: iso(-6) },
    { id: 3, title: "Enviar factura de la sesión individual", status: "hecha", dueDate: null },
  ] },
  "customerEmail.deliveryStatus": null,
};
