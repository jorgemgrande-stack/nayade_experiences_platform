/**
 * Solicitud de presupuesto desde el cotizador o el configurador (CAP-09, fase de conversión). Piezas PURAS compartidas por el navegador y
 * el servidor: el formulario que ofrece el bloque (reutiliza el formulario a medida de CAP-07: mismos campos, validación, consentimiento,
 * antirrobots y alta en el CRM), la huella de la selección y el resumen del presupuesto.
 *
 * Regla de oro: el navegador manda SOLO la selección (plan, periodo, productos, cantidades, datos pedidos) y lo que vio (para detectar un
 * catálogo que cambió). El servidor recalcula con el catálogo de la empresa de la web y nunca usa un importe recibido.
 */
import { newFormField, type BlockDataMap, type FormFieldItem } from "../pageBlocks";
import type { QuoteInput, QuoteResult } from "./quoteEngine";
import type { QuoteBlockOptions } from "./quoteBlock";

export const QUOTE_REQUEST_DEFAULT_SUCCESS = "Hemos recibido tu solicitud. El equipo revisará tu configuración y te responderá con el presupuesto.";
export const QUOTE_SUMMARY_MAX = 3900;

/** Lo que el navegador dice haber visto (céntimos). Si no coincide con el cálculo del servidor, la solicitud se rechaza con un «conflicto». */
export interface QuoteSeen { monthlyCents: number; yearlyCents: number; onceCents: number; catalogVersion: string }

/** Campos de la solicitud, en el orden del formulario («f0», «f1»…). `summary` lo rellena SIEMPRE el servidor; el navegador no lo muestra. */
export interface QuoteFormLayout {
  form: BlockDataMap["form"];
  keys: { name: string; email: string; phone?: string; company?: string; message?: string; summary: string };
}

export function buildQuoteRequestForm(o: QuoteBlockOptions): QuoteFormLayout {
  const fields: FormFieldItem[] = [];
  const keys: Record<string, string> = {};
  const add = (id: string, f: FormFieldItem) => { keys[id] = `f${fields.length}`; fields.push(f); };
  add("name", newFormField("text", "Nombre", { required: "on", role: "name", width: "half" }));
  add("email", newFormField("email", "Correo electrónico", { required: "on", role: "email", width: "half" }));
  if (o.reqPhone !== "hidden") add("phone", newFormField("phone", "Teléfono", { required: o.reqPhone === "required" ? "on" : "off", role: "phone", width: "half" }));
  if (o.reqCompany !== "hidden") add("company", newFormField("text", "Empresa", { required: o.reqCompany === "required" ? "on" : "off", role: "company", width: "half" }));
  if (o.reqMessage !== "hidden") add("message", newFormField("textarea", "Mensaje", { required: o.reqMessage === "required" ? "on" : "off" }));
  add("summary", newFormField("textarea", "Presupuesto calculado por el servidor"));
  const form: BlockDataMap["form"] = {
    title: o.reqCampaign ? `Solicitud de presupuesto · ${o.reqCampaign}` : "Solicitud de presupuesto",
    intro: "", fields, submitLabel: o.reqSubmitLabel || "Solicitar presupuesto", successMessage: o.reqSuccess || QUOTE_REQUEST_DEFAULT_SUCCESS,
    redirectUrl: o.reqRedirect, consent: "on", errorMessage: "", consentText: o.reqConsentText, marketingConsent: "off", notifyOwner: o.reqNotify ? "on" : "off", captcha: o.reqCaptcha ? "on" : "off",
  };
  return { form, keys: keys as QuoteFormLayout["keys"] };
}

/** Huella canónica de una selección (orden de productos irrelevante): base de la idempotencia de la solicitud. */
export function quoteFingerprint(input: QuoteInput): string {
  const items = [...(input.items ?? [])].map((i) => `${i.key}*${i.quantity ?? 1}`).sort();
  const metrics = Object.entries(input.metrics ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`);
  return JSON.stringify([input.plan, input.interval, items, input.users ?? null, input.sites ?? null, input.storageGb ?? null, metrics]);
}

const money = (cents: number, cur: string | null) => {
  try { return new Intl.NumberFormat("es-ES", { style: "currency", currency: cur ?? "EUR" }).format(cents / 100); } catch { return `${(cents / 100).toFixed(2)} ${cur ?? ""}`; }
};

/** Resumen del presupuesto CALCULADO POR EL SERVIDOR para el equipo (queda en la oportunidad del CRM). Texto plano, sin importes del navegador. */
export function summarizeQuote(r: QuoteResult, ctx: { origin: string; campaign?: string; page?: string }): string {
  if (!r.available || !r.totals || !r.plan) return "Sin cálculo disponible";
  const t = r.totals, cur = r.currency;
  const per = (l: QuoteResult["lines"][number]) => (l.interval === "year" ? "/año" : l.interval === "month" ? "/mes" : " (pago único)");
  const lines = r.lines.map((l) => {
    const amount = l.status === "on_quote" ? "a presupuesto" : l.status === "included_in_plan" || l.status === "included_in_bundle" ? "incluido" : `${l.quantity > 1 && l.unitCents !== null ? `${l.quantity} × ${money(l.unitCents, cur)} = ` : ""}${money(l.amountCents, cur)}${per(l)}`;
    return `- ${l.name}: ${amount}`;
  });
  const tax = t.taxIncluded ? `IVA incluido (${t.taxRateBp / 100} %)` : `IVA aparte (${t.taxRateBp / 100} %)`;
  const out = [
    `Plan: ${r.plan.name} · ${r.plan.interval === "year" ? "anual" : "mensual"}`,
    ...lines,
    t.monthlyCents ? `Total mensual: ${money(t.monthlyCents, cur)} · ${tax}` : "",
    t.yearlyCents ? `Total anual: ${money(t.yearlyCents, cur)} · ${tax}` : "",
    t.onceCents ? `Pagos únicos: ${money(t.onceCents, cur)} · ${tax}` : "",
    `Contratación: ${r.contracting.state === "self_service" ? "directa" : r.contracting.state === "request" ? "por solicitud" : "no disponible"}`,
    `Versión del catálogo: ${r.catalogVersion ?? "?"}`,
    `Origen: ${ctx.origin}${ctx.page ? ` · ${ctx.page}` : ""}${ctx.campaign ? ` · campaña ${ctx.campaign}` : ""}`,
  ].filter(Boolean).join("\n");
  return out.length > QUOTE_SUMMARY_MAX ? `${out.slice(0, QUOTE_SUMMARY_MAX - 1)}…` : out;
}
