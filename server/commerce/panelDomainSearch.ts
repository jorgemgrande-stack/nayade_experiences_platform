/**
 * Búsqueda de dominios desde el panel de la empresa (canal del Core, bajo /commerce) y consultas del equipo operador.
 *
 * La empresa solo ve disponibilidad y tarifa del proveedor. El saldo de la cuenta reseller y la verificación de las
 * credenciales exigen `margins:read` (administración de Big Elephant): el token del Core no lo tiene.
 */
import express, { type Request, type Response, type Router } from "express";
import { z } from "zod";
import { getAuth, requireScope } from "../controlPlane/auth";
import { DinahostingError, type DinahostingClient } from "../controlPlane/dinahostingClient";
import { isValidTenantId } from "../_core/tenant";
import { parseSearchTerm, type DomainSearchItem, type DomainSearchResult, type SearchTld } from "../../shared/domainSearch";

const tenant = z.string().refine(isValidTenantId);

/** Búsquedas por empresa: la cuenta reseller es una para todas y el proveedor bloquea el exceso (código 2502). */
export const SEARCH_LIMIT = { perTenant: 15, windowMs: 10 * 60_000, total: 120 } as const;
const PRICE_TTL_MS = 10 * 60_000;

export interface DomainSearchDeps {
  client: DinahostingClient | null;
  tenantExists: (tenantId: string) => Promise<boolean>;
  now?: () => number;
  log?: (event: string, data: Record<string, unknown>) => void;
}

const errorData = (e: unknown) => (e instanceof DinahostingError ? { kind: e.kind, code: e.code } : { kind: e instanceof Error ? e.name : "error", code: null });

export function createDomainSearch(d: DomainSearchDeps) {
  const now = d.now ?? Date.now;
  const used = new Map<string, number[]>();
  const prices = new Map<string, { at: number; value: Promise<number> }>();

  const allow = (key: string, max: number) => {
    const recent = (used.get(key) ?? []).filter((t) => now() - t < SEARCH_LIMIT.windowMs);
    if (recent.length >= max) return false;
    used.set(key, [...recent, now()]);
    return true;
  };

  /** La tarifa depende de la extensión y no de la empresa: se guarda unos minutos. */
  const price = (tld: SearchTld, action: "create" | "renew") => {
    const key = `${tld}:${action}`;
    const hit = prices.get(key);
    if (hit && now() - hit.at < PRICE_TTL_MS) return hit.value;
    const value = d.client!.price(tld, action);
    prices.set(key, { at: now(), value });
    value.catch(() => prices.delete(key));
    return value;
  };

  async function item({ domain, tld }: { domain: string; tld: SearchTld }): Promise<DomainSearchItem> {
    try {
      if (!(await d.client!.isAvailable(domain))) return { domain, tld, status: "unavailable", price: null };
    } catch (e) {
      d.log?.("domain_search_failed", { step: "availability", tld, ...errorData(e) });
      return { domain, tld, status: "error", price: null };
    }
    try {
      const [registrationCents, renewalCents] = await Promise.all([price(tld, "create"), price(tld, "renew")]);
      return { domain, tld, status: "available", price: { currency: "EUR", years: 1, registrationCents, renewalCents } };
    } catch (e) {
      d.log?.("domain_search_failed", { step: "price", tld, ...errorData(e) });
      return { domain, tld, status: "available", price: null };
    }
  }

  async function search(tenantId: string, term: string): Promise<{ status: number; body: { search: DomainSearchResult } | { error: string; message: string } }> {
    const fail = (status: number, error: string, message: string) => ({ status, body: { error, message } });
    if (!d.client) return fail(503, "not_configured", "La búsqueda de dominios todavía no está disponible.");
    if (!(await d.tenantExists(tenantId))) return fail(404, "not_found", "Empresa no encontrada");
    const wanted = parseSearchTerm(term);
    if ("error" in wanted) return fail(400, "invalid_domain", wanted.error);
    if (!allow(`t:${tenantId}`, SEARCH_LIMIT.perTenant) || !allow("total", SEARCH_LIMIT.total)) return fail(429, "too_many", "Has hecho muchas búsquedas seguidas. Espera unos minutos.");
    const items = await Promise.all(wanted.map(item));
    if (items.every((i) => i.status === "error")) return fail(503, "provider_unavailable", "El registrador de dominios no responde. Inténtalo de nuevo en unos minutos.");
    return { status: 200, body: { search: { items, vat: "unverified" } } };
  }

  return { enabled: () => d.client !== null, search };
}

export type DomainSearch = ReturnType<typeof createDomainSearch>;

/** Canal del Core: mismo permiso que el resto de dominios propios; la empresa es la de la ruta que fija el Core. */
export function createPanelDomainSearchRouter(svc: DomainSearch): Router {
  const r = express.Router();
  const guard = (req: Request, res: Response): string | null => {
    res.setHeader("Cache-Control", "no-store");
    const scopes = getAuth(req)?.scopes;
    if (!scopes || !(scopes.has("commerce:support") || scopes.has("commerce:purchase"))) {
      res.status(403).json({ error: "forbidden", scope: "commerce:support" });
      return null;
    }
    const t = tenant.safeParse(req.params.tenantId);
    if (!t.success) {
      res.status(400).json({ error: "invalid_request", message: "tenantId" });
      return null;
    }
    return t.data;
  };
  r.get("/tenants/:tenantId/domain-search", (req, res) => {
    if (guard(req, res)) res.json({ enabled: svc.enabled() });
  });
  r.post("/tenants/:tenantId/domain-search", (req, res) => {
    const t = guard(req, res);
    if (!t) return;
    const b = z.object({ term: z.string().min(1).max(260) }).safeParse(req.body);
    if (!b.success) return void res.status(400).json({ error: "invalid_request", message: "term" });
    void svc.search(t, b.data.term).then(
      (out) => void res.status(out.status).json(out.body),
      () => void res.status(500).json({ error: "internal_error", message: "Error interno" }),
    );
  });
  return r;
}

/** Consultas del equipo operador: saldo y comprobación ordenada de las credenciales. Ninguna modifica nada. */
export function createRegistrarOperatorRouter(client: DinahostingClient | null): Router {
  const r = express.Router();
  const run = (res: Response, work: (c: DinahostingClient) => Promise<unknown>) => {
    res.setHeader("Cache-Control", "no-store");
    if (!client) return void res.status(503).json({ error: "not_configured", message: "Faltan las credenciales de Dinahosting en el plano de control" });
    void work(client).then(
      (body) => void res.json(body),
      (e: unknown) => void res.status(502).json({ error: "provider_error", ...errorData(e) }),
    );
  };
  r.get("/domain-registrar/balance", requireScope("margins:read"), (_req, res) => run(res, async (c) => ({ balance: await c.balance() })));
  r.get("/domain-registrar/check", requireScope("margins:read"), (req, res) => {
    const wanted = parseSearchTerm(String(req.query.domain ?? ""));
    if ("error" in wanted || wanted.length !== 1) return void res.status(400).json({ error: "invalid_domain", message: "Indica un dominio completo, por ejemplo ejemplo-prueba.es" });
    run(res, (c) => checkRegistrar(c, wanted[0]!));
  });
  return r;
}

/**
 * Orden fijado por Dirección: primero System_TestSimulation; solo si responde bien, disponibilidad, tarifas y saldo.
 */
export async function checkRegistrar(c: DinahostingClient, wanted: { domain: string; tld: SearchTld }) {
  const simulation = await c.testSimulation();
  if (!simulation.ok) return { simulation, stopped: "La simulación no responde como indica la documentación: no se consulta nada más." };
  const available = await c.isAvailable(wanted.domain);
  const registrationCents = await c.price(wanted.tld, "create");
  const renewalCents = await c.price(wanted.tld, "renew");
  return { simulation, domain: wanted.domain, available, providerPrice: { currency: "EUR", registrationCents, renewalCents, vat: "unverified" }, balance: await c.balance() };
}
