/**
 * Colas del Inicio (shared/homeQueues.ts). Una sola definición por cifra: la usan la portada (recuento) y los listados
 * del CRM (filtro). Cada cola exige su capacidad contratada y excluye los registros identificados como prueba: marca
 * `is_test`, correo de dominio reservado (RFC 2606) o el nombre con el que la plataforma firma sus pruebas.
 */
import { and, desc, eq, gte, inArray, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { invoices, leads, quotes, reservations } from "../drizzle/schema";
import { getDb } from "./db";
import { getCapabilityAccess } from "./_core/capabilities/access";
import { periodRange, HOME_PERIODS, type HomePeriod } from "../shared/coreHomeSummary";
import { HOME_QUEUES, TEST_NAME_PREFIX, type HomeQueueKey } from "../shared/homeQueues";
import type { SiteFilters } from "./tpvSiteAccess";

export const homeQueueInput = z.object({
  key: z.enum(HOME_QUEUES),
  days: z.union([z.literal(HOME_PERIODS[0]), z.literal(HOME_PERIODS[1]), z.literal(HOME_PERIODS[2])]),
});

const RESERVED_TLDS = ["invalid", "example", "test", "localhost"];
const RESERVED_DOMAINS = ["example.com", "example.org", "example.net"];

/** Correo de dominio reservado (RFC 2606 / 6761): la misma regla que shared/testMode.ts, en SQL. */
export function reservedTestEmailSql(col: SQL | { name: string }): SQL {
  const c = sql`${col}`;
  const domain = sql`LOWER(SUBSTRING_INDEX(${c}, '@', -1))`;
  return sql`(${c} IS NOT NULL AND ${c} LIKE '%@%' AND (${domain} IN (${sql.join(RESERVED_DOMAINS.map((d) => sql`${d}`), sql`, `)}) OR SUBSTRING_INDEX(${domain}, '.', -1) IN (${sql.join(RESERVED_TLDS.map((d) => sql`${d}`), sql`, `)})))`;
}

/** Condición «no es una prueba» sobre el correo y el nombre de una fila. */
export function notTestSql(email: SQL | { name: string }, name: SQL | { name: string }): SQL {
  return sql`(NOT ${reservedTestEmailSql(email)} AND (${sql`${name}`} IS NULL OR UPPER(${sql`${name}`}) NOT LIKE ${`${TEST_NAME_PREFIX}%`}))`;
}

export const notTestLead = (): SQL => and(eq(leads.isTest, false), notTestSql(leads.email, leads.name))!;

const webSource = sql`(${leads.source} IS NULL OR ${leads.source} LIKE 'web%' OR ${leads.source} LIKE 'landing%')`;
// El mismo anti-ruido que los avisos del CRM (contactos creados solos, sin interacción)
const noNoise = sql`(${leads.email} IS NULL OR ${leads.email} NOT LIKE 'noreply@%') AND (${leads.name} IS NULL OR ${leads.name} NOT LIKE 'Contacto GHL%')`;
const STALE_LEAD_MS = 3 * 86_400_000;

export const QUEUE_CAPABILITIES: Record<HomeQueueKey, string[]> = {
  collected: ["shop-orders", "bill-cash"],
  receivable: ["bill-invoices"],
  requestsNew: ["crm-leads"],
  requestsUnanswered: ["crm-leads"],
  leadsUnattended: ["crm-leads"],
  quotesWaiting: ["crm-quotes"],
  funnelReceived: ["crm-leads"],
  funnelQuoted: ["crm-quotes"],
  funnelAccepted: ["crm-quotes"],
  funnelPaid: ["crm-quotes"],
};

export async function queueAllowed(key: HomeQueueKey): Promise<boolean> {
  for (const cap of QUEUE_CAPABILITIES[key]) {
    try {
      if ((await getCapabilityAccess().check(cap, { write: false })).allowed) return true;
    } catch {
      // Sin poder verificar la licencia no se enseña
    }
  }
  return false;
}

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
const ids = (rows: Array<{ id: number }>) => rows.map((r) => Number(r.id));

/** Facturas con saldo: emitidas, sin pedido cobrado y con importe pendiente después de sus abonos. */
export async function receivableInvoices(db: Db, own?: SiteFilters): Promise<Array<{ id: number; cents: number }>> {
  const pending = await db
    .select({ id: invoices.id, total: invoices.total })
    .from(invoices)
    .where(and(
      inArray(invoices.status, ["generada", "enviada"]),
      eq(invoices.invoiceType, "factura"),
      own?.reservation?.id(invoices.reservationId),
      own?.reservation?.invoice(invoices.id),
      notTestSql(invoices.clientEmail, invoices.clientName),
      sql`NOT EXISTS (SELECT 1 FROM ${reservations} WHERE ${reservations.status} = 'paid' AND (${reservations.id} = ${invoices.reservationId} OR ${reservations.invoiceId} = ${invoices.id}))`,
    ));
  const list = pending.map((p) => p.id);
  const credits = list.length
    ? await db.select({ creditNoteForId: invoices.creditNoteForId, total: invoices.total }).from(invoices).where(and(eq(invoices.invoiceType, "abono"), ne(invoices.status, "anulada"), inArray(invoices.creditNoteForId, list)))
    : [];
  const credited = new Map<number, number>();
  for (const c of credits) if (c.creditNoteForId != null) credited.set(c.creditNoteForId, (credited.get(c.creditNoteForId) ?? 0) + Math.abs(Number(c.total) || 0));
  return pending
    .map((p) => ({ id: p.id, cents: Math.round((Number(p.total) || 0) * 100) - Math.round((credited.get(p.id) ?? 0) * 100) }))
    .filter((p) => p.cents > 0);
}

/** Identificadores de una cola, sin comprobar licencias (usar `homeQueueIds`). */
export async function queueIdsFrom(db: Db, key: HomeQueueKey, days: HomePeriod, now: number): Promise<number[]> {
  const p = periodRange(now, days);
  const inPeriod = and(gte(leads.createdAt, new Date(p.from)), lt(leads.createdAt, new Date(p.to)));
  const leadIds = (where: SQL) => db.select({ id: leads.id }).from(leads).where(and(notTestLead(), where)).orderBy(desc(leads.createdAt)).then(ids);
  // Embudo por cohorte: solicitudes recibidas en el periodo y hasta dónde han llegado (cada etapa dentro de la anterior)
  const reached = (cond: SQL) => sql`EXISTS (SELECT 1 FROM ${quotes} WHERE ${quotes.leadId} = ${leads.id} AND ${cond})`;
  const sent = sql`(${quotes.status} <> 'borrador')`;
  const accepted = sql`(${quotes.status} = 'aceptado' OR ${quotes.acceptedAt} IS NOT NULL OR ${quotes.paidAt} IS NOT NULL)`;
  const paid = sql`(${quotes.paidAt} IS NOT NULL)`;
  switch (key) {
    case "collected":
      return db.select({ id: reservations.id }).from(reservations)
        .where(and(eq(reservations.status, "paid"), notTestSql(reservations.customerEmail, reservations.customerName), sql`${reservations.paidAt} >= ${p.from} AND ${reservations.paidAt} < ${p.to}`))
        .then(ids);
    case "receivable":
      return ids(await receivableInvoices(db));
    case "requestsNew":
      return leadIds(and(webSource, inPeriod)!);
    case "requestsUnanswered":
      return leadIds(and(webSource, eq(leads.opportunityStatus, "nueva"), noNoise)!);
    case "leadsUnattended":
      return leadIds(and(
        sql`NOT ${webSource}`,
        eq(leads.opportunityStatus, "nueva"),
        or(sql`${leads.lastContactAt} IS NULL`, lt(leads.lastContactAt, new Date(now - STALE_LEAD_MS))),
        noNoise,
      )!);
    case "quotesWaiting":
      return db.select({ id: quotes.id }).from(quotes).innerJoin(leads, eq(leads.id, quotes.leadId))
        .where(and(inArray(quotes.status, ["enviado", "visualizado"]), notTestLead()))
        .then(ids);
    case "funnelReceived":
      return leadIds(inPeriod!);
    case "funnelQuoted":
      return leadIds(and(inPeriod, reached(sent))!);
    case "funnelAccepted":
      return leadIds(and(inPeriod, reached(sql`${sent} AND ${accepted}`))!);
    case "funnelPaid":
      return leadIds(and(inPeriod, reached(sql`${sent} AND ${accepted} AND ${paid}`))!);
  }
}

/** Cola de la empresa en curso. Sin la capacidad, o sin base de datos, vacía. */
export async function homeQueueIds(input: { key: HomeQueueKey; days: HomePeriod }, now = Date.now()): Promise<number[]> {
  if (!(await queueAllowed(input.key))) return [];
  const db = await getDb();
  return db ? queueIdsFrom(db, input.key, input.days, now) : [];
}

/** Para un listado: `[-1]` cuando la cola está vacía (un listado filtrado nunca se convierte en «todo»). */
export async function homeQueueFilterIds(input: { key: HomeQueueKey; days: HomePeriod }): Promise<number[]> {
  const list = await homeQueueIds(input);
  return list.length ? list : [-1];
}
