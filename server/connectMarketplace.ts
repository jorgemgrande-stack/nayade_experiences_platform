/**
 * Elephant Connect — catálogo para el panel de la empresa: el catálogo publicado (plano de control, con precios y si
 * se puede comprar) cruzado con las licencias de ESTA empresa y su plan. Pura: no consulta ni cambia nada.
 *
 * Textos de la ficha: los publica el catálogo central en `card` (lectura tolerante en ./connectCard). Mientras un
 * producto no traiga `card` (o le falte un dato), la reserva es el catálogo oficial v1 (server/catalog/elephantSourceV1.ts),
 * nunca su parte interna (notas, costes, evidencias). Lo que no está en ninguno de los dos no se muestra: ni
 * beneficios, ni preguntas, ni imágenes inventadas. Precios: solo los que publica el canal (los aprobados).
 */
import type { CapabilityGrant } from "./_core/capabilities/model";
import { consultationOf, effectiveStatus } from "./subscriptionOverview";
import { applyCommsContent, COMMS_IDENTITY, isCommsKey, PHONE_ALIAS_KEY, VOICE_KEY } from "../shared/connectComms";
import { PRODUCTS } from "./catalog/elephantSourceV1";
import type { PanelCatalogItemView } from "./panelModules";
import { compareShowcase, shelfOf } from "../shared/connectShelves";
import { parseActivation, parseConnectCard, parseConnectOffer, parseConnectPrices } from "./connectCard";
import { categoryOf, deriveConnectState, IN_PREPARATION_LABEL, INCLUDED_IN_PLAN_PRODUCTS, isNotYetSellable, shownInShowcase, type CheckoutVia, type ConnectCategoryId, type ConnectState } from "../shared/connectMarketplace";
import type { ConnectGalleryItem, ConnectImage, ConnectPrice, ConnectSheet } from "../shared/connectCard";
import type { ConnectActivation } from "../shared/connectShowcase";
import { isNetLegacyExtension, netProductOf, netProductOfLegacy, type NetArea, type NetSegment } from "../shared/netProducts";
import { netAvailabilitySplit, offerSaleKind } from "../shared/netOffer";
import { addonAssistedOf, assistedRegistryOf } from "../shared/addonAssisted";
import { connectAssistedOf } from "../shared/connectAssisted";
import { parseConnectRequestState, type ConnectRequestState } from "../shared/connectRequestState";


/** Producto tal como llega del canal: lo de siempre y, opcionalmente, la ficha y los precios aprobados. */
export type ChannelCatalogItem = PanelCatalogItemView & { sortOrder?: unknown; card?: unknown; prices?: unknown; offer?: unknown; activation?: unknown; legacy?: unknown; technicalStatus?: unknown; request?: unknown };

/** Contratación asistida (clase B, shared/netOffer.ts): precio mensual publicado y qué está disponible o en implantación. */
export interface ConnectAssistedSale {
  monthly: ConnectPrice;
  available: string[];
  inImplementation: string[];
}

export interface ConnectItem {
  key: string;
  name: string;
  family: string;
  category: ConnectCategoryId;
  /** Familia comercial del escaparate (clasificación editorial, shared/connectShelves.ts). */
  shelf: string;
  /** «Orden de presentación» publicado (null si el catálogo no lo dice). */
  sortOrder: number | null;
  kind: "module" | "quantity";
  metric: string | null;
  step: number | null;
  commercialStatus: PanelCatalogItemView["commercialStatus"];
  /** Capacidades que concede (en un paquete, las de sus componentes según el catálogo oficial). */
  capabilities: string[];
  monthly: PanelCatalogItemView["monthly"];
  /** El catálogo lo permite comprar en línea hoy (no dice nada de esta persona: ver `canPurchase`). */
  purchasable: boolean;
  /** Cupos de alumnos entre los que se elige al contratar o ampliar (Elephant Academy). */
  tiers?: PanelCatalogItemView["tiers"];
  /** Por qué no se puede contratar en línea (se muestra en la ficha, antes de abrir nada). */
  blockedReason?: string;
  tagline: string | null;
  description: string | null;
  includes: string[];
  requirements: string[];
  forWho: string | null;
  thirdPartyCosts: string | null;
  dependencies: Array<{ key: string; name: string }>;
  plans: string[];
  state: ConnectState;
  /** Solo en la empresa corporativa interna: texto del estado propio de su licencia (Piloto interno, Requiere configuración…). */
  corporateLabel?: string;
  /** Texto corto del estado cuando el genérico no basta («En preparación» frente a «Próximamente»). */
  stateLabel?: string;
  /** Grupo de filtro de la empresa interna (solo con contexto corporativo). */
  corporateKind?: import("../shared/connectCorporate").CorporateKind | null;
  reasons: string[];
  /** Nombre del icono del catálogo (el panel lo traduce a uno de su colección; desconocido = genérico). */
  icon: string | null;
  /** Destacado en el escaparate (lo decide el catálogo central). */
  highlight: boolean;
  /** Línea o familia sectorial (hotel, ski…), para agrupar. */
  group: string | null;
  /** Precios aprobados (todos los publicados; si el canal solo da el mensual, ese). */
  prices: ConnectPrice[];
  /** Contenido comercial del catálogo central (vacío si no publica ficha). */
  sheet: ConnectSheet;
  /** De dónde salen los textos: ficha del catálogo central, semilla oficial o ninguno. */
  contentSource: "card" | "seed" | "none";
  /** Estado de activación publicado por el canal (null si no lo publica). */
  activation: ConnectActivation | null;
  /** Ruta real del módulo en el panel (la de su entrada de menú), para «Abrir módulo»; null si no tiene. */
  openPath: string | null;
  /** Cómo se contrata en línea ahora para esta persona (lo decide `connect.catalog`; aquí, null). */
  checkoutVia: CheckoutVia;
  /** Con `checkoutVia: "conversion"`: el plan con el que entra en el alta. */
  conversionPlan: string | null;
  /** Módulo incluido en un paquete que la empresa tiene contratado (no se compra aparte); null si no. */
  includedIn: { key: string; name: string } | null;
  /**
   * La empresa ya lo tiene SIN pedido propio (plan, condiciones personalizadas o licencia de módulo): la ficha dice
   * «Incluido en tu plan» y no ofrece contratarlo otra vez. Solo en productos de INCLUDED_IN_PLAN_PRODUCTS.
   */
  includedInPlan: boolean;
  /** Paquete no contratado: sus componentes que la empresa ya tiene y que el paquete sustituiría. */
  replaces: Array<{ key: string; name: string }>;
  /** Producto de Elephant Net (uno de los 7): licencia, funcionalidades por áreas y contrataciones anteriores; null si no. */
  net: ConnectNetInfo | null;
  /**
   * Producto heredado (retirado de la venta): solo aparece si la empresa lo tiene contratado, para consultarlo en «Mis
   * módulos»; nunca se compra. `replacedBy`: la solución completa que lo incluye. null si se vende con normalidad.
   */
  legacy: { replacedBy: { key: string; name: string } | null } | null;
  /**
   * Producto Net de empresa de clase B (11/11/2026): «Contratar e iniciar implantación» en lugar de «Solicitar
   * información» (abre el expediente y el equipo prepara el contrato; sin cobro en el panel). null si no aplica.
   */
  assisted: ConnectAssistedSale | null;
  /**
   * Solicitud comercial o expediente en curso de la empresa para este producto (shared/connectRequestState.ts), solo
   * mientras no está contratado. null si no hay nada en curso o el plano de control no lo sabe.
   */
  request: ConnectRequestState | null;
}

/** Datos de un producto Elephant Net en el escaparate (shared/netProducts.ts). */
export interface ConnectNetInfo {
  licence: string;
  segment: NetSegment;
  summary: string;
  benefits: string[];
  areas: NetArea[];
  note: string | null;
  homePath: string;
  /** Antiguas extensiones que la empresa tiene contratadas (condiciones anteriores, que se conservan). */
  legacyContracted: Array<{ key: string; name: string }>;
}

/** Texto de un producto heredado que la empresa conserva. */
export const legacyKeptText = (product: string | null) =>
  `Producto heredado: lo conservas con tus condiciones contratadas, pero ya no se contrata por separado${product ? `; forma parte de ${product}` : ""}.`;

/** Sucesor declarado por el catálogo (`legacy.replacedBy`), con lectura tolerante. */
const legacyOf = (raw: unknown): { replacedBy: string } | null => {
  const r = raw as { replacedBy?: unknown } | null | undefined;
  return r && typeof r === "object" && typeof r.replacedBy === "string" && r.replacedBy ? { replacedBy: r.replacedBy } : null;
};

/** Texto de la ficha de un producto Net cuyas funciones ya tiene la empresa por una contratación anterior. */
export const legacyEquivalentText = (product: string, names: string[]) =>
  `Ya tienes las funciones de ${product} con tu contratación anterior (${names.join(", ")}): conservas el acceso y tus condiciones, sin cargos adicionales.`;

/** Imagen de la forma anterior (`cover`/`screenshots`) como imagen resuelta, mientras el canal la mande. */
const legacyImage = (m: { src: string; alt: string } | null | undefined): ConnectImage | null => (m ? { src: m.src, srcset: null, mobileSrc: null, width: null, height: null, alt: m.alt, focal: null, kind: null } : null);

type Seed = (typeof PRODUCTS)[number];
const seedOf = (key: string): Seed | undefined => PRODUCTS.find((p) => p.key === key);

/** Capacidades de un producto del catálogo oficial (un paquete: las de sus componentes). */
function seedCapabilities(key: string, depth = 0): string[] {
  const p = seedOf(key);
  if (!p || depth > 2) return [];
  const own = p.draft.catalog.capabilities ?? [];
  if (own.length > 0) return own;
  return Array.from(new Set((p.draft.catalog.bundleOf ?? []).flatMap((k) => seedCapabilities(k, depth + 1))));
}

/** Componentes de un paquete según el catálogo oficial (vacío si no es un paquete). */
const seedBundleOf = (key: string): string[] => seedOf(key)?.draft.catalog.bundleOf ?? [];

/** Texto de la ficha de un componente cuando su paquete está contratado. */
export const includedInText = (bundle: string) => `Incluido en ${bundle}, que ya tienes contratado: no se compra aparte.`;
/** Texto de la ficha de un producto que la empresa ya tiene por su plan, sus condiciones o una licencia del equipo. */
export const includedInPlanText = (product: string) => `${product} ya está incluido en tu plan o en tus condiciones: no se contrata aparte.`;
/**
 * Texto de presentación para quien YA tiene el producto (INCLUDED_IN_PLAN_PRODUCTS): sustituye al de la ficha pública, que habla
 * en futuro («Próximamente…»). Lo ven igual la tarjeta y la ficha, porque salen del mismo elemento del escaparate.
 */
export const INCLUDED_IN_PLAN_HEADLINES: Readonly<Record<string, string>> = { "connect-academy": "Tu academia online ya está incluida en tu plan." };
/** Requisitos de la ficha pública que dejan de decir la verdad cuando la empresa ya tiene el producto. */
const NOT_YET_REQUIREMENT = /todavía no se puede contratar/i;
/** Lo que habla de contratar, pagar o darse de baja no se muestra a quien ya lo tiene en su plan (preguntas de la ficha y paso «Contratación»). */
const PURCHASE_FAQ = /cu[aá]nto cuesta|precio|c[oó]mo (me )?(contrato|doy de baja)|baja|subir/i;
/** El cupo de 10 GB es de la compra: quien lo tiene por plan, condiciones o licencia del equipo conserva sus propias condiciones. */
const PURCHASE_QUOTA = /\bGB\b/;

/** Texto de la ficha de un paquete que sustituye a módulos ya contratados (el prorrateo lo calcula la vista previa). */
export const replacesText = (names: string[]) =>
  `Sustituye a ${names.join(" y ")}, que ya tienes contratado: al contratarlo dejas de pagarlo aparte y solo se cobra la diferencia prorrateada del periodo en curso. Tus datos se conservan.`;

/** Texto de la ficha de un paquete cuando la empresa ya tiene alguno de sus componentes por licencia, sin pedido. */
export const heldByLicenceText = (names: string[]) => `Ya tienes ${names.join(" y ")}. Para ampliar a este paquete, escribe a tu contacto comercial y lo ajustamos sin cobrarte dos veces.`;

/** El dato de la ficha si viene (aunque sea una lista vacía a propósito); si no, el de la semilla. */
function pick<T>(card: T | null | undefined, seed: T): T {
  return card === null || card === undefined ? seed : card;
}

export function buildConnectCatalog(
  catalog: { items: ChannelCatalogItem[] },
  grants: CapabilityGrant[],
  now: number,
  plan: string | null,
  openPathOf: (capabilities: string[]) => string | null = () => null,
  /** ¿Se aplican las licencias? En modo sombra el servidor deja leer y escribir: no se anuncia ningún plazo de consulta. */
  opts: { enforcing?: boolean; /** Módulos con licencia vigente de la empresa (fila de módulo o capacidad que lo concede). */ licensedModules?: readonly string[] } = {},
): ConnectItem[] {
  const byKey = new Map(catalog.items.map((i) => [i.key, i]));
  const capabilityStatus = (c: string) => effectiveStatus(grants, c, now);
  const capsOf = (key: string) => {
    // Voice con licencia histórica (`voice-ai`): se lee por esa capacidad en cualquier estado
    const i = byKey.get(key);
    const base = i && i.capabilities.length > 0 ? i.capabilities : seedCapabilities(key);
    // (también en los paquetes que incluyen Voice: la telefonía histórica cuenta por `voice-ai`)
    return base.includes("phone") && capabilityStatus("voice-ai") !== null ? base.map((c) => (c === "phone" ? "voice-ai" : c)) : base;
  };
  const productActive = (key: string) => {
    const caps = capsOf(key);
    return caps.length > 0 && caps.every((c) => capabilityStatus(c) === "active");
  };
  // Consulta de una licencia en solo lectura o vencida: solo sobre esas capacidades (una activa no hace legible otra
  // vencida), con el mismo cálculo que subscription.overview.consultation
  const consultationFor = (caps: string[]) => {
    if (opts.enforcing === false) return { available: true, until: null, endedAt: null };
    const lapsed = caps.filter((c) => { const s = capabilityStatus(c); return s === "read_only" || s === "expired"; });
    return lapsed.length > 0 ? consultationOf(grants, lapsed, now) : null;
  };
  const productName = (key: string) => byKey.get(key)?.name ?? seedOf(key)?.draft.name ?? key;
  // Contratado de verdad (pedido vigente): un paquete concede las capacidades de sus componentes, así que las
  // licencias no dicen si se tiene el paquete o los módulos sueltos; los pedidos, sí
  const contracted = (key: string) => parseActivation(byKey.get(key)?.activation)?.state === "active";
  const bundles = catalog.items.filter((i) => seedBundleOf(i.key).length > 0);

  // Elephant Net: 7 productos. Las antiguas extensiones sectoriales no se muestran como producto (07/11/2026). Life Net
  // es personal: fuera del escaparate de las empresas (08/11/2026)
  // 09/11/2026: lo heredado (registro de Net o marca `legacy` del catálogo) solo se muestra a quien lo tiene contratado
  const isLegacy = (i: ChannelCatalogItem) => isNetLegacyExtension(i.key) || !!legacyOf(i.legacy);
  // Cualquier activación propia que no sea «none» (contratado, en curso, pendiente, suspendido o con error que reintentar)
  const kept = (i: ChannelCatalogItem) => {
    const s = parseActivation(i.activation)?.state;
    return !!s && s !== "none";
  };
  // Elephant Phone es el nombre interno de la centralita: comercialmente es Elephant Voice (decisión del 25/12/2026), así que
  // no se muestra como producto aparte (sus licencias y su ficha siguen existiendo: la ficha redirige a Elephant Voice)
  const shownItems = catalog.items.filter((i) => (!isLegacy(i) || kept(i)) && shownInShowcase(i.key, plan) && i.key !== PHONE_ALIAS_KEY);
  const list = shownItems.map((item): ConnectItem => {
    const np = netProductOf(item.key);
    // Connect de contratación asistida (12/11/2026): se contrata aunque el catálogo diga «próximamente» o «en
    // preparación» (lo pendiente va como «en implantación»). Disponible, retirado o sin publicar: regla de siempre.
    // Las ampliaciones de capacidad del Core, igual (13/11/2026, shared/addonAssisted.ts)
    // CATALOG-01 (02/01/2027): un Connect publicado «En preparación» o «Próximamente» no se contrata por ninguna vía
    const notYet = isNotYetSellable(item.commercialStatus) && !!connectAssistedOf(item.key);
    const registry = item.commercialStatus === "available" || ["unpublished", "retired"].includes(String(item.commercialStatus)) ? null : assistedRegistryOf(item.key);
    const assistedConnect = notYet ? null : registry;
    const legacyDecl = isLegacy(item) ? (legacyOf(item.legacy) ?? (netProductOfLegacy(item.key) ? { replacedBy: netProductOfLegacy(item.key)!.key } : null)) : null;
    const successor = legacyDecl ? { key: legacyDecl.replacedBy, name: netProductOf(legacyDecl.replacedBy)?.name ?? productName(legacyDecl.replacedBy) } : null;
    const seed = seedOf(item.key);
    const d = seed?.draft;
    const card = parseConnectCard(item.card);
    const c = card?.commercial ?? null;
    const capabilities = item.kind === "module" ? capsOf(item.key) : [];
    // Elephant Voice es la centralita: quien tiene la licencia de telefonía (`phone`, el nombre interno de Elephant Phone) y no
    // la histórica `voice-ai` la tiene contratada igualmente. La licencia concedida no cambia: solo cómo se lee su estado
    // Una Voice nueva concede `phone`; la histórica, `voice-ai` (server/licensing/commsGrants.ts): cualquiera de las dos la contrata
    const voiceHistoric = item.key === VOICE_KEY && capabilityStatus("voice-ai") !== null;
    const voiceViaPhone = item.key === VOICE_KEY && !voiceHistoric && capabilityStatus("phone") !== null;
    const stateCapabilities = voiceHistoric ? ["voice-ai"] : voiceViaPhone ? ["phone"] : capabilities;
    const dependencies = pick(card?.dependencies, d?.dependencies ?? []);
    // Ampliaciones: los planes a los que amplían; módulos: los planes con los que se pueden contratar
    // Ampliaciones del registro: sus planes (el de almacenamiento no se ofrece a Enterprise, sin cuota a la que sumar)
    const plans = addonAssistedOf(item.key)?.plans?.slice() ?? d?.catalog.addonFor?.plans ?? (item.kind === "module" ? pick(card?.compatibleWith, d?.compatibleWith ?? []) : []);
    const includer = item.kind === "module" ? bundles.find((b) => b.key !== item.key && contracted(b.key) && seedBundleOf(b.key).includes(item.key)) : undefined;
    const includedIn = includer ? { key: includer.key, name: includer.name } : null;
    const replaces = item.kind === "module" && !contracted(item.key) ? seedBundleOf(item.key).filter(contracted).map((k) => ({ key: k, name: productName(k) })) : [];
    // Componentes que la empresa tiene por licencia y sin pedido (un acuerdo negociado o una activación del equipo)
    // cuando el paquete no tiene activación propia y solo una PARTE está cubierta: esas capacidades son de los módulos
    // sueltos, no una activación a medias del paquete (11/11/2026). Un paquete con activación propia, o con todos sus
    // componentes activos, conserva la regla de siempre
    // Solo con el dato de activación presente y en «none» (si la lectura del canal falla llega null: no se sabe si hay
    // un pedido, y manda la regla prudente). Los productos de Net quedan fuera: su contratación anterior se trata aparte
    const noOrder = (k: string) => parseActivation(byKey.get(k)?.activation)?.state === "none";
    const bundleKeys = item.kind === "module" && !np && noOrder(item.key) ? seedBundleOf(item.key) : [];
    const unlicensed = (c: string) => { const s = capabilityStatus(c); return s === null || s === "cancelled"; };
    // Tenido por licencia: activo o pendiente de configurar (13/12: con un solo componente pendiente, el paquete salía
    // «Contratado · falta configurar» sin estarlo)
    const productHeld = (k: string) => {
      const caps = capsOf(k);
      return caps.length > 0 && caps.every((c) => { const s = capabilityStatus(c); return s === "active" || s === "pending_setup"; });
    };
    const looseKeys = bundleKeys.filter((k) => noOrder(k) && productHeld(k));
    const missingKeys = bundleKeys.filter((k) => !contracted(k) && !productHeld(k));
    // Solo si lo que falta no tiene pedido ni licencia alguna: algo suspendido, vencido o a medias sigue siendo incidencia
    const heldLoose = looseKeys.length > 0 && missingKeys.length > 0 && missingKeys.every((k) => noOrder(k) && capsOf(k).length > 0 && capsOf(k).every(unlicensed));
    // Contratación anterior por extensiones que ya da TODAS las funciones del producto: equivale al producto (sin
    // nueva compra ni cargo); si solo cubre una parte, se ofrece el producto en sustitución (prorrateo de siempre)
    const equivalent = !!np && replaces.length > 0 && capabilities.length > 0 && capabilities.every((c) => capabilityStatus(c) === "active");
    // Paquete sin contratar cuyos componentes sí están contratados: sus capacidades activas son las de los módulos, no
    // las suyas; su estado es el comercial (se puede contratar en sustitución de los módulos)
    const derived = deriveConnectState(
      { kind: item.kind, commercialStatus: assistedConnect ? "on_request" : item.commercialStatus, capabilities: (replaces.length > 0 && !equivalent) || heldLoose ? [] : stateCapabilities, dependencies, plans },
      { capabilityStatus, plan, productActive, productName, consultation: consultationFor(capabilities) },
    );
    // Licencia de módulo del equipo (sin capacidad): no se ofrece contratar lo que la empresa ya tiene
    const moduleRef = item.kind === "module" && d?.activation.kind === "module" ? d.activation.ref : null;
    const moduleHeld = !!moduleRef && INCLUDED_IN_PLAN_PRODUCTS.includes(item.key) && !!opts.licensedModules?.includes(moduleRef);
    const offerable = ["available", "coming_soon", "on_request", "not_eligible"].includes(derived.state);
    const state = moduleHeld && offerable ? "active" : derived.state;
    const reasons = moduleHeld && offerable ? [] : [...derived.reasons];
    // Sin pedido propio confirmado (activación «none»): lo tiene por plan, condiciones o licencia, no por una compra
    const includedInPlan = state === "active" && INCLUDED_IN_PLAN_PRODUCTS.includes(item.key) && !includedIn && (moduleHeld || parseActivation(item.activation)?.state === "none");
    if (includedInPlan) reasons.push(includedInPlanText(np?.name ?? item.name));
    if (isLegacy(item)) reasons.push(legacyKeptText(successor?.name ?? null));
    if (includedIn && state === "active") reasons.push(includedInText(includedIn.name));
    if (equivalent && np) reasons.push(legacyEquivalentText(np.name, replaces.map((r) => r.name)));
    else if (replaces.length > 0) reasons.push(replacesText(replaces.map((r) => r.name)));
    if (heldLoose) reasons.push(heldByLicenceText(looseKeys.map(productName)));
    const prices = card?.prices ?? parseConnectPrices(item.prices) ?? [];
    const fallbackPrices: ConnectPrice[] = item.monthly
      ? [{ kind: "monthly", amountCents: item.monthly.amountCents, currency: item.monthly.currency, unit: item.monthly.unit, taxRateBp: null, taxIncluded: item.monthly.taxIncluded }]
      : [];
    const offer = card?.offer ?? parseConnectOffer(item.offer);
    // Clase B: Net de empresa bajo solicitud, operativo y con precio mensual publicado (misma regla que la web)
    const monthlyPrice = (prices.length > 0 ? prices : fallbackPrices).find((p) => p.kind === "monthly") ?? null;
    const technical = typeof item.technicalStatus === "string" ? item.technicalStatus : (d?.technicalStatus ?? null);
    const saleKind = offerSaleKind({ key: item.key, commercialStatus: item.commercialStatus, technicalStatus: technical, hasMonthlyPrice: !!monthlyPrice });
    const related = Array.from(new Set([...(c?.related ?? []), ...(c?.compatibleExtensions ?? [])])).filter((k) => k !== item.key && byKey.has(k) && !isLegacy(byKey.get(k)!) && shownInShowcase(k, plan));
    // Funcionalidades incluidas: las que publica el catálogo; si aún no las publica, las del registro de Net
    const areas: NetArea[] = np ? (c?.includedFeatures ?? np.areas) : (registry?.areas ?? []);
    const split = netAvailabilitySplit({ areas });
    // Nunca sobre lo que ya se tiene en parte: un paquete con componentes contratados (o por licencia), o un módulo
    // incluido en un paquete contratado, se resuelve con el equipo (sustitución), no con un segundo contrato
    const assisted: ConnectAssistedSale | null = saleKind === "assisted_contract" && state === "on_request" && monthlyPrice && !isLegacy(item) && replaces.length === 0 && !heldLoose && !includedIn ? { monthly: monthlyPrice, available: split.available, inImplementation: split.inImplementation } : null;
    const sheet: ConnectSheet = {
      headline: (includedInPlan ? INCLUDED_IN_PLAN_HEADLINES[item.key] : undefined) ?? c?.headline ?? null,
      valueProposition: c?.valueProposition ?? null,
      longDescription: c?.longDescription ?? null,
      problem: c?.problem ?? null,
      // Lo publicado manda; el registro de Net solo cubre un producto sin ficha publicada
      benefits: np && !c ? np.benefits : includedInPlan ? (c?.benefits ?? []).filter((b) => !PURCHASE_QUOTA.test(b)) : (c?.benefits ?? []),
      excludes: includedInPlan ? (c?.excludes ?? []).filter((x) => !PURCHASE_QUOTA.test(x)) : (c?.excludes ?? []),
      integrations: c?.integrations ?? [],
      coreIntegration: c?.coreIntegration ?? [],
      terms: includedInPlan ? { commitment: null, cancellation: null, activation: null } : { commitment: c?.terms?.commitment ?? null, cancellation: c?.terms?.cancellation ?? null, activation: c?.terms?.activation ?? offer?.activationNotes ?? null },
      faq: includedInPlan ? (c?.faq ?? []).filter((f) => !PURCHASE_FAQ.test(f.q)) : (c?.faq ?? []),
      related,
      media: {
        card: c?.media?.card ?? null,
        hero: c?.media?.hero ?? legacyImage(c?.media?.cover),
        icon: c?.media?.icon ?? null,
        gallery: c?.media?.gallery ?? (c?.media?.screenshots ?? []).map((m): ConnectGalleryItem => ({ src: m.src, srcset: null, mobileSrc: null, width: null, height: null, alt: m.alt, focal: null, caption: m.caption, kind: "screenshot" })),
        video: c?.media?.video ?? null,
      },
      howItWorks: includedInPlan ? (c?.howItWorks ?? []).filter((x) => x.title !== "Contratación") : (c?.howItWorks ?? []),
      promoLabel: c?.promoLabel ?? null,
      layout: c?.layout ?? { blocks: [], accentColor: null, heroStyle: null },
      // Quien ya lo tiene no ve una oferta de implantación que no le corresponde
      offer: includedInPlan ? null : (offer?.label ?? null),
    };
    const built: ConnectItem = {
      key: item.key,
      name: np?.name ?? item.name,
      family: item.family,
      category: categoryOf(item),
      shelf: shelfOf(item.key, categoryOf(item), card?.presentation?.shelf),
      sortOrder: typeof item.sortOrder === "number" && Number.isFinite(item.sortOrder) ? item.sortOrder : null,
      kind: item.kind,
      metric: item.metric,
      step: item.step,
      commercialStatus: item.commercialStatus,
      capabilities,
      monthly: item.monthly,
      // Solo se compra lo que está disponible para esta empresa (nunca algo contratado, en curso o sin requisitos)
      // Con un componente tenido por licencia y sin pedido, el paquete no se compra en línea: la compra no vería esa
      // licencia y cobraría el paquete entero (lo gestiona el equipo comercial)
      purchasable: item.purchasable && state === "available" && !isLegacy(item) && !heldLoose,
      ...(item.tiers?.length && !includedInPlan ? { tiers: item.tiers } : {}),
      ...(item.blockedReason && state === "available" && !includedInPlan ? { blockedReason: item.blockedReason } : {}),
      tagline: card?.tagline ?? (d?.tagline || null),
      // CATALOG-01: con ficha publicada manda su descripción (también vacía a propósito); sin ficha, la de Net o la semilla.
      // Lo incluido de Net sigue siendo el desglose por áreas (disponible / en implantación)
      description: card ? (card.description ?? np?.summary ?? null) : (np?.summary ?? (d?.description || null)),
      includes: np ? areas.map((a) => (a.features.every((f) => f.status === "coming_soon") ? `${a.title} (en implantación)` : a.title)) : pick(card?.includes, d?.includes ?? []),
      requirements: includedInPlan ? pick(card?.requirements, d?.requirements ?? []).filter((r) => !NOT_YET_REQUIREMENT.test(r)) : pick(card?.requirements, d?.requirements ?? []),
      forWho: c?.forWho ?? card?.presentation?.forWho ?? d?.presentation.forWho ?? null,
      thirdPartyCosts: card ? (card.thirdPartyCosts ?? np?.note ?? null) : (d?.thirdPartyCosts ?? np?.note ?? null),
      dependencies: dependencies.map((k) => ({ key: k, name: productName(k) })),
      plans,
      state,
      ...(item.commercialStatus === "in_preparation" && state === "coming_soon" ? { stateLabel: IN_PREPARATION_LABEL } : {}),
      reasons,
      icon: card?.presentation?.icon ?? d?.presentation.icon ?? null,
      // El destacado lo decide el catálogo central (la semilla solo destaca un plan, que no está en el panel)
      highlight: card?.presentation?.highlight === true,
      group: card?.group ?? d?.catalog.group ?? null,
      // Quien ya lo tiene en su plan no ve un precio que no va a pagar
      prices: includedInPlan ? [] : prices.length > 0 ? prices : fallbackPrices,
      sheet,
      contentSource: card ? "card" : d ? "seed" : "none",
      activation: parseActivation(item.activation),
      openPath: item.kind === "module" && capabilities.length > 0 ? openPathOf(capabilities) : null,
      checkoutVia: null,
      conversionPlan: null,
      includedIn,
      includedInPlan,
      replaces,
      net: np
        ? { licence: np.licence, segment: np.segment, summary: card?.description ?? np.summary, benefits: c?.benefits?.length ? c.benefits : np.benefits, areas, note: np.note ?? null, homePath: np.homePath, legacyContracted: replaces }
        : null,
      legacy: legacyDecl ? { replacedBy: successor } : null,
      assisted,
      // Lo contratado (o en activación tras el cobro) manda: la solicitud solo se muestra sobre lo que aún no se tiene
      request: state === "available" || state === "not_eligible" || state === "on_request" || state === "coming_soon" ? parseConnectRequestState(item.request) : null,
    };
    // Familia Comunicaciones (Voice, Reception AI y WhatsApp AI). CATALOG-01: el contenido publicado en el CRM manda; los
    // textos de shared/connectComms.ts son solo el respaldo de un producto SIN ficha publicada
    if (!isCommsKey(item.key)) return built;
    // La venta cruzada de la familia tiene su propio bloque: «Productos relacionados» no la repite
    const withText = c ? { ...built, sheet: { ...built.sheet, related: built.sheet.related.filter((k) => !isCommsKey(k)) } } : applyCommsContent(item.key, built);
    // «Abrir módulo» de Elephant Voice lleva a la centralita (no a «Llamadas IA», que ahora es de Reception AI)
    return item.key === VOICE_KEY && withText.openPath ? { ...withText, openPath: COMMS_IDENTITY[VOICE_KEY].openPath } : withText;
  });
  return list.sort(compareShowcase);
}
