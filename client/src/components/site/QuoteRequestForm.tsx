/**
 * Solicitud de presupuesto del cotizador y del configurador. Usa el MISMO formulario a medida de CAP-07 (`StudioFormFields`: validación,
 * consentimiento, campo trampa, tiempo mínimo, antirrobots) con los campos que configuró la empresa en el bloque. Al enviar manda SOLO la
 * selección y lo que la persona vio: el servidor recalcula con el catálogo de la empresa y registra la oportunidad en su CRM. Ningún importe
 * del navegador se usa nunca. Estados: enviada, precio o selección cambiados (409), demasiadas solicitudes (429), servicio no disponible (503).
 */
import { useMemo, useRef, useState, type ReactNode } from "react";
import { trpc } from "@/lib/trpc";
import { StudioFormFields, type RemoteSubmit } from "./StudioForm";
import { buildQuoteRequestForm, quoteFingerprint } from "@shared/studio/quoteRequest";
import type { QuoteBlockOptions } from "@shared/studio/quoteBlock";
import type { QuoteInput, QuoteResult } from "@shared/studio/quoteEngine";

const WORDS = {
  es: {
    title: "Solicitar presupuesto", conflict: "Tu configuración o el precio han cambiado. Recarga la página para ver el importe actualizado.", priceChanged: "El precio ha cambiado desde que lo calculaste. Recarga la página para ver el nuevo importe.",
    rate: "Has enviado varias solicitudes seguidas. Espera unos minutos e inténtalo de nuevo.", unavailable: "No podemos tramitar la solicitud ahora mismo. Inténtalo de nuevo en unos minutos.",
    invalid: "La solicitud no es válida. Revisa los datos e inténtalo de nuevo.", reload: "Recargar", sent: "Hemos recibido tu solicitud. El equipo revisará tu configuración y te responderá con el presupuesto.",
  },
  de: {
    title: "Angebot anfordern", conflict: "Ihre Konfiguration oder der Preis haben sich geändert. Laden Sie die Seite neu, um den aktuellen Betrag zu sehen.", priceChanged: "Der Preis hat sich seit Ihrer Berechnung geändert. Laden Sie die Seite neu, um den neuen Betrag zu sehen.",
    rate: "Sie haben mehrere Anfragen kurz hintereinander gesendet. Warten Sie einige Minuten und versuchen Sie es erneut.", unavailable: "Die Anfrage kann derzeit nicht bearbeitet werden. Versuchen Sie es in einigen Minuten erneut.",
    invalid: "Die Anfrage ist ungültig. Prüfen Sie die Angaben und versuchen Sie es erneut.", reload: "Neu laden", sent: "Wir haben Ihre Anfrage erhalten. Das Team prüft Ihre Konfiguration und antwortet Ihnen mit dem Angebot.",
  },
  en: {
    title: "Request a quote", conflict: "Your configuration or the price has changed. Reload the page to see the updated amount.", priceChanged: "The price has changed since you calculated it. Reload the page to see the new amount.",
    rate: "You have sent several requests in a row. Wait a few minutes and try again.", unavailable: "We cannot process the request right now. Please try again in a few minutes.",
    invalid: "The request is not valid. Check the details and try again.", reload: "Reload", sent: "We have received your request. The team will review your configuration and reply with the quote.",
  },
} as const;

const UTM_KEYS = ["source", "medium", "campaign", "term", "content"] as const;
function currentUtm(): Partial<Record<(typeof UTM_KEYS)[number], string>> {
  const out: Partial<Record<(typeof UTM_KEYS)[number], string>> = {};
  try {
    const q = new URLSearchParams(window.location.search);
    for (const k of UTM_KEYS) { const v = q.get(`utm_${k}`); if (v) out[k] = v.slice(0, 100); }
  } catch { /* sin UTM */ }
  return out;
}
function currentSlug(): string {
  const parts = window.location.pathname.split("/").filter(Boolean);
  const last = parts[parts.length - 1] ?? "";
  return /^[a-z0-9-]{1,64}$/.test(last) ? last : "inicio";
}
const newId = () => {
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, "");
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
};

type Status = { kind: "conflict" | "price" | "rate" | "unavailable" | "invalid"; text: string } | null;

export interface QuoteRequestFormProps {
  opts: QuoteBlockOptions;
  blockId: string;
  input: QuoteInput;
  result: QuoteResult;
  lang: string;
  /** Acciones posteriores (enlace configurado en el bloque) dibujadas por quien llama, con sus enlaces del sitio. */
  after?: ReactNode;
}

export function QuoteRequestForm({ opts, blockId, input, result, lang, after }: QuoteRequestFormProps) {
  const w = WORDS[(lang.slice(0, 2) as keyof typeof WORDS)] ?? WORDS.es;
  const layout = useMemo(() => buildQuoteRequestForm(opts), [opts]);
  // El navegador no muestra el campo del resumen: lo rellena el servidor (siempre es el último)
  const form = useMemo(() => ({ ...layout.form, fields: layout.form.fields.slice(0, -1), successMessage: opts.reqSuccess || w.sent }), [layout, opts.reqSuccess, w.sent]);
  const mutation = trpc.studioQuote.request.useMutation();
  const [status, setStatus] = useState<Status>(null);
  const [done, setDone] = useState(false);
  // Una clave de idempotencia por selección: reintentar la misma no duplica; cambiar la selección es otra solicitud
  const idRef = useRef<{ fp: string; id: string }>({ fp: "", id: "" });
  const fp = quoteFingerprint(input);
  if (idRef.current.fp !== fp) idRef.current = { fp, id: newId() };

  const remote: RemoteSubmit = async (values, consent, ctx) => {
    setStatus(null);
    const str = (k?: string) => (k ? String(values[k] ?? "").trim() : "");
    const t = result.totals;
    // La selección se limpia de valores no numéricos; ningún importe viaja como dato a creer
    const selection: Record<string, unknown> = { plan: input.plan, interval: input.interval };
    if (input.items?.length) selection.items = input.items.map((i) => ({ key: i.key, ...(i.quantity && i.quantity > 1 ? { quantity: i.quantity } : {}) }));
    for (const k of ["users", "sites", "storageGb"] as const) if (typeof input[k] === "number" && Number.isInteger(input[k])) selection[k] = input[k];
    if (input.metrics && Object.keys(input.metrics).length) selection.metrics = input.metrics;
    try {
      const r = await mutation.mutateAsync({
        slug: currentSlug(), blockId, requestId: idRef.current.id, selection: selection as never,
        ...(t && result.catalogVersion ? { seen: { monthlyCents: t.monthlyCents, yearlyCents: t.yearlyCents, onceCents: t.onceCents, catalogVersion: result.catalogVersion } } : {}),
        values: { name: str(layout.keys.name), email: str(layout.keys.email), phone: str(layout.keys.phone) || undefined, company: str(layout.keys.company) || undefined, message: str(layout.keys.message) || undefined },
        consent, website: ctx.website || undefined, elapsedMs: ctx.elapsedMs, captchaToken: ctx.captchaToken || undefined,
        meta: { page: window.location.pathname, utm: currentUtm() },
      });
      if (!r.ok) return { ok: false, errors: r.errors };
      setDone(true);
      return { ok: true, message: r.message, redirectUrl: r.redirectUrl || undefined };
    } catch (e) {
      const err = e as { data?: { httpStatus?: number }; message?: string };
      const http = err.data?.httpStatus;
      const reason = /\[([a-z_]+)\]\s*$/.exec(err.message ?? "")?.[1] ?? "";
      const next: Status = http === 409 ? { kind: reason === "price_changed" ? "price" : "conflict", text: reason === "price_changed" ? w.priceChanged : w.conflict }
        : http === 429 ? { kind: "rate", text: w.rate } : http === 503 ? { kind: "unavailable", text: w.unavailable } : { kind: "invalid", text: w.invalid };
      setStatus(next);
      throw new Error(next.text);
    }
  };

  return (
    <div data-testid="cotizador-solicitud" className="space-y-3 rounded-lg border border-border bg-background p-4 text-foreground">
      <h4 className="font-semibold">{w.title}</h4>
      <StudioFormFields blockId={blockId} form={form} remote={remote} />
      {status && (
        <div role="alert" data-testid="cotizador-solicitud-estado" data-estado={status.kind} className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          <p>{status.text}</p>
          {(status.kind === "conflict" || status.kind === "price") && (
            <button type="button" onClick={() => window.location.reload()} className="mt-2 min-h-11 rounded-md border border-input bg-background px-4 text-sm font-medium text-foreground">{w.reload}</button>
          )}
        </div>
      )}
      {done && after}
    </div>
  );
}
