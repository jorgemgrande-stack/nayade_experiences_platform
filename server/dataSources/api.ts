/**
 * Gestión de fuentes de datos y concesiones desde el CRM (`/cp/v1/data-sources/…`, D1).
 *
 * No duplica el motor: usa `DataGrantService` y `DataGrantStore` de D0 (validación, vigencia, rastro) y solo añade la capa
 * HTTP con permisos. Permisos comprobados en el servidor: consultar, `tenants:read`; conceder, limitar, ampliar o revocar,
 * una PERSONA con `entitlements:write` (administradores; nunca un token de servicio ni ventas, soporte o solo lectura).
 *
 * Aislamiento: el destinatario debe ser una empresa existente y distinta de la propietaria; solo se conceden fuentes
 * `granted` del catálogo de descriptores; los campos nombrados deben existir. Una concesión solo abre lo que nombra.
 * «Privado con aviso»: nombrar campos no públicos exige `acknowledgePrivate: true` (si no, 409 con la lista) y queda en el
 * historial de la empresa destinataria.
 */
import express, { type RequestHandler } from "express";
import { z } from "zod";
import { getAuth, requireScope } from "../controlPlane/auth";
import { DataGrantError, type DataGrantService } from "./service";
import type { DataGrantStore } from "./store";
import { isGrantActive, type DataGrant, type GrantLimits } from "./model";
import type { SourceDescriptor } from "./descriptors";
import type { Actor } from "../_core/tenantRegistry/service";

export interface DataSourcesApiDeps {
  service: DataGrantService;
  store: DataGrantStore;
  sources: () => readonly SourceDescriptor[];
  tenantExists: (tenantId: string) => Promise<boolean>;
  /** Historial de la empresa destinataria (el mismo registro de eventos del resto del plano de control). */
  audit?: (tenantId: string, actor: Actor, action: string, details: Record<string, unknown>) => Promise<unknown> | unknown;
  now?: () => number;
}

const requireGranter: RequestHandler = (req, res, next) => {
  const auth = getAuth(req);
  if (!auth || auth.actor.type !== "operator") return void res.status(403).json({ error: "operator_session_required", message: "Las concesiones de fuentes de datos solo las gestiona un administrador central con su sesión" });
  if (!auth.scopes.has("entitlements:write")) return void res.status(403).json({ error: "forbidden", scope: "entitlements:write", message: "No tienes permiso para conceder acceso a fuentes de datos" });
  next();
};

const id = z.coerce.number().int().positive();
const reason = z.string().trim().min(5).max(300);
const fields = z.array(z.string().max(41)).max(60);
const grantBody = z
  .object({
    granteeId: z.string().trim().min(1).max(63),
    sourceKey: z.string().trim().min(1).max(60),
    collection: z.string().trim().min(1).max(60),
    fields: fields.optional(),
    maxItems: z.number().int().min(1).max(500).optional(),
    startsAt: z.number().int().positive().optional(),
    endsAt: z.number().int().positive().nullable().optional(),
    reason,
    acknowledgePrivate: z.boolean().optional(),
  })
  .strict();
const limitBody = z.object({ fields: fields.optional(), maxItems: z.number().int().min(1).max(500).optional(), reason, acknowledgePrivate: z.boolean().optional() }).strict();
const extendBody = z.object({ endsAt: z.number().int().positive().nullable(), reason }).strict();
const revokeBody = z.object({ reason }).strict();

const STATUS: Record<string, number> = { invalid: 400, duplicate: 409, not_found: 404, self_grant: 409, unknown_source: 404, unknown_collection: 400, unknown_field: 400, internal_field: 403, source_not_authorized: 409, tenant_not_found: 404, private_fields: 409, not_grantable: 409 };
class ApiError extends Error {
  constructor(public readonly code: string, message: string, public readonly extra: Record<string, unknown> = {}) {
    super(message);
  }
}

const view = (g: DataGrant, now: number) => ({ ...g, effective: isGrantActive(g, now) });

export function createDataSourcesRouter(d: DataSourcesApiDeps): express.Router {
  const r = express.Router();
  const now = () => (d.now ?? Date.now)();
  const handle = (run: (req: express.Request) => Promise<unknown>): RequestHandler => async (req, res, next) => {
    try {
      res.json(await run(req));
    } catch (e) {
      if (e instanceof ApiError) return void res.status(STATUS[e.code] ?? 400).json({ error: e.code, message: e.message, ...e.extra });
      if (e instanceof DataGrantError) return void res.status(STATUS[e.code] ?? 400).json({ error: e.code, message: e.message });
      if (e instanceof z.ZodError) return void res.status(400).json({ error: "invalid", message: `Datos no válidos: ${e.issues.map((i) => i.path.join(".") || "cuerpo").join(", ")}` });
      next(e);
    }
  };
  const actor = (req: express.Request) => getAuth(req)!.actor;
  const who = (req: express.Request) => `${actor(req).type}:${actor(req).id}`;
  const source = (key: string) => {
    const s = d.sources().find((x) => x.key === key);
    if (!s) throw new ApiError("unknown_source", "La fuente de datos no existe.");
    if (s.access !== "granted") throw new ApiError("not_grantable", "Esa fuente es de datos propios de cada empresa: no admite concesiones.");
    if (s.status !== "authorized") throw new ApiError("source_not_authorized", "Esa fuente aún no está autorizada para conceder acceso (contrato definitivo pendiente).");
    return s;
  };
  /** Campos nombrados que existen en la colección (o en todas con «*») y cuáles de ellos no son públicos. */
  const checkFields = (s: SourceDescriptor, collection: string, named: string[] | undefined, acknowledged: boolean | undefined) => {
    const cols = collection === "*" ? s.collections : s.collections.filter((c) => c.key === collection);
    if (!cols.length) throw new ApiError("unknown_collection", "La colección no existe en esa fuente.");
    if (!named?.length) return [] as string[];
    const all = cols.flatMap((c) => c.fields);
    const unknown = named.filter((f) => !all.some((x) => x.key === f));
    if (unknown.length) throw new ApiError("unknown_field", `Campos que no existen en la fuente: ${unknown.join(", ")}.`, { fields: unknown });
    const internal = named.filter((f) => all.some((x) => x.key === f && x.internal));
    if (internal.length) throw new ApiError("internal_field", `Campos internos que no se pueden conceder: ${internal.join(", ")}.`, { fields: internal });
    const priv = named.filter((f) => all.some((x) => x.key === f && !x.public));
    if (priv.length && !acknowledged) throw new ApiError("private_fields", "Entre los campos hay datos privados (no públicos). Confirma que la empresa destinataria puede verlos.", { privateFields: priv });
    return priv;
  };
  const limitsOf = (b: { fields?: string[]; maxItems?: number }): GrantLimits => ({ ...(b.fields?.length ? { fields: b.fields } : {}), ...(b.maxItems !== undefined ? { maxItems: b.maxItems } : {}) });
  const record = async (g: DataGrant, req: express.Request, action: string, details: Record<string, unknown>) => {
    await d.audit?.(g.granteeId, actor(req), `data_source.${action}`, { grantId: g.id, sourceKey: g.sourceKey, collection: g.collection, ...details });
  };

  r.get("/data-sources", requireScope("tenants:read"), handle(async () => {
    const grants = await d.store.list({ status: "active" });
    return {
      sources: d.sources().map((s) => ({
        ...s,
        grantable: s.access === "granted" && s.status === "authorized",
        privateFields: s.collections.flatMap((c) => c.fields.filter((f) => !f.public && !f.internal).map((f) => `${c.key}.${f.key}`)),
        activeGrants: grants.filter((g) => g.sourceKey === s.key && isGrantActive(g, now())).length,
      })),
    };
  }));
  r.get("/data-sources/grants", requireScope("tenants:read"), handle(async (req) => {
    const q = z.object({ sourceKey: z.string().max(60).optional(), status: z.enum(["active", "revoked"]).optional(), granteeId: z.string().max(63).optional() }).parse(req.query);
    const rows = (await d.store.list({ ...(q.sourceKey ? { sourceKey: q.sourceKey } : {}), ...(q.status ? { status: q.status } : {}) })).filter((g) => !q.granteeId || g.granteeId === q.granteeId);
    return { grants: rows.map((g) => view(g, now())) };
  }));
  r.get("/data-sources/tenants/:tenantId/grants", requireScope("tenants:read"), handle(async (req) => {
    const t = z.string().max(63).parse(req.params.tenantId);
    return { grants: (await d.store.listForGrantee("tenant", t)).map((g) => view(g, now())) };
  }));
  r.get("/data-sources/grants/:id", requireScope("tenants:read"), handle(async (req) => {
    const g = await d.store.get(id.parse(req.params.id));
    if (!g) throw new ApiError("not_found", "La concesión no existe.");
    return { grant: view(g, now()), events: await d.store.events(g.id) };
  }));

  r.post("/data-sources/grants", requireGranter, handle(async (req) => {
    const b = grantBody.parse(req.body);
    const s = source(b.sourceKey);
    const priv = checkFields(s, b.collection, b.fields, b.acknowledgePrivate);
    if (!(await d.tenantExists(b.granteeId))) throw new ApiError("tenant_not_found", "La empresa destinataria no existe.");
    const grant = await d.service.grant({ actor: who(req), granteeId: b.granteeId, ownerTenantId: s.ownerTenantId, sourceKey: b.sourceKey, collection: b.collection, limits: limitsOf(b), startsAt: b.startsAt, endsAt: b.endsAt ?? null, reason: b.reason });
    await record(grant, req, "granted", { limits: grant.limits, endsAt: grant.endsAt, privateFieldsAcknowledged: priv, reason: b.reason });
    return { grant: view(grant, now()) };
  }));
  r.post("/data-sources/grants/:id/limit", requireGranter, handle(async (req) => {
    const gid = id.parse(req.params.id);
    const b = limitBody.parse(req.body);
    const current = await d.store.get(gid);
    if (!current) throw new ApiError("not_found", "La concesión no existe.");
    const priv = checkFields(source(current.sourceKey), current.collection, b.fields, b.acknowledgePrivate);
    const grant = await d.service.limit(gid, who(req), limitsOf(b), b.reason);
    await record(grant, req, "limited", { limits: grant.limits, privateFieldsAcknowledged: priv, reason: b.reason });
    return { grant: view(grant, now()) };
  }));
  r.post("/data-sources/grants/:id/extend", requireGranter, handle(async (req) => {
    const b = extendBody.parse(req.body);
    const grant = await d.service.extend(id.parse(req.params.id), who(req), b.endsAt, b.reason);
    await record(grant, req, "extended", { endsAt: grant.endsAt, reason: b.reason });
    return { grant: view(grant, now()) };
  }));
  r.post("/data-sources/grants/:id/revoke", requireGranter, handle(async (req) => {
    const b = revokeBody.parse(req.body);
    const grant = await d.service.revoke(id.parse(req.params.id), who(req), b.reason);
    await record(grant, req, "revoked", { reason: b.reason });
    return { grant: view(grant, now()) };
  }));
  return r;
}
