/**
 * «Pedir la activación» de WhatsApp IA desde el asistente de conexión.
 *
 * El módulo está contratado pero en `pending_setup`: lo activa el equipo de Big Elephant desde la ficha de la empresa
 * (acción «Activar» de sus licencias, con motivo y registro). Esta pieza solo abre la SOLICITUD en el soporte de la
 * empresa, ya identificada (módulo y estado de la conexión), para que el equipo no tenga que pedir nada más.
 *
 *  - Sin duplicados: si la empresa ya tiene una solicitud de activación abierta, se devuelve esa; nunca se abre otra.
 *    Dentro de este proceso, dos clics a la vez comparten la misma apertura.
 *  - Sin credenciales: el texto es fijo y solo dice qué pasos están verificados. Nunca incluye datos de la cuenta,
 *    claves ni el número.
 *  - La empresa y el módulo los fija el servidor (la empresa de la sesión y WhatsApp IA); no se aceptan del cliente.
 */
import type { CommerceClient } from "../commerceClient";
import type { SetupReport } from "../../shared/whatsappCloud";

export const ACTIVATION_TITLE = "Activación de WhatsApp IA";
const OPEN_STATUSES: ReadonlySet<string> = new Set(["open", "in_progress", "waiting_customer"]);

export type ActivationRequestView = { state: "none" } | { state: "requested"; ticketId: number; status: string; createdAt: number | null };

type Tickets = Pick<CommerceClient, "tickets" | "openTicket">;
interface TicketRow {
  id: number;
  title: string;
  status: string;
  createdAt?: number | null;
}

const rows = (raw: unknown): TicketRow[] =>
  Array.isArray((raw as { tickets?: unknown })?.tickets)
    ? ((raw as { tickets: unknown[] }).tickets.filter((t) => !!t && typeof (t as TicketRow).id === "number" && typeof (t as TicketRow).title === "string") as TicketRow[])
    : [];

/** La solicitud de activación abierta de esta empresa (la más reciente), o ninguna. */
export async function readActivationRequest(client: Pick<CommerceClient, "tickets">, tenantId: string): Promise<ActivationRequestView> {
  const mine = rows(await client.tickets(tenantId)).filter((t) => t.title === ACTIVATION_TITLE);
  const open = mine.filter((t) => OPEN_STATUSES.has(t.status)).sort((a, b) => b.id - a.id)[0];
  return open ? { state: "requested", ticketId: open.id, status: open.status, createdAt: typeof open.createdAt === "number" ? open.createdAt : null } : { state: "none" };
}

/** Texto fijo de la solicitud: qué pasos de la conexión están verificados. Sin datos de la cuenta ni claves. */
export function activationDescription(steps: SetupReport["steps"]): string {
  const state = (key: string) => (steps.find((s) => s.key === key)?.state === "ok" ? "verificado" : "pendiente");
  return [
    "Solicito la activación del módulo WhatsApp IA de mi empresa.",
    "",
    "Estado de la conexión con Meta:",
    `- Datos de la cuenta: ${state("account")}`,
    `- Credenciales y mensajes entrantes: ${state("webhook")}`,
    `- Número comprobado en Meta: ${state("number")}`,
    `- Meta envía los mensajes a mi empresa: ${state("subscription")}`,
    "",
    "Cuando el módulo esté activo podré hacer la prueba del primer mensaje y de la primera respuesta.",
  ].join("\n");
}

const inflight = new Map<string, Promise<ActivationRequestView>>();

/** Abre la solicitud (o devuelve la que ya hay). `requestedBy` es el correo de la persona que la pide. */
export function requestActivation(client: Tickets, o: { tenantId: string; requestedBy: string; steps: SetupReport["steps"] }): Promise<ActivationRequestView> {
  const running = inflight.get(o.tenantId);
  if (running) return running;
  const p = (async () => {
    const existing = await readActivationRequest(client, o.tenantId);
    if (existing.state === "requested") return existing;
    await client.openTicket(o.tenantId, { title: ACTIVATION_TITLE, description: activationDescription(o.steps), category: "account", requestedBy: o.requestedBy });
    return readActivationRequest(client, o.tenantId);
  })().finally(() => inflight.delete(o.tenantId));
  inflight.set(o.tenantId, p);
  return p;
}
