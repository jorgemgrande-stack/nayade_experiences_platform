/**
 * Revisión del catálogo del 09/12/2026 — Elephant Academy visible en «Amplía tu empresa».
 *
 * La semilla (elephantSourceV1.ts) ya define la capacidad `learning` y la ficha `connect-academy` («Próximamente», sin
 * precio), pero ninguna orden de production la había cargado: en el catálogo publicado no existían ni una ni otra, así que el
 * escaparate no tenía nada que mostrar. Esta revisión las da de alta y las publica POR EL FLUJO NORMAL DEL CRM (autor e
 * historial), con la ficha comercial de `specs.ts`.
 *
 * Alcance cerrado:
 * - Solo crea lo que falta. Lo que ya existe (publicado, en borrador de otra persona o despublicado) se respeta y se informa.
 * - Sin precio, sin Price de Stripe, sin checkout, sin licencias ni enforcement: el estado sigue siendo «Próximamente».
 * - No toca ningún otro producto (ni los siete de Elephant Net).
 * - Simulación salvo `apply`.
 */
import { CAPABILITIES } from "./capabilities";
import { PRODUCTS } from "./elephantSourceV1";
import { draftWithSpec } from "./commercial/importSpecs";
import { PRODUCT_SPECS } from "./commercial/specs";
import { ACADEMY_KEY } from "./review20261129academy";
import { SEED_AUTHOR } from "./seed";
import { productDraft } from "../web/schemas";
import type { WebAdminService } from "../web/service";
import type { WebStore } from "../web/store";

export const REVIEW_ID_2026_12_09_ACADEMY = "revision-catalogo-2026-12-09-academy";
export const ACADEMY_CAPABILITY = "learning";

export interface AcademyListingReport {
  apply: boolean;
  /** Qué había antes en el catálogo (dato real, para el informe). */
  before: { capability: string; product: string };
  created: string[];
  published: string[];
  already: string[];
  conflicts: string[];
}

const describe = (e: { publication: string; draftVersion: number; publishedVersion: number | null; createdBy: string; updatedBy: string } | null) =>
  e ? `${e.publication} (borrador v${e.draftVersion}, publicado v${e.publishedVersion ?? "-"}, creado por «${e.createdBy}», último guardado de «${e.updatedBy}»)` : "ausente";

export async function applyAcademyListing(svc: WebAdminService, store: WebStore, o: { apply?: boolean; author: string }): Promise<AcademyListingReport> {
  const r: AcademyListingReport = { apply: !!o.apply, before: { capability: "", product: "" }, created: [], published: [], already: [], conflicts: [] };
  const capSeed = CAPABILITIES.find((c) => c.id === ACADEMY_CAPABILITY);
  const seed = PRODUCTS.find((p) => p.key === ACADEMY_KEY);
  const spec = PRODUCT_SPECS.find((s) => s.key === ACADEMY_KEY);
  if (!capSeed || !seed || !spec) {
    r.conflicts.push("Academy no está en la semilla oficial o en las especificaciones comerciales");
    return r;
  }
  // Un guardado previo de la propia semilla o de esta revisión se puede retomar; el de cualquier otra persona, no
  const mine = new Set([SEED_AUTHOR, o.author]);
  const resumable = async (e: NonNullable<Awaited<ReturnType<WebStore["getEntry"]>>>) => e.publication !== "published" && e.publication !== "unpublished" && (await store.versions(e.id)).every((v) => mine.has(v.author));

  // 1. Capacidad `learning` (la ficha la referencia y la publicación la exige)
  const capCur = await store.getEntry("capability", ACADEMY_CAPABILITY);
  r.before.capability = describe(capCur);
  let capReady = !!capCur && capCur.publication === "published";
  if (capCur && capCur.publication === "published") r.already.push(`capability:${ACADEMY_CAPABILITY}`);
  else if (capCur && !(await resumable(capCur))) r.conflicts.push(`capability:${ACADEMY_CAPABILITY}: ${describe(capCur)}; se respeta lo decidido en el CRM y no se publica la ficha`);
  else {
    r.created.push(`capability:${ACADEMY_CAPABILITY}${capCur ? " (se retoma)" : ""}`);
    if (o.apply) {
      let e = capCur;
      if (!e) e = await svc.create({ kind: "capability", key: ACADEMY_CAPABILITY, family: null, sortOrder: CAPABILITIES.indexOf(capSeed) + 1, draft: { name: capSeed.name, description: "", tier: capSeed.tier, group: capSeed.group, technicalStatus: capSeed.technicalStatus } }, o.author);
      await svc.publish("capability", ACADEMY_CAPABILITY, e.draftVersion, o.author);
      r.published.push(`capability:${ACADEMY_CAPABILITY}`);
    }
    capReady = true;
  }

  // 2. Ficha `connect-academy`
  const cur = await store.getEntry("product", ACADEMY_KEY);
  r.before.product = describe(cur);
  if (cur && cur.family !== seed.family) {
    r.conflicts.push(`${ACADEMY_KEY}: existe con la familia ${cur.family} (se esperaba ${seed.family}); se deja como está`);
    return r;
  }
  if (cur && cur.publication === "published") {
    r.already.push(`product:${ACADEMY_KEY}`);
    return r;
  }
  if (cur && !(await resumable(cur))) {
    r.conflicts.push(`${ACADEMY_KEY}: ${describe(cur)}; no se sobrescribe ni se publica (decisión del CRM)`);
    return r;
  }
  if (!capReady) {
    r.conflicts.push(`${ACADEMY_KEY}: la capacidad ${ACADEMY_CAPABILITY} no está publicada; no se publica la ficha`);
    return r;
  }
  // La ficha comercial verificada (`specs.ts`) sobre el borrador de la semilla: solo textos de funciones que existen hoy
  const draft = draftWithSpec(productDraft.parse(seed.draft), seed.family, spec);
  r.created.push(`product:${ACADEMY_KEY}${cur ? " (se retoma)" : ""}: ${draft.catalog.commercialStatus}, sin precio`);
  if (!o.apply) return r;
  let entry = cur;
  if (!entry) entry = await svc.create({ kind: "product", key: ACADEMY_KEY, family: seed.family, sortOrder: seed.sortOrder, draft }, o.author);
  else entry = await svc.save("product", ACADEMY_KEY, { draft, expectedVersion: entry.draftVersion }, o.author);
  await svc.publish("product", ACADEMY_KEY, entry.draftVersion, o.author);
  r.published.push(`product:${ACADEMY_KEY}`);
  return r;
}
