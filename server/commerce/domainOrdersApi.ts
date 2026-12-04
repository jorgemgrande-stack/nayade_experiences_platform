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
import type { DomainRenewals } from "./domainRenewals";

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

export function createDomainOrdersRouter(svc: DomainOrders, log: Log = () => undefined, renewals: DomainRenewals | null = null): Router {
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
  // Renovación del vencimiento vigente de un pedido
  const withRenewals = (req: Request, res: Response, work: (renew: DomainRenewals, tenantId: string, orderId: number) => Promise<unknown>) => {
    const t = guard(req, res);
    if (!t) return;
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) return bad(res, "id");
    run(res, async () => {
      // Sin mirar si las altas están abiertas: renovar lo ya registrado no depende de eso
      if (!renewals) throw new DomainOrderError(503, "not_enabled", "La renovación todavía no está disponible.");
      return { renewal: await work(renewals, t, id.data) };
    });
  };
  r.post("/tenants/:tenantId/domain-orders/:id/renewal/pay", (req, res) =>
    withRenewals(req, res, async (renew, t, id) => {
      const b = z.object({ expectedTotalCents: z.number().int().positive(), requestedBy: z.string().trim().min(1).max(80), returnUrl: z.string().url().max(500).nullable() }).strict().safeParse(req.body);
      if (!b.success) throw new DomainOrderError(400, "invalid_request", "renewal");
      return renew.pay(t, id, b.data);
    }),
  );
  r.post("/tenants/:tenantId/domain-orders/:id/renewal/refresh", (req, res) => withRenewals(req, res, (renew, t, id) => renew.refresh(t, id)));
  // Solo vale para dominios simulados (lo comprueba el servicio): en uno real responde «no encontrado»
  r.post("/tenants/:tenantId/domain-orders/:id/renewal/simulate-payment", (req, res) => withRenewals(req, res, (renew, t, id) => renew.simulatePayment(t, id)));
  return r;
}

/** Equipo operador: pedidos con motivo y coste, y anotación de la devolución hecha en Stripe. */
export function createDomainOrdersOperatorRouter(svc: DomainOrders, log: Log = () => undefined, renewals: DomainRenewals | null = null): Router {
  const r = express.Router();
  const run = runner(log);
  r.get("/domain-orders", requireScope("margins:read"), (_req, res) => run(res, async () => ({ mode: svc.mode(), orders: await svc.operatorList() })));

  // Renovaciones: el operador renueva a mano en el registrador y anota aquí las fechas
  const ready = () => {
    if (!renewals) throw new DomainOrderError(503, "not_enabled", "Las renovaciones no están disponibles (falta la migración 0055).");
    return renewals;
  };
  /** Mediodía UTC del día indicado (el mismo día en Madrid); error si la fecha no existe. */
  const expiryFrom = (req: Request) => {
    const b = z.object({ expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict().safeParse(req.body);
    const t = b.success ? Date.parse(`${b.data.expiresOn}T12:00:00.000Z`) : NaN;
    if (!b.success || !Number.isFinite(t) || !new Date(t).toISOString().startsWith(b.data.expiresOn)) throw new DomainOrderError(400, "invalid_date", "Indica la fecha de caducidad (AAAA-MM-DD)");
    return t;
  };
  const actorOf = (req: Request) => getAuth(req)?.actor.id ?? "operador";
  const post = (path: string, work: (req: Request, id: number) => Promise<unknown>) =>
    r.post(path, requireScope("billing:write"), (req, res) => {
      const id = z.coerce.number().int().positive().safeParse(req.params.id);
      if (!id.success) return void res.status(400).json({ error: "invalid_request", message: "id" });
      run(res, async () => ({ result: await work(req, id.data) }));
    });
  r.get("/domain-renewals", requireScope("margins:read"), (_req, res) =>
    run(res, async () => ({
      mode: svc.mode(),
      renewals: await ready().operatorList(),
      domains: (await svc.operatorList())
        .filter((o) => o.status === "registered")
        .map((o) => ({ id: o.id, tenantId: o.tenantId, domain: o.domain, simulated: o.simulated, expiresAt: o.expiresAt, expiryConfirmedAt: o.expiryConfirmedAt, autorenewOffAt: o.autorenewOffAt, autorenewOffBy: o.autorenewOffBy })),
    })),
  );
  post("/domain-renewals/:id/reopen", async (req, id) => ready().reopen(id, actorOf(req)));
  post("/domain-renewals/:id/renewed", async (req, id) => ready().markRenewed(id, expiryFrom(req), actorOf(req)));
  post("/domain-orders/:id/expiry", async (req, id) => ({ expiresAt: (await ready().confirmExpiry(id, expiryFrom(req)))?.expiresAt ?? null }));
  post("/domain-orders/:id/autorenew-off", async (req, id) => ({ autorenewOffAt: (await ready().confirmAutorenewOff(id, actorOf(req)))?.autorenewOffAt ?? null }));
  r.post("/domain-orders/:id/refunded", requireScope("billing:write"), (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const b = z.object({ reference: z.string().trim().min(3).max(120) }).safeParse(req.body);
    if (!id.success || !b.success) return void res.status(400).json({ error: "invalid_request", message: "reference" });
    run(res, async () => ({ order: await svc.markRefunded(id.data, b.data.reference) }));
  });
  return r;
}
