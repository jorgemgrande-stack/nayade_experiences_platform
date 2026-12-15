/**
 * API central de la telefonía (`/cp/v1/telephony/…`). Solo el plano de control.
 *
 * Permisos, comprobados en el servidor:
 *  - proveedor: consultar `ops:read`; cambiar, una PERSONA con `ops:write` (administración);
 *  - empresas: `tenants:read` (solo recuentos y estados);
 *  - economía (comisiones): consultar `margins:read`; anotar, una PERSONA con `margins:read` y `billing:write`.
 * Nunca llama al proveedor, nunca devuelve secretos, teléfonos ni contenido.
 */
import crypto from "node:crypto";
import express, { type RequestHandler } from "express";
import { z } from "zod";
import { getAuth, requireScope, type Scope } from "./auth";
import type { Actor } from "../_core/tenantRegistry/service";
import type { TenantRegistryReader } from "../_core/tenantRegistry/store";
import {
  ATTRIBUTION_STATES, CURRENCIES, ENTRY_KINDS, isDate, isPeriod, parseSettlementCsv, summarize, validateEntry,
  type Attribution, type NewEntry,
} from "../../shared/zadarmaEconomics";
import { TelephonyError, type AuditInput, type StoredConfig, type TelephonyStore } from "./telephonyStore";
import { configInput, normalizeConfig, providerView, readDoc } from "./telephonyProvider";
import type { Keyring } from "../_core/tenantRegistry/crypto";
import { loadPartner, partnerInput, partnerView, savePartner } from "./telephonyPartner";
import { companyRow, mapLimited, type TelephonyTenantProbe, type TenantTelephony } from "./telephonyCompanies";

export interface TelephonyApiDeps {
  store: TelephonyStore;
  reader: Pick<TenantRegistryReader, "getTenant" | "listTenants">;
  probe: TelephonyTenantProbe;
  /** Variables del entorno (por defecto, las del proceso). */
  env?: NodeJS.ProcessEnv;
  /** Capacidades vigentes de una empresa; sin él, «licencias» queda sin dato. */
  capabilities?: (tenantId: string) => Promise<string[]>;
  /** Llavero del registro: sin él, la configuración privada del programa de socios no se puede leer ni escribir. */
  ring?: () => Keyring;
  /** Traza en la ficha de la empresa (tenant_events). */
  tenantAudit?: (tenantId: string, actor: Actor, action: string, details: Record<string, unknown>) => Promise<void>;
}

const STATUS = { invalid_input: 400, not_found: 404, conflict: 409 } as const;
const CLOSED_STATUSES = new Set(["provisioning", "archived", "deleting", "deleted"]);

/** Los cambios los hace una persona con su sesión y todos los permisos indicados. */
const operatorWith = (...scopes: Scope[]): RequestHandler => (req, res, next) => {
  const auth = getAuth(req);
  if (!auth || auth.actor.type !== "operator") return void res.status(403).json({ error: "operator_session_required", message: "Este cambio solo lo puede hacer un administrador central con su sesión" });
  const missing = scopes.find((s) => !auth.scopes.has(s));
  if (missing) return void res.status(403).json({ error: "forbidden", scope: missing, message: "No tienes permiso para hacer este cambio" });
  next();
};

const date = z.string().refine(isDate, "fecha AAAA-MM-DD");
const period = z.string().refine(isPeriod, "periodo AAAA-MM");
const note = z.string().trim().max(300).nullable().optional();
const tenantId = z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/);
const rateInput = z.object({ rateBps: z.number().int().min(0).max(10_000), validFrom: date, validTo: date.nullable().optional(), note }).strict();
const attributionInput = z.object({ state: z.enum(ATTRIBUTION_STATES), attributedFrom: date.nullable().optional(), note }).strict();
const entryInput = z
  .object({ kind: z.enum(ENTRY_KINDS), tenantId: tenantId.nullable().optional(), period: period.optional(), date, amountMinor: z.number().int().positive(), currency: z.enum(CURRENCIES), reference: z.string().trim().min(3).max(120), note })
  .strict();
const reasonInput = z.object({ reason: z.string().trim().min(5).max(300) }).strict();
const importInput = z.object({ csv: z.string().min(1).max(200_000), dryRun: z.boolean().default(false) }).strict();
const rowId = z.coerce.number().int().positive();

export function createTelephonyRouter(d: TelephonyApiDeps): express.Router {
  const r = express.Router();
  const env = () => d.env ?? process.env;
  const handle = (run: (req: express.Request) => Promise<unknown>): RequestHandler => async (req, res, next) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      res.json(await run(req));
    } catch (e) {
      if (e instanceof TelephonyError) return void res.status(STATUS[e.code]).json({ error: e.code, message: e.message, details: e.details });
      if (e instanceof z.ZodError) return void res.status(400).json({ error: "invalid_input", message: `Datos no válidos: ${e.issues.map((i) => i.path.join(".") || "cuerpo").join(", ")}` });
      next(e);
    }
  };
  const actorOf = (req: express.Request) => `${getAuth(req)!.actor.type}:${getAuth(req)!.actor.id}`;
  const audit = (req: express.Request, action: string, details: Record<string, unknown>, tenant?: string | null): AuditInput => ({ actor: actorOf(req), action, details, tenantId: tenant ?? null });
  const existing = async (id: string) => {
    const t = await d.reader.getTenant(id);
    if (!t) throw new TelephonyError("not_found", `No existe la empresa «${id}».`);
    return t;
  };
  const companies = async () => (await d.reader.listTenants()).filter((t) => t.status !== "deleted" && t.status !== "deleting");

  // ── Proveedor ──────────────────────────────────────────────────────────────
  const view = async () => {
    const stored: StoredConfig | null | "unavailable" = await d.store.getConfig().catch(() => "unavailable" as const);
    const [history, tenants] = await Promise.all([d.store.listAudit("telephony.config", 20).catch(() => []), companies()]);
    return { ...providerView(env(), stored), companies: tenants.map((t) => ({ id: t.id, name: t.displayName })), history };
  };
  r.get("/telephony/provider", requireScope("ops:read"), handle(view));
  r.put("/telephony/provider/config", operatorWith("ops:write"), handle(async (req) => {
    const input = configInput.parse(req.body);
    const doc = normalizeConfig(input);
    for (const t of doc.pilotTenants) await existing(t);
    const before = await d.store.getConfig();
    const prev = before ? readDoc(before) : null;
    const changed = Object.keys(doc).filter((k) => !prev || JSON.stringify(prev[k as keyof typeof doc]) !== JSON.stringify(doc[k as keyof typeof doc]));
    await d.store.saveConfig({ ...doc }, input.expectedUpdatedAt, audit(req, "telephony.config.update", { changed, before: prev, after: doc }));
    return view();
  }));

  // ── Programa de socios (configuración privada cifrada, registro 0023) ─────────
  const keyring = (): Keyring => {
    if (!d.ring) throw new TelephonyError("conflict", "El cifrado del registro no está disponible: no se puede guardar ni leer la configuración privada del programa de socios.");
    try { return d.ring(); } catch { throw new TelephonyError("conflict", "El cifrado del registro no está disponible: no se puede guardar ni leer la configuración privada del programa de socios."); }
  };
  const today = () => new Date().toISOString().slice(0, 10);
  const partner = async () => {
    const [loaded, entries, rates, attributions, history] = await Promise.all([loadPartner(d.store, keyring()), d.store.listEntries(), d.store.listRates(), d.store.listAttributions(), d.store.listAudit("telephony.partner", 20)]);
    return partnerView({ loaded, entries, rates, attributions, history, today: today() });
  };
  r.get("/telephony/partner-program", requireScope("margins:read"), handle(partner));
  r.put("/telephony/partner-program", operatorWith("margins:read", "billing:write"), handle(async (req) => {
    const input = partnerInput.parse(req.body);
    await savePartner(d.store, keyring(), input, actorOf(req));
    return partner();
  }));

  // ── Empresas ───────────────────────────────────────────────────────────────
  type TenantRow = Awaited<ReturnType<typeof companies>>[number];
  const rowOf = async (t: TenantRow) => {
    let probe: TenantTelephony | null | "unavailable";
    try {
      probe = CLOSED_STATUSES.has(t.status) ? null : await d.probe(t.id);
    } catch {
      probe = "unavailable";
    }
    const caps = d.capabilities ? await d.capabilities(t.id).catch(() => null) : null;
    return { row: companyRow(t, probe, caps), probe: probe === "unavailable" ? null : probe };
  };
  const attributionOf = (all: Attribution[], id: string) => all.find((a) => a.tenantId === id) ?? { tenantId: id, state: "unconfirmed" as const, attributedFrom: null, note: null, updatedBy: null, updatedAt: null };

  r.get("/telephony/companies", requireScope("tenants:read"), handle(async () => {
    const [tenants, attributions, stored] = await Promise.all([companies(), d.store.listAttributions(), d.store.getConfig().catch(() => null)]);
    const pilots = new Set(readDoc(stored).pilotTenants);
    const rows = await mapLimited(tenants, 5, async (t) => ({ ...(await rowOf(t)).row, attribution: attributionOf(attributions, t.id).state, pilot: pilots.has(t.id) }));
    return { companies: rows };
  }));
  r.get("/telephony/companies/:tenantId", requireScope("tenants:read"), handle(async (req) => {
    const id = tenantId.parse(req.params.tenantId);
    const t = await existing(id);
    const [{ row, probe }, attributions] = await Promise.all([rowOf(t), d.store.listAttributions()]);
    return {
      company: { ...row, attribution: attributionOf(attributions, id).state },
      detail: probe?.installed ? { confirmation: probe.confirmation, numbers: probe.numbers, assignments: probe.assignments, orders: probe.orders, documents: probe.documents } : null,
    };
  }));

  // ── Economía ───────────────────────────────────────────────────────────────
  const money = operatorWith("margins:read", "billing:write");

  r.get("/telephony/economics", requireScope("margins:read"), handle(async (req) => {
    const range = z.object({ from: period.optional(), to: period.optional() }).parse({ from: req.query.from || undefined, to: req.query.to || undefined });
    const [entries, rates, attributions, tenants, history] = await Promise.all([d.store.listEntries(), d.store.listRates(), d.store.listAttributions(), companies(), d.store.listAudit("telephony.economics", 30)]);
    const names = new Map(tenants.map((t) => [t.id, t.displayName]));
    const inRange = entries.filter((e) => (!range.from || e.period >= range.from) && (!range.to || e.period <= range.to));
    return {
      ...summarize(entries, rates, attributions, range),
      rates,
      entries: inRange.slice(0, 500),
      entriesTotal: inRange.length,
      attributions: tenants.map((t) => ({ ...attributionOf(attributions, t.id), name: names.get(t.id)! })),
      history,
    };
  }));

  r.post("/telephony/rates", money, handle(async (req) => {
    const b = rateInput.parse(req.body);
    const rate = { rateBps: b.rateBps, validFrom: b.validFrom, validTo: b.validTo ?? null, note: b.note || null };
    if (rate.validTo && rate.validTo < rate.validFrom) throw new TelephonyError("invalid_input", "El fin de vigencia no puede ser anterior a su inicio.");
    return { rate: await d.store.addRate(rate, audit(req, "telephony.economics.rate_add", rate)) };
  }));
  r.post("/telephony/rates/:id/close", money, handle(async (req) => {
    const id = rowId.parse(req.params.id);
    const { validTo } = z.object({ validTo: date }).strict().parse(req.body);
    await d.store.closeRate(id, validTo, audit(req, "telephony.economics.rate_close", { id, validTo }));
    return { ok: true };
  }));
  r.post("/telephony/rates/:id/void", money, handle(async (req) => {
    const id = rowId.parse(req.params.id);
    const { reason } = reasonInput.parse(req.body);
    await d.store.voidRate(id, audit(req, "telephony.economics.rate_void", { id, reason }));
    return { ok: true };
  }));

  r.put("/telephony/attribution/:tenantId", money, handle(async (req) => {
    const id = tenantId.parse(req.params.tenantId);
    const b = attributionInput.parse(req.body);
    await existing(id);
    const next = { tenantId: id, state: b.state, attributedFrom: b.state === "confirmed" ? (b.attributedFrom ?? null) : null, note: b.note || null };
    if (b.state === "confirmed" && (!next.attributedFrom || (next.note?.length ?? 0) < 5))
      throw new TelephonyError("invalid_input", "Para confirmar la atribución indica desde qué fecha y en qué se basa (nota).");
    await d.store.setAttribution(next, audit(req, "telephony.economics.attribution", next, id));
    await d.tenantAudit?.(id, getAuth(req)!.actor, "telephony.attribution", { state: next.state, attributedFrom: next.attributedFrom });
    return { ok: true };
  }));

  r.post("/telephony/entries", money, handle(async (req) => {
    const b = entryInput.parse(req.body);
    const entry: NewEntry = { kind: b.kind, tenantId: b.tenantId || null, period: b.kind === "topup" ? b.date.slice(0, 7) : (b.period ?? ""), date: b.date, amountMinor: b.amountMinor, currency: b.currency, reference: b.reference, note: b.note || null };
    const problems = validateEntry(entry);
    if (problems.length) throw new TelephonyError("invalid_input", problems.join(" "));
    if (entry.tenantId) await existing(entry.tenantId);
    const out = await d.store.addEntries([entry], "manual", audit(req, "telephony.economics.entry_add", { ...entry }, entry.tenantId));
    if (out.conflicts.length) throw new TelephonyError("conflict", "Ese movimiento ya está anotado con otro importe o fecha. Revísalo y anula el anterior si era erróneo.");
    if (out.duplicates) throw new TelephonyError("conflict", "Ese movimiento ya estaba anotado.");
    return { ok: true };
  }));
  r.post("/telephony/entries/:id/void", money, handle(async (req) => {
    const id = rowId.parse(req.params.id);
    const { reason } = reasonInput.parse(req.body);
    await d.store.voidEntry(id, reason, audit(req, "telephony.economics.entry_void", { id, reason }));
    return { ok: true };
  }));

  r.post("/telephony/settlements/import", money, handle(async (req) => {
    const b = importInput.parse(req.body);
    const parsed = parseSettlementCsv(b.csv);
    const errors = [...parsed.errors];
    const known = new Map<string, boolean>();
    for (const row of parsed.rows) {
      if (!row.tenantId) continue;
      if (!known.has(row.tenantId)) known.set(row.tenantId, !!(await d.reader.getTenant(row.tenantId)));
      if (!known.get(row.tenantId)) errors.push({ line: row.line, message: `No existe la empresa «${row.tenantId}».` });
    }
    const failed = (extra: typeof errors) => ({ applied: false, dryRun: b.dryRun, rows: parsed.rows.length, inserted: 0, duplicates: 0, errors: extra.sort((x, y) => x.line - y.line) });
    if (errors.length) return failed(errors);
    const entries = parsed.rows.map(({ line: _line, ...e }) => e);
    const sha256 = crypto.createHash("sha256").update(b.csv).digest("hex");
    const out = await d.store.addEntries(entries, "csv", audit(req, "telephony.economics.settlements_import", { rows: entries.length, sha256 }), b.dryRun);
    if (out.conflicts.length) return failed(out.conflicts.map((i) => ({ line: parsed.rows[i]!.line, message: "Ya está anotado con otro importe o fecha." })));
    return { applied: !b.dryRun, dryRun: b.dryRun, rows: entries.length, inserted: out.inserted, duplicates: out.duplicates, errors: [] };
  }));

  return r;
}
