/**
 * Lo ÚNICO que un asistente puede preguntar sobre descuentos: permitido, no permitido o lo decide una persona, con una frase
 * apta para el cliente. Nunca salen el límite, el margen, el motivo ni el nombre de la regla.
 *
 * Contra el sondeo (un «sí/no» repetido permite acotar el límite por bisección):
 *  - por defecto (modo «person») no se evalúa nada: todo descuento lo revisa una persona;
 *  - en modo «decide»: hace falta conversación y cliente identificados; una sola respuesta real por conversación cada 24 h
 *    (otra petición distinta pasa a una persona); y topes de conversaciones por cliente y por empresa.
 * Los topes viven en memoria del proceso: se reinician con él y se multiplican por el número de réplicas.
 *
 * Todavía NO está conectado a ningún asistente.
 */
import type { DiscountOutcome, DiscountReason, DiscountRequest } from "../../shared/commercialRules";
import type { DiscountRuleService } from "./discountRules";

export type DecisionLang = "es" | "de";
export const DISCOUNT_SENTENCES: Record<DecisionLang, Record<DiscountOutcome, string>> = {
  es: {
    allowed: "Ese descuento se puede aplicar a esta solicitud.",
    not_allowed: "No es posible aplicar ese descuento.",
    needs_person: "Ese descuento lo tiene que revisar una persona del equipo.",
  },
  de: {
    allowed: "Dieser Rabatt kann auf diese Anfrage angewendet werden.",
    not_allowed: "Dieser Rabatt ist leider nicht möglich.",
    needs_person: "Diesen Rabatt muss eine Person aus unserem Team prüfen.",
  },
};

export const PROBE_LIMITS = { perSubject: 3, perTenant: 60, windowMs: 24 * 3600_000, maxKeys: 20_000 } as const;

/** Estos motivos no dependen de la cifra pedida: no gastan la respuesta de la conversación. */
const HARMLESS: ReadonlySet<DiscountReason> = new Set<DiscountReason>(["invalid_request", "no_rule", "unidentified", "unavailable"]);

export class ProbeGuard {
  private conversations = new Map<string, { asked: string; outcome: DiscountOutcome; at: number }>();
  private spent = new Map<string, number[]>();

  constructor(private readonly now: () => number = Date.now, private readonly limits: { perSubject: number; perTenant: number; windowMs: number; maxKeys: number } = PROBE_LIMITS) {}

  private recent(key: string) {
    const from = this.now() - this.limits.windowMs;
    return (this.spent.get(key) ?? []).filter((t) => t > from);
  }

  private prune() {
    const from = this.now() - this.limits.windowMs;
    this.conversations.forEach((v, k) => { if (v.at <= from) this.conversations.delete(k); });
    this.spent.forEach((v, k) => { if (v.every((t) => t <= from)) this.spent.delete(k); });
  }

  /**
   * Lo que se puede contestar (`outcome` es lo que dicen las reglas AHORA: si cambiaron, no se repite lo contestado). Comprueba y anota en el mismo paso (sin esperas), así que dos peticiones simultáneas no cuelan
   * dos respuestas. Lleno: nunca se olvida a nadie para hacer sitio, se pasa a una persona.
   */
  answer(keys: { tenant: string; conversation: string; subject: string }, asked: string, outcome: DiscountOutcome): DiscountOutcome {
    const conv = JSON.stringify([keys.tenant, keys.conversation]);
    const prior = this.conversations.get(conv);
    if (prior && prior.at > this.now() - this.limits.windowMs) return prior.asked === asked && prior.outcome === outcome ? outcome : "needs_person";
    if (this.conversations.size >= this.limits.maxKeys || this.spent.size >= this.limits.maxKeys) {
      this.prune();
      if (this.conversations.size >= this.limits.maxKeys || this.spent.size >= this.limits.maxKeys) return "needs_person";
    }
    const subject = JSON.stringify([keys.tenant, keys.subject]), tenant = JSON.stringify([keys.tenant]);
    const mine = this.recent(subject), all = this.recent(tenant);
    if (mine.length >= this.limits.perSubject || all.length >= this.limits.perTenant) return "needs_person";
    const t = this.now();
    this.spent.set(subject, [...mine, t]);
    this.spent.set(tenant, [...all, t]);
    this.conversations.set(conv, { asked, outcome, at: t });
    return outcome;
  }
}

export interface DecisionInput {
  /** Los datos del pedido los pone el SERVIDOR (catálogo, presupuesto), no el modelo ni el cliente. */
  request: DiscountRequest;
  tenant: string;
  /** Identificador de la conversación o llamada, puesto por el servidor. */
  conversationKey: string | null;
  /** Identidad comprobada del cliente (p. ej. su número de WhatsApp). Sin ella, decide una persona. */
  subjectKey: string | null;
  lang?: DecisionLang | null;
}

export interface Decision {
  outcome: DiscountOutcome;
  message: string;
}

export async function decideDiscount(input: DecisionInput, deps: { rules: Pick<DiscountRuleService, "evaluate">; guard: ProbeGuard }): Promise<Decision> {
  const lang: DecisionLang = input.lang === "de" ? "de" : "es";
  const say = (outcome: DiscountOutcome): Decision => ({ outcome, message: DISCOUNT_SENTENCES[lang][outcome] });
  try {
    const { tenant, conversationKey, subjectKey, request } = input;
    if (!tenant?.trim() || !conversationKey?.trim() || !subjectKey?.trim()) return say("needs_person");
    const r = await deps.rules.evaluate(request);
    if (r.mode !== "decide" || HARMLESS.has(r.reason)) return say("needs_person");
    const asked = JSON.stringify([request.percent, request.product ?? null, request.category ?? null, request.quantity ?? null, request.amount ?? null]);
    return say(deps.guard.answer({ tenant, conversation: conversationKey, subject: subjectKey }, asked, r.outcome));
  } catch {
    return say("needs_person");
  }
}
