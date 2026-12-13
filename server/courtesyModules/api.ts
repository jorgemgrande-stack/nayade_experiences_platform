/**
 * Autorizaciones de compra suelta para empresas con condiciones personalizadas (`/cp/v1/module-authorizations/…`).
 * Solo un administrador central con permiso de precios personalizados y su propia sesión (nunca un token de servicio).
 * No cambia el acuerdo, la suscripción ni las licencias: solo permite que la administración de ESA empresa compre ESE
 * módulo en una suscripción aparte.
 */
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { z } from "zod";
import { getAuth } from "../controlPlane/auth";
import { opsLog } from "../_core/ops/log";
import { requireCustomPricing } from "../commercialTerms/permission";
import type { CatalogPort } from "../subscriptions/ports";
import { PURCHASABLE_FAMILIES } from "../stripe/catalog";
import type { ModuleAuthorizationStore } from "./authorizations";

const tenant = z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/);
const key = z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/);
const grantBody = z.object({ productKey: key, reason: z.string().trim().min(10).max(300), expiresAt: z.number().int().positive().nullable().optional() }).strict();

export function createModuleAuthorizationRouter(d: { store: ModuleAuthorizationStore; catalog: Pick<CatalogPort, "product">; tenantExists: (tenantId: string) => Promise<boolean>; now?: () => number }): Router {
  const r = express.Router();
  const now = d.now ?? Date.now;
  const manage = requireCustomPricing();
  const who = (req: Request) => `${getAuth(req)!.actor.type}:${getAuth(req)!.actor.id}`.slice(0, 100);
  const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, _next: NextFunction) => {
    fn(req, res).catch((e) => {
      if (e instanceof z.ZodError) return void res.status(400).json({ error: "invalid_request", message: "Parámetros no válidos" });
      opsLog("error", "ModuleAuthorizations", "internal_error", { error: e instanceof Error ? e.name : "error" });
      res.status(500).json({ error: "internal_error", message: "Error interno" });
    });
  };

  r.get("/:tenantId", manage, wrap(async (req, res) => void res.json({ authorizations: await d.store.list(tenant.parse(req.params.tenantId)) })));

  r.post("/:tenantId", manage, wrap(async (req, res) => {
    const tenantId = tenant.parse(req.params.tenantId);
    const b = grantBody.parse(req.body ?? {});
    const at = now();
    if (b.expiresAt != null && b.expiresAt <= at) return void res.status(400).json({ error: "invalid_request", message: "La caducidad debe ser futura" });
    if (!(await d.tenantExists(tenantId))) return void res.status(404).json({ error: "not_found", message: "Empresa no encontrada" });
    const product = await d.catalog.product(b.productKey);
    if (!product || !PURCHASABLE_FAMILIES.has(product.family) || product.addonFor) return void res.status(400).json({ error: "invalid_request", message: "Ese producto no se vende como módulo suelto" });
    const authorization = await d.store.grant({ tenantId, productKey: b.productKey, reason: b.reason, grantedBy: who(req), grantedAt: at, expiresAt: b.expiresAt ?? null });
    opsLog("info", "ModuleAuthorizations", "granted", { tenantId, productKey: b.productKey, actor: who(req) });
    res.json({ authorization });
  }));

  r.post("/:tenantId/:productKey/revoke", manage, wrap(async (req, res) => {
    const tenantId = tenant.parse(req.params.tenantId);
    const productKey = key.parse(req.params.productKey);
    const authorization = await d.store.revoke(tenantId, productKey, who(req), now());
    if (!authorization) return void res.status(404).json({ error: "not_found", message: "No hay una autorización vigente de ese producto" });
    opsLog("info", "ModuleAuthorizations", "revoked", { tenantId, productKey, actor: who(req) });
    res.json({ authorization });
  }));
  return r;
}
