/**
 * Colas del Inicio: cada cifra de la portada y el listado que abre salen de la MISMA definición (server/coreHomeQueuesDb.ts),
 * así que cuadran por construcción. El enlace lleva solo el nombre de la cola (`?inicio=…&dias=…`), nunca identificadores.
 */
import { HOME_PERIODS, type HomePeriod, DEFAULT_HOME_PERIOD } from "./coreHomeSummary";

export const HOME_QUEUES = [
  "collected", "receivable", "requestsNew", "requestsUnanswered", "leadsUnattended", "quotesWaiting",
  "funnelReceived", "funnelQuoted", "funnelAccepted", "funnelPaid",
] as const;
export type HomeQueueKey = (typeof HOME_QUEUES)[number];

export type HomeQueueEntity = "leads" | "quotes" | "reservations" | "invoices";
export const HOME_QUEUE_ENTITY: Record<HomeQueueKey, HomeQueueEntity> = {
  collected: "reservations",
  receivable: "invoices",
  requestsNew: "leads",
  requestsUnanswered: "leads",
  leadsUnattended: "leads",
  quotesWaiting: "quotes",
  funnelReceived: "leads",
  funnelQuoted: "leads",
  funnelAccepted: "leads",
  funnelPaid: "leads",
};

export const homeQueueHref = (key: HomeQueueKey, days: HomePeriod): string => `/admin/crm?tab=${HOME_QUEUE_ENTITY[key]}&inicio=${key}&dias=${days}`;

/** Cola pedida en la URL de un listado, si es de esa pantalla. Pura. */
export function homeQueueFromSearch(search: string, entity: HomeQueueEntity): { key: HomeQueueKey; days: HomePeriod } | null {
  const p = new URLSearchParams(search);
  const key = p.get("inicio") as HomeQueueKey | null;
  if (!key || !(HOME_QUEUES as readonly string[]).includes(key) || HOME_QUEUE_ENTITY[key] !== entity) return null;
  const days = Number(p.get("dias"));
  return { key, days: (HOME_PERIODS as readonly number[]).includes(days) ? (days as HomePeriod) : DEFAULT_HOME_PERIOD };
}

/** Marca de los registros de prueba que crea la propia plataforma al verificar una tienda. */
export const TEST_NAME_PREFIX = "PRUEBA BIG ELEPHANT";

/** Una solicitud es lo que entra por un formulario de la web; el resto de oportunidades, no. */
export const isWebRequestSource = (source: string | null | undefined): boolean => !source || /^(web|landing)/.test(source);
