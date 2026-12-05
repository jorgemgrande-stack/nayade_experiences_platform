/**
 * Extras que se piden desde «Suscripción» y no son (todavía) productos del catálogo con precio: se registran como
 * solicitud comercial en el CRM central. Son dos cosas distintas: ampliar el cupo de idiomas y contratar el servicio
 * de traducir el contenido.
 */
export const SUBSCRIPTION_EXTRAS = ["extra-language", "translation-service"] as const;
export type SubscriptionExtra = (typeof SUBSCRIPTION_EXTRAS)[number];

export const SUBSCRIPTION_EXTRA_NAMES: Record<SubscriptionExtra, string> = {
  "extra-language": "Idioma adicional",
  "translation-service": "Servicio de traducción",
};

export interface ExtraRequestView {
  reference: string;
  extra: SubscriptionExtra;
  status: "received" | "in_progress" | "completed" | "closed";
  createdAt: number;
}
