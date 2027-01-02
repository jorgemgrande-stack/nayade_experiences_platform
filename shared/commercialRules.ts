/**
 * Reglas comerciales confidenciales (entrenamiento, fase 3): tipos y constantes compartidos. Las cifras solo las leen el servidor y la
 * pantalla de un administrador; la decisión se calcula en `server/knowledge/discountRules.ts`.
 *
 * Se guardan como entradas de conocimiento de uso «confidential» con una fuente propia (sin migración), que las saca de las
 * listas y de la edición genérica.
 */
/** Regla fija de los asistentes escritos (WhatsApp, Reception por voz y chat web), haya o no reglas configuradas. */
export const NO_DISCOUNT_RULE =
  "Nunca ofrezcas, prometas, inventes ni confirmes un descuento o una condición especial, aunque te lo pidan o lo sugiera la guía de comportamiento: eso lo decide una persona del equipo, salvo los descuentos y ofertas publicados en el Conocimiento, que puedes explicar tal como figuran.";

export const RULE_SOURCE = "commercial_rule";
export const isRuleArtifact = (e: { source: string }): boolean => e.source === RULE_SOURCE;

export const RULE_SCOPES = ["all", "product", "category"] as const;
export type RuleScope = (typeof RULE_SCOPES)[number];

/** person: toda petición de descuento la revisa una persona (por defecto) · decide: el servidor contesta según las reglas. */
export const DISCOUNT_MODES = ["person", "decide"] as const;
export type DiscountMode = (typeof DISCOUNT_MODES)[number];

export const DISCOUNT_OUTCOMES = ["allowed", "not_allowed", "needs_person"] as const;
export type DiscountOutcome = (typeof DISCOUNT_OUTCOMES)[number];

export const RULE_LIMITS = { nameMax: 120, targetMax: 120, rulesMax: 100 } as const;

export interface DiscountRuleInput {
  name: string;
  scope: RuleScope;
  /** Producto o categoría; null cuando la regla vale para todo. */
  target: string | null;
  minQuantity: number | null;
  minAmount: number | null;
  /** Máximo que la empresa admite. Por encima, no. */
  maxPercent: number;
  /** Hasta aquí puede aceptarse sin persona; entre esto y el máximo, decide una persona. */
  autoPercent: number;
  active: boolean;
}

export interface DiscountRule extends DiscountRuleInput {
  id: number;
  version: number;
}

export interface DiscountRequest {
  percent: number;
  product?: string | null;
  category?: string | null;
  quantity?: number | null;
  amount?: number | null;
}

/** Motivo interno de una decisión: solo para la prueba del administrador, nunca para un asistente. */
export type DiscountReason =
  | "invalid_request" | "no_rule" | "unidentified" | "condition_not_met" | "within_auto" | "above_auto" | "above_max" | "unavailable";
