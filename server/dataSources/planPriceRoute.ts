/**
 * Ruta F (propuesta mínima, D2): estado público de una referencia de precio del catálogo de planes para la web de una empresa.
 * Inerte por defecto: `mountPlanPriceRoute` no monta nada sin configuración explícita y NO se invoca desde el arranque real.
 * Va por Express, fuera de tRPC, así que no toca el `authGuard` compartido. No registra ningún descriptor.
 * Solo devuelve campos públicos (`PublicProjection`); cualquier fallo, falta de concesión o dato raro es «unavailable».
 */
import type { Express, Request, Response } from "express";
import type { SourceItem } from "./model";
import type { DataSourceRegistry } from "./registry";
import { PLAN_CATALOG_SOURCE_KEY } from "./planCatalogSource";
import { OWN_SOURCE_KEY } from "../../shared/studio/ownCatalog";
import { runWithTenant } from "../_core/tenant";
import { tariffKey } from "./planPriceRef";

export type PublicState = "available" | "on_request" | "coming_soon" | "in_preparation" | "retired" | "unavailable";
export type PublicProjection = { state: PublicState; amountMinor?: number; currency?: string; taxIncluded?: boolean };
const NOT_ONLINE: ReadonlySet<string> = new Set(["on_request", "coming_soon", "in_preparation"]);
export const PLAN_PRICE_PATH = "/api/public/plan-price";
const KEY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const UNAVAILABLE: PublicProjection = { state: "unavailable" };

export function projectionFromRows(plans: readonly SourceItem[], tariffs: readonly SourceItem[], ref: { plan: string; tariff: "monthly" | "yearly" }): PublicProjection {
  const plan = plans.find((p) => p.key === ref.plan);
  if (!plan) return { state: "retired" };
  const status = String(plan.commercialStatus ?? "");
  if (NOT_ONLINE.has(status)) return { state: status as PublicState };
  if (status !== "available") return UNAVAILABLE;
  const row = tariffs.find((t) => t.key === tariffKey(ref.plan, ref.tariff));
  if (!row) return { state: "retired" };
  const cents = row.amountCents, cur = row.currency;
  if (typeof cents !== "number" || !Number.isInteger(cents) || cents < 0 || typeof cur !== "string" || !/^[A-Z]{3}$/.test(cur)) return UNAVAILABLE;
  return { state: "available", amountMinor: cents, currency: cur, taxIncluded: row.taxTreatment === "included" };
}

export interface PlanPriceRouteConfig {
  /** Interruptor explícito: sin `enabled: true` no se monta nada. */
  enabled: boolean;
  registry: DataSourceRegistry;
  /** El empresa sale del host de la petición (resuelto por el llamador), nunca de un parámetro. */
  tenantOf: (req: Request) => string | null | undefined;
}

export function planPriceHandler(cfg: Pick<PlanPriceRouteConfig, "registry" | "tenantOf">) {
  return async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const plan = typeof req.query.plan === "string" ? req.query.plan : "";
      const tariff = req.query.tariff;
      const tenantId = cfg.tenantOf(req);
      if (!tenantId || !KEY_RE.test(plan) || (tariff !== "monthly" && tariff !== "yearly")) return res.json(UNAVAILABLE);
      const ctx = { tenantId, draft: false };
      // El bloque elige entre dos fuentes AUTORIZADAS para esta empresa: su catálogo propio (`source=own`) o el concedido de Big Elephant
      // (sin parámetro, como siempre). Nunca hay paso implícito de una a otra: lo que no se encuentra en la elegida es «retired»/«unavailable».
      const sourceKey = req.query.source === "own" ? OWN_SOURCE_KEY : PLAN_CATALOG_SOURCE_KEY;
      // La fuente propia lee la base de la empresa del contexto: se fija aquí con la empresa del host (nunca la del navegador)
      const read = () => Promise.all([cfg.registry.read(ctx, sourceKey, "planes"), cfg.registry.read(ctx, sourceKey, "tarifas")]);
      const [plans, tariffs] = await (sourceKey === OWN_SOURCE_KEY ? runWithTenant(tenantId, read) : read());
      return res.json(projectionFromRows(plans, tariffs, { plan, tariff }));
    } catch {
      return res.json(UNAVAILABLE); // sin concesión, revocada, fuente o sonda caída: falla cerrado
    }
  };
}

/** Devuelve true solo si montó la ruta. Sin configuración explícita no hace nada. */
export function mountPlanPriceRoute(app: Pick<Express, "get">, cfg?: PlanPriceRouteConfig | null): boolean {
  if (!cfg || cfg.enabled !== true) return false;
  app.get(PLAN_PRICE_PATH, planPriceHandler(cfg));
  return true;
}
