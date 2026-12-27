/**
 * Elephant Studio › Catálogo propio de la empresa (Fase A). Todo va por la empresa del contexto del servidor: ningún procedimiento
 * recibe una empresa ni un identificador de base de datos del navegador. Dos orígenes SIEMPRE separados y etiquetados:
 *  - `own`: catálogo propio (`tenant_plans`/`tenant_plan_prices` + tienda). Sin fallback: si no hay, está vacío.
 *  - `granted`: planes del catálogo de Big Elephant, solo si la administración central concedió acceso a ESTA empresa.
 * Permisos: ver `studioPermissions.ts` (`studioCatalog.*`): edición = borradores; publicar = lo que cambia la web en vivo.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, router } from "../_core/trpc";
import { getTenantId } from "../_core/tenant";
import { CatalogError, type CatalogErrorCode } from "../studioCatalog";
import { CatalogNotInstalled, TenantDbCatalogReader, ownCatalogService } from "../studioCatalogDb";
import { OWN_SOURCE_KEY, planOfferState, type OwnPlan, type OwnPrice } from "../../shared/studio/ownCatalog";

const CODE: Record<CatalogErrorCode, TRPCError["code"]> = { BAD_REQUEST: "BAD_REQUEST", NOT_FOUND: "NOT_FOUND", CONFLICT: "CONFLICT", PRECONDITION_FAILED: "PRECONDITION_FAILED" };

/** Convierte los errores del dominio en errores tRPC con mensaje claro para la persona. */
export async function catalogCall<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    if (e instanceof CatalogError) throw new TRPCError({ code: CODE[e.code], message: e.message });
    if (e instanceof CatalogNotInstalled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message });
    throw e;
  }
}

const id = z.number().int().positive();
const lines = z.array(z.string().max(400)).max(60).optional();
const planInput = z.object({
  name: z.string().max(400), description: z.string().max(4000).optional(), commercialStatus: z.string().max(30).optional(),
  sortOrder: z.number().int().optional(), includes: lines, limits: lines,
});
const priceInput = z.object({ kind: z.string().max(20), amountCents: z.number().int(), currency: z.string().max(8).optional(), taxIncluded: z.boolean().optional(), taxRateBp: z.number().int().optional() });

export interface CatalogPlanChoice { source: "own" | "granted"; key: string; label: string; tariffs: string[]; commercialStatus: string }

/** Planes que el selector del editor ofrece a ESTA empresa: propios publicados y, aparte, los concedidos. */
export async function listPlanChoices(deps: { own: () => Promise<{ plans: OwnPlan[]; prices: OwnPrice[] }>; granted: () => Promise<CatalogPlanChoice[]> }) {
  const [own, granted] = await Promise.all([deps.own(), deps.granted().catch(() => [] as CatalogPlanChoice[])]);
  const published = own.plans.filter((p) => p.status === "published");
  const ownChoices: CatalogPlanChoice[] = published.map((p) => ({
    source: "own", key: p.key, label: p.name, commercialStatus: p.commercialStatus,
    tariffs: Array.from(new Set(own.prices.filter((x) => x.planId === p.id && x.status === "published" && x.kind !== "one_time").map((x) => x.kind))),
  }));
  return { own: ownChoices, granted, draftPlans: own.plans.length - published.length, hasOwnCatalog: own.plans.length > 0 };
}

/** Planes del catálogo de Big Elephant concedidos a la empresa del contexto (vacío si no hay concesión ni proveedor). */
async function grantedPlans(tenantId: string): Promise<CatalogPlanChoice[]> {
  const [{ planPriceConnectionsProvider }, { DataSourceRegistry }, { PlanCatalogAuthority, PUBLIC_PRICE_FAMILIES }, { PlanCatalogSource, PLAN_CATALOG_SOURCE_KEY }] = await Promise.all([
    import("../dataSources/installPlanPriceRoute"), import("../dataSources/registry"), import("../dataSources/planCatalogAuthority"), import("../dataSources/planCatalogSource"),
  ]);
  const provider = planPriceConnectionsProvider();
  if (!provider) return [];
  const d = provider();
  const registry = new DataSourceRegistry(d.grants).register(new PlanCatalogSource(new PlanCatalogAuthority(d.loadSite, { families: PUBLIC_PRICE_FAMILIES })));
  try {
    const ctx = { tenantId, draft: false };
    const [plans, tariffs] = await Promise.all([registry.read(ctx, PLAN_CATALOG_SOURCE_KEY, "planes"), registry.read(ctx, PLAN_CATALOG_SOURCE_KEY, "tarifas")]);
    return plans.map((p) => ({
      source: "granted" as const, key: p.key, label: String(p.name ?? p.key), commercialStatus: String(p.commercialStatus ?? ""),
      tariffs: tariffs.filter((t) => t.plan === p.key && (t.tariff === "monthly" || t.tariff === "yearly")).map((t) => String(t.tariff)),
    }));
  } catch { return []; } // sin concesión o fuente caída: no hay planes concedidos
}

export const studioCatalogRouter = router({
  /** Todo el catálogo propio para la pantalla de gestión (borradores incluidos) + estado de cada plan. */
  overview: adminProcedure.query(() => catalogCall(async () => {
    const { plans, prices } = await ownCatalogService().overview();
    return {
      plans: plans.map((p) => ({ ...p, offer: planOfferState(p, prices.filter((x) => x.planId === p.id && x.status === "published").length) })),
      prices,
    };
  })),
  /** Planes elegibles en el inspector: propios (publicados) y concedidos, etiquetados aparte. Sin catálogo propio → vacío, nunca el de Big Elephant. */
  listPlans: adminProcedure.query(async () => {
    const tenantId = getTenantId();
    return listPlanChoices({
      own: async () => { try { return await ownCatalogService().overview(); } catch (e) { if (e instanceof CatalogNotInstalled) return { plans: [], prices: [] }; throw e; } },
      granted: () => grantedPlans(tenantId),
    });
  }),
  /** Productos de la tienda de la empresa (adaptador de lectura sobre `experiences` y `packs`). */
  listProducts: adminProcedure.query(async () => {
    const snap = await new TenantDbCatalogReader().load(getTenantId());
    return { source: OWN_SOURCE_KEY, products: snap.products };
  }),

  createPlan: adminProcedure.input(planInput.extend({ key: z.string().max(80).optional() })).mutation(({ input, ctx }) => catalogCall(() => ownCatalogService().createPlan(input, ctx.user?.id ?? null))),
  updatePlan: adminProcedure.input(planInput.extend({ id, version: z.number().int().positive() })).mutation(({ input }) => catalogCall(() => ownCatalogService().updatePlan(input.id, input.version, input))),
  setPlanPublished: adminProcedure.input(z.object({ id, published: z.boolean() })).mutation(({ input }) => catalogCall(() => ownCatalogService().setPlanPublished(input.id, input.published))),
  deletePlan: adminProcedure.input(z.object({ id })).mutation(({ input }) => catalogCall(async () => { await ownCatalogService().deletePlan(input.id); return { ok: true as const }; })),

  createPrice: adminProcedure.input(priceInput.extend({ planId: id })).mutation(({ input, ctx }) => catalogCall(() => ownCatalogService().createPrice(input.planId, input, ctx.user?.id ?? null))),
  updatePrice: adminProcedure.input(priceInput.extend({ id })).mutation(({ input }) => catalogCall(() => ownCatalogService().updatePrice(input.id, input))),
  deletePrice: adminProcedure.input(z.object({ id })).mutation(({ input }) => catalogCall(async () => { await ownCatalogService().deletePrice(input.id); return { ok: true as const }; })),
  publishPrice: adminProcedure.input(z.object({ id })).mutation(({ input }) => catalogCall(() => ownCatalogService().publishPrice(input.id))),
  retirePrice: adminProcedure.input(z.object({ id })).mutation(({ input }) => catalogCall(() => ownCatalogService().retirePrice(input.id))),
});

