/**
 * Bandeja de avisos de pasarela (`payment_notifications`, migración 0119) en la base de la empresa en curso.
 *
 * Estados: `pending` (por procesar o reintentar) · `processing` (reclamado; `next_attempt_at` es la caducidad de la reserva)
 * · `done` · `review` (hace falta una persona: cobro sin servicio, segundo cobro, datos que no cuadran) · `failed`
 * (intentos agotados). Quien no conserva la reserva (`claim_token`) no puede cerrar ni reprogramar la fila.
 */
import { sql } from "drizzle-orm";
import { affected, defaultDb, inList, isDuplicateKey, rowsOf, backoffMs, errorText, LEASE_MS, MAX_ATTEMPTS, type DbProvider } from "./common";

export type NotificationRoute = "shop" | "restaurant";
export type NotificationStatus = "pending" | "processing" | "done" | "review" | "failed";

export interface NewNotification {
  provider: "redsys";
  route: NotificationRoute;
  merchantOrder: string;
  /** Identidad del aviso técnico (el mismo aviso reenviado). */
  fingerprint: string;
  /** Identidad de la operación bancaria (el mismo cobro contado dos veces con bytes distintos). */
  operationKey: string;
  authorized: boolean;
  amountCents: number;
  currency: string;
  responseCode: string;
  authCode: string;
  payload: string;
}

export interface NotificationRow extends Omit<NewNotification, "payload"> {
  id: number;
  payload: string | null;
  status: NotificationStatus;
  attempts: number;
  duplicates: number;
  lastError: string | null;
  receivedAt: number;
  processedAt: number | null;
}

const PAYLOAD_DONE_MS = 90 * 24 * 60 * 60_000;
const PAYLOAD_UNSETTLED_MS = 180 * 24 * 60 * 60_000;

const toRow = (r: Record<string, unknown>): NotificationRow => ({
  id: Number(r.id),
  provider: "redsys",
  route: r.route as NotificationRoute,
  merchantOrder: String(r.merchant_order),
  fingerprint: String(r.fingerprint),
  operationKey: String(r.operation_key),
  authorized: !!Number(r.authorized),
  amountCents: Number(r.amount_cents),
  currency: String(r.currency),
  responseCode: String(r.response_code),
  authCode: String(r.auth_code),
  payload: (r.payload as string | null) ?? null,
  status: r.status as NotificationStatus,
  attempts: Number(r.attempts),
  duplicates: Number(r.duplicates),
  lastError: (r.last_error as string | null) ?? null,
  receivedAt: Number(r.received_at),
  processedAt: r.processed_at == null ? null : Number(r.processed_at),
});

export function notificationStore(provider: DbProvider = defaultDb) {
  const db = async () => provider();
  return {
    /**
     * Guarda el aviso ya reclamado por quien lo recibe (un solo INSERT). Repetido (mismo aviso o misma operación): no
     * crea otra fila, lo cuenta y devuelve el estado de la que ya estaba.
     */
    async insertClaimed(n: NewNotification, token: string, now: number, leaseMs = LEASE_MS): Promise<{ isNew: boolean; id: number; status: NotificationStatus }> {
      const d = await db();
      try {
        const [r] = await d.execute(sql`INSERT INTO payment_notifications
          (provider, route, merchant_order, fingerprint, operation_key, authorized, amount_cents, currency, response_code, auth_code, payload, status, attempts, claim_token, next_attempt_at, received_at)
          VALUES (${n.provider}, ${n.route}, ${n.merchantOrder.slice(0, 40)}, ${n.fingerprint}, ${n.operationKey}, ${n.authorized ? 1 : 0}, ${n.amountCents}, ${n.currency.slice(0, 8)}, ${n.responseCode.slice(0, 8)}, ${n.authCode.slice(0, 32)}, ${n.payload}, 'processing', 1, ${token}, ${now + leaseMs}, ${now})`);
        return { isNew: true, id: Number((r as { insertId: number }).insertId), status: "processing" };
      } catch (e) {
        if (!isDuplicateKey(e)) throw e;
        // Dos búsquedas por clave única: con `OR ... ORDER BY id` MySQL recorre la tabla entera por la clave primaria
        const [row] = await rowsOf<{ id: number; status: NotificationStatus }>(d, sql`
          (SELECT id, status FROM payment_notifications WHERE provider = ${n.provider} AND route = ${n.route} AND fingerprint = ${n.fingerprint})
          UNION (SELECT id, status FROM payment_notifications WHERE provider = ${n.provider} AND route = ${n.route} AND operation_key = ${n.operationKey})
          ORDER BY id LIMIT 1`);
        if (!row) throw e;
        await affected(d, sql`UPDATE payment_notifications SET duplicates = duplicates + 1 WHERE id = ${row.id}`);
        return { isNew: false, id: Number(row.id), status: row.status };
      }
    },

    async get(id: number): Promise<NotificationRow | null> {
      const [r] = await rowsOf(await db(), sql`SELECT * FROM payment_notifications WHERE id = ${id}`);
      return r ? toRow(r) : null;
    },

    /** Avisos vencidos (pendientes con la espera cumplida o reservas caducadas). Acotado y por índice. */
    async dueIds(now: number, limit: number): Promise<number[]> {
      const rows = await rowsOf<{ id: number }>(await db(), sql`SELECT id FROM payment_notifications
        WHERE status IN ('pending','processing') AND next_attempt_at <= ${now} ORDER BY next_attempt_at, id LIMIT ${limit}`);
      return rows.map((r) => Number(r.id));
    },

    async claim(id: number, token: string, now: number, leaseMs = LEASE_MS): Promise<boolean> {
      return (await affected(await db(), sql`UPDATE payment_notifications SET status = 'processing', attempts = attempts + 1, claim_token = ${token}, next_attempt_at = ${now + leaseMs}
        WHERE id = ${id} AND status IN ('pending','processing') AND next_attempt_at <= ${now}`)) === 1;
    },

    async renew(id: number, token: string, now: number, leaseMs = LEASE_MS): Promise<boolean> {
      return (await affected(await db(), sql`UPDATE payment_notifications SET next_attempt_at = ${now + leaseMs} WHERE id = ${id} AND status = 'processing' AND claim_token = ${token}`)) === 1;
    },

    /** Cierra el aviso: `done`, o `review` con el motivo (queda como incidencia). */
    async finish(id: number, token: string, status: "done" | "review", now: number, reason: string | null = null): Promise<boolean> {
      const purgeAfter = now + (status === "done" ? PAYLOAD_DONE_MS : PAYLOAD_UNSETTLED_MS);
      return (await affected(await db(), sql`UPDATE payment_notifications SET status = ${status}, claim_token = NULL, next_attempt_at = NULL, processed_at = ${now}, purge_after = ${purgeAfter}, last_error = ${reason}
        WHERE id = ${id} AND status = 'processing' AND claim_token = ${token}`)) === 1;
    },

    /** Fallo al procesar: reprograma con espera creciente o, agotados los intentos, `failed`. `null` = ya no era nuestro. */
    async fail(id: number, token: string, attempts: number, error: unknown, now: number): Promise<"pending" | "failed" | null> {
      const exhausted = attempts >= MAX_ATTEMPTS;
      const status = exhausted ? "failed" : "pending";
      const n = await affected(await db(), sql`UPDATE payment_notifications SET status = ${status}, claim_token = NULL, next_attempt_at = ${exhausted ? null : now + backoffMs(attempts)},
        purge_after = ${exhausted ? now + PAYLOAD_UNSETTLED_MS : null}, last_error = ${errorText(error)} WHERE id = ${id} AND status = 'processing' AND claim_token = ${token}`);
      return n === 1 ? status : null;
    },

    /** ¿Otra operación autorizada ANTERIOR del mismo pedido? Es un segundo cobro, no un aviso repetido. */
    async hasEarlierAuthorized(row: Pick<NotificationRow, "id" | "provider" | "route" | "merchantOrder">): Promise<boolean> {
      const rows = await rowsOf(await db(), sql`SELECT id FROM payment_notifications
        WHERE merchant_order = ${row.merchantOrder} AND provider = ${row.provider} AND route = ${row.route} AND authorized = 1 AND id < ${row.id} LIMIT 1`);
      return rows.length > 0;
    },

    /** De estos pedidos, los que tienen un cobro autorizado sin cerrar: nadie debe darlos por abandonados. */
    async ordersWithUnsettledAuthorized(orders: readonly string[]): Promise<Set<string>> {
      const out = new Set<string>();
      for (let i = 0; i < orders.length; i += 500) {
        const rows = await rowsOf<{ o: string }>(await db(), sql`SELECT DISTINCT merchant_order AS o FROM payment_notifications
          WHERE merchant_order IN (${inList(orders.slice(i, i + 500))}) AND authorized = 1 AND status <> 'done'`);
        for (const r of rows) out.add(r.o);
      }
      return out;
    },

    /** Retira el contenido firmado de los avisos antiguos; quedan los datos de la operación. */
    async purgePayloads(now: number, limit = 200): Promise<number> {
      return affected(await db(), sql`UPDATE payment_notifications SET payload = NULL, purge_after = NULL WHERE purge_after <= ${now} ORDER BY purge_after LIMIT ${limit}`);
    },

    /** Avisos que necesitan una persona, para la vista de incidencias. Sin el contenido del aviso. */
    async listIncidents(limit = 100): Promise<Array<Omit<NotificationRow, "payload">>> {
      const rows = await rowsOf(await db(), sql`SELECT id, provider, route, merchant_order, fingerprint, operation_key, authorized, amount_cents, currency, response_code, auth_code, status, attempts, duplicates, last_error, received_at, processed_at
        FROM payment_notifications WHERE status IN ('review','failed') ORDER BY id DESC LIMIT ${Math.min(Math.max(limit, 1), 500)}`);
      return rows.map((r) => {
        const { payload: _payload, ...rest } = toRow(r);
        return rest;
      });
    },
  };
}

export type NotificationStore = ReturnType<typeof notificationStore>;
