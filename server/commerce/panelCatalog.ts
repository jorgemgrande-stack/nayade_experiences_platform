/**
 * Catálogo de módulos y ampliaciones para el PANEL de cada empresa (`GET /cp/v1/commerce/tenants/:t/catalog`).
 *
 * Solo lectura y solo lo publicado: qué existe, en qué estado comercial está y si se puede comprar en línea HOY. No
 * calcula importes de una compra (eso es la vista previa de compra, que sigue siendo la única fuente) ni cambia
 * nada. Lo interno (`internalOnly`) solo lo ven las empresas de prueba autorizadas para comprarlo.
 *
 * Cada elemento lleva su ficha (`card`): la versión PUBLICADA del producto (nunca la parte interna ni precios sin
 * aprobar), para el escaparate y la ficha del marketplace del panel. Sin ficha publicada, `card` es null.
 */
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { z } from "zod";
import { requireScope } from "../controlPlane/auth";
import { opsLog } from "../_core/ops/log";
import { quoteCatalogFromSite } from "../catalog/snapshot";
import type { QuoteCatalogProduct } from "../catalog/quote";
import { withoutInternal, type SiteDocument } from "../web/service";
import { videoEmbedUrl, type CommercialBlock } from "../web/schemas";
import { mediaSrcset } from "../web/media";
import { NO_ACTIVATION, type PanelActivation } from "./panelActivation";
import type { ConnectRequestState } from "../../shared/connectRequestState";
import { panelMarketplace, type PanelMarketplace } from "./panelMarketplace";
import type { MarketplaceDocument } from "../web/service";
import { ACADEMY_PRODUCT_KEY } from "../../shared/academyTiers";
import { PRODUCT_TIERS, isTierKey } from "../../shared/productTiers";
import { isNetLegacyExtension } from "../../shared/netProducts";
import { shownInShowcase } from "../../shared/connectMarketplace";
import { isPersonalPlan } from "../../shared/personalPlans";

export interface PanelCatalogItem {
  key: string;
  name: string;
  family: string;
  /** `module`: se activa entero; `quantity`: ampliación por unidades (usuarios, sedes, almacenamiento). */
  kind: "module" | "quantity";
  metric: string | null;
  step: number | null;
  commercialStatus: "coming_soon" | "in_preparation" | "on_request" | "available";
  /** Estado técnico publicado (`available`, `partial`, `planned`). */
  technicalStatus?: string;
  capabilities: string[];
  /** Precio mensual publicado (sin calcular prorrateos ni impuestos de la empresa). */
  monthly: { amountCents: number; currency: string; taxIncluded: boolean; unit: string | null } | null;
  /** Se puede comprar desde el panel ahora mismo (compra en línea encendida y producto a la venta). */
  purchasable: boolean;
  /** Cupos de alumnos de Academy entre los que se elige al contratar o ampliar. */
  tiers?: Array<{ key: string; name: string; students?: number; credits?: number; monthly: { amountCents: number; currency: string; taxIncluded: boolean; unit: string | null } | null; purchasable: boolean }>;
  /** Por qué no se puede contratar en línea, cuando el motivo es de esta empresa. */
  blockedReason?: string;
  /** Ficha publicada del marketplace (null: el producto no tiene ficha publicada). */
  card: PanelCard | null;
  /** Estado de activación de ESTA empresa (null: no se pudo consultar; el panel usa lo que sepa por su cuenta). */
  activation: PanelActivation | null;
  /** Producto heredado (retirado de la venta, 09/11/2026): la solución que lo incluye; null si se vende con normalidad. */
  legacy: { replacedBy: string } | null;
  /** «Orden de presentación» publicado (null: el producto no lo tiene). */
  sortOrder: number | null;
}

type Img = { src: string; alt: string; caption?: string; mobileSrc?: string; focal?: { x: number; y: number }; kind?: "screenshot" | "illustration"; srcset?: { webp: string; avif: string } };

/** Ficha del marketplace: imágenes y vídeo. `cover` y `screenshots` se mantienen para el panel actual (reserva de hero y galería). */
export interface PanelMedia {
  card: Img | null;
  hero: Img | null;
  icon: Img | null;
  gallery: Img[];
  video: { url: string; embedUrl: string; title: string } | null;
  cover: Img | null;
  screenshots: Img[];
}

export { DEFAULT_AUTOPLAY_MS, type PanelMarketplace } from "./panelMarketplace";

/** Área de funcionalidades incluidas de una solución completa (`commercial.includedFeatures`). */
export interface PanelIncludedArea {
  title: string;
  features: Array<{ label: string; status: "available" | "coming_soon" }>;
}

/** Ficha del marketplace: solo contenido publicado; los campos que falten llegan vacíos y el panel usa su reserva. */
export interface PanelCard {
  tagline: string;
  description: string;
  includes: string[];
  requirements: string[];
  dependencies: string[];
  compatibleWith: string[];
  thirdPartyCosts: string | null;
  group: string | null;
  presentation: { icon: string | null; color: string | null; highlight: boolean; forWho: string | null; shelf: string | null };
  commercial: {
    headline: string;
    valueProposition: string;
    longDescription: string;
    problem: string;
    forWho: string | null;
    benefits: string[];
    excludes: string[];
    integrations: string[];
    coreIntegration: string[];
    compatibleExtensions: string[];
    terms: { commitment: string | null; cancellation: string | null; activation: string | null };
    faq: Array<{ q: string; a: string }>;
    related: string[];
    media: PanelMedia;
    howItWorks: Array<{ title: string; text: string }>;
    promoLabel: string | null;
    /** Funcionalidades incluidas por áreas (soluciones completas): operativas hoy o incluidas y pendientes. */
    includedFeatures: PanelIncludedArea[];
    layout: { blocks: Array<{ id: string; visible: boolean }>; accentColor: string | null; heroStyle: string | null };
    cta: string;
    seo: { slug: string; title: string; description: string } | null;
  } | null;
  /** Modalidad comercial efectiva publicada (effectiveOffer). */
  offer: Record<string, unknown> | null;
  /** Todos los precios aprobados (mensual, anual, pago único…), con el IVA declarado. */
  prices: Array<{ kind: string; amountCents: number; currency: string; unit: string | null; taxRateBp: number | null; taxIncluded: boolean }>;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : []);
const img = (v: unknown): Img | null => {
  const o = v as Partial<Img> | null | undefined;
  if (!o || typeof o.src !== "string" || !/^https:\/\//.test(o.src) || typeof o.alt !== "string") return null;
  const f = o.focal;
  return {
    src: o.src,
    alt: o.alt,
    ...(mediaSrcset(o.src) ? { srcset: mediaSrcset(o.src)! } : {}),
    ...(typeof o.caption === "string" && o.caption ? { caption: o.caption } : {}),
    ...(typeof o.mobileSrc === "string" && /^https:\/\//.test(o.mobileSrc) ? { mobileSrc: o.mobileSrc } : {}),
    ...(f && typeof f.x === "number" && typeof f.y === "number" ? { focal: { x: f.x, y: f.y } } : {}),
    ...(o.kind === "screenshot" || o.kind === "illustration" ? { kind: o.kind } : {}),
  };
};
const imgs = (v: unknown): Img[] => (Array.isArray(v) ? v.map(img).filter((x): x is Img => !!x) : []);

/** Funcionalidades incluidas publicadas, con lectura tolerante (lo que no tenga la forma esperada no se muestra). */
function includedFeatures(v: unknown): PanelIncludedArea[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((a): a is { title: string; features: unknown[] } => !!a && typeof a.title === "string" && !!a.title && Array.isArray(a.features))
    .map((a) => ({
      title: a.title,
      features: a.features
        .filter((f): f is { label: string; status: "available" | "coming_soon" } => !!f && typeof (f as { label?: unknown }).label === "string" && ((f as { status?: unknown }).status === "available" || (f as { status?: unknown }).status === "coming_soon"))
        .map((f) => ({ label: f.label, status: f.status })),
    }))
    .filter((a) => a.features.length > 0);
}

function panelMedia(media: Record<string, unknown>): PanelMedia {
  const cover = img(media.cover);
  const screenshots = imgs(media.screenshots);
  const gallery = imgs(media.gallery);
  const v = media.video as { url?: unknown; title?: unknown } | undefined;
  const embedUrl = v && typeof v.url === "string" ? videoEmbedUrl(v.url) : null;
  return {
    card: img(media.card),
    hero: img(media.hero) ?? cover,
    icon: img(media.icon),
    gallery: gallery.length ? gallery : screenshots.map((s) => ({ ...s, kind: "screenshot" as const })),
    video: embedUrl && typeof v?.title === "string" ? { url: v.url as string, embedUrl, title: v.title } : null,
    cover,
    screenshots,
  };
}

/**
 * Ficha del panel a partir de un producto PUBLICADO del sitio. `visible`: claves que esta empresa ve en el panel
 * (relacionados y extensiones compatibles solo apuntan a productos visibles: nada interno ni retirado).
 */
export function panelCard(p: Record<string, unknown>, visible: ReadonlySet<string>): PanelCard {
  const pres = (p.presentation ?? {}) as Record<string, unknown>;
  const cat = (p.catalog ?? {}) as Record<string, unknown>;
  const m = p.commercial as (Partial<CommercialBlock> & Record<string, unknown>) | undefined;
  const onlyVisible = (keys: unknown) => strs(keys).filter((k) => visible.has(k) && k !== p.key);
  const terms = (m?.terms ?? {}) as Record<string, unknown>;
  const media = (m?.media ?? {}) as Record<string, unknown>;
  const layout = (m?.layout ?? {}) as Record<string, unknown>;
  return {
    tagline: str(p.tagline),
    description: str(p.description),
    includes: strs(p.includes),
    requirements: strs(p.requirements),
    dependencies: strs(p.dependencies),
    compatibleWith: strs(p.compatibleWith),
    thirdPartyCosts: strOrNull(p.thirdPartyCosts),
    group: strOrNull(cat.group),
    presentation: { icon: strOrNull(pres.icon), color: strOrNull(pres.color), highlight: pres.highlight === true, forWho: strOrNull(pres.forWho), shelf: strOrNull(pres.shelf) },
    commercial: m
      ? {
          headline: str(m.headline),
          valueProposition: str(m.valueProposition),
          longDescription: str(m.longDescription),
          problem: str(m.problem),
          forWho: strOrNull(m.forWho),
          benefits: strs(m.benefits),
          excludes: strs(m.excludes),
          integrations: strs(m.integrations),
          coreIntegration: strs(m.coreIntegration),
          compatibleExtensions: onlyVisible(m.compatibleExtensions),
          terms: { commitment: strOrNull(terms.commitment), cancellation: strOrNull(terms.cancellation), activation: strOrNull(terms.activation) },
          faq: (Array.isArray(m.faq) ? m.faq : []).filter((f): f is { q: string; a: string } => !!f && typeof f.q === "string" && typeof f.a === "string"),
          related: onlyVisible(m.related),
          media: panelMedia(media),
          howItWorks: (Array.isArray(m.howItWorks) ? m.howItWorks : []).filter((s): s is { title: string; text: string } => !!s && typeof s.title === "string" && typeof s.text === "string"),
          promoLabel: strOrNull(m.promoLabel),
          includedFeatures: includedFeatures(m.includedFeatures),
          layout: {
            blocks: (Array.isArray(layout.blocks) ? layout.blocks : []).filter((b): b is { id: string; visible: boolean } => !!b && typeof b.id === "string" && typeof b.visible === "boolean"),
            accentColor: strOrNull(layout.accentColor),
            heroStyle: strOrNull(layout.heroStyle),
          },
          cta: str(m.cta) || "contact",
          seo: m.seo && typeof m.seo === "object" ? { slug: str(m.seo.slug), title: str(m.seo.title), description: str(m.seo.description) } : null,
        }
      : null,
    offer: p.offer && typeof p.offer === "object" ? (p.offer as Record<string, unknown>) : null,
    prices: (Array.isArray(p.prices) ? (p.prices as Array<Record<string, unknown>>) : [])
      .filter((x) => !x.draft && typeof x.amountCents === "number")
      .map((x) => ({ kind: str(x.kind), amountCents: x.amountCents as number, currency: str(x.currency), unit: strOrNull(x.unit), taxRateBp: typeof x.taxRateBp === "number" ? x.taxRateBp : null, taxIncluded: x.taxIncluded === true })),
  };
}

/**
 * Plan de Elephant Core (familia `core_plan`) tal como está PUBLICADO: nombre, estado comercial, precios aprobados,
 * modalidad de contratación, beneficios y límites. Solo para mostrar el comparador de planes en «Suscripción»: los
 * planes no se compran por el carrito del panel (alta y cambio de plan tienen su propio flujo).
 */
export interface PanelPlan {
  key: string;
  name: string;
  commercialStatus: PanelCatalogItem["commercialStatus"];
  inherits: string | null;
  tagline: string;
  description: string;
  forWho: string | null;
  highlight: boolean;
  /** Beneficios publicados (ficha comercial); si no hay, lo que incluye. */
  benefits: string[];
  limits: Array<{ label: string; value: string; metric: string | null }>;
  prices: Array<{ kind: string; amountCents: number; currency: string; taxIncluded: boolean }>;
  /** Modalidad comercial efectiva publicada (inmediata o asistida) y su etiqueta. */
  offer: { modality: "immediate" | "assisted"; checkout: boolean; label: string } | null;
}

export interface PanelCatalog {
  version: string;
  purchasesEnabled: boolean;
  /**
   * La empresa tiene un contrato con condiciones personalizadas vigente: sus cambios se tramitan con su gestor, así que
   * el panel no ofrece la compra en línea (el servidor tampoco la admite). Siempre presente; false si no se pudo leer.
   */
  customTerms: boolean;
  items: PanelCatalogItem[];
  marketplace: PanelMarketplace;
  /** Planes publicados de Elephant Core (vacío si el catálogo no publica ninguno). */
  plans: PanelPlan[];
}

/**
 * Planes publicados (en el orden del catálogo): solo lo que sale en la web pública, nunca lo interno. Una empresa solo ve
 * los planes de empresa y un hogar con plan personal, los personales (08/11/2026); con el plan desconocido, los de empresa.
 */
export function panelPlans(products: QuoteCatalogProduct[], published: ReadonlyMap<string, Record<string, unknown>>, plan: string | null = null): PanelPlan[] {
  const out: PanelPlan[] = [];
  for (const p of products) {
    if (p.family !== "core_plan" || p.commercialStatus === "unpublished") continue;
    if (isPersonalPlan(p.key) !== isPersonalPlan(plan)) continue;
    const pub = published.get(p.key) ?? {};
    const pres = (pub.presentation ?? {}) as Record<string, unknown>;
    const m = (pub.commercial ?? null) as Record<string, unknown> | null;
    const benefits = strs(m?.benefits);
    out.push({
      key: p.key,
      name: p.name,
      commercialStatus: p.commercialStatus,
      inherits: p.inherits,
      tagline: str(pub.tagline),
      description: str(pub.description),
      forWho: strOrNull(pres.forWho),
      highlight: pres.highlight === true,
      benefits: benefits.length > 0 ? benefits : strs(pub.includes),
      limits: (Array.isArray(pub.limits) ? (pub.limits as Array<Record<string, unknown>>) : [])
        .filter((l) => !!l && typeof l.label === "string" && !!l.label && typeof l.value === "string" && !!l.value)
        .map((l) => ({ label: l.label as string, value: l.value as string, metric: strOrNull(l.metric) })),
      prices: p.prices.filter((x) => x.kind === "monthly" || x.kind === "yearly").map((x) => ({ kind: x.kind, amountCents: x.amountCents, currency: x.currency, taxIncluded: x.taxIncluded })),
      offer: p.offer ? { modality: p.offer.modality, checkout: p.offer.checkout, label: p.offer.label } : null,
    });
  }
  return out;
}

/**
 * Familias que tienen sentido en el panel: módulos (Net, Connect, sectoriales, paquetes) y ampliaciones. Los planes se
 * cambian por otra vía; el uso y los servicios profesionales no se activan desde aquí.
 */
const PANEL_FAMILIES = new Set(["extension", "industry_module", "net_module", "net_bundle", "connect", "connect_bundle", "addon", "extra"]);

export function panelCatalog(products: QuoteCatalogProduct[], o: { version: string; purchasesEnabled: boolean; customTerms?: boolean; site?: Pick<SiteDocument, "catalog">; activation?: ReadonlyMap<string, PanelActivation> | null; marketplace?: { doc: MarketplaceDocument | null; plan: string | null } }): PanelCatalog {
  const items: PanelCatalogItem[] = [];
  const published = new Map((o.site?.catalog.products ?? []).map((p) => [p.key, p as Record<string, unknown>]));
  const plan = o.marketplace?.plan ?? null;
  for (const p of products) {
    if (p.commercialStatus === "unpublished") continue;
    // Life Net es personal: no se ofrece a las empresas; un hogar solo ve lo suyo (decisión J7, 08/11/2026)
    if (!shownInShowcase(p.key, plan)) continue;
    const quantity = !!p.addonFor;
    if (!quantity && !PANEL_FAMILIES.has(p.family)) continue;
    const monthly = p.prices.find((x) => x.kind === "monthly") ?? null;
    // Todas las familias del panel se contratan como extensión o módulo sectorial (CONTRACT_FAMILY): a la venta = comprable
    // Las antiguas extensiones de Elephant Net se integran en su producto: nunca se compran sueltas (07/11/2026)
    // Producto heredado del catálogo (09/11/2026): tampoco se vende, aunque siga publicado para quien lo tiene
    const sellable = p.commercialStatus === "available" && !isNetLegacyExtension(p.key) && !p.legacy;
    items.push({
      key: p.key,
      name: p.name,
      family: p.family,
      kind: quantity ? "quantity" : "module",
      metric: p.addonFor?.metric ?? null,
      step: p.addonFor?.step ?? null,
      commercialStatus: p.commercialStatus,
      capabilities: p.capabilities,
      monthly: monthly ? { amountCents: monthly.amountCents, currency: monthly.currency, taxIncluded: monthly.taxIncluded, unit: monthly.unit } : null,
      purchasable: o.purchasesEnabled && sellable,
      card: null,
      activation: o.activation === null ? null : (o.activation?.get(p.key) ?? NO_ACTIVATION),
      legacy: p.legacy ? { replacedBy: p.legacy.replacedBy } : null,
      // Estado técnico publicado: decide la contratación asistida de Elephant Net (shared/netOffer.ts)
      technicalStatus: p.technicalStatus,
      sortOrder: typeof published.get(p.key)?.sortOrder === "number" ? (published.get(p.key)!.sortOrder as number) : null,
    });
  }
  // Las fichas, cuando ya se sabe qué ve la empresa (relacionados solo entre productos visibles)
  const visible = new Set(items.map((i) => i.key));
  for (const i of items) {
    const p = published.get(i.key);
    if (p) i.card = panelCard(p, visible);
  }
  items.sort((a, b) => a.kind.localeCompare(b.kind) || a.family.localeCompare(b.family) || a.name.localeCompare(b.name, "es"));
  attachProductTiers(items);
  const marketplace = panelMarketplace(o.marketplace?.doc ?? null, { visible, plan: o.marketplace?.plan ?? null });
  const internal = marketplace.internal && Object.fromEntries(Object.entries(marketplace.internal).map(([key, r]) => [key, { name: r.name, sortOrder: r.sortOrder, card: panelCard(r.source, visible) }]));
  return { version: o.version, purchasesEnabled: o.purchasesEnabled, customTerms: o.customTerms === true, items, marketplace: internal ? ({ ...marketplace, internal } as unknown as typeof marketplace) : marketplace, plans: panelPlans(products, published, plan) };
}

/**
 * Los tramos (alumnos de Academy, créditos de Elephant IA) no salen como productos sueltos: van dentro de su ficha
 * madre, que es la que se contrata (eligiendo tramo) en cuanto hay alguno a la venta.
 */
export function attachProductTiers(items: PanelCatalogItem[]): void {
  const found = new Map<string, PanelCatalogItem>();
  for (let n = items.length - 1; n >= 0; n--) if (isTierKey(items[n].key)) found.set(items[n].key, items.splice(n, 1)[0]);
  if (!found.size) return;
  for (const parent of items) {
    const tiers = PRODUCT_TIERS.filter((t) => t.parent === parent.key).flatMap((t) => {
      const i = found.get(t.key);
      if (!i) return [];
      const size = t.parent === ACADEMY_PRODUCT_KEY ? { students: t.size } : { credits: t.size };
      return [{ key: t.key, name: i.name, ...size, monthly: i.monthly, purchasable: i.purchasable && !!i.monthly }];
    });
    if (!tiers.length) continue;
    parent.tiers = tiers;
    // Con algún tramo a la venta, la ficha se contrata eligiendo tramo
    if (tiers.some((t) => t.purchasable)) {
      parent.purchasable = true;
      // La ficha madre no tiene precio propio (Elephant IA): se vende por sus tramos, así que no puede quedarse en «Próximamente»
      if (parent.commercialStatus === "coming_soon" || parent.commercialStatus === "in_preparation") parent.commercialStatus = "available";
    }
  }
}

const tenant = z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/);

/** Rutas del Core (montar bajo /commerce), con el mismo token de servicio que la compra. */
export function createPanelCatalogRouter(d: { site: () => Promise<SiteDocument>; purchasesEnabled: boolean; internalTenants?: ReadonlySet<string>; activation?: (tenantId: string) => Promise<ReadonlyMap<string, PanelActivation>>; marketplace?: () => Promise<MarketplaceDocument>; planOf?: (tenantId: string) => Promise<string | null>; customTermsOf?: (tenantId: string) => Promise<boolean>; tenantOffer?: (tenantId: string) => Promise<{ closed: boolean; anyPlan: boolean } | null>; /** Solicitudes y expedientes en curso de la empresa por producto (commerce/panelRequests.ts panelRequestStates). */ requestStates?: (tenantId: string) => Promise<ReadonlyMap<string, ConnectRequestState>> }): Router {
  const r = express.Router();
  r.get("/tenants/:tenantId/catalog", requireScope("commerce:purchase"), (req: Request, res: Response, _next: NextFunction) => {
    const parsed = tenant.safeParse(req.params.tenantId);
    if (!parsed.success) return void res.status(400).json({ error: "invalid_request", message: "tenantId" });
    // Sin lector de activación (entorno sin pedidos) o si falla, la activación va a null y el catálogo sigue llegando
    const activation = d.activation
      ? d.activation(parsed.data).catch((e) => {
          opsLog("warn", "Commerce", "panel_activation_failed", { error: e instanceof Error ? e.name : "error" });
          return null;
        })
      : Promise.resolve(null);
    // Carrusel y plan de la empresa: si fallan, el catálogo llega con el carrusel vacío (nunca campañas sin filtrar)
    const soft = <T,>(p: Promise<T> | undefined, event: string): Promise<T | null> =>
      (p ?? Promise.resolve(null)).catch((e) => {
        opsLog("warn", "Commerce", event, { error: e instanceof Error ? e.name : "error" });
        return null;
      });
    const market = soft(d.marketplace?.(), "panel_marketplace_failed");
    const plan = soft(d.planOf?.(parsed.data), "panel_plan_failed");
    // Si no se puede leer, el catálogo llega sin el aviso y la compra se rechaza igualmente en el servidor con el mismo texto
    const custom = soft(d.customTermsOf?.(parsed.data), "panel_custom_terms_failed");
    // Lo que la compra admitiría para esta empresa; si no se puede comprobar, no se ofrece contratar
    const offer = d.tenantOffer
      ? d.tenantOffer(parsed.data).catch((e) => {
          opsLog("warn", "Commerce", "panel_tenant_offer_failed", { error: e instanceof Error ? e.name : "error" });
          return { closed: true, anyPlan: false };
        })
      : Promise.resolve(null);
    // Si falla, el catálogo llega sin estado de solicitud (el panel sigue ofreciendo solicitar; el plano de control nunca duplica: devuelve la contratación en curso)
    const requests = soft(d.requestStates?.(parsed.data), "panel_request_states_failed");
    Promise.all([d.site(), activation, market, plan, custom, offer, requests])
      .then(([site, act, doc, planKey, customTerms, mine, reqs]) => {
        const visible = d.internalTenants?.has(parsed.data) ? site : withoutInternal(site);
        const c = quoteCatalogFromSite(visible);
        res.setHeader("Cache-Control", "no-store");
        // Condiciones personalizadas con el pago abierto: contrata en línea cualquier módulo disponible, sin mirar su plan
        const authorized = !!mine && mine.anyPlan && !mine.closed;
        const catalog = panelCatalog(c.products, { version: c.version, purchasesEnabled: d.purchasesEnabled && !mine?.closed, customTerms: customTerms === true && !authorized, site: visible, activation: act, marketplace: { doc, plan: planKey } });
        // Las referencias internas son de la empresa corporativa: no salen hacia ninguna otra
        if (!d.internalTenants?.has(parsed.data)) delete catalog.marketplace.internal;
        if (mine) {
          // Compra suelta (plan concedido o condiciones personalizadas): el producto con cupo propio solo se vende por sus tramos
          for (const i of catalog.items.filter((x) => x.key === ACADEMY_PRODUCT_KEY)) {
            const sellsTiers = !!i.tiers?.some((t) => t.purchasable);
            if (!sellsTiers) {
              i.purchasable = false;
              i.blockedReason = "Los cupos de alumnos todavía no están a la venta en línea: contacta con tu gestor.";
            }
            if (mine.closed) i.blockedReason = "La contratación en línea todavía no está disponible para tu empresa: contacta con tu gestor.";
          }
        }
        const withRequests = reqs ? { ...catalog, items: catalog.items.map((i) => ({ ...i, request: reqs.get(i.key) ?? null })) } : catalog;
        res.json({ catalog: authorized ? { ...withRequests, authorized: true } : withRequests });
      })
      .catch((e) => {
        opsLog("error", "Commerce", "panel_catalog_failed", { error: e instanceof Error ? e.name : "error" });
        res.status(500).json({ error: "internal_error", message: "Error interno" });
      });
  });
  return r;
}
