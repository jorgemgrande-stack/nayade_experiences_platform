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
  /** La cuota es por cada sede, no por empresa. */
  perSite?: boolean;
  /** IVA de cada periodo cuando difiere del general. */
  taxByPeriod?: { monthly?: boolean; yearly?: boolean; once?: boolean };
  /** Plan de la plataforma que se comercializa con propuesta mientras Dirección no confirme su disponibilidad (Enterprise). */
  proposal?: boolean;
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

const PROPOSAL_TEXT = "mediante propuesta personalizada e implantación asistida; la disponibilidad está pendiente de confirmar";
/** Lo que todavía no se vende: no se enumera si no preguntan por ello. */
const unsold = (t: Tariff) => t.status === "coming_soon" || t.status === "waitlist" || t.status === "paused";

/** Palabras que indican una pregunta sobre precios o contratación (es, de, en, fr). */
const INTENT = /\b(preci\w*|tarifa\w*|cuest\w*|coste\w*|costo\w*|cuanto valen?|planes|plan|contrat\w*|cuota\w*|mensual\w*|anual\w*|iva|pagar|suscripci\w*|preis\w*|kost\w*|tarif\w*|price\w*|cost\w*|pricing|subscri\w*|how much|combien|prix)\b/;
/** Palabras del nombre que no identifican un producto. */
const GENERIC = new Set(["elephant", "paquete", "pack", "plan", "de", "y", "the", "tu", "propia", "avanzado", "avanzada", "advanced", "adicional", "complete"]);

const nameTokens = (name: string) => normalizeText(name).split(" ").filter((t) => t.length > 1 && !GENERIC.has(t));

/** Productos que la consulta nombra: todas sus palabras distintivas, o la frase completa del nombre. Los más específicos primero. */
export function namedTariffs(tariffs: readonly Tariff[], query: string): Tariff[] {
  // «WhatsApp Business» es el nombre del servicio de Meta, no el plan Business
  const q = normalizeText(query).replace(/whatsapp business/g, "whatsapp");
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

export function tariffLine(t: Tariff, askedYearly = false): string {
  const vat = (included: boolean) => (included ? "IVA incluido" : "más IVA");
  const periods = ([["monthly", t.monthlyCents, "al mes"], ["yearly", t.yearlyCents, "al año"], ["once", t.onceCents, "en pago único"]] as const)
    .flatMap(([key, cents, label]) => (cents != null ? [{ text: `${money(cents, t.currency)} ${label}`, included: t.taxByPeriod?.[key] ?? t.taxIncluded }] : []));
  const sameVat = periods.every((p) => p.included === periods[0].included);
  const amounts = periods.map((p) => (sameVat ? p.text : `${p.text} (${vat(p.included)})`)).join(" o ");
  const unit = t.unit ? ` por ${t.unit}` : t.perSite ? " por sede" : "";
  const price = periods.length ? `${t.from ? "desde " : ""}${amounts}${unit}${sameVat ? `, ${vat(periods[0].included)}` : ""}` : "precio a consultar";
  const status = t.proposal ? PROPOSAL_TEXT : STATUS_TEXT[t.status];
  // Si preguntan por el año y solo hay cuota mensual, se dice: así nadie multiplica por doce ni da el dato por desconocido
  const monthlyOnly = askedYearly && (t.status === "available" || t.status === "on_request") && t.monthlyCents != null && t.yearlyCents == null ? " No tiene tarifa anual: se factura cada mes." : "";
  return `${t.name}: ${price}${status ? ` (${status})` : ""}.${monthlyOnly}`;
}

const QUOTA_TEXT: Record<string, string> = { users: "usuarios", sites: "sedes", websites: "webs", storage_gb: "GB de almacenamiento" };
/** Hoy cada empresa gestiona UNA web (no hay multisitio): el cupo contractual no se toca, pero no se anuncia como disponible. */
const SEVERAL_WEBS_TEXT = "1 web (varias: próximamente)";
const quotaLine = (t: Tariff): string => {
  const several = t.quotas.some((q) => q.metric === "websites" && q.included !== 1);
  const known = t.quotas.filter((q) => QUOTA_TEXT[q.metric] && !(several && q.metric === "websites"));
  // Un cupo sin número publicado es el que fija el contrato: se dice, no se omite
  const open = known.filter((q) => q.included == null).map((q) => QUOTA_TEXT[q.metric]);
  const bits = known.filter((q) => q.included != null).map((q) => `${q.included!.toLocaleString("es-ES")} ${q.included === 1 ? QUOTA_TEXT[q.metric].replace(/^(usuario|sede|web)s$/, "$1") : QUOTA_TEXT[q.metric]}`);
  if (open.length) bits.push(`${open.length > 1 ? `${open.slice(0, -1).join(", ")} y ${open[open.length - 1]}` : open[0]} según contrato`);
  if (several) bits.push(SEVERAL_WEBS_TEXT);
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
  // En la lista general no se ocupa sitio con lo que aún no se vende; si lo nombran, se responde
  const main = named.length ? named.slice(0, 5) : tariffs.filter((t) => t.isPlan && !unsold(t));
  const askedYearly = /\b(anual\w*|al ano|por ano|year\w*|annual\w*|jahr\w*)\b/.test(normalizeText(query));
  const chosen = main.length ? main : tariffs.slice(0, 6);
  const rest = named.length ? [] : tariffs.filter((t) => !chosen.includes(t));
  const lines = [
    "Tarifas vigentes publicadas:",
    ...chosen.map((t) => tariffLine(t, askedYearly)),
    ...chosen.map(quotaLine),
  ].filter(Boolean);
  let out = "";
  for (const l of lines) {
    if (out && out.length + 1 + l.length > maxChars) continue;
    out = out ? `${out} ${l}` : l;
  }
  if (out.length <= lines[0].length) return "";
  // Lo que no quepa no desaparece en silencio: se nombran los que entren y se dice que hay más
  const others = [...chosen.filter((t) => !out.includes(tariffLine(t, askedYearly))), ...rest.filter((t) => !unsold(t) && t.status !== "in_preparation")];
  const head = " Hay además otros productos con precio propio (pregunta por el que interese):";
  const names: string[] = [];
  for (const t of others) {
    if (out.length + head.length + [...names, t.name].join(", ").length + 15 > maxChars) break;
    names.push(t.name);
  }
  return names.length ? `${out}${head} ${names.join(", ")}${names.length < others.length ? ", entre otros" : ""}.` : out;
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
    // Un plan retirado o con un estado desconocido no se ofrece
    return plans.filter((p) => p.status === "published" && p.commercialStatus in STATUS_TEXT).map((p) => {
      const mine = prices.filter((x) => x.planId === p.id && x.status === "published");
      const of = (kind: string) => mine.find((x) => x.kind === kind)?.amountCents ?? null;
      const status = p.commercialStatus as TariffStatus;
      const vatOf = (kind: string) => mine.find((x) => x.kind === kind)?.taxIncluded;
      return {
        taxByPeriod: { monthly: vatOf("monthly"), yearly: vatOf("yearly"), once: vatOf("one_time") },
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
        currency: String(i.currency ?? "EUR"), taxIncluded: i.taxIncluded === true, unit: i.unit ?? null, perSite: i.scope === "site",
        // Misma regla que el cotizador: un plan con alguna cuota «por contrato» publica un precio de entrada
        from: i.family === "core_plan" && quotas.some((q) => q.included === null), quotas: i.family === "core_plan" ? quotas : [],
        proposal: i.family === "core_plan" && i.commercialStatus === "in_preparation",
      };
    });
  } catch (e) {
    if (e instanceof DataAccessError) return []; // sin concesión: esta empresa no ve el catálogo de la plataforma
    throw e;
  }
}

async function readTariffs(tenantId: string): Promise<Tariff[]> {
  const [own, granted] = await Promise.all([ownTariffs().catch(() => [] as Tariff[]), grantedTariffs(tenantId).catch(() => [] as Tariff[])]);
  const seen = new Set(own.map((t) => t.key));
  return [...own, ...granted.filter((t) => !seen.has(t.key))];
}

/** Copia breve por EMPRESA para no hacer esperar a quien está al teléfono: fresca 30 s; hasta 5 min se sirve y se renueva por detrás. */
const FRESH_MS = 30_000, STALE_MS = 300_000;
const recent = new Map<string, { at: number; value: Tariff[] }>();

/** Tarifas de la empresa en curso: las propias y, si se le concedió, las del catálogo publicado. */
export async function liveTariffs(): Promise<Tariff[]> {
  const { getTenantId } = await import("../_core/tenant");
  const tenantId = getTenantId();
  const hit = recent.get(tenantId);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit && age < FRESH_MS) return hit.value;
  const next = readTariffs(tenantId).then((value) => {
    recent.set(tenantId, { at: Date.now(), value });
    return value;
  });
  if (hit && age < STALE_MS) {
    next.catch(() => undefined);
    return hit.value;
  }
  return next;
}
