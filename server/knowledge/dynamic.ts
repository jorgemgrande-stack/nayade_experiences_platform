/**
 * Datos DINÁMICOS de la propia empresa (precio, impuestos, descuentos, disponibilidad, stock, fechas, promociones, variantes).
 *
 * Regla de Elephant Knowledge: lo dinámico NO se copia como hecho vigente. Se declara aquí como una consulta de SOLO LECTURA
 * («tool-like») que el consumidor ejecuta en el momento de responder. Cada consulta devuelve siempre un resultado explícito:
 *
 *   { value, asOf, unavailable, needsConfirmation, note }
 *
 *  - `unavailable`: la consulta falló o no hay forma de comprobarlo. `value` es null. El asistente debe decir «no puedo comprobarlo ahora».
 *  - `needsConfirmation`: el dato no es utilizable como hecho (no se pudo comprobar, o no está publicado). Incluye el precio AUSENTE:
 *    un precio vacío, nulo o 0 sin publicar NO significa «gratis».
 *  - Que un dato sea conocido NO implica que todos los asistentes puedan comunicarlo: nivel y canal los decide la política de acceso.
 *
 * Alcance: solo el catálogo de la empresa en curso (su BD). El catálogo comercial de Big Elephant (server/catalog/**, planes de la
 * plataforma) NO es proveedor de nada de esto, y ningún precio de producto de Big Elephant aparece como constante aquí.
 * Las implementaciones reales reutilizan funciones existentes de solo lectura; los módulos pesados se importan de forma perezosa.
 */
import { sql } from "drizzle-orm";
import { isDay } from "../../shared/receptionAi";

/**
 * LISTA BLANCA de columnas de lectura en vivo (precio público, descuento promocional, impuesto, variantes). Jamás se leen costes de
 * compra, márgenes, comisiones ni tarifas internas/de proveedor. Una prueba compara los SELECT de este fichero con la lista.
 */
export const DYNAMIC_ALLOWED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  experiences: ["basePrice", "currency", "discountPercent", "taxRate"],
  lego_packs: ["discountPercent"],
  room_types: ["basePrice", "currency", "discountPercent", "taxRate"],
  spa_treatments: ["price", "currency", "discountPercent", "taxRate"],
  restaurants: ["depositPerGuest"],
  experience_variants: ["name", "description"],
};

export const DYNAMIC_KINDS = ["price", "availability", "discount", "tax", "stock", "dates", "promotion", "variants"] as const;
export type DynamicKind = (typeof DYNAMIC_KINDS)[number];

export interface DynamicResult {
  ref: string;
  kind: DynamicKind;
  value: unknown | null;
  /** Momento (ms) en que se consultó. */
  asOf: number;
  unavailable: boolean;
  needsConfirmation: boolean;
  /** Texto para el asistente: qué puede afirmar y qué no. */
  note: string;
}

export interface DynamicLookup {
  /** Misma referencia que el `conflictKey` de la entrada documental: «product:<tipo>:<id>». */
  ref: string;
  kind: DynamicKind;
  resolve(params?: Record<string, unknown>): Promise<DynamicResult>;
}

export type ProductType = "experience" | "pack" | "room_type" | "restaurant" | "spa";
export const productRef = (type: ProductType, id: number | string) => `product:${type}:${id}`;

export interface PriceInfo {
  amount: number | null;
  currency: string;
  /** Porcentaje de descuento promocional vigente, si lo hay. */
  discountPercent: number | null;
  taxRate: number | null;
}

export interface SlotAvailability { id: number; label: string; startTime: string | null; capacity: number | null; booked: number; remaining: number | null }

/** Lecturas de solo lectura que necesita el módulo. En producción se enlazan a las funciones existentes; en pruebas se simulan. */
export interface DynamicDeps {
  /** null = el producto no existe o no está publicado. */
  price(type: ProductType, id: number): Promise<PriceInfo | null>;
  experienceSlots(id: number, date: string): Promise<SlotAvailability[]>;
  hotelAvailability(p: { checkIn: string; checkOut: string; adults: number; children: number }): Promise<Array<{ roomTypeId: number; availableUnits: number; isAvailable: boolean }>>;
  restaurantShifts(id: number, date: string): Promise<Array<{ shiftName: string; startTime: string; available: number; isFull: boolean }>>;
  variants(experienceId: number): Promise<Array<{ name: string; description: string | null }>>;
}

const result = (ref: string, kind: DynamicKind, now: number, r: Partial<DynamicResult> & { note: string }): DynamicResult => ({
  ref, kind, value: null, asOf: now, unavailable: false, needsConfirmation: false, ...r,
});

/** Ejecuta una consulta y convierte cualquier fallo en «no puedo comprobarlo»: jamás propaga una excepción ni inventa un valor. */
async function guarded(ref: string, kind: DynamicKind, now: () => number, fn: () => Promise<Omit<DynamicResult, "ref" | "kind" | "asOf"> | DynamicResult>): Promise<DynamicResult> {
  try {
    const r = await fn();
    return { ref, kind, asOf: now(), ...r } as DynamicResult;
  } catch {
    return result(ref, kind, now(), {
      unavailable: true, needsConfirmation: true,
      note: "No puedo comprobar este dato ahora mismo. No lo des por bueno: indica que hay que confirmarlo con el equipo.",
    });
  }
}

const num = (p: Record<string, unknown> | undefined, k: string, d: number) => (Number.isFinite(Number(p?.[k])) && p?.[k] != null ? Number(p[k]) : d);
const money = (n: number, cur: string) => `${n.toFixed(2)} ${cur}`;

export function createDynamicLookups(type: ProductType, id: number, deps: DynamicDeps, now: () => number = Date.now): DynamicLookup[] {
  const ref = productRef(type, id);
  const price = async (kind: "price" | "discount" | "tax") => guarded(ref, kind, now, async () => {
    const p = await deps.price(type, id);
    if (!p) return { value: null, unavailable: false, needsConfirmation: true, note: "El producto no figura como publicado: no hay precio que comunicar. Pide confirmación al equipo." };
    if (kind === "price") {
      // Ausente, nulo o 0 sin publicar NO es «gratis».
      if (p.amount == null || !Number.isFinite(p.amount) || p.amount <= 0) {
        return { value: null, unavailable: false, needsConfirmation: true, note: "No hay un precio publicado para este producto. No significa que sea gratuito: indica que el precio hay que confirmarlo." };
      }
      return { value: { amount: p.amount, currency: p.currency }, unavailable: false, needsConfirmation: false, note: `Precio publicado ahora: ${money(p.amount, p.currency)}. Es un dato vivo; puede cambiar y no incluye extras ni variantes.` };
    }
    if (kind === "discount") {
      return p.discountPercent != null && p.discountPercent > 0
        ? { value: { percent: p.discountPercent }, unavailable: false, needsConfirmation: false, note: `Descuento promocional publicado ahora: ${p.discountPercent} %.` }
        : { value: null, unavailable: false, needsConfirmation: false, note: "No consta ningún descuento promocional publicado." };
    }
    return p.taxRate != null
      ? { value: { rate: p.taxRate }, unavailable: false, needsConfirmation: false, note: `Impuesto configurado: ${p.taxRate} %.` }
      : { value: null, unavailable: false, needsConfirmation: true, note: "No consta el impuesto aplicable: hay que confirmarlo." };
  });

  const lookups: DynamicLookup[] = [
    { ref, kind: "price", resolve: () => price("price") },
    { ref, kind: "discount", resolve: () => price("discount") },
    { ref, kind: "tax", resolve: () => price("tax") },
  ];

  if (type === "experience") {
    lookups.push({
      ref, kind: "availability",
      resolve: (params) => guarded(ref, "availability", now, async () => {
        const date = String(params?.date ?? "");
        if (!isDay(date)) return { value: null, unavailable: false, needsConfirmation: true, note: "Falta una fecha válida (AAAA-MM-DD) para comprobar plazas." };
        const slots = await deps.experienceSlots(id, date);
        // Sin horarios con aforo publicado no se afirma que haya plazas.
        if (slots.length === 0 || slots.every((s) => s.capacity == null)) {
          return { value: null, unavailable: false, needsConfirmation: true, note: "No hay aforo publicado para ese día: no se puede asegurar que haya plazas. Hay que confirmarlo con el equipo." };
        }
        return { value: { date, slots }, unavailable: false, needsConfirmation: false, note: `Plazas por horario el ${date}, consultadas ahora. Orientativo hasta confirmar la reserva.` };
      }),
    }, {
      ref, kind: "variants",
      resolve: () => guarded(ref, "variants", now, async () => {
        const v = await deps.variants(id);
        return { value: v, unavailable: false, needsConfirmation: false, note: v.length ? "Opciones y variantes activas ahora; sus suplementos se consultan aparte." : "No constan variantes activas." };
      }),
    });
  }
  if (type === "room_type") {
    lookups.push({
      ref, kind: "availability",
      resolve: (params) => guarded(ref, "availability", now, async () => {
        const checkIn = String(params?.checkIn ?? ""), checkOut = String(params?.checkOut ?? "");
        if (!isDay(checkIn) || !isDay(checkOut) || checkOut <= checkIn) return { value: null, unavailable: false, needsConfirmation: true, note: "Faltan fechas de entrada y salida válidas para comprobar disponibilidad." };
        const rooms = await deps.hotelAvailability({ checkIn, checkOut, adults: num(params, "adults", 2), children: num(params, "children", 0) });
        const mine = rooms.find((r) => r.roomTypeId === id);
        if (!mine) return { value: null, unavailable: false, needsConfirmation: true, note: "Este tipo de habitación no figura como activo: hay que confirmarlo con el equipo." };
        return { value: { checkIn, checkOut, availableUnits: mine.availableUnits, isAvailable: mine.isAvailable }, unavailable: false, needsConfirmation: false, note: `Disponibilidad consultada ahora para ${checkIn} → ${checkOut}. Orientativa hasta confirmar la reserva.` };
      }),
    });
  }
  if (type === "restaurant") {
    lookups.push({
      ref, kind: "availability",
      resolve: (params) => guarded(ref, "availability", now, async () => {
        const date = String(params?.date ?? "");
        if (!isDay(date)) return { value: null, unavailable: false, needsConfirmation: true, note: "Falta una fecha válida (AAAA-MM-DD) para comprobar mesas." };
        const shifts = await deps.restaurantShifts(id, date);
        if (shifts.length === 0) return { value: null, unavailable: false, needsConfirmation: true, note: "No hay turnos disponibles consultables para ese día (puede estar cerrado). Hay que confirmarlo con el equipo." };
        return { value: { date, shifts }, unavailable: false, needsConfirmation: false, note: `Plazas por turno el ${date}, consultadas ahora. Orientativo hasta confirmar la reserva.` };
      }),
    });
  }
  return lookups;
}

/** Texto de una línea para el asistente a partir de un resultado: lo no comprobado se reconoce como tal. */
export function describeDynamic(r: DynamicResult): string {
  if (r.unavailable) return `${r.note} (no comprobado)`;
  if (r.needsConfirmation) return `${r.note} (necesita confirmación)`;
  return r.note;
}

// ── Implementación real: solo lectura sobre la BD de la empresa en curso ─────────────────────────
type Row = Record<string, any>;
const rowsOf = (res: unknown): Row[] => (res as [Row[]])[0];
const numOrNull = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

export function liveDynamicDeps(): DynamicDeps {
  const dbOrThrow = async () => {
    const { getTenantDatabase } = await import("../_core/dbRegistry");
    const d = await getTenantDatabase();
    if (!d) throw new Error("Base de datos no disponible");
    return d;
  };
  return {
    async price(type, id) {
      const d = await dbOrThrow();
      // Mismo criterio de «público» que el sitemap y la recepcionista: activo y publicado (donde la tabla distingue publicación).
      const q = {
        experience: sql`SELECT basePrice AS amount, currency, discountPercent, taxRate FROM experiences WHERE id = ${id} AND isActive = 1 AND isPublished = 1`,
        pack: sql`SELECT NULL AS amount, 'EUR' AS currency, discountPercent, NULL AS taxRate FROM lego_packs WHERE id = ${id} AND isActive = 1 AND isPublished = 1`,
        room_type: sql`SELECT basePrice AS amount, currency, discountPercent, taxRate FROM room_types WHERE id = ${id} AND isActive = 1`,
        spa: sql`SELECT price AS amount, currency, discountPercent, taxRate FROM spa_treatments WHERE id = ${id} AND isActive = 1`,
        restaurant: sql`SELECT depositPerGuest AS amount, 'EUR' AS currency, NULL AS discountPercent, NULL AS taxRate FROM restaurants WHERE id = ${id} AND isActive = 1`,
      }[type];
      const r = rowsOf(await d.execute(q))[0];
      if (!r) return null;
      return { amount: numOrNull(r.amount), currency: String(r.currency || "EUR"), discountPercent: numOrNull(r.discountPercent), taxRate: numOrNull(r.taxRate) };
    },
    async experienceSlots(id, date) {
      const { slotsAndBookings } = await import("../receptionAi/catalog");
      const { slots, bookedBySlot } = await slotsAndBookings(id, date);
      return slots.map((s) => {
        const booked = bookedBySlot.get(s.id) ?? 0;
        return { id: s.id, label: s.label, startTime: s.startTime, capacity: s.capacity, booked, remaining: s.capacity == null ? null : Math.max(0, s.capacity - booked) };
      });
    },
    async hotelAvailability(p) {
      const { searchAvailability } = await import("../hotelDb");
      const rooms = await searchAvailability(p);
      return rooms.map((r: any) => ({ roomTypeId: Number(r.id), availableUnits: Number(r.availableUnits ?? 0), isAvailable: !!r.isAvailable }));
    },
    async restaurantShifts(id, date) {
      const { getAvailability } = await import("../restaurantsDb");
      const shifts = await getAvailability(id, date);
      return shifts.map((s: any) => ({ shiftName: String(s.shiftName), startTime: String(s.startTime), available: Number(s.available), isFull: !!s.isFull }));
    },
    async variants(experienceId) {
      const d = await dbOrThrow();
      return rowsOf(await d.execute(sql`SELECT name, description FROM experience_variants WHERE experienceId = ${experienceId} AND is_active = 1 ORDER BY sortOrder, id`))
        .map((r) => ({ name: String(r.name), description: r.description ? String(r.description) : null }));
    },
  };
}
