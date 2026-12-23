/**
 * Registro central de solicitudes de Elephant Connect por empresa (registro 0026). SOLO el plano de control lo escribe y lo lee.
 *
 * Qué resuelve: «el cliente solicita Connect» ocurre en la base de cada empresa; aquí queda UNA ficha por solicitud con la empresa,
 * el servicio, la fecha, el responsable, el estado, las incidencias y las acciones pendientes, y el recorrido de España con lo que
 * ya se ha comprobado por API y lo que alguien ha confirmado a mano. No hay dos solicitudes ABIERTAS de la misma empresa y
 * servicio (clave única en la base). No guarda claves ni datos del proveedor; solo true/false/null de cada hecho.
 *
 * Avisos al cliente: ver server/notifications/connectNotices.ts (apagados por defecto; quedan como «pendientes» en el historial).
 */
import express, { type RequestHandler } from "express";
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { z } from "zod";
import {
  CONNECT_OPEN_STATUSES, CONNECT_SERVICES, CONNECT_STATUSES, CONNECT_TENANT_RE, ITEM_KINDS, canTransition, centralJourney, cleanItemText, isManualStep, isOpenStatus,
  type ApiFacts, type CentralStep, type ConnectLocale, type ConnectService, type ConnectStatus, type ItemKind, type ManualConfirmations,
} from "../../shared/connectRequests";
import { API_FACT_KEYS } from "../../shared/connectRequests";
import type { ConnectNoticeKind } from "../../shared/connectNotices";
import { PARTNER_AREA_URL, PARTNER_UNAVAILABLE, type ManualStepId } from "../../shared/zadarmaSocios";
import { getAuth, requireScope, type Scope } from "./auth";
import { sendConnectNotice, type ConnectNoticeDeps } from "../notifications/connectNotices";

export class ConnectRequestError extends Error {
  constructor(public readonly code: "invalid_input" | "not_found" | "conflict" | "forbidden", message: string) {
    super(message);
    this.name = "ConnectRequestError";
  }
}

export interface ConnectRequestRecord {
  id: number;
  tenantId: string;
  service: ConnectService;
  status: ConnectStatus;
  locale: ConnectLocale;
  requesterName: string | null;
  requesterEmail: string | null;
  assignee: string | null;
  apiFacts: ApiFacts;
  apiSyncedAt: number | null;
  manualSteps: ManualConfirmations;
  requestedAt: number;
  updatedAt: number;
  closedAt: number | null;
}
export interface ConnectItemRecord { id: number; requestId: number; kind: ItemKind; text: string; resolved: boolean; createdBy: string; createdAt: number; resolvedBy: string | null; resolvedAt: number | null }
export interface ConnectEventRecord { id: number; requestId: number; actor: string; action: string; detail: Record<string, unknown>; at: number }

export interface ListFilter { status?: ConnectStatus[]; tenantId?: string; service?: ConnectService; assignee?: string }

export interface ConnectRequestStore {
  /** Si ya hay una abierta de esa empresa y servicio, la devuelve con `created:false` (no crea otra). */
  create(i: { tenantId: string; service: ConnectService; locale: ConnectLocale; requesterName: string | null; requesterEmail: string | null }, now: number): Promise<{ request: ConnectRequestRecord; created: boolean }>;
  list(f: ListFilter): Promise<ConnectRequestRecord[]>;
  get(id: number): Promise<ConnectRequestRecord | null>;
  openFor(tenantId: string, service: ConnectService): Promise<ConnectRequestRecord | null>;
  /** Cambia el estado solo si sigue siendo `from` (control de concurrencia). */
  setStatus(id: number, from: ConnectStatus, to: ConnectStatus, now: number): Promise<boolean>;
  setAssignee(id: number, assignee: string | null, now: number): Promise<void>;
  setApiFacts(id: number, facts: ApiFacts, now: number): Promise<void>;
  setManualSteps(id: number, steps: ManualConfirmations, now: number): Promise<void>;
  items(requestId: number): Promise<ConnectItemRecord[]>;
  addItem(requestId: number, kind: ItemKind, text: string, actor: string, now: number): Promise<ConnectItemRecord>;
  resolveItem(requestId: number, itemId: number, actor: string, now: number): Promise<boolean>;
  events(requestId: number, limit: number): Promise<ConnectEventRecord[]>;
  addEvent(requestId: number, actor: string, action: string, detail: Record<string, unknown>, now: number): Promise<void>;
}

const OPEN = new Set<ConnectStatus>(CONNECT_OPEN_STATUSES);
/** Hechos que una empresa puede comunicar sobre sí misma (lo que ve en su propia numeración). */
export const SELF_FACT_KEYS = ["numberOrdered", "numberActive"] as const;
const parseJson = <T>(v: unknown, fallback: T): T => {
  if (typeof v !== "string" || !v) return fallback;
  try { return JSON.parse(v) as T; } catch { return fallback; }
};

// ─── Memoria (pruebas y recorrido local) ─────────────────────────────────────

export class MemoryConnectRequestStore implements ConnectRequestStore {
  private reqs: ConnectRequestRecord[] = [];
  private its: ConnectItemRecord[] = [];
  private evs: ConnectEventRecord[] = [];
  private seq = 0;
  async create(i: Parameters<ConnectRequestStore["create"]>[0], now: number) {
    const cur = await this.openFor(i.tenantId, i.service);
    if (cur) return { request: structuredClone(cur), created: false };
    const r: ConnectRequestRecord = { id: ++this.seq, ...i, status: "requested", assignee: null, apiFacts: {}, apiSyncedAt: null, manualSteps: {}, requestedAt: now, updatedAt: now, closedAt: null };
    this.reqs.push(r);
    return { request: structuredClone(r), created: true };
  }
  async list(f: ListFilter) {
    return this.reqs
      .filter((r) => (!f.status || f.status.includes(r.status)) && (!f.tenantId || r.tenantId === f.tenantId) && (!f.service || r.service === f.service) && (!f.assignee || r.assignee === f.assignee))
      .sort((a, b) => b.updatedAt - a.updatedAt || b.id - a.id)
      .map((r) => structuredClone(r));
  }
  async get(id: number) { const r = this.reqs.find((x) => x.id === id); return r ? structuredClone(r) : null; }
  async openFor(tenantId: string, service: ConnectService) { const r = this.reqs.find((x) => x.tenantId === tenantId && x.service === service && OPEN.has(x.status)); return r ? structuredClone(r) : null; }
  async setStatus(id: number, from: ConnectStatus, to: ConnectStatus, now: number) {
    const r = this.reqs.find((x) => x.id === id);
    if (!r || r.status !== from) return false;
    r.status = to;
    r.updatedAt = now;
    r.closedAt = OPEN.has(to) ? null : now;
    return true;
  }
  async setAssignee(id: number, assignee: string | null, now: number) { const r = this.reqs.find((x) => x.id === id); if (r) { r.assignee = assignee; r.updatedAt = now; } }
  async setApiFacts(id: number, facts: ApiFacts, now: number) { const r = this.reqs.find((x) => x.id === id); if (r) { r.apiFacts = structuredClone(facts); r.apiSyncedAt = now; r.updatedAt = now; } }
  async setManualSteps(id: number, steps: ManualConfirmations, now: number) { const r = this.reqs.find((x) => x.id === id); if (r) { r.manualSteps = structuredClone(steps); r.updatedAt = now; } }
  async items(requestId: number) { return this.its.filter((i) => i.requestId === requestId).map((i) => ({ ...i })); }
  async addItem(requestId: number, kind: ItemKind, text: string, actor: string, now: number) {
    const it: ConnectItemRecord = { id: ++this.seq, requestId, kind, text, resolved: false, createdBy: actor, createdAt: now, resolvedBy: null, resolvedAt: null };
    this.its.push(it);
    const r = this.reqs.find((x) => x.id === requestId);
    if (r) r.updatedAt = now;
    return { ...it };
  }
  async resolveItem(requestId: number, itemId: number, actor: string, now: number) {
    const it = this.its.find((i) => i.id === itemId && i.requestId === requestId && !i.resolved);
    if (!it) return false;
    Object.assign(it, { resolved: true, resolvedBy: actor, resolvedAt: now });
    return true;
  }
  async events(requestId: number, limit: number) { return this.evs.filter((e) => e.requestId === requestId).sort((a, b) => b.at - a.at || b.id - a.id).slice(0, limit).map((e) => structuredClone(e)); }
  async addEvent(requestId: number, actor: string, action: string, detail: Record<string, unknown>, now: number) { this.evs.push({ id: ++this.seq, requestId, actor, action, detail: structuredClone(detail), at: now }); }
}

// ─── MySQL ───────────────────────────────────────────────────────────────────

const dup = (e: unknown) => (e as { code?: string })?.code === "ER_DUP_ENTRY" || (e as { errno?: number })?.errno === 1062;
const reqOf = (r: RowDataPacket): ConnectRequestRecord => ({
  id: Number(r.id), tenantId: String(r.tenant_id), service: r.service as ConnectService, status: r.status as ConnectStatus, locale: r.locale === "de" ? "de" : "es",
  requesterName: r.requester_name ?? null, requesterEmail: r.requester_email ?? null, assignee: r.assignee ?? null,
  apiFacts: parseJson<ApiFacts>(r.api_facts, {}), apiSyncedAt: r.api_synced_at == null ? null : Number(r.api_synced_at),
  manualSteps: parseJson<ManualConfirmations>(r.manual_steps, {}), requestedAt: Number(r.requested_at), updatedAt: Number(r.updated_at), closedAt: r.closed_at == null ? null : Number(r.closed_at),
});
const itemOf = (r: RowDataPacket): ConnectItemRecord => ({ id: Number(r.id), requestId: Number(r.request_id), kind: r.kind as ItemKind, text: String(r.text), resolved: !!r.resolved, createdBy: String(r.created_by), createdAt: Number(r.created_at), resolvedBy: r.resolved_by ?? null, resolvedAt: r.resolved_at == null ? null : Number(r.resolved_at) });

export class MysqlConnectRequestStore implements ConnectRequestStore {
  constructor(private readonly pool: Pick<Pool, "query">) {}
  private async one(sql: string, args: unknown[]): Promise<RowDataPacket | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(sql, args);
    return rows[0] ?? null;
  }
  async create(i: Parameters<ConnectRequestStore["create"]>[0], now: number) {
    try {
      const [res] = await this.pool.query<ResultSetHeader>(
        "INSERT INTO connect_requests (tenant_id, service, status, locale, requester_name, requester_email, requested_at, updated_at) VALUES (?, ?, 'requested', ?, ?, ?, ?, ?)",
        [i.tenantId, i.service, i.locale, i.requesterName, i.requesterEmail, now, now],
      );
      return { request: (await this.get(res.insertId))!, created: true };
    } catch (e) {
      if (!dup(e)) throw e;
      const cur = await this.openFor(i.tenantId, i.service);
      if (!cur) throw e;
      return { request: cur, created: false };
    }
  }
  async list(f: ListFilter) {
    const where: string[] = [];
    const args: unknown[] = [];
    if (f.status?.length) { where.push(`status IN (${f.status.map(() => "?").join(",")})`); args.push(...f.status); }
    if (f.tenantId) { where.push("tenant_id = ?"); args.push(f.tenantId); }
    if (f.service) { where.push("service = ?"); args.push(f.service); }
    if (f.assignee) { where.push("assignee = ?"); args.push(f.assignee); }
    const [rows] = await this.pool.query<RowDataPacket[]>(`SELECT * FROM connect_requests ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY updated_at DESC, id DESC LIMIT 500`, args);
    return rows.map(reqOf);
  }
  async get(id: number) { const r = await this.one("SELECT * FROM connect_requests WHERE id = ?", [id]); return r ? reqOf(r) : null; }
  async openFor(tenantId: string, service: ConnectService) {
    const r = await this.one("SELECT * FROM connect_requests WHERE open_slot = ?", [`${tenantId}|${service}`]);
    return r ? reqOf(r) : null;
  }
  async setStatus(id: number, from: ConnectStatus, to: ConnectStatus, now: number) {
    const [res] = await this.pool.query<ResultSetHeader>("UPDATE connect_requests SET status = ?, updated_at = ?, closed_at = ? WHERE id = ? AND status = ?", [to, now, OPEN.has(to) ? null : now, id, from]);
    return res.affectedRows === 1;
  }
  async setAssignee(id: number, assignee: string | null, now: number) { await this.pool.query("UPDATE connect_requests SET assignee = ?, updated_at = ? WHERE id = ?", [assignee, now, id]); }
  async setApiFacts(id: number, facts: ApiFacts, now: number) { await this.pool.query("UPDATE connect_requests SET api_facts = ?, api_synced_at = ?, updated_at = ? WHERE id = ?", [JSON.stringify(facts), now, now, id]); }
  async setManualSteps(id: number, steps: ManualConfirmations, now: number) { await this.pool.query("UPDATE connect_requests SET manual_steps = ?, updated_at = ? WHERE id = ?", [JSON.stringify(steps), now, id]); }
  async items(requestId: number) { const [rows] = await this.pool.query<RowDataPacket[]>("SELECT * FROM connect_request_items WHERE request_id = ? ORDER BY id", [requestId]); return rows.map(itemOf); }
  async addItem(requestId: number, kind: ItemKind, text: string, actor: string, now: number) {
    const [res] = await this.pool.query<ResultSetHeader>("INSERT INTO connect_request_items (request_id, kind, text, created_by, created_at) VALUES (?, ?, ?, ?, ?)", [requestId, kind, text, actor, now]);
    await this.pool.query("UPDATE connect_requests SET updated_at = ? WHERE id = ?", [now, requestId]);
    return itemOf((await this.one("SELECT * FROM connect_request_items WHERE id = ?", [res.insertId]))!);
  }
  async resolveItem(requestId: number, itemId: number, actor: string, now: number) {
    const [res] = await this.pool.query<ResultSetHeader>("UPDATE connect_request_items SET resolved = 1, resolved_by = ?, resolved_at = ? WHERE id = ? AND request_id = ? AND resolved = 0", [actor, now, itemId, requestId]);
    return res.affectedRows === 1;
  }
  async events(requestId: number, limit: number) {
    const [rows] = await this.pool.query<RowDataPacket[]>("SELECT * FROM connect_request_events WHERE request_id = ? ORDER BY at DESC, id DESC LIMIT ?", [requestId, limit]);
    return rows.map((r) => ({ id: Number(r.id), requestId: Number(r.request_id), actor: String(r.actor), action: String(r.action), detail: parseJson<Record<string, unknown>>(r.detail, {}), at: Number(r.at) }));
  }
  async addEvent(requestId: number, actor: string, action: string, detail: Record<string, unknown>, now: number) {
    await this.pool.query("INSERT INTO connect_request_events (request_id, actor, action, detail, at) VALUES (?, ?, ?, ?, ?)", [requestId, actor, action, JSON.stringify(detail), now]);
  }
}

// ─── Servicio ────────────────────────────────────────────────────────────────

export interface ConnectRequestServiceDeps {
  store: ConnectRequestStore;
  /** Avisos al cliente; sin él, no se avisa de nada (queda «pendiente» en el historial). */
  notices?: ConnectNoticeDeps;
  /** Empresa operadora del programa de socios: la única que puede comunicar hechos del proveedor. */
  operatorTenant: () => string;
  /** Dirección del panel de la empresa para el botón del correo (null = sin botón). */
  panelUrl?: (tenantId: string) => Promise<string | null>;
  now?: () => number;
}

export interface ConnectRequestView {
  request: Omit<ConnectRequestRecord, "requesterEmail"> & { requesterEmail: string | null };
  steps: CentralStep[];
  items: ConnectItemRecord[];
  events: ConnectEventRecord[];
  /** Lo que la API oficial no ofrece (recargas, comisiones, liquidaciones): «No disponible» y acceso al área oficial de socios. */
  commissions: { available: false; reason: string; officialAreaUrl: string };
}

export class ConnectRequestService {
  private readonly now: () => number;
  constructor(private readonly d: ConnectRequestServiceDeps) { this.now = d.now ?? Date.now; }

  /** La empresa pide Connect. No duplica: si ya hay una abierta, la devuelve. */
  async submit(i: { tenantId: string; service: ConnectService; locale: ConnectLocale; name: string | null; email: string | null }): Promise<{ id: number; status: ConnectStatus; created: boolean }> {
    if (!CONNECT_TENANT_RE.test(i.tenantId)) throw new ConnectRequestError("invalid_input", "Empresa no válida.");
    if (!(CONNECT_SERVICES as readonly string[]).includes(i.service)) throw new ConnectRequestError("invalid_input", "Servicio no válido.");
    const { request, created } = await this.d.store.create({ tenantId: i.tenantId, service: i.service, locale: i.locale, requesterName: i.name, requesterEmail: i.email }, this.now());
    if (created) await this.d.store.addEvent(request.id, `tenant:${i.tenantId}`, "requested", { service: i.service }, this.now());
    else await this.d.store.addEvent(request.id, `tenant:${i.tenantId}`, "duplicate_ignored", {}, this.now());
    return { id: request.id, status: request.status, created };
  }

  /** Hechos leídos del proveedor por la empresa operadora. false = la empresa no tiene solicitud abierta. */
  async syncApi(i: { tenantId: string; service: ConnectService; by: string; facts: ApiFacts }): Promise<boolean> {
    // Datos del proveedor: solo la empresa operadora. Cada empresa solo puede comunicar lo observado en SU propia numeración.
    const own = i.by === i.tenantId;
    const keys = Object.keys(i.facts);
    if (i.by !== this.d.operatorTenant() && !(own && keys.every((k) => (SELF_FACT_KEYS as readonly string[]).includes(k)))) throw new ConnectRequestError("forbidden", "Solo la empresa operadora puede comunicar datos del proveedor.");
    const req = await this.d.store.openFor(i.tenantId, i.service);
    if (!req) return false;
    const merged: ApiFacts = { ...req.apiFacts };
    // null = «no se pudo comprobar»: nunca borra un hecho ya conocido (solo un false explícito lo revierte)
    for (const k of API_FACT_KEYS) {
      const v = i.facts[k];
      if (v === undefined || (v === null && merged[k] != null)) continue;
      merged[k] = v;
    }
    const changed = API_FACT_KEYS.filter((k) => merged[k] !== req.apiFacts[k]);
    await this.d.store.setApiFacts(req.id, merged, this.now());
    if (changed.length) await this.d.store.addEvent(req.id, `tenant:${i.by}`, "api_sync", { changed: Object.fromEntries(changed.map((k) => [k, merged[k] ?? null])) }, this.now());
    if (req.apiFacts.registrationFiled !== true && merged.registrationFiled === true) await this.notify(req, "registered");
    if (req.apiFacts.numberActive !== true && merged.numberActive === true) await this.notify(req, "next_steps");
    return true;
  }

  async list(f: ListFilter): Promise<Array<ConnectRequestView["request"] & { openItems: number; currentStep: string | null }>> {
    const rows = await this.d.store.list(f);
    return Promise.all(rows.map(async (r) => {
      const items = await this.d.store.items(r.id);
      const cur = centralJourney(r.apiFacts, r.manualSteps).find((s) => s.state === "current");
      return { ...r, openItems: items.filter((x) => !x.resolved).length, currentStep: cur?.id ?? null };
    }));
  }

  async detail(id: number): Promise<ConnectRequestView> {
    const r = await this.must(id);
    const [items, events] = await Promise.all([this.d.store.items(id), this.d.store.events(id, 100)]);
    return { request: r, steps: centralJourney(r.apiFacts, r.manualSteps), items, events, commissions: { available: false, reason: PARTNER_UNAVAILABLE.commissions, officialAreaUrl: PARTNER_AREA_URL } };
  }

  async setStatus(id: number, to: ConnectStatus, actor: string): Promise<ConnectRequestView> {
    const r = await this.must(id);
    if (!canTransition(r.status, to)) throw new ConnectRequestError("conflict", isOpenStatus(r.status) ? "La solicitud ya está en ese estado." : "Una solicitud cerrada no se reabre: crea una nueva.");
    if (!(await this.d.store.setStatus(id, r.status, to, this.now()))) throw new ConnectRequestError("conflict", "Otra persona ha cambiado la solicitud; recarga y repite.");
    await this.d.store.addEvent(id, actor, "status", { from: r.status, to }, this.now());
    if (to === "waiting_client") await this.notify({ ...r, status: to }, "activation_instructions");
    return this.detail(id);
  }

  async assign(id: number, assignee: string | null, actor: string): Promise<ConnectRequestView> {
    const r = await this.must(id);
    if (!isOpenStatus(r.status)) throw new ConnectRequestError("conflict", "La solicitud está cerrada.");
    await this.d.store.setAssignee(id, assignee, this.now());
    await this.d.store.addEvent(id, actor, "assignee", { from: r.assignee, to: assignee }, this.now());
    return this.detail(id);
  }

  async addItem(id: number, kind: ItemKind, text: string, actor: string): Promise<ConnectRequestView> {
    const r = await this.must(id);
    if (!isOpenStatus(r.status)) throw new ConnectRequestError("conflict", "La solicitud está cerrada.");
    const clean = cleanItemText(text);
    if (!clean) throw new ConnectRequestError("invalid_input", "Escribe un texto de hasta 500 caracteres.");
    const it = await this.d.store.addItem(id, kind, clean, actor, this.now());
    await this.d.store.addEvent(id, actor, "item_added", { kind, itemId: it.id }, this.now());
    return this.detail(id);
  }

  async resolveItem(id: number, itemId: number, actor: string): Promise<ConnectRequestView> {
    await this.must(id);
    if (!(await this.d.store.resolveItem(id, itemId, actor, this.now()))) throw new ConnectRequestError("not_found", "Esa nota no existe o ya está resuelta.");
    await this.d.store.addEvent(id, actor, "item_resolved", { itemId }, this.now());
    return this.detail(id);
  }

  /** Da por hecho a mano un paso que la API no puede comprobar (o el registro que el operador acaba de tramitar). */
  async confirmStep(id: number, step: string, by: "operator" | "client", actor: string): Promise<ConnectRequestView> {
    const r = await this.must(id);
    if (!isOpenStatus(r.status)) throw new ConnectRequestError("conflict", "La solicitud está cerrada.");
    if (!isManualStep(step)) throw new ConnectRequestError("invalid_input", "Ese paso se comprueba solo por API: no se puede dar por hecho a mano.");
    if (step === "registration" && by !== "operator") throw new ConnectRequestError("invalid_input", "El registro lo tramita y confirma el operador.");
    if (step === "number_registered" && by !== "operator") throw new ConnectRequestError("invalid_input", "La numeración registrada la confirma el operador.");
    if (r.manualSteps[step as ManualStepId]) throw new ConnectRequestError("conflict", "Ese paso ya consta como confirmado.");
    const manual: ManualConfirmations = { ...r.manualSteps, [step]: { by, at: this.now(), actor } };
    await this.d.store.setManualSteps(id, manual, this.now());
    await this.d.store.addEvent(id, actor, "step_confirmed", { step, by }, this.now());
    if (step === "registration") {
      if (r.status === "requested") {
        await this.d.store.setStatus(id, "requested", "in_progress", this.now());
        await this.d.store.addEvent(id, actor, "status", { from: "requested", to: "in_progress" }, this.now());
      }
      await this.notify(r, "registered");
    }
    return this.detail(id);
  }

  /** Envía ahora un aviso que quedó pendiente (interruptor apagado, sin destinatario o con fallo). Una vez por solicitud y aviso. */
  async sendPendingNotice(id: number, kind: ConnectNoticeKind, actor: string): Promise<ConnectRequestView> {
    const r = await this.must(id);
    const events = await this.d.store.events(id, 200);
    if (events.some((e) => e.action === "notice_sent" && e.detail.kind === kind)) throw new ConnectRequestError("conflict", "Ese aviso ya se envió.");
    if (!events.some((e) => e.action.startsWith("notice_") && e.detail.kind === kind)) throw new ConnectRequestError("not_found", "Ese aviso no está pendiente.");
    await this.notify(r, kind, actor);
    return this.detail(id);
  }

  private async notify(r: ConnectRequestRecord, kind: ConnectNoticeKind, actor = "system:connect"): Promise<void> {
    const events = await this.d.store.events(r.id, 200);
    // Una vez por solicitud: si ya se envió, o ya quedó anotado como pendiente y nadie lo reenvía, no se repite
    if (events.some((e) => e.action === "notice_sent" && e.detail.kind === kind)) return;
    if (actor === "system:connect" && events.some((e) => e.action.startsWith("notice_") && e.detail.kind === kind)) return;
    const outcome = this.d.notices ? await sendConnectNotice(this.d.notices, r, kind, (await this.d.panelUrl?.(r.tenantId)) ?? null) : ("disabled" as const);
    await this.d.store.addEvent(r.id, actor, outcome === "sent" ? "notice_sent" : outcome === "disabled" ? "notice_pending" : outcome === "no_recipient" ? "notice_no_recipient" : "notice_failed", { kind, locale: r.locale }, this.now());
  }

  private async must(id: number): Promise<ConnectRequestRecord> {
    const r = await this.d.store.get(id);
    if (!r) throw new ConnectRequestError("not_found", "Solicitud no encontrada.");
    return r;
  }
}

// ─── API de operador (`/cp/v1/connect-requests`) ─────────────────────────────

const operatorWith = (...scopes: Scope[]): RequestHandler => (req, res, next) => {
  const auth = getAuth(req);
  if (!auth || auth.actor.type !== "operator") return void res.status(403).json({ error: "operator_session_required", message: "Este cambio solo lo puede hacer un administrador central con su sesión" });
  const missing = scopes.find((s) => !auth.scopes.has(s));
  if (missing) return void res.status(403).json({ error: "forbidden", scope: missing, message: "No tienes permiso para hacer este cambio" });
  next();
};

const STATUS_CODE = { invalid_input: 400, not_found: 404, conflict: 409, forbidden: 403 } as const;
const id = z.coerce.number().int().positive();
const statusBody = z.object({ status: z.enum(CONNECT_STATUSES) }).strict();
const assignBody = z.object({ assignee: z.string().trim().min(1).max(100).nullable() }).strict();
const itemBody = z.object({ kind: z.enum(ITEM_KINDS), text: z.string().min(1).max(2000) }).strict();
const stepBody = z.object({ step: z.string().min(1).max(40), by: z.enum(["operator", "client"]) }).strict();
const noticeBody = z.object({ kind: z.enum(["registered", "activation_instructions", "next_steps"]) }).strict();
const listQuery = z.object({
  status: z.string().optional(), tenantId: z.string().regex(CONNECT_TENANT_RE).optional(), service: z.enum(CONNECT_SERVICES).optional(), assignee: z.string().max(100).optional(),
});

export function createConnectRequestsRouter(service: ConnectRequestService): express.Router {
  const r = express.Router();
  const handle = (run: (req: express.Request) => Promise<unknown>): RequestHandler => async (req, res, next) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      res.json(await run(req));
    } catch (e) {
      if (e instanceof ConnectRequestError) return void res.status(STATUS_CODE[e.code]).json({ error: e.code, message: e.message });
      if (e instanceof z.ZodError) return void res.status(400).json({ error: "invalid_input", message: `Datos no válidos: ${e.issues.map((i) => i.path.join(".") || "cuerpo").join(", ")}` });
      next(e);
    }
  };
  const actorOf = (req: express.Request) => `${getAuth(req)!.actor.type}:${getAuth(req)!.actor.id}`;
  const write = operatorWith("tenants:write");

  r.get("/connect-requests", requireScope("tenants:read"), handle(async (req) => {
    const q = listQuery.parse(req.query);
    const status = q.status ? q.status.split(",").filter((s): s is ConnectStatus => (CONNECT_STATUSES as readonly string[]).includes(s)) : undefined;
    return { requests: await service.list({ status, tenantId: q.tenantId, service: q.service, assignee: q.assignee }), officialAreaUrl: PARTNER_AREA_URL };
  }));
  r.get("/connect-requests/:id", requireScope("tenants:read"), handle((req) => service.detail(id.parse(req.params.id))));
  r.post("/connect-requests/:id/status", write, handle((req) => service.setStatus(id.parse(req.params.id), statusBody.parse(req.body).status, actorOf(req))));
  r.post("/connect-requests/:id/assign", write, handle((req) => service.assign(id.parse(req.params.id), assignBody.parse(req.body).assignee, actorOf(req))));
  r.post("/connect-requests/:id/items", write, handle((req) => { const b = itemBody.parse(req.body); return service.addItem(id.parse(req.params.id), b.kind, b.text, actorOf(req)); }));
  r.post("/connect-requests/:id/items/:itemId/resolve", write, handle((req) => service.resolveItem(id.parse(req.params.id), id.parse(req.params.itemId), actorOf(req))));
  r.post("/connect-requests/:id/steps", write, handle((req) => { const b = stepBody.parse(req.body); return service.confirmStep(id.parse(req.params.id), b.step, b.by, actorOf(req)); }));
  r.post("/connect-requests/:id/notices", write, handle((req) => service.sendPendingNotice(id.parse(req.params.id), noticeBody.parse(req.body).kind, actorOf(req))));
  return r;
}
