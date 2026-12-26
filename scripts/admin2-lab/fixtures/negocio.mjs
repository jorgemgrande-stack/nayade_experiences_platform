/** Datos de negocio sintéticos de la empresa ficticia «Casa Ejemplo» (nada real). */
import { DAY, NOW, HOY_INICIO, rng, pick, dia } from "./util.mjs";

const NOMBRES = ["Marta", "Daniel", "Laura", "Julia", "Pablo", "Lucía", "Andrés", "Carmen", "Sofía", "Mateo", "Elena", "Hugo", "Paula", "Álvaro", "Irene", "Nicolás", "Clara", "Sergio", "Noelia", "Iván", "Rocío", "Tomás", "Beatriz", "Óscar"];
const APELLIDOS = ["Ruiz Olmedo", "Fischer", "Gómez Prieto", "Hartmann", "Navarro Díaz", "Vega Soto", "Moreno Gil", "Schmidt", "Ortega Pla", "Lang", "Castro Ibáñez", "Weber", "Romero Cano", "Jiménez Rey", "Becker", "Serrano Luna"];
const EMPRESAS = ["Estudio Alba Verde SL", "Retiros del Sur SC", "Taller Marea Alta SL", "Bodega La Vega SA", "Yoga Brisa SC", "Clínica Los Pinos SL", "Hotel Rural El Olivar SL", "Escuela Horizonte SL"];
const CIUDADES = ["Sevilla", "Cádiz", "München", "Zahora", "Conil", "Berlin", "Málaga", "Jerez", "Hamburg", "Córdoba", "Madrid", "Granada"];
const PRODUCTOS = ["Retiro de bienestar · 5 noches", "Taller de respiración consciente", "Sesión individual de coaching", "Escapada de otoño", "Formación: fundamentos", "Pack bienestar (3 sesiones)", "Día de bienestar en grupo"];

export function crearClientes(n = 48) {
  const r = rng(26122026);
  const out = [];
  for (let i = 0; i < n; i++) {
    const esEmpresa = i % 6 === 1;
    const nombre = esEmpresa ? EMPRESAS[(i / 6 | 0) % EMPRESAS.length] : `${NOMBRES[i % NOMBRES.length]} ${APELLIDOS[(i * 3) % APELLIDOS.length]}`;
    const ciudad = CIUDADES[(i * 5) % CIUDADES.length];
    out.push({
      id: i + 1, name: nombre, email: `contacto${i + 1}@ejemplo.invalid`, phone: i % 7 === 3 ? null : `+34 6${String(10 + (i % 80)).padStart(2, "0")} ${100 + (i * 37) % 800} ${200 + (i * 53) % 700}`,
      company: esEmpresa ? nombre : null, nif: esEmpresa ? `B1234${String(500 + i)}` : null, city: ciudad, address: `Calle del Mar ${i + 3}`, postalCode: String(11000 + i * 13), country: ciudad === "München" || ciudad === "Berlin" || ciudad === "Hamburg" ? "DE" : "ES",
      notes: i % 4 === 0 ? "Prefiere contacto por correo. Interesada en los retiros de primavera." : null, source: pick(r, ["web", "manual", "formulario", "whatsapp"]),
      birthDate: null, createdAt: new Date(NOW - (i * 2.6 + r() * 2) * DAY),
    });
  }
  return out;
}

/** Serie diaria de cobros (céntimos) de los últimos 180 días (hoy incluido), con estacionalidad semanal y tendencia al alza. */
export function serieCobros(semilla = 7, escala = 1) {
  const r = rng(semilla);
  const out = [];
  for (let k = 179; k >= 0; k--) {
    const t = HOY_INICIO - k * DAY;
    const dow = new Date(t + 3600_000 + 12 * 3600_000).getUTCDay();
    const tendencia = 1 + (179 - k) / 420;
    const base = (dow === 0 ? 40 : dow === 6 ? 120 : 210) * tendencia * escala;
    const pico = r() < 0.07 ? 600 + r() * 500 : 0;
    out.push({ date: dia(t), ms: t, amount: Math.round((base * (0.5 + r()) + pico) * 100) / 100, count: Math.max(0, Math.round((base / 70) * (0.4 + r()))) });
  }
  return out;
}

export function resumenCobros(serie, dias) {
  const act = serie.slice(180 - dias);
  const prev = serie.slice(180 - 2 * dias, 180 - dias);
  const suma = (a) => Math.round(a.reduce((s, x) => s + x.amount, 0) * 100) / 100;
  const cuenta = (a) => a.reduce((s, x) => s + x.count, 0);
  const amount = suma(act), pa = suma(prev);
  return {
    amount, count: cuenta(act), series: act.map((x) => ({ date: x.date, amount: x.amount })),
    previous: { amount: pa, count: cuenta(prev) }, change: pa > 0 ? Math.round(((amount - pa) / pa) * 1000) / 1000 : null,
    coverage: { withoutPaidAt: 0, amountFromTotal: 0 },
  };
}

export function periodo(dias) {
  const to = HOY_INICIO + DAY;
  const from = to - dias * DAY;
  return { days: dias, from, to, prevFrom: from - dias * DAY, prevTo: from, tz: "Europe/Madrid" };
}

export function historialCliente(c) {
  const r = rng(1000 + c.id);
  const nq = 1 + Math.floor(r() * 4), nr = Math.floor(r() * 4), ni = Math.floor(r() * 4);
  const quotes = Array.from({ length: nq }, (_, k) => ({ id: c.id * 10 + k, quoteNumber: `PRES-2026-${String(c.id * 10 + k).padStart(4, "0")}`, title: pick(r, PRODUCTOS), total: String(Math.round(200 + r() * 2200)) + ".00", status: pick(r, ["enviado", "aceptado", "borrador", "enviado"]), createdAt: new Date(NOW - (k * 21 + 3 + r() * 10) * DAY).toISOString() }));
  const reservations = Array.from({ length: nr }, (_, k) => { const t = Math.round(20000 + r() * 150000); return { id: c.id * 10 + k, reservationNumber: `RES-${String(c.id * 10 + k).padStart(4, "0")}`, productName: pick(r, PRODUCTOS), amountTotal: t, amountPaid: r() < 0.7 ? t : 0, status: r() < 0.7 ? "paid" : "pending", channel: "ONLINE_ASISTIDO", paymentMethod: "transferencia", createdAt: new Date(NOW - (k * 30 + 8) * DAY).toISOString() }; });
  const invoices = Array.from({ length: ni }, (_, k) => ({ id: c.id * 10 + k, invoiceNumber: `FAC-2026-${String(c.id * 10 + k).padStart(4, "0")}`, total: String(Math.round(90 + r() * 1800)) + ".00", status: pick(r, ["cobrada", "cobrada", "emitida"]), reservationId: null, issuedAt: new Date(NOW - (k * 28 + 6) * DAY).toISOString(), createdAt: new Date(NOW - (k * 28 + 6) * DAY).toISOString(), paymentMethod: "transferencia" }));
  const emails = Array.from({ length: 2 + Math.floor(r() * 3) }, (_, k) => ({ id: k + 1, subject: pick(r, ["Confirmación de su reserva", "Su presupuesto", "Recordatorio de la sesión", "Gracias por su visita"]), recipientEmail: c.email, status: "sent", createdAt: new Date(NOW - (k * 14 + 2) * DAY).toISOString() }));
  return { client: c, quotes, reservations, invoices, tpvTickets: {}, emails, lead: null };
}

export const PRODUCTOS_EJ = PRODUCTOS;
