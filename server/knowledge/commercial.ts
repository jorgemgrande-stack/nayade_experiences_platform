/**
 * Tarifas VIGENTES para los asistentes: dato dinámico, leído en el momento de responder y nunca copiado a Knowledge.
 *
 * Dos orígenes, los mismos que ya usa la web de cada empresa:
 *  - su catálogo propio (`tenant_plans` / `tenant_plan_prices` publicados);
 *  - el catálogo publicado por la plataforma, SOLO si la empresa tiene una concesión vigente de «catalogo-cotizador» (se comprueba en
 *    cada lectura). Sin concesión no se ve nada: ningún tenant recibe las tarifas de otro.
 *
 * Cada importe sale con periodo e IVA; «desde» cuando el plan es por contrato; lo que no está disponible se dice. Sin precio publicado
 * es «precio a consultar», jamás gratis ni un importe deducido. Cualquier fallo devuelve vacío: el asistente lo reconoce y no improvisa.
 */
import { contentHash, normalizeText, type KnowledgeEntry } from "../../shared/knowledge";

export type TariffStatus = "available" | "on_request" | "in_preparation" | "coming_soon" | "waitlist" | "paused";

export interface Tariff {
  key: string;
  name: string;
  /** true = plan base (lo que se ofrece cuando se pregunta por «los planes»). */
  isPlan: boolean;
  status: TariffStatus;
  monthlyCents: number | null;
  yearlyCents: number | null;
  onceCents: number | null;
  currency: string;
  taxIncluded: boolean;
  unit: string | null;
  /** Precio de entrada: la cuota final depende del contrato. */
  from: boolean;
  /** Cuotas incluidas publicadas (solo planes). */
  quotas: Array<{ metric: string; included: number | null }>;
}

const STATUS_TEXT: Record<TariffStatus, string> = {
  available: "",
  on_request: "se contrata bajo solicitud",
  in_preparation: "en preparación, todavía no se puede contratar",
  coming_soon: "próximamente, todavía no disponible",
  waitlist: "solo lista de espera",
  paused: "no disponible por ahora",
};

/** Palabras que indican una pregunta sobre precios o contratación (es, de, en, fr). */
const INTENT = /\b(preci\w*|tarifa\w*|cuest\w*|coste\w*|costo\w*|vale|valen|planes|plan|contrat\w*|cuota\w*|mensual\w*|anual\w*|iva|pagar|suscripci\w*|preis\w*|kost\w*|tarif\w*|price\w*|cost\w*|pricing|subscri\w*|how much|combien|prix)\b/;
/** Palabras del nombre que no identifican un producto. */
const GENERIC = new Set(["elephant", "paquete", "pack", "plan", "de", "y", "the", "tu", "propia", "avanzado", "avanzada", "advanced", "adicional", "complete"]);

const nameTokens = (name: string) => normalizeText(name).split(" ").filter((t) => t.length > 1 && !GENERIC.has(t));

/** Productos que la consulta nombra: todas sus palabras distintivas, o la frase completa del nombre. Los más específicos primero. */
export function namedTariffs(tariffs: readonly Tariff[], query: string): Tariff[] {
  const q = normalizeText(query);
  const words = new Set(q.split(" "));
  return tariffs
    .map((t) => {
      const full = normalizeText(t.name);
      const tokens = nameTokens(t.name);
      const hit = ` ${q} `.includes(` ${full} `) || (tokens.length > 0 && tokens.every((x) => words.has(x)));
      return { t, hit, weight: full.length };
    })
    .filter((x) => x.hit)
    .sort((a, b) => b.weight - a.weight)
    .map((x) => x.t);
}

const money = (cents: number, currency: string) => {
  const v = (cents / 100).toLocaleString("es-ES", { minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 });
  return `${v} ${currency === "EUR" ? "€" : currency}`;
};

export function tariffLine(t: Tariff): string {
  const amounts = [
    t.monthlyCents != null ? `${money(t.monthlyCents, t.currency)} al mes` : "",
    t.yearlyCents != null ? `${money(t.yearlyCents, t.currency)} al año` : "",
    t.onceCents != null ? `${money(t.onceCents, t.currency)} en pago único` : "",
  ].filter(Boolean);
  const price = amounts.length
    ? `${t.from ? "desde " : ""}${amounts.join(" o ")}${t.unit ? ` por ${t.unit}` : ""}, ${t.taxIncluded ? "IVA incluido" : "más IVA"}`
    : "precio a consultar";
  const status = STATUS_TEXT[t.status];
  return `${t.name}: ${price}${status ? ` (${status})` : ""}.`;
}

const QUOTA_TEXT: Record<string, string> = { users: "usuarios", sites: "sedes", websites: "webs", storage_gb: "GB de almacenamiento" };
const quotaLine = (t: Tariff): string => {
  const bits = t.quotas.filter((q) => q.included != null && QUOTA_TEXT[q.metric]).map((q) => `${q.included!.toLocaleString("es-ES")} ${QUOTA_TEXT[q.metric]}`);
  return bits.length ? `${t.name} incluye ${bits.join(", ")}.` : "";
};

/**
 * Texto de tarifas que responde a la consulta, o "" si no trata de precios ni nombra un producto. Nunca supera `maxChars` y no corta
 * una línea por la mitad (un importe a medias sería un dato falso).
 */
export function tariffAnswer(tariffs: readonly Tariff[], query: string, maxChars = 700): string {
  if (!tariffs.length) return "";
  const named = namedTariffs(tariffs, query);
  const intent = INTENT.test(normalizeText(query));
  if (!named.length && !intent) return "";
  const main = named.length ? named.slice(0, 5) : tariffs.filter((t) => t.isPlan);
  const chosen = main.length ? main : tariffs.slice(0, 6);
  const rest = named.length ? [] : tariffs.filter((t) => !chosen.includes(t));
  const lines = [
    "Tarifas vigentes publicadas:",
    ...chosen.map(tariffLine),
    ...chosen.map(quotaLine),
    rest.length ? `Hay además otros productos con precio propio (pregunta por el que interese): ${rest.map((t) => t.name).join(", ")}.` : "",
  ].filter(Boolean);
  let out = "";
  for (const l of lines) {
    if (out && out.length + 1 + l.length > maxChars) continue;
    out = out ? `${out} ${l}` : l;
  }
  return out.length > lines[0].length ? out : "";
}

/** La respuesta de tarifas como «hit» de Knowledge: pública, dinámica y sin existencia en la base. */
export function tariffEntry(text: string, now: number): KnowledgeEntry {
  return {
    id: "live:tariffs", kind: "product", title: "Tarifas vigentes", question: null, answer: text, content: null, category: "Tarifas", lang: null, tags: [],
    level: "public", channels: [], status: "published", origin: "imported", source: "live_tariffs", sourceRef: null, url: null, priority: 3,
    validFrom: null, validUntil: null, updatedAt: now, hash: contentHash([text]), version: 1, conflictKey: null, manualOverride: false, dynamic: true,
  };
}

// ── Lectura real ─────────────────────────────────────────────────────────────

async function ownTariffs(): Promise<Tariff[]> {
  const { ownCatalogService, CatalogNotInstalled } = await import("../studioCatalogDb");
  try {
    const { plans, prices } = await ownCatalogService().overview();
    return plans.filter((p) => p.status === "published").map((p) => {
      const mine = prices.filter((x) => x.planId === p.id && x.status === "published");
      const of = (kind: string) => mine.find((x) => x.kind === kind)?.amountCents ?? null;
      const status = (p.commercialStatus in STATUS_TEXT ? p.commercialStatus : "on_request") as TariffStatus;
      return {
        key: p.key, name: p.name, isPlan: true, status, monthlyCents: of("monthly"), yearlyCents: of("yearly"), onceCents: of("one_time"),
        currency: mine[0]?.currency ?? "EUR", taxIncluded: mine[0]?.taxIncluded ?? false, unit: null, from: false, quotas: [],
      };
    });
  } catch (e) {
    if (e instanceof CatalogNotInstalled) return [];
    throw e;
  }
}

/** Una autoridad por proceso: su caché corta evita releer el catálogo publicado en cada consulta de voz. */
let platform: { registry: import("../dataSources/registry").DataSourceRegistry; key: string } | null = null;

async function grantedTariffs(tenantId: string): Promise<Tariff[]> {
  const { planPriceConnectionsProvider } = await import("../dataSources/installPlanPriceRoute");
  const provider = planPriceConnectionsProvider();
  if (!provider) return [];
  if (!platform) {
    const [{ DataSourceRegistry }, { QuoteCatalogAuthority }, { QuoteCatalogSource, QUOTE_SOURCE_KEY }] = await Promise.all([
      import("../dataSources/registry"), import("../dataSources/quoteCatalogAuthority"), import("../dataSources/quoteCatalogSource"),
    ]);
    const d = provider();
    platform = { registry: new DataSourceRegistry(d.grants).register(new QuoteCatalogSource(new QuoteCatalogAuthority(d.loadSite))), key: QUOTE_SOURCE_KEY };
  }
  const { DataAccessError } = await import("../dataSources/registry");
  try {
    const items = await platform.registry.read({ tenantId, draft: false }, platform.key, "items", { limit: 500 });
    return items.map((i: any) => {
      const quotas: Tariff["quotas"] = Array.isArray(i.quotas) ? i.quotas : [];
      return {
        key: String(i.key), name: String(i.name), isPlan: i.family === "core_plan", status: i.commercialStatus as TariffStatus,
        monthlyCents: i.monthlyCents ?? null, yearlyCents: i.yearlyCents ?? null, onceCents: i.onceCents ?? null,
        currency: String(i.currency ?? "EUR"), taxIncluded: i.taxIncluded === true, unit: i.unit ?? null,
        // Misma regla que el cotizador: un plan con alguna cuota «por contrato» publica un precio de entrada
        from: i.family === "core_plan" && quotas.some((q) => q.included === null), quotas: i.family === "core_plan" ? quotas : [],
      };
    });
  } catch (e) {
    if (e instanceof DataAccessError) return []; // sin concesión: esta empresa no ve el catálogo de la plataforma
    throw e;
  }
}

/** Tarifas de la empresa en curso: las propias y, si se le concedió, las del catálogo publicado. */
export async function liveTariffs(): Promise<Tariff[]> {
  const { getTenantId } = await import("../_core/tenant");
  const [own, granted] = await Promise.all([ownTariffs().catch(() => [] as Tariff[]), grantedTariffs(getTenantId()).catch(() => [] as Tariff[])]);
  const seen = new Set(own.map((t) => t.key));
  return [...own, ...granted.filter((t) => !seen.has(t.key))];
}
