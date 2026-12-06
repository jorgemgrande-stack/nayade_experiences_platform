/**
 * Correo y traslados por HTTP (canal del Core, bajo /commerce). Mismo permiso que la compra de dominios:
 * `commerce:domain-register`. Los errores nunca llevan el código de autorización ni contraseñas.
 */
import express, { type Request, type Response, type Router } from "express";
import { z } from "zod";
import { getAuth, requireScope } from "../controlPlane/auth";
import { registrantSchema } from "../../shared/domainOrders";
import { MAIL_VIEWS } from "../../shared/mailAdmin";
import { isValidTenantId } from "../_core/tenant";
import { DomainOrderError } from "./domainOrders";
import { REGISTER_SCOPE } from "./domainOrdersApi";
import type { DomainServices } from "./domainServices";
import type { MailRenewals } from "./mailRenewals";

const tenant = z.string().refine(isValidTenantId);
const base = { orderKey: z.string().regex(/^[A-Za-z0-9-]{8,64}$/), domain: z.string().trim().min(3).max(253), expectedTotalCents: z.number().int().positive(), acceptTerms: z.literal(true), termsVersion: z.string().min(1).max(64), locale: z.enum(["es", "de"]), requestedBy: z.string().trim().min(1).max(80), returnUrl: z.string().url().max(500).nullable() };
const mailOrder = z.object(base).strict();
const transferOrder = z.object({ ...base, registrant: registrantSchema }).strict();
const mx = z.array(z.object({ host: z.string().max(64), value: z.string().max(253), priority: z.number().int() }).strict()).max(10);

type Log = (event: string, data: Record<string, unknown>) => void;

export function createDomainServicesRouter(svc: DomainServices, log: Log = () => undefined, renewals: MailRenewals | null = null): Router {
  const r = express.Router();
  const run = (res: Response, work: () => Promise<unknown>) => {
    void work().then(
      (body) => void res.json(body),
      (e: unknown) => {
        if (e instanceof DomainOrderError) return void res.status(e.status).json({ error: e.code, message: e.message, ...(e.fields ? { fields: e.fields } : {}) });
        log("domain_service_failed", { error: e instanceof Error ? e.name : "error" });
        res.status(500).json({ error: "internal_error", message: "Error interno" });
      },
    );
  };
  const handle = (method: "get" | "post", path: string, work: (req: Request, tenantId: string, id: number) => Promise<unknown>) =>
    r[method](`/tenants/:tenantId${path}`, (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      if (!getAuth(req)?.scopes.has(REGISTER_SCOPE)) return void res.status(403).json({ error: "forbidden", scope: REGISTER_SCOPE });
      const t = tenant.safeParse(req.params.tenantId);
      const id = path.includes(":id") ? z.coerce.number().int().positive().safeParse((req.params as Record<string, string>).id) : null;
      if (!t.success || (id && !id.success)) return void res.status(400).json({ error: "invalid_request" });
      run(res, () => work(req, t.data, id ? id.data! : 0));
    });
  /** Valida el cuerpo sin devolver nunca su contenido. */
  const body = <T>(schema: z.ZodType<T>, req: Request, message: string): T => {
    const b = schema.safeParse(req.body);
    if (!b.success) throw new DomainOrderError(400, "invalid_request", message, Array.from(new Set(b.error.issues.map((i) => String(i.path[1] ?? i.path[0])))));
    return b.data;
  };

  handle("get", "/domain-services", async (_req, t) => svc.state(t));
  const quoteBody = (max: number, req: Request) => body(z.object({ domain: z.string().min(3).max(max), locale: z.enum(["es", "de"]).default("es") }).strict(), req, "domain");
  handle("post", "/domain-mail/quote", async (req, t) => {
    const b = quoteBody(253, req);
    return { quote: await svc.mailQuote(t, b.domain, b.locale) };
  });
  handle("post", "/domain-mail/orders", async (req, t) => ({ order: await svc.createMail(t, body(mailOrder, req, "Revisa el pedido.")) }));
  handle("post", "/domain-transfer/quote", async (req, t) => {
    const b = quoteBody(260, req);
    return { quote: await svc.transferQuote(t, b.domain, b.locale) };
  });
  handle("post", "/domain-transfer/orders", async (req, t) => ({ order: await svc.createTransfer(t, body(transferOrder, req, "Revisa los datos del titular.")) }));
  handle("post", "/domain-services/:id/refresh", async (_req, t, id) => ({ order: await svc.refresh(t, id) }));
  handle("post", "/domain-services/:id/cancel", async (_req, t, id) => ({ order: await svc.cancel(t, id) }));
  handle("post", "/domain-services/:id/simulate-payment", async (_req, t, id) => ({ order: await svc.simulatePayment(t, id) }));
  handle("post", "/domain-services/:id/authcode", async (req, t, id) => ({ order: await svc.sendAuthcode(t, id, body(z.object({ code: z.string().min(4).max(64) }).strict(), req, "code").code) }));
  handle("post", "/domain-services/:id/dns", async (req, t, id) => ({ order: await svc.applyDns(t, id, body(z.object({ confirm: z.literal(true), records: mx }).strict(), req, "Confirma el cambio de DNS.").records) }));
  // Renovación del correo: no depende de que las ventas estén abiertas
  const renew = () => {
    if (!renewals) throw new DomainOrderError(503, "not_enabled", "La renovación todavía no está disponible.");
    return renewals;
  };
  handle("post", "/domain-services/:id/renewal/pay", async (req, t, id) => ({ renewal: await renew().pay(t, id, body(z.object({ expectedTotalCents: z.number().int().positive(), requestedBy: z.string().trim().min(1).max(80), returnUrl: z.string().url().max(500).nullable() }).strict(), req, "renewal")) }));
  handle("post", "/domain-services/:id/renewal/refresh", async (_req, t, id) => ({ renewal: await renew().refresh(t, id) }));
  handle("post", "/domain-services/:id/renewal/simulate-payment", async (_req, t, id) => ({ renewal: await renew().simulatePayment(t, id) }));
  handle("get", "/domain-services/:id/mailboxes", async (_req, t, id) => svc.mailboxes(t, id));
  // Gestión del correo: lecturas y operaciones del catálogo. El comando y el hosting los pone el servidor
  handle("post", "/domain-services/:id/mail/view", async (req, t, id) => {
    const b = body(z.object({ view: z.enum(MAIL_VIEWS), account: z.string().max(40).optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/).optional() }).strict(), req, "view");
    return svc.mailView(t, id, b.view, { account: b.account, date: b.date });
  });
  handle("post", "/domain-services/:id/mail/action", async (req, t, id) => {
    const b = body(z.object({ op: z.string().min(1).max(40), params: z.record(z.string(), z.unknown()), confirm: z.string().max(320).optional(), requestedBy: z.string().trim().min(1).max(80) }).strict(), req, "Revisa los datos de la operación.");
    return svc.mailAction(t, id, { op: b.op, params: b.params, confirm: b.confirm, actor: b.requestedBy });
  });
  handle("post", "/domain-services/:id/mailboxes", async (req, t, id) => {
    const b = body(z.object({ account: z.string().min(1).max(40), password: z.string().min(8).max(35) }).strict(), req, "Revisa el buzón.");
    return svc.createMailbox(t, id, b.account, b.password);
  });
  return r;
}

/** Equipo operador: pedidos de correo y traslado, y renovaciones del correo. */
export function createDomainServicesOperatorRouter(svc: DomainServices, renewals: MailRenewals | null = null): Router {
  const r = express.Router();
  const answer = (res: Response, work: () => Promise<unknown>) =>
    void work().then(
      (body) => void res.json(body),
      (e: unknown) => void (e instanceof DomainOrderError ? res.status(e.status).json({ error: e.code, message: e.message }) : res.status(500).json({ error: "internal_error" })),
    );
  const renew = () => {
    if (!renewals) throw new DomainOrderError(503, "not_enabled", "Las renovaciones del correo no están disponibles.");
    return renewals;
  };
  const actorOf = (req: Request) => getAuth(req)?.actor.id ?? "operador";
  const post = (path: string, work: (req: Request, id: number) => Promise<unknown>) =>
    r.post(path, requireScope("billing:write"), (req, res) =>
      answer(res, async () => {
        const id = z.coerce.number().int().positive().safeParse(req.params.id);
        if (!id.success) throw new DomainOrderError(400, "invalid_request", "id");
        return { result: await work(req, id.data) };
      }),
    );
  r.get("/domain-services", requireScope("margins:read"), (_req, res) => answer(res, async () => ({ orders: await svc.operatorList() })));
  r.get("/mail-renewals", requireScope("margins:read"), (_req, res) => answer(res, async () => ({ renewals: await renew().operatorList() })));
  post("/mail-renewals/:id/reopen", (req, id) => renew().reopen(id, actorOf(req)));
  post("/mail-renewals/:id/not-renewed", (req, id) => renew().confirmNotRenewed(id, actorOf(req)));
  post("/mail-renewals/:id/renewed", async (req, id) => {
    const b = z.object({ expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict().safeParse(req.body);
    const t = b.success ? Date.parse(`${b.data.expiresOn}T12:00:00.000Z`) : NaN;
    if (!Number.isFinite(t)) throw new DomainOrderError(400, "invalid_date", "Indica la fecha de caducidad (AAAA-MM-DD)");
    return renew().confirmRenewed(id, t, actorOf(req));
  });
  return r;
}
