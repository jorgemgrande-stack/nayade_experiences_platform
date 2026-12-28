/**
 * Retención de plazas de spa y hotel — acceso a datos. La lógica de decisión vive en `inventoryHolds.ts`.
 *
 * Atomicidad (dos clientes nunca se llevan la última plaza):
 *  - spa: UPDATE condicional `bookedCount + n <= capacity` sobre la franja, en la misma transacción que
 *    crea la reserva. InnoDB serializa las escrituras sobre la fila: solo una gana.
 *  - hotel: `SELECT … FOR UPDATE` del tipo de habitación (serializa las reservas de ese tipo), ocupación
 *    calculada desde las reservas vivas y alta de la reserva, todo en una transacción.
 * Orden de bloqueo común (reserva → franja; tipo de habitación → reserva) y reintento ante interbloqueo.
 *
 * Idempotencia: confirmar o liberar es una transición condicionada al estado actual de la retención, leído
 * con bloqueo; repetirla (p. ej. una notificación de Redsys duplicada) no mueve el contador dos veces.
 *
 * Las columnas de la retención (migración db/migrations/0004_inventory_holds) no están en
 * `drizzle/schema.ts` a propósito: así el resto del código de reservas no depende de que la migración
 * esté aplicada. Se leen y escriben aquí con SQL explícito.
 */
import { sql, type SQL } from "drizzle-orm";
import { getDb, createReservation, generateReservationNumber } from "./db";
import { isDeadlock } from "./creditNoteNumber";
import {
  HOLD_TTL_MS,
  decideHoldAction,
  occupiesInventory,
  stayNights,
  occupancyByNight,
  minAvailableUnits,
  nightCapacity,
  spaSlotDrift,
  type HoldAction,
  type InventoryKind,
  type ReleaseReason,
  type SpaSlotDrift,
} from "./inventoryHolds";
import { externalIcalOccupancy, type ExternalOccupancyOptions } from "./hotelIcalOccupancy";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Exec = Pick<Db, "execute" | "insert">;
type ReservationData = Parameters<typeof createReservation>[0];

async function db(): Promise<Db> {
  const d = await getDb();
  if (!d) throw new Error("Database not available");
  return d;
}

async function rows<T>(exec: Pick<Db, "execute">, q: SQL): Promise<T[]> {
  const [r] = (await exec.execute(q)) as unknown as [T[]];
  return r;
}

async function affected(exec: Pick<Db, "execute">, q: SQL): Promise<number> {
  const [r] = (await exec.execute(q)) as unknown as [{ affectedRows: number }];
  return r.affectedRows ?? 0;
}

/** Transacción READ COMMITTED (cada lectura ve lo confirmado tras obtener el bloqueo) con reintento ante interbloqueo. */
export async function inventoryTx<T>(fn: (tx: Exec) => Promise<T>): Promise<T> {
  return inTx(fn);
}

async function inTx<T>(fn: (tx: Exec) => Promise<T>, exec?: Exec): Promise<T> {
  if (exec) return fn(exec);
  const d = await db();
  for (let attempt = 1; ; attempt++) {
    try {
      return await d.transaction((tx) => fn(tx as unknown as Exec), { isolationLevel: "read committed" });
    } catch (err) {
      if (attempt >= 5 || !isDeadlock(err)) throw err;
      await new Promise((r) => setTimeout(r, 5 + Math.random() * 20 * attempt));
    }
  }
}

const idList = (ids: readonly number[]) => sql.join(ids.map((id) => sql`${id}`), sql`, `);

interface HoldRow {
  id: number;
  status: string;
  inventory_kind: InventoryKind | null;
  inventory_ref_id: number | null;
  inventory_units: number | null;
  stay_check_in: string | null;
  stay_check_out: string | null;
  hold_status: string | null;
  hold_expires_at: number | string | null;
}

const HOLD_COLUMNS = sql.raw(
  "id, status, inventory_kind, inventory_ref_id, inventory_units, stay_check_in, stay_check_out, hold_status, hold_expires_at",
);

function holdState(r: HoldRow) {
  return {
    holdStatus: r.hold_status,
    holdExpiresAt: r.hold_expires_at === null ? null : Number(r.hold_expires_at),
    reservationStatus: r.status,
  };
}

async function markHold(tx: Exec, reservationId: number, status: "retenida" | "confirmada" | "conflicto", now: number) {
  await tx.execute(sql`UPDATE reservations SET hold_status = ${status}, hold_release_reason = NULL, updated_at = ${now} WHERE id = ${reservationId}`);
}

// ─── Retención al crear la reserva pendiente ──────────────────────────────────

export type HoldResult =
  | { ok: true; reservation: Awaited<ReturnType<typeof createReservation>> }
  | { ok: false; available: number };

/**
 * Retiene `units` plazas de la franja y crea la reserva pendiente de pago, en una única transacción.
 * Antes libera las retenciones de esa franja que ya no deberían ocuparla (caducadas o de reservas
 * fallidas/canceladas). Si no caben, no crea nada y devuelve las plazas que quedan.
 */
export async function holdSpaSlotAndCreateReservation(
  slot: { slotId: number; treatmentId: number; date: string; units: number },
  data: ReservationData,
  now = Date.now(),
): Promise<HoldResult> {
  const reservationNumber = data.reservationNumber ?? await generateReservationNumber();
  return inTx(async (tx) => {
    await settleSpaSlotHolds(tx, slot.slotId, now);
    const ok = await affected(tx, sql`
      UPDATE spa_slots SET bookedCount = bookedCount + ${slot.units}
      WHERE id = ${slot.slotId} AND treatmentId = ${slot.treatmentId} AND date = ${slot.date}
        AND status <> 'bloqueado' AND bookedCount + ${slot.units} <= capacity`);
    if (ok !== 1) {
      const [s] = await rows<{ capacity: number; bookedCount: number }>(tx, sql`SELECT capacity, bookedCount FROM spa_slots WHERE id = ${slot.slotId}`);
      return { ok: false, available: s ? Math.max(0, s.capacity - s.bookedCount) : 0 };
    }
    const reservation = await createReservation({ ...data, reservationNumber }, tx);
    await tx.execute(sql`
      UPDATE reservations SET inventory_kind = 'spa_slot', inventory_ref_id = ${slot.slotId}, inventory_units = ${slot.units},
        hold_status = 'retenida', hold_expires_at = ${now + HOLD_TTL_MS}, hold_release_reason = NULL
      WHERE id = ${reservation.id}`);
    return { ok: true, reservation };
  });
}

/**
 * Compra de tienda ligada a una convocatoria: retiene `seats` plazas de la edición (UPDATE condicionado sobre
 * `product_editions.reserved`, la misma cuenta que usan las inscripciones confirmadas) y crea la reserva pendiente de
 * pago, en una única transacción. Antes libera las retenciones caducadas o de reservas muertas de esa edición. Si no
 * caben (o la edición ya no está abierta / ya empezó) no crea nada y devuelve las plazas que quedan.
 */
export async function holdEditionSeatsAndCreateReservation(
  edition: { editionId: number; experienceId: number; seats: number },
  data: ReservationData,
  now = Date.now(),
): Promise<HoldResult> {
  const reservationNumber = data.reservationNumber ?? await generateReservationNumber();
  return inTx(async (tx) => {
    await settleEditionHolds(tx, edition.editionId, now);
    const ok = await affected(tx, sql`
      UPDATE product_editions SET reserved = reserved + ${edition.seats}, updated_at = ${now}
      WHERE id = ${edition.editionId} AND experience_id = ${edition.experienceId} AND status = 'open' AND starts_at > ${now}
        AND (capacity IS NULL OR reserved + ${edition.seats} <= capacity)`);
    if (ok !== 1) {
      const [e] = await rows<{ capacity: number | null; reserved: number }>(tx, sql`SELECT capacity, reserved FROM product_editions WHERE id = ${edition.editionId}`);
      return { ok: false, available: e && e.capacity != null ? Math.max(0, Number(e.capacity) - Number(e.reserved)) : 0 };
    }
    const reservation = await createReservation({ ...data, reservationNumber }, tx);
    await tx.execute(sql`
      UPDATE reservations SET inventory_kind = 'edition_seat', inventory_ref_id = ${edition.editionId}, inventory_units = ${edition.seats},
        hold_status = 'retenida', hold_expires_at = ${now + HOLD_TTL_MS}, hold_release_reason = NULL
      WHERE id = ${reservation.id}`);
    return { ok: true, reservation };
  });
}

/** Libera las retenciones de una edición que ya no deben ocuparla (fuera de una transacción de retención). */
export async function settleEditionSeats(editionId: number, now = Date.now()): Promise<void> {
  await inTx((tx) => settleEditionHolds(tx, editionId, now));
}

/**
 * Retiene `units` habitaciones del tipo en cada noche de [checkIn, checkOut) y crea la reserva pendiente,
 * en una única transacción serializada por el tipo de habitación.
 */
export async function holdHotelRoomAndCreateReservation(
  stay: { roomTypeId: number; checkIn: string; checkOut: string; units: number },
  data: ReservationData,
  now = Date.now(),
): Promise<HoldResult> {
  const reservationNumber = data.reservationNumber ?? await generateReservationNumber();
  return inTx(async (tx) => {
    const available = await lockedHotelAvailability(tx, stay, now);
    if (available < stay.units) return { ok: false, available };
    const reservation = await createReservation({ ...data, reservationNumber }, tx);
    await tx.execute(sql`
      UPDATE reservations SET inventory_kind = 'hotel_room', inventory_ref_id = ${stay.roomTypeId}, inventory_units = ${stay.units},
        stay_check_in = ${stay.checkIn}, stay_check_out = ${stay.checkOut},
        hold_status = 'retenida', hold_expires_at = ${now + HOLD_TTL_MS}, hold_release_reason = NULL
      WHERE id = ${reservation.id}`);
    return { ok: true, reservation };
  });
}

/**
 * Alta de una reserva de hotel por el personal (recepción, teléfono, correo): misma transacción serializada por el tipo
 * de habitación que la reserva pública, pero la retención nace CONFIRMADA (no caduca: la confirma quien la crea) y la
 * estancia, confirmada; el cobro se registra después por el circuito de reservas de siempre. Con `force` (walk-in o
 * cambio de categoría) se aloja aunque el tipo esté completo. `afterCreate` corre dentro de la transacción (p. ej. para
 * asignar la habitación física): si falla, no se crea nada.
 */
export async function createStaffHotelReservation(
  stay: { roomTypeId: number; checkIn: string; checkOut: string; units: number },
  data: ReservationData,
  opts: { channel: "MANUAL" | "TELEFONO" | "EMAIL" | "TPV_FISICO"; force?: boolean; afterCreate?: (tx: Exec, reservationId: number) => Promise<void> },
  now = Date.now(),
): Promise<HoldResult> {
  const reservationNumber = data.reservationNumber ?? await generateReservationNumber();
  return inTx(async (tx) => {
    const available = await lockedHotelAvailability(tx, stay, now);
    if (!opts.force && available < stay.units) return { ok: false, available };
    const reservation = await createReservation({ ...data, reservationNumber }, tx);
    await tx.execute(sql`
      UPDATE reservations SET inventory_kind = 'hotel_room', inventory_ref_id = ${stay.roomTypeId}, inventory_units = ${stay.units},
        stay_check_in = ${stay.checkIn}, stay_check_out = ${stay.checkOut},
        hold_status = 'confirmada', hold_expires_at = NULL, hold_release_reason = NULL,
        channel = ${opts.channel}, status_reservation = 'CONFIRMADA'
      WHERE id = ${reservation.id}`);
    if (opts.afterCreate) await opts.afterCreate(tx, reservation.id);
    return { ok: true, reservation };
  });
}

/**
 * Venta de un canal externo (Venta multicanal, server/multichannelDb.ts): retiene la plaza de spa o las habitaciones
 * con la MISMA regla atómica que la venta web y crea la reserva con la retención ya CONFIRMADA (el canal ya cobró),
 * dentro de la transacción de quien llama (que también consume el cupo del canal). Si no cabe, no crea nada.
 */
export async function holdConfirmedForChannelSale(
  tx: Exec,
  target:
    | { kind: "spa_slot"; slotId: number; treatmentId: number; date: string; units: number }
    | { kind: "hotel_room"; roomTypeId: number; checkIn: string; checkOut: string; units: number },
  data: ReservationData & { reservationNumber: string },
  now = Date.now(),
): Promise<HoldResult> {
  if (target.kind === "spa_slot") {
    await settleSpaSlotHolds(tx, target.slotId, now);
    const ok = await affected(tx, sql`
      UPDATE spa_slots SET bookedCount = bookedCount + ${target.units}
      WHERE id = ${target.slotId} AND treatmentId = ${target.treatmentId} AND date = ${target.date}
        AND status <> 'bloqueado' AND bookedCount + ${target.units} <= capacity`);
    if (ok !== 1) {
      const [s] = await rows<{ capacity: number; bookedCount: number }>(tx, sql`SELECT capacity, bookedCount FROM spa_slots WHERE id = ${target.slotId}`);
      return { ok: false, available: s ? Math.max(0, s.capacity - s.bookedCount) : 0 };
    }
    const reservation = await createReservation(data, tx);
    await tx.execute(sql`
      UPDATE reservations SET inventory_kind = 'spa_slot', inventory_ref_id = ${target.slotId}, inventory_units = ${target.units},
        hold_status = 'confirmada', hold_expires_at = NULL, hold_release_reason = NULL
      WHERE id = ${reservation.id}`);
    return { ok: true, reservation };
  }
  const available = await lockedHotelAvailability(tx, target, now);
  if (available < target.units) return { ok: false, available };
  const reservation = await createReservation(data, tx);
  await tx.execute(sql`
    UPDATE reservations SET inventory_kind = 'hotel_room', inventory_ref_id = ${target.roomTypeId}, inventory_units = ${target.units},
      stay_check_in = ${target.checkIn}, stay_check_out = ${target.checkOut},
      hold_status = 'confirmada', hold_expires_at = NULL, hold_release_reason = NULL
    WHERE id = ${reservation.id}`);
  return { ok: true, reservation };
}

/** Plazas libres de una franja de spa sin contar las retenciones que ya deberían liberarse (para el canal). */
export async function spaSlotFree(exec: Pick<Db, "execute">, slotId: number, now = Date.now()): Promise<number> {
  const [s] = await rows<{ capacity: number; bookedCount: number; status: string }>(exec, sql`SELECT capacity, bookedCount, status FROM spa_slots WHERE id = ${slotId}`);
  if (!s || s.status === "bloqueado") return 0;
  const list = await rows<HoldRow>(exec, sql`
    SELECT ${HOLD_COLUMNS} FROM reservations WHERE inventory_kind = 'spa_slot' AND inventory_ref_id = ${slotId} AND hold_status IN ('retenida', 'confirmada')`);
  let releasable = 0;
  for (const r of list) if (decideHoldAction(holdState(r), now).type === "liberar") releasable += Number(r.inventory_units ?? 0);
  return Math.max(0, Number(s.capacity) - Number(s.bookedCount) + releasable);
}

/** Habitaciones libres de un tipo en la noche más ajustada (lectura sin bloqueo, para la disponibilidad del canal). */
export async function hotelRoomFree(exec: Pick<Db, "execute">, roomTypeId: number, checkIn: string, checkOut: string, now = Date.now()): Promise<number> {
  const [room] = await rows<{ totalUnits: number }>(exec, sql`SELECT totalUnits FROM room_types WHERE id = ${roomTypeId}`);
  const nights = stayNights(checkIn, checkOut);
  if (!room || nights.length === 0) return 0;
  const occ = await hotelOccupancy(exec, [roomTypeId], checkIn, checkOut, now);
  const blocks = await rows<{ date: string; availableUnits: number }>(exec, sql`
    SELECT date, availableUnits FROM room_blocks WHERE roomTypeId = ${roomTypeId} AND date >= ${checkIn} AND date < ${checkOut}`);
  return minAvailableUnits({ nights, totalUnits: room.totalUnits, blocks: new Map(blocks.map((b) => [b.date, b.availableUnits])), occupancy: occ.get(roomTypeId) ?? new Map() });
}

/** Bloquea el tipo de habitación y devuelve las unidades libres en la noche más ajustada de la estancia. */
async function lockedHotelAvailability(
  tx: Exec,
  stay: { roomTypeId: number; checkIn: string; checkOut: string },
  now: number,
  excludeReservationId?: number,
): Promise<number> {
  const [room] = await rows<{ totalUnits: number; isActive: number }>(tx, sql`SELECT totalUnits, isActive FROM room_types WHERE id = ${stay.roomTypeId} FOR UPDATE`);
  const nights = stayNights(stay.checkIn, stay.checkOut);
  if (!room || nights.length === 0) return 0;
  const occ = await hotelOccupancy(tx, [stay.roomTypeId], stay.checkIn, stay.checkOut, now, excludeReservationId);
  const blocks = await rows<{ date: string; availableUnits: number }>(tx, sql`
    SELECT date, availableUnits FROM room_blocks WHERE roomTypeId = ${stay.roomTypeId} AND date >= ${stay.checkIn} AND date < ${stay.checkOut}`);
  return minAvailableUnits({
    nights,
    totalUnits: room.totalUnits,
    blocks: new Map(blocks.map((b) => [b.date, b.availableUnits])),
    occupancy: occ.get(stay.roomTypeId) ?? new Map(),
  });
}

/**
 * Ocupación calculada del hotel: habitaciones ocupadas por tipo y noche en [from, to), contando solo las
 * reservas que ocupan plaza ahora (retenidas sin caducar y confirmadas de reservas no anuladas), más los bloqueos
 * importados de los canales iCal de Hotel Net (server/hotelIcalOccupancy.ts; `external: false` los deja fuera).
 */
export async function hotelOccupancy(
  exec: Pick<Db, "execute">,
  roomTypeIds: readonly number[] | null,
  from: string,
  to: string,
  now = Date.now(),
  excludeReservationId?: number,
  external: ExternalOccupancyOptions | false = {},
): Promise<Map<number, Map<string, number>>> {
  const out = new Map<number, Map<string, number>>();
  if (roomTypeIds && roomTypeIds.length === 0) return out;
  const nights = stayNights(from, to);
  if (nights.length === 0) return out;
  const list = await rows<HoldRow>(exec, sql`
    SELECT ${HOLD_COLUMNS} FROM reservations
    WHERE inventory_kind = 'hotel_room' AND hold_status IN ('retenida', 'confirmada')
      AND stay_check_in < ${to} AND stay_check_out > ${from}
      ${roomTypeIds ? sql`AND inventory_ref_id IN (${idList(roomTypeIds)})` : sql``}
      ${excludeReservationId ? sql`AND id <> ${excludeReservationId}` : sql``}`);
  const byRoom = new Map<number, Array<{ checkIn: string; checkOut: string; units: number }>>();
  for (const r of list) {
    if (!occupiesInventory(holdState(r), now)) continue;
    const k = Number(r.inventory_ref_id);
    if (!byRoom.has(k)) byRoom.set(k, []);
    byRoom.get(k)!.push({ checkIn: r.stay_check_in!, checkOut: r.stay_check_out!, units: Number(r.inventory_units ?? 1) });
  }
  byRoom.forEach((stays, k) => out.set(k, occupancyByNight(stays, nights)));
  if (external !== false) {
    (await externalIcalOccupancy(exec, roomTypeIds, from, to, external)).forEach((byNight, k) => {
      const own = out.get(k) ?? new Map<string, number>(nights.map((n) => [n, 0]));
      byNight.forEach((units, n) => own.set(n, (own.get(n) ?? 0) + units));
      out.set(k, own);
    });
  }
  return out;
}

/**
 * Plazas de cada franja de spa que siguen sumadas en `bookedCount` pero ya no deberían ocuparla
 * (retención caducada o reserva fallida/cancelada aún sin liberar). La disponibilidad pública las
 * descuenta para no mostrar como completa una franja que el siguiente intento de reserva liberará.
 */
export async function releasableSpaUnits(slotIds: readonly number[], now = Date.now()): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (slotIds.length === 0) return out;
  const list = await rows<HoldRow>(await db(), sql`
    SELECT ${HOLD_COLUMNS} FROM reservations
    WHERE inventory_kind = 'spa_slot' AND inventory_ref_id IN (${idList(slotIds)}) AND hold_status IN ('retenida', 'confirmada')`);
  for (const r of list) {
    if (decideHoldAction(holdState(r), now).type !== "liberar") continue;
    const k = Number(r.inventory_ref_id);
    out.set(k, (out.get(k) ?? 0) + Number(r.inventory_units ?? 0));
  }
  return out;
}

// ─── Transiciones: liberar y confirmar ────────────────────────────────────────

/** Libera dentro de `tx` (ya con la reserva bloqueada por quien llama o aquí). Devuelve si liberó. */
async function releaseLocked(tx: Exec, r: HoldRow, reason: ReleaseReason, now: number): Promise<boolean> {
  if (r.hold_status !== "retenida" && r.hold_status !== "confirmada") return false;
  const n = await affected(tx, sql`
    UPDATE reservations SET hold_status = 'liberada', hold_release_reason = ${reason}, updated_at = ${now}
    WHERE id = ${r.id} AND hold_status IN ('retenida', 'confirmada')`);
  if (n !== 1) return false;
  if (r.inventory_kind === "spa_slot") {
    await tx.execute(sql`UPDATE spa_slots SET bookedCount = GREATEST(bookedCount - ${Number(r.inventory_units ?? 0)}, 0) WHERE id = ${r.inventory_ref_id}`);
  } else if (r.inventory_kind === "edition_seat") {
    await tx.execute(sql`UPDATE product_editions SET reserved = GREATEST(reserved - ${Number(r.inventory_units ?? 0)}, 0), updated_at = ${now} WHERE id = ${r.inventory_ref_id}`);
  }
  return true;
}

/** Libera la plaza de una reserva (pago fallido, cancelación, caducidad). Idempotente. */
export async function releaseInventoryHold(reservationId: number, reason: ReleaseReason, exec?: Exec, now = Date.now()): Promise<boolean> {
  return inTx(async (tx) => {
    const [r] = await rows<HoldRow>(tx, sql`SELECT ${HOLD_COLUMNS} FROM reservations WHERE id = ${reservationId} FOR UPDATE`);
    if (!r || !r.inventory_kind) return false;
    return releaseLocked(tx, r, reason, now);
  }, exec);
}

export type ConfirmOutcome = "confirmada" | "conflicto" | "sin_cambios";

/**
 * Confirma la plaza de una reserva pagada. Idempotente: si ya está confirmada no hace nada. Si la
 * retención se había liberado (o, en hotel, caducado), vuelve a ocupar la plaza solo si queda sitio;
 * si no, la marca como conflicto (pagada sin plaza) y no sobrevende.
 */
export async function confirmInventoryHold(reservationId: number, now = Date.now()): Promise<ConfirmOutcome> {
  return inTx(async (tx) => {
    const [peek] = await rows<HoldRow>(tx, sql`SELECT ${HOLD_COLUMNS} FROM reservations WHERE id = ${reservationId}`);
    if (!peek || !peek.inventory_kind) return "sin_cambios";
    // Mismo orden de bloqueo que la retención de hotel: primero el tipo de habitación
    if (peek.inventory_kind === "hotel_room") {
      await tx.execute(sql`SELECT id FROM room_types WHERE id = ${peek.inventory_ref_id} FOR UPDATE`);
    }
    const [r] = await rows<HoldRow>(tx, sql`SELECT ${HOLD_COLUMNS} FROM reservations WHERE id = ${reservationId} FOR UPDATE`);
    if (r.hold_status !== "retenida" && r.hold_status !== "liberada") return "sin_cambios";
    const units = Number(r.inventory_units ?? 0);

    if (r.inventory_kind === "spa_slot") {
      // Retenida: la plaza ya está sumada en bookedCount
      if (r.hold_status === "retenida") return markHold(tx, r.id, "confirmada", now).then(() => "confirmada" as const);
      const got = await affected(tx, sql`
        UPDATE spa_slots SET bookedCount = bookedCount + ${units} WHERE id = ${r.inventory_ref_id} AND bookedCount + ${units} <= capacity`);
      const outcome = got === 1 ? "confirmada" : "conflicto";
      await markHold(tx, r.id, outcome, now);
      return outcome;
    }

    if (r.inventory_kind === "edition_seat") {
      // Retenida: las plazas ya están sumadas en product_editions.reserved
      if (r.hold_status === "retenida") return markHold(tx, r.id, "confirmada", now).then(() => "confirmada" as const);
      const got = await affected(tx, sql`
        UPDATE product_editions SET reserved = reserved + ${units}, updated_at = ${now}
        WHERE id = ${r.inventory_ref_id} AND status <> 'cancelled' AND (capacity IS NULL OR reserved + ${units} <= capacity)`);
      const outcome = got === 1 ? "confirmada" : "conflicto";
      await markHold(tx, r.id, outcome, now);
      return outcome;
    }

    // Hotel: una retenida vigente sigue contando; si caducó o se liberó, hay que volver a comprobar el sitio
    const stillHeld = r.hold_status === "retenida" && occupiesInventory({ ...holdState(r), reservationStatus: "pending_payment" }, now);
    let outcome: "confirmada" | "conflicto" = "confirmada";
    if (!stillHeld) {
      const free = await lockedHotelAvailability(tx, { roomTypeId: Number(r.inventory_ref_id), checkIn: r.stay_check_in!, checkOut: r.stay_check_out! }, now, r.id);
      if (free < units) outcome = "conflicto";
    }
    await markHold(tx, r.id, outcome, now);
    return outcome;
  });
}

const isUnknownColumn = (e: unknown) => (((e as { cause?: unknown }).cause ?? e) as { errno?: number }).errno === 1054;

/** Antes de reactivar un pedido: bloquea sus tipos de habitación (mismo orden que la retención de hotel: tipo → reserva). */
export async function lockRevivalRooms(tx: Exec, merchantOrder: string): Promise<void> {
  try {
    const list = await rows<{ inventory_ref_id: number }>(tx, sql`
      SELECT DISTINCT inventory_ref_id FROM reservations WHERE merchant_order = ${merchantOrder} AND inventory_kind = 'hotel_room' ORDER BY inventory_ref_id`);
    for (const r of list) await tx.execute(sql`SELECT id FROM room_types WHERE id = ${r.inventory_ref_id} FOR UPDATE`);
  } catch (e) {
    if (!isUnknownColumn(e)) throw e;
  }
}

/**
 * Vuelve a ocupar la plaza de una reserva anulada por abandono que se reactiva, DENTRO de la transacción que la reactiva.
 * Devuelve false (quien llama deshace todo) si ya no hay sitio o la fecha ya no se ofrece. Sin inventario, true.
 */
export async function reclaimHoldForRevival(tx: Exec, reservationId: number, now = Date.now()): Promise<boolean> {
  let r: HoldRow | undefined;
  try {
    [r] = await rows<HoldRow>(tx, sql`SELECT ${HOLD_COLUMNS} FROM reservations WHERE id = ${reservationId} FOR UPDATE`);
  } catch (e) {
    if (isUnknownColumn(e)) return true;
    throw e;
  }
  if (!r || !r.inventory_kind) return true;
  const units = Number(r.inventory_units ?? 0);
  // Aún retenida: en spa y convocatorias sus plazas siguen sumadas en el contador
  const counted = r.hold_status === "retenida" || r.hold_status === "confirmada";
  if (r.inventory_kind === "spa_slot") {
    const [s] = await rows<{ status: string }>(tx, sql`SELECT status FROM spa_slots WHERE id = ${r.inventory_ref_id} FOR UPDATE`);
    if (!s || s.status === "bloqueado") return false;
    if (!counted && (await affected(tx, sql`
      UPDATE spa_slots SET bookedCount = bookedCount + ${units} WHERE id = ${r.inventory_ref_id} AND bookedCount + ${units} <= capacity`)) !== 1) return false;
  } else if (r.inventory_kind === "edition_seat") {
    const [e] = await rows<{ status: string; starts_at: number | string }>(tx, sql`SELECT status, starts_at FROM product_editions WHERE id = ${r.inventory_ref_id} FOR UPDATE`);
    if (!e || e.status !== "open" || Number(e.starts_at) <= now) return false;
    if (!counted && (await affected(tx, sql`
      UPDATE product_editions SET reserved = reserved + ${units}, updated_at = ${now}
      WHERE id = ${r.inventory_ref_id} AND (capacity IS NULL OR reserved + ${units} <= capacity)`)) !== 1) return false;
  } else if (r.inventory_kind === "hotel_room") {
    // En hotel la ocupación se calcula de las reservas: una anulada no contaba para los demás, así que se mira siempre
    const [room] = await rows<{ isActive: number }>(tx, sql`SELECT isActive FROM room_types WHERE id = ${r.inventory_ref_id}`);
    if (!room || !Number(room.isActive)) return false;
    const free = await lockedHotelAvailability(tx, { roomTypeId: Number(r.inventory_ref_id), checkIn: r.stay_check_in!, checkOut: r.stay_check_out! }, now, r.id);
    if (free < units) return false;
  }
  await markHold(tx, r.id, "confirmada", now);
  return true;
}

/** Aplica el resultado de un pago a todas las reservas del pedido (carrito). Idempotente. */
export async function applyPaymentToInventoryHolds(merchantOrder: string, authorized: boolean, now = Date.now()) {
  const list = await rows<{ id: number }>(await db(), sql`
    SELECT id FROM reservations WHERE merchant_order = ${merchantOrder} AND inventory_kind IS NOT NULL
      ${authorized ? sql`AND status <> 'cancelled'` : sql``}`);
  const result = { confirmed: 0, conflicts: 0, released: 0 };
  for (const { id } of list) {
    if (authorized) {
      const o = await confirmInventoryHold(id, now);
      if (o === "confirmada") result.confirmed++;
      if (o === "conflicto") result.conflicts++;
    } else if (await releaseInventoryHold(id, "pago_fallido", undefined, now)) {
      result.released++;
    }
  }
  if (result.conflicts > 0) {
    console.error(`[Inventario] Pago confirmado sin plaza disponible (conflicto) en el pedido ${merchantOrder}: requiere gestión manual`);
  }
  return result;
}

// ─── Caducidad y sincronización con el estado de la reserva ───────────────────

/** Libera las retenciones de una franja que ya no deben ocuparla (dentro de la transacción de retención). */
async function settleSpaSlotHolds(tx: Exec, slotId: number, now: number) {
  const list = await rows<HoldRow>(tx, sql`
    SELECT ${HOLD_COLUMNS} FROM reservations
    WHERE inventory_kind = 'spa_slot' AND inventory_ref_id = ${slotId} AND hold_status IN ('retenida', 'confirmada')
    FOR UPDATE`);
  for (const r of list) {
    const action = decideHoldAction(holdState(r), now);
    if (action.type === "liberar") await releaseLocked(tx, r, action.reason, now);
  }
}

/** Libera las retenciones de una edición que ya no deben ocuparla (dentro de la transacción de retención). */
async function settleEditionHolds(tx: Exec, editionId: number, now: number) {
  const list = await rows<HoldRow>(tx, sql`
    SELECT ${HOLD_COLUMNS} FROM reservations
    WHERE inventory_kind = 'edition_seat' AND inventory_ref_id = ${editionId} AND hold_status IN ('retenida', 'confirmada')
    FOR UPDATE`);
  for (const r of list) {
    const action = decideHoldAction(holdState(r), now);
    if (action.type === "liberar") await releaseLocked(tx, r, action.reason, now);
  }
}

/** Retenciones cuyo estado no corresponde al de su reserva (caducadas, de reservas pagadas o anuladas). */
async function pendingHoldActions(now: number, kind?: InventoryKind): Promise<Array<{ row: HoldRow; action: HoldAction }>> {
  const list = await rows<HoldRow>(await db(), sql`
    SELECT ${HOLD_COLUMNS} FROM reservations
    WHERE inventory_kind IS NOT NULL ${kind ? sql`AND inventory_kind = ${kind}` : sql``}
      AND (
        (hold_status IN ('retenida', 'confirmada') AND status IN ('cancelled', 'failed'))
        OR (hold_status = 'retenida' AND (status = 'paid' OR hold_expires_at <= ${now}))
        OR (hold_status = 'liberada' AND status = 'paid')
      )`);
  return list.map((row) => ({ row, action: decideHoldAction(holdState(row), now) })).filter((x) => x.action.type !== "ninguna");
}

/**
 * Pone cada retención de acuerdo con su reserva: libera las caducadas y las de reservas fallidas o
 * anuladas por cualquier vía (también las que no pasan por este módulo), y confirma las de reservas
 * pagadas. Es lo que ejecuta la tarea de checkouts abandonados; se puede invocar a mano.
 */
export async function syncInventoryHolds(now = Date.now(), kind?: InventoryKind) {
  const result = { released: 0, expired: 0, confirmed: 0, conflicts: 0 };
  for (const { row, action } of await pendingHoldActions(now, kind)) {
    if (action.type === "liberar") {
      if (await releaseInventoryHold(row.id, action.reason, undefined, now)) {
        result.released++;
        if (action.reason === "caducada") result.expired++;
      }
    } else if (action.type === "confirmar") {
      const o = await confirmInventoryHold(row.id, now);
      if (o === "confirmada") result.confirmed++;
      if (o === "conflicto") result.conflicts++;
    }
  }
  return result;
}

// ─── Reconciliación ───────────────────────────────────────────────────────────

export interface InventoryReport {
  checkedAt: number;
  /** Retenciones desalineadas con su reserva (lo que `syncInventoryHolds` corregiría). */
  pendingActions: { release: number; confirm: number };
  spaDrift: SpaSlotDrift[];
  /** Franjas con más plazas vivas que capacidad (sobreventa ya producida). */
  spaOverbooked: Array<{ slotId: number; expected: number; capacity: number }>;
  hotelOverbooked: Array<{ roomTypeId: number; date: string; occupied: number; capacity: number }>;
  conflicts: Array<{ reservationId: number; kind: InventoryKind; refId: number }>;
  applied: boolean;
  fixed: { holds: number; spaSlots: number };
}

async function spaLiveUnits(exec: Pick<Db, "execute">, slotIds?: readonly number[]) {
  const list = await rows<{ slot: number; units: number | string }>(exec, sql`
    SELECT inventory_ref_id AS slot, SUM(inventory_units) AS units FROM reservations
    WHERE inventory_kind = 'spa_slot' AND hold_status IN ('retenida', 'confirmada')
      ${slotIds ? sql`AND inventory_ref_id IN (${idList(slotIds)})` : sql``}
    GROUP BY inventory_ref_id`);
  return new Map(list.map((r) => [Number(r.slot), Number(r.units)]));
}

/**
 * Recalcula la ocupación desde las reservas vivas y la compara con lo almacenado.
 * Por defecto SOLO informa. Con `apply: true` sincroniza las retenciones y fija `spa_slots.bookedCount`
 * a las plazas vivas (cada franja bajo bloqueo). Ojo: un `bookedCount` ajustado a mano para reservas que
 * no existen como reserva aparece como desajuste y la corrección lo sobrescribe.
 * La sobreventa del hotel no tiene contador que corregir: se informa para gestión manual.
 */
export async function reconcileInventory(opts: { apply?: boolean; kind?: InventoryKind; fromDate?: string; now?: number } = {}): Promise<InventoryReport> {
  const now = opts.now ?? Date.now();
  const fromDate = opts.fromDate ?? new Date(now).toISOString().slice(0, 10);
  const d = await db();
  const report: InventoryReport = {
    checkedAt: now,
    pendingActions: { release: 0, confirm: 0 },
    spaDrift: [],
    spaOverbooked: [],
    hotelOverbooked: [],
    conflicts: [],
    applied: !!opts.apply,
    fixed: { holds: 0, spaSlots: 0 },
  };

  const pending = await pendingHoldActions(now, opts.kind);
  report.pendingActions.release = pending.filter((p) => p.action.type === "liberar").length;
  report.pendingActions.confirm = pending.filter((p) => p.action.type === "confirmar").length;
  if (opts.apply && pending.length > 0) {
    const s = await syncInventoryHolds(now, opts.kind);
    report.fixed.holds = s.released + s.confirmed + s.conflicts;
  }

  if (!opts.kind || opts.kind === "spa_slot") {
    const live = await spaLiveUnits(d);
    const liveIds = Array.from(live.keys());
    const slots = await rows<{ id: number; bookedCount: number; capacity: number }>(d, sql`
      SELECT id, bookedCount, capacity FROM spa_slots
      WHERE date >= ${fromDate} AND (bookedCount > 0 ${liveIds.length ? sql`OR id IN (${idList(liveIds)})` : sql``})`);
    report.spaDrift = spaSlotDrift(slots, live);
    report.spaOverbooked = slots
      .filter((s) => (live.get(s.id) ?? 0) > s.capacity)
      .map((s) => ({ slotId: s.id, expected: live.get(s.id) ?? 0, capacity: s.capacity }));
    if (opts.apply) {
      for (const drift of report.spaDrift) {
        await inTx(async (tx) => {
          // Bloqueo de la franja y recálculo bajo él: una retención en curso espera o ya está confirmada
          await tx.execute(sql`SELECT id FROM spa_slots WHERE id = ${drift.slotId} FOR UPDATE`);
          const expected = (await spaLiveUnits(tx, [drift.slotId])).get(drift.slotId) ?? 0;
          if (await affected(tx, sql`UPDATE spa_slots SET bookedCount = ${expected} WHERE id = ${drift.slotId} AND bookedCount <> ${expected}`)) report.fixed.spaSlots++;
        });
      }
    }
  }

  if (!opts.kind || opts.kind === "hotel_room") {
    const [range] = await rows<{ maxOut: string | null }>(d, sql`
      SELECT MAX(stay_check_out) AS maxOut FROM reservations
      WHERE inventory_kind = 'hotel_room' AND hold_status IN ('retenida', 'confirmada') AND stay_check_out > ${fromDate}`);
    if (range?.maxOut) {
      const occ = await hotelOccupancy(d, null, fromDate, range.maxOut, now);
      const roomIds = Array.from(occ.keys());
      const rooms = roomIds.length ? await rows<{ id: number; totalUnits: number }>(d, sql`SELECT id, totalUnits FROM room_types WHERE id IN (${idList(roomIds)})`) : [];
      const blocks = roomIds.length ? await rows<{ roomTypeId: number; date: string; availableUnits: number }>(d, sql`
        SELECT roomTypeId, date, availableUnits FROM room_blocks WHERE roomTypeId IN (${idList(roomIds)}) AND date >= ${fromDate} AND date < ${range.maxOut}`) : [];
      for (const room of rooms) {
        for (const [date, occupied] of Array.from(occ.get(room.id) ?? new Map<string, number>())) {
          const block = blocks.find((b) => Number(b.roomTypeId) === room.id && b.date === date);
          const capacity = nightCapacity(room.totalUnits, block?.availableUnits);
          if (occupied > capacity) report.hotelOverbooked.push({ roomTypeId: room.id, date, occupied, capacity });
        }
      }
    }
  }

  const conflicts = await rows<{ id: number; inventory_kind: InventoryKind; inventory_ref_id: number }>(d, sql`
    SELECT id, inventory_kind, inventory_ref_id FROM reservations
    WHERE hold_status = 'conflicto' ${opts.kind ? sql`AND inventory_kind = ${opts.kind}` : sql``}`);
  report.conflicts = conflicts.map((c) => ({ reservationId: c.id, kind: c.inventory_kind, refId: Number(c.inventory_ref_id) }));
  return report;
}
