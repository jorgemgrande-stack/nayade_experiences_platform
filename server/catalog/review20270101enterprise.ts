/**
 * Revisión del catálogo del 01/01/2027 — Enterprise: solo lo que funciona hoy.
 *
 * La ficha publicada anunciaba como disponibles varias entidades fiscales, API e integraciones y auditoría avanzada, que
 * hoy no existen (`multi-fiscal` y `api-integrations` están previstas; `audit-advanced` no tiene función propia). Por el
 * flujo normal del CRM (autor e historial):
 * - el producto `enterprise` describe la caja de su plan, que es lo que funciona, y cómo se contrata;
 * - sus límites de presentación dejan de decir «varias» entidades fiscales, webs «configurables» y roles «avanzados»;
 * - la capacidad `audit-advanced` pasa de «partial» a «planned».
 *
 * NO toca cupos (`catalog.quotas`), precios, estado comercial, Stripe, licencias ni contratos: ningún cliente pierde nada.
 * Cada texto parte del publicado; una edición del CRM se respeta (conflicto, sin cambios). Con un borrador ajeno pendiente
 * se aplica sobre lo publicado y el borrador conserva sus cambios sin publicarlos. Reversión: restaurar la versión
 * anterior desde el CRM. Simulación salvo `apply`.
 */
import { reviewOverDraft, sameJson, type OverDraftPolicy } from "./overDraft";
import { capabilityDraft, productDraft, type ProductDraft } from "../web/schemas";
import type { WebAdminService } from "../web/service";
import type { WebStore } from "../web/store";

export const REVIEW_ID_2027_01_01_ENTERPRISE = "revision-catalogo-2027-01-01-enterprise";
export const ENTERPRISE_AUDIT_CAPABILITY = "audit-advanced";

export const ENTERPRISE_TAGLINE = "Todo Business, con cajas sin límite comercial fijo y supervisión de varios establecimientos.";
export const ENTERPRISE_DESCRIPTION =
  "Todo Business y, en la caja, cajas sin límite comercial fijo (con control de recursos y uso razonable), varios establecimientos con supervisión centralizada, informes consolidados y gestión avanzada de permisos. Se contrata mediante propuesta personalizada e implantación asistida; la disponibilidad está sujeta a confirmación. Precio de entrada para la modalidad SaaS compartida; los entornos dedicados se presupuestan aparte.";
export const ENTERPRISE_FOR_WHO = "Empresas con varios establecimientos que necesitan supervisar sus cajas de forma centralizada.";
/** Límites de presentación que cambian, por métrica (`roles` no tiene métrica: se busca por su rótulo). */
export const ENTERPRISE_LIMITS = [
  { label: "Entidades fiscales", from: "Varias", to: "1" },
  { label: "Webs gestionadas", from: "Configurable", to: "1 (varias: próximamente)" },
  { label: "Roles", from: "Avanzados", to: "Personalizados" },
] as const;

const FROM_TAGLINE = "Varias entidades fiscales, API e integraciones a medida y trazabilidad avanzada.";
const FROM_FOR_WHO = "Grupos empresariales con varias sociedades o necesidades de integración propias.";
const FROM_BASE =
  "Todo Business, más varias entidades jurídicas o fiscales, API e integraciones personalizadas y auditoría de actividad avanzada.";
const FROM_TAIL = " Precio de entrada para la modalidad SaaS compartida; los entornos dedicados se presupuestan aparte.";
/** Descripción publicada antes y después de la estrategia del TPV del 09/11/2026. */
export const ENTERPRISE_FROM_DESCRIPTIONS: readonly string[] = [
  `${FROM_BASE} En la caja: cajas sin límite comercial fijo (con control de recursos y uso razonable), varios establecimientos con supervisión centralizada, informes consolidados y gestión avanzada de permisos.${FROM_TAIL}`,
  `${FROM_BASE}${FROM_TAIL}`,
];

function reviewed(d: ProductDraft): ProductDraft {
  return {
    ...d,
    tagline: ENTERPRISE_TAGLINE,
    description: ENTERPRISE_DESCRIPTION,
    presentation: { ...d.presentation, forWho: ENTERPRISE_FOR_WHO },
    limits: d.limits.map((l) => {
      const c = ENTERPRISE_LIMITS.find((x) => x.label === l.label);
      return c ? { ...l, value: c.to } : l;
    }),
  };
}

/** Lo que ya no es ni el texto de partida ni el nuevo (vacío = se puede aplicar). */
function startProblems(d: ProductDraft): string[] {
  const out: string[] = [];
  if (d.tagline !== FROM_TAGLINE && d.tagline !== ENTERPRISE_TAGLINE) out.push("la frase corta ya no es la de partida");
  if (d.description !== ENTERPRISE_DESCRIPTION && !ENTERPRISE_FROM_DESCRIPTIONS.includes(d.description)) out.push("la descripción ya no es la de partida");
  const who = d.presentation.forWho;
  if (who !== FROM_FOR_WHO && who !== ENTERPRISE_FOR_WHO) out.push("«para quién» ya no es el de partida");
  for (const c of ENTERPRISE_LIMITS) {
    const now = d.limits.find((l) => l.label === c.label)?.value;
    if (now !== undefined && now !== c.from && now !== c.to) out.push(`el límite «${c.label}» ya no es el de partida`);
  }
  return out;
}

export interface EnterpriseReport {
  apply: boolean;
  changed: string[];
  already: string[];
  conflicts: string[];
}

const policy: OverDraftPolicy = { reviewed, startProblems, retain: () => true, retainedClashBlocks: true };

async function productReview(svc: WebAdminService, store: WebStore, o: { apply?: boolean; author: string }, r: EnterpriseReport) {
  const key = "enterprise";
  const cur = await store.getEntry("product", key);
  if (!cur) return void r.conflicts.push(`${key}: no existe en el catálogo`);
  if (cur.publication !== "published") return void r.conflicts.push(`${key}: no está publicado (${cur.publication}); se decide en el CRM`);
  if (cur.publishedVersion !== cur.draftVersion) {
    const out = await reviewOverDraft(svc, store, { key, author: o.author, apply: o.apply, policy });
    if (out.state === "already") return void r.already.push(key);
    if (out.state === "changed") return void r.changed.push(`${key}: ${out.summary}`);
    if (out.state === "blocked") return void r.conflicts.push(`${key}: ${out.reason}`);
    return;
  }
  const d = productDraft.parse(cur.draft);
  const problems = startProblems(d);
  if (problems.length) return void r.conflicts.push(`${key}: ${problems.join("; ")}; se deja como lo decidió el CRM`);
  const next = productDraft.parse(reviewed(d));
  if (sameJson(next, d)) return void r.already.push(key);
  r.changed.push(`${key}: textos y límites de presentación`);
  if (!o.apply) return;
  const saved = await svc.save("product", key, { draft: next, expectedVersion: cur.draftVersion }, o.author);
  await svc.publish("product", key, saved.draftVersion, o.author);
}

async function capabilityReview(svc: WebAdminService, store: WebStore, o: { apply?: boolean; author: string }, r: EnterpriseReport) {
  const key = ENTERPRISE_AUDIT_CAPABILITY;
  const cur = await store.getEntry("capability", key);
  if (!cur) return void r.conflicts.push(`${key}: no existe en el catálogo`);
  if (cur.publication !== "published") return void r.conflicts.push(`${key}: no está publicada (${cur.publication}); se decide en el CRM`);
  const d = capabilityDraft.parse(cur.draft);
  const upToDate = cur.publishedVersion === cur.draftVersion;
  if (d.technicalStatus === "planned" && upToDate) return void r.already.push(key);
  // Borrador sin publicar: solo se retoma el que guardó esta misma revisión (ejecución interrumpida)
  if (!upToDate && !(d.technicalStatus === "planned" && cur.updatedBy === o.author)) return void r.conflicts.push(`${key}: tiene un borrador sin publicar; se deja como lo decidió el CRM`);
  if (d.technicalStatus === "available") return void r.conflicts.push(`${key}: estado técnico «available» (se esperaba «partial»); se deja como lo decidió el CRM`);
  r.changed.push(`${key}: estado técnico → planned`);
  if (!o.apply) return;
  const version = upToDate ? (await svc.save("capability", key, { draft: { ...d, technicalStatus: "planned" }, expectedVersion: cur.draftVersion }, o.author)).draftVersion : cur.draftVersion;
  await svc.publish("capability", key, version, o.author);
}

export async function applyEnterpriseReview(svc: WebAdminService, store: WebStore, o: { apply?: boolean; author: string }): Promise<EnterpriseReport> {
  const r: EnterpriseReport = { apply: !!o.apply, changed: [], already: [], conflicts: [] };
  await productReview(svc, store, o, r);
  await capabilityReview(svc, store, o, r);
  return r;
}
