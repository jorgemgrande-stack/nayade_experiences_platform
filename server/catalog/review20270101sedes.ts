/**
 * Revisión del catálogo del 01/01/2027 — varias sedes de Business: disponibles.
 *
 * Las varias sedes y el inventario funcionan (comprobados en ejecución: server/sites.mysql.test.ts,
 * server/inventory.mysql.test.ts y server/sitesClaims.mysql.test.ts), pero el catálogo publicado los marcaba como
 * previstos. Por el flujo normal del CRM (autor e historial):
 * - las capacidades `multi-site` e `inventory-basic` pasan de «planned» a «partial»;
 * - la descripción de Business explica las sedes con la redacción aprobada por Dirección.
 *
 * Las existencias se describen con la redacción aprobada el 02/01/2027: las reservas dadas de alta desde el panel no
 * descuentan existencias (server/sitesClaims.mysql.test.ts).
 *
 * NO toca cupos, precios, estado comercial, Stripe, licencias ni contratos. Cada texto parte del publicado; una edición
 * del CRM se respeta (conflicto, sin cambios). Con un borrador ajeno pendiente se aplica sobre lo publicado y el borrador
 * conserva sus cambios sin publicarlos. Reversión: restaurar la versión anterior desde el CRM. Simulación salvo `apply`.
 */
import { reviewOverDraft, sameJson, type OverDraftPolicy } from "./overDraft";
import { capabilityDraft, productDraft, type ProductDraft } from "../web/schemas";
import type { WebAdminService } from "../web/service";
import type { WebStore } from "../web/store";

export const REVIEW_ID_2027_01_01_SEDES = "revision-catalogo-2027-01-01-sedes";
export const SITES_CAPABILITIES = ["multi-site", "inventory-basic"] as const;

/** Redacción aprobada por Dirección. */
export const SITES_APPROVED_TEXT =
  "Gestiona hasta 5 sedes, incluida la principal, con sus propias cajas, ventas, informes de caja e inventario, y realiza traspasos de existencias entre ellas. Comparte clientes, catálogo, precios, reservas, facturación y contabilidad bajo una misma empresa. Inventario independiente por sede, con traspasos entre establecimientos. Las ventas de caja descuentan existencias de la sede correspondiente y las ventas online pagadas, de la sede principal. Las reservas creadas manualmente desde el panel no descuentan existencias automáticamente.";
/** Descripción publicada por la estrategia del TPV del 09/11/2026 (de partida). */
export const BUSINESS_FROM_DESCRIPTION =
  "Todo Essential, más: Operativo hoy: varias sedes (hasta 5, con equipo y ventas del TPV por sede), caja para equipos (hasta 3 cajas activas, operadores y permisos por caja, devoluciones y anulaciones autorizadas, supervisión de cierres, informes por caja, por empleado y por periodo, y gestión de diferencias de caja), inventario por sede (existencias, alertas de mínimo, entradas, ajustes, traspasos y descuento automático al vender en TPV y tienda online), embudo de ventas configurable (etapas propias, Kanban y previsión ponderada), reglas de precios (descuentos y recargos por producto, categoría, fechas y canal en tienda online, TPV y presupuestos), roles personalizados del equipo, reservas y citas, gastos y compras, cuenta de resultados y centros de coste, hasta 15 usuarios, 100.000 contactos y 50 GB, y soporte prioritario. Próximamente, en desarrollo y sin fecha comprometida: portal de clientes, suscripciones de tus productos, varias webs por empresa, informes avanzados ampliados y Copilot básico.";
export const BUSINESS_SITES_DESCRIPTION =
  `Todo Essential, más: ${SITES_APPROVED_TEXT} Operativo hoy: caja para equipos (hasta 3 cajas activas, operadores y permisos por caja, devoluciones y anulaciones autorizadas, supervisión de cierres, informes por caja, por empleado y por periodo, y gestión de diferencias de caja), inventario (existencias, alertas de mínimo, entradas, ajustes, traspasos y descuento automático al vender en TPV y tienda online), embudo de ventas configurable (etapas propias, Kanban y previsión ponderada), reglas de precios (descuentos y recargos por producto, categoría, fechas y canal en tienda online, TPV y presupuestos), roles personalizados del equipo, reservas y citas, gastos y compras, cuenta de resultados y centros de coste, hasta 15 usuarios, 100.000 contactos y 50 GB, y soporte prioritario. Próximamente, en desarrollo y sin fecha comprometida: portal de clientes, suscripciones de tus productos, varias webs por empresa, informes avanzados ampliados y Copilot básico.`;

const reviewed = (d: ProductDraft): ProductDraft => ({ ...d, description: BUSINESS_SITES_DESCRIPTION });
const startProblems = (d: ProductDraft): string[] =>
  d.description === BUSINESS_FROM_DESCRIPTION || d.description === BUSINESS_SITES_DESCRIPTION ? [] : ["la descripción ya no es la de partida"];

export interface SitesReport {
  apply: boolean;
  changed: string[];
  already: string[];
  conflicts: string[];
}

const policy: OverDraftPolicy = { reviewed, startProblems, retain: () => true, retainedClashBlocks: true };

async function productReview(svc: WebAdminService, store: WebStore, o: { apply?: boolean; author: string }, r: SitesReport) {
  const key = "business";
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
  r.changed.push(`${key}: descripción`);
  if (!o.apply) return;
  const saved = await svc.save("product", key, { draft: next, expectedVersion: cur.draftVersion }, o.author);
  await svc.publish("product", key, saved.draftVersion, o.author);
}

async function capabilityReview(svc: WebAdminService, store: WebStore, key: string, o: { apply?: boolean; author: string }, r: SitesReport) {
  const cur = await store.getEntry("capability", key);
  if (!cur) return void r.conflicts.push(`${key}: no existe en el catálogo`);
  if (cur.publication !== "published") return void r.conflicts.push(`${key}: no está publicada (${cur.publication}); se decide en el CRM`);
  const d = capabilityDraft.parse(cur.draft);
  const upToDate = cur.publishedVersion === cur.draftVersion;
  if (d.technicalStatus !== "planned" && upToDate) return void r.already.push(key);
  // Borrador sin publicar: solo se retoma el que guardó esta misma revisión (ejecución interrumpida)
  if (!upToDate && !(d.technicalStatus === "partial" && cur.updatedBy === o.author)) return void r.conflicts.push(`${key}: tiene un borrador sin publicar; se deja como lo decidió el CRM`);
  r.changed.push(`${key}: estado técnico → partial`);
  if (!o.apply) return;
  const version = upToDate ? (await svc.save("capability", key, { draft: { ...d, technicalStatus: "partial" }, expectedVersion: cur.draftVersion }, o.author)).draftVersion : cur.draftVersion;
  await svc.publish("capability", key, version, o.author);
}

/** La descripción solo se publica con las dos capacidades ya operativas en el catálogo. */
export async function applySitesReview(svc: WebAdminService, store: WebStore, o: { apply?: boolean; author: string }): Promise<SitesReport> {
  const r: SitesReport = { apply: !!o.apply, changed: [], already: [], conflicts: [] };
  for (const key of SITES_CAPABILITIES) await capabilityReview(svc, store, key, o, r);
  if (!r.conflicts.length) await productReview(svc, store, o, r);
  return r;
}
