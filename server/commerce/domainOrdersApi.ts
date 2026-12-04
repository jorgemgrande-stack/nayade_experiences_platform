/**
 * Compra de dominios por HTTP: canal del Core (bajo /commerce) y equipo operador.
 *
 * El canal de la empresa exige SIEMPRE `commerce:domain-register`: ni la búsqueda, ni el soporte, ni las compras de
 * módulos abren la compra de dominios.
 */
import express, { type Request, type Response, type Router } from "express";
import { z } from "zod";
import { getAuth, requireScope } from "../controlPlane/auth";
import { registrantSchema } from "../../shared/domainOrders";
import { isValidTenantId } from "../_core/tenant";
import { DomainOrderError, type DomainOrders } from "./domainOrders";

export const REGISTER_SCOPE = "commerce:domain-register";

const tenant = z.string().refine(isValidTenantId);
const createSchema = z
  .object({
    orderKey: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
    domain: z.string().min(3).max(260),
    expectedTotalCents: z.number().int().positive(),
    registrant: registrantSchema,
    acceptTerms: z.literal(true),
    requestedBy: z.string().trim().min(1).max(80),
    returnUrl: z.string().url().max(500).nullable(),
  })
  .strict();

type Log = (event: string, data: Record<string, unknown>) => void;

function runner(log: Log) {
  return (res: Response, work: () => Promise<unknown>) => {
    void work().then(
      (body) => void res.json(body),
      (e: unknown) => {
        if (e instanceof DomainOrderError) return void res.status(e.status).json({ error: e.code, message: e.message, ...(e.fields ? { fields: e.fields } : {}) });
        // Sin mensaje: podría llevar datos del titular
        log("domain_order_failed", { error: e instanceof Error ? e.name : "error" });
        res.status(500).json({ error: "internal_error", message: "Error interno" });
      },
    );
  };
}

export function createDomainOrdersRouter(svc: DomainOrders, log: Log = () => undefined): Router {
  const r = express.Router();
  const run = runner(log);
  const guard = (req: Request, res: Response): string | null => {
    res.setHeader("Cache-Control", "no-store");
    if (!getAuth(req)?.scopes.has(REGISTER_SCOPE)) {
      res.status(403).json({ error: "forbidden", scope: REGISTER_SCOPE });
      return null;
    }
    const t = tenant.safeParse(req.params.tenantId);
    if (!t.success) {
      res.status(400).json({ error: "invalid_request", message: "tenantId" });
      return null;
    }
    return t.data;
  };
  const bad = (res: Response, message: string, fields?: string[]) => void res.status(400).json({ error: "invalid_request", message, ...(fields ? { fields } : {}) });

  r.get("/tenants/:tenantId/domain-orders", (req, res) => {
    const t = guard(req, res);
    if (t) run(res, () => svc.state(t));
  });
  r.post("/tenants/:tenantId/domain-quote", (req, res) => {
    const t = guard(req, res);
    if (!t) return;
    const b = z.object({ domain: z.string().min(3).max(260) }).safeParse(req.body);
    if (!b.success) return bad(res, "domain");
    run(res, async () => ({ quote: await svc.quote(t, b.data.domain) }));
  });
  r.post("/tenants/:tenantId/domain-orders", (req, res) => {
    const t = guard(req, res);
    if (!t) return;
    const b = createSchema.safeParse(req.body);
    if (!b.success) return bad(res, "Revisa los datos del titular.", Array.from(new Set(b.error.issues.map((i) => String(i.path[1] ?? i.path[0])))));
    run(res, async () => ({ order: await svc.create(t, b.data) }));
  });
  for (const [action, call] of [["refresh", svc.refresh], ["cancel", svc.cancel], ["simulate-payment", svc.simulatePayment]] as const) {
    r.post(`/tenants/:tenantId/domain-orders/:id/${action}`, (req, res) => {
      const t = guard(req, res);
      if (!t) return;
      const id = z.coerce.number().int().positive().safeParse(req.params.id);
      if (!id.success) return bad(res, "id");
      run(res, async () => ({ order: await call(t, id.data) }));
    });
  }
  return r;
}

/** Equipo operador: pedidos con motivo y coste, y anotación de la devolución hecha en Stripe. */
export function createDomainOrdersOperatorRouter(svc: DomainOrders, log: Log = () => undefined): Router {
  const r = express.Router();
  const run = runner(log);
  r.get("/domain-orders", requireScope("margins:read"), (_req, res) => run(res, async () => ({ mode: svc.mode(), orders: await svc.operatorList() })));
  r.post("/domain-orders/:id/refunded", requireScope("billing:write"), (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const b = z.object({ reference: z.string().trim().min(3).max(120) }).safeParse(req.body);
    if (!id.success || !b.success) return void res.status(400).json({ error: "invalid_request", message: "reference" });
    run(res, async () => ({ order: await svc.markRefunded(id.data, b.data.reference) }));
  });
  return r;
}
