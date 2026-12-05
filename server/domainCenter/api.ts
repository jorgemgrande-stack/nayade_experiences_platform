/**
 * Centro de dominios por HTTP (equipo operador). Todo exige `margins:read`: incluye coste reseller y margen. Resolver
 * incidencias, cambiar el umbral y actualizar la foto del proveedor exigen además `billing:write`.
 */
import express, { type Request, type Response, type Router } from "express";
import { z } from "zod";
import { getAuth, requireScope } from "../controlPlane/auth";
import type { CenterFilters } from "../../shared/domainCenter";
import type { DomainCenter } from "./service";

const filters = z.object({
  search: z.string().max(100).optional(),
  kind: z.enum(["registration", "transfer", "mail", "connection"]).optional(),
  status: z.string().max(30).optional(),
  companyId: z.coerce.number().int().positive().optional(),
  expiringDays: z.coerce.number().int().min(0).max(365).optional(),
  withIncidents: z.enum(["1"]).optional(),
  thisMonth: z.enum(["1"]).optional(),
});

export function createDomainCenterRouter(center: DomainCenter, log: (event: string, data: Record<string, unknown>) => void = () => undefined): Router {
  const r = express.Router();
  const run = (res: Response, work: () => Promise<unknown>) => {
    res.setHeader("Cache-Control", "no-store");
    void work().then(
      (body) => void res.json(body),
      (e: unknown) => {
        log("domain_center_failed", { error: e instanceof Error ? e.name : "error" });
        res.status(500).json({ error: "internal_error", message: "Error interno" });
      },
    );
  };
  const read = requireScope("margins:read");
  const write = requireScope("billing:write");
  const actor = (req: Request) => getAuth(req)?.actor.id ?? "operador";
  const bad = (res: Response, message: string) => void res.status(400).json({ error: "invalid_request", message });

  r.get("/domain-center/summary", read, (_req, res) => run(res, async () => ({ summary: await center.summary(), balance: await center.balance() })));
  r.get("/domain-center/items", read, (req, res) => {
    const q = filters.safeParse(req.query);
    if (!q.success) return bad(res, "filtros");
    const f: CenterFilters = { ...q.data, withIncidents: q.data.withIncidents === "1", thisMonth: q.data.thisMonth === "1" };
    run(res, async () => ({ items: await center.items(f) }));
  });
  r.get("/domain-center/attention", read, (req, res) => run(res, async () => ({ incidents: await center.attention(req.query.resolved === "1") })));
  r.get("/domain-center/companies/:id", read, (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) return bad(res, "id");
    run(res, () => center.company(id.data));
  });
  r.get("/domain-center/balance", read, (_req, res) => run(res, async () => ({ balance: await center.balance() })));
  r.post("/domain-center/refresh", read, write, (_req, res) => run(res, async () => ({ refreshed: await center.refreshProvider(), balance: await center.balance() })));
  r.post("/domain-center/balance/threshold", read, write, (req, res) => {
    const b = z.object({ thresholdCents: z.number().int().min(0).max(10_000_000) }).strict().safeParse(req.body);
    if (!b.success) return bad(res, "thresholdCents");
    run(res, async () => ({ balance: await center.setThreshold(b.data.thresholdCents) }));
  });
  r.post("/domain-center/attention/resolve", read, write, (req, res) => {
    const b = z.object({ key: z.string().min(3).max(190), note: z.string().trim().max(500).nullable().optional() }).strict().safeParse(req.body);
    if (!b.success) return bad(res, "key");
    run(res, async () => {
      const ok = await center.resolve(b.data.key, actor(req), b.data.note ?? null);
      return { resolved: ok };
    });
  });
  return r;
}
