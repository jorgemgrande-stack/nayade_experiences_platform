/**
 * Programa de socios de Zadarma: lecturas de la cuenta del socio y de sus clientes asociados, registro de nuevos clientes y su
 * vinculación con una empresa de Big Elephant.
 *
 * Reglas que no se saltan:
 *  - Las lecturas son GET de solo lectura (`/v1/reseller/account/info/`, `/users/list/`, `/users/find/`).
 *  - El REGISTRO de un cliente es un POST con efecto fuera de Elephant (Zadarma envía un correo al cliente). Exige TRES cosas en
 *    modo real: el interruptor ZADARMA_PARTNER_REGISTRATION=1 (apagado por defecto), la autorización de acciones reales de la
 *    empresa operadora y una confirmación expresa de la persona. En modo simulado no sale ninguna petición.
 *  - Una empresa de Big Elephant se vincula a UN usuario del proveedor y un usuario del proveedor a UNA empresa (únicos en BD).
 *  - Recargas, comisiones y liquidaciones no los expone la API: se devuelven como «no disponible», nunca como cifra.
 *  - Nada de lo que se guarda son claves de acceso: solo la referencia al usuario del proveedor.
 */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../_core/dbRegistry";
import {
  PARTNER_STAGES, PARTNER_UNAVAILABLE, TENANT_SLUG_RE, factsFromProviderClient, spainJourney, stageOf,
  type PartnerStage, type SpainFacts, type SpainStep,
} from "../../shared/zadarmaSocios";
import type { ApiFacts, ConnectLocale } from "../../shared/connectRequests";
import { ConnectChannelUnavailable, type ConnectRequestChannel } from "./connectChannel";
import { ZadarmaError, type RegisterInput, type ResellerClient, type ZadarmaApi } from "./client";
import { ZadarmaServiceError, type ZadarmaDeps } from "./deps";

export interface PartnerClientRow {
  id: number;
  tenantSlug: string;
  providerUserId: string | null;
  email: string;
  name: string | null;
  stage: PartnerStage;
  confirmation: "code" | "link" | "created" | "unknown";
  lastActive: boolean | null;
  lastBalance: number | null;
  lastCurrency: string | null;
  lastSyncedAt: string | null;
  createdBy: number | null;
  createdAt: string;
  updatedAt: string;
}
export type NewPartnerClient = Pick<PartnerClientRow, "tenantSlug" | "providerUserId" | "email" | "name" | "stage" | "confirmation" | "createdBy">;
export type PartnerClientPatch = Partial<Pick<PartnerClientRow, "providerUserId" | "stage" | "confirmation" | "lastActive" | "lastBalance" | "lastCurrency" | "lastSyncedAt" | "name">>;
export type InsertResult = { ok: true; row: PartnerClientRow } | { ok: false; reason: "tenant" | "provider_user" };

export interface PartnerClientStore {
  list(): Promise<PartnerClientRow[]>;
  byTenant(slug: string): Promise<PartnerClientRow | null>;
  byProviderUser(id: string): Promise<PartnerClientRow | null>;
  /** Respeta la unicidad de empresa y de usuario del proveedor: si ya existe, no inserta y dice cuál chocó. */
  insert(r: NewPartnerClient, now: Date): Promise<InsertResult>;
  update(slug: string, p: PartnerClientPatch): Promise<PartnerClientRow | null>;
  remove(slug: string): Promise<void>;
}

export class MemoryPartnerClientStore implements PartnerClientStore {
  private rows: PartnerClientRow[] = [];
  private seq = 1;
  async list() { return structuredClone(this.rows); }
  async byTenant(slug: string) { return structuredClone(this.rows.find((r) => r.tenantSlug === slug) ?? null); }
  async byProviderUser(id: string) { return structuredClone(this.rows.find((r) => r.providerUserId === id) ?? null); }
  async insert(r: NewPartnerClient, now: Date): Promise<InsertResult> {
    if (this.rows.some((x) => x.tenantSlug === r.tenantSlug)) return { ok: false, reason: "tenant" };
    if (r.providerUserId && this.rows.some((x) => x.providerUserId === r.providerUserId)) return { ok: false, reason: "provider_user" };
    const row: PartnerClientRow = { ...r, id: this.seq++, lastActive: null, lastBalance: null, lastCurrency: null, lastSyncedAt: null, createdAt: now.toISOString(), updatedAt: now.toISOString() };
    this.rows.push(row);
    return { ok: true, row: structuredClone(row) };
  }
  async update(slug: string, p: PartnerClientPatch) {
    const r = this.rows.find((x) => x.tenantSlug === slug);
    if (!r) return null;
    if (p.providerUserId && this.rows.some((x) => x !== r && x.providerUserId === p.providerUserId)) throw new ZadarmaServiceError("conflict", "Ese usuario de Zadarma ya está vinculado a otra empresa.");
    Object.assign(r, p);
    return structuredClone(r);
  }
  async remove(slug: string) { this.rows = this.rows.filter((r) => r.tenantSlug !== slug); }
}

// ── BD de la empresa operadora ──────────────────────────────────────────────────
type Row = Record<string, any>;
const rowsOf = (res: unknown): Row[] => (res as [Row[]])[0];
const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const str = (v: unknown) => (v == null || v === "" ? null : String(v));
const num = (v: unknown) => (v == null ? null : Number(v));
const toRow = (r: Row): PartnerClientRow => ({
  id: Number(r.id), tenantSlug: String(r.tenant_slug), providerUserId: str(r.provider_user_id), email: String(r.email), name: str(r.name),
  stage: (PARTNER_STAGES as readonly string[]).includes(String(r.stage)) ? (r.stage as PartnerStage) : "unavailable",
  confirmation: (["code", "link", "created"] as const).find((c) => c === r.confirmation) ?? "unknown",
  lastActive: r.last_active == null ? null : r.last_active === 1 || r.last_active === true || r.last_active === "1", lastBalance: num(r.last_balance), lastCurrency: str(r.last_currency),
  lastSyncedAt: iso(r.last_synced_at), createdBy: num(r.created_by), createdAt: iso(r.created_at) ?? "", updatedAt: iso(r.updated_at) ?? "",
});
const dupEntry = (e: unknown): string => {
  for (let x: any = e, d = 0; x && d < 6; x = x.cause, d++) if (x.code === "ER_DUP_ENTRY" || x.errno === 1062) return String(x.sqlMessage ?? x.message ?? "");
  return "";
};
const isMissing = (e: unknown) => {
  for (let x: any = e, d = 0; x && d < 6; x = x.cause, d++) if ((x.code === "ER_NO_SUCH_TABLE" || x.errno === 1146) && /zadarma_partner_clients/.test(String(x.sqlMessage ?? x.message ?? ""))) return true;
  return false;
};

export class TenantDbPartnerClientStore implements PartnerClientStore {
  private async exec<T>(fn: (db: NonNullable<Awaited<ReturnType<typeof getTenantDatabase>>>) => Promise<T>): Promise<T> {
    const db = await getTenantDatabase();
    if (!db) throw new Error("Base de datos no disponible");
    try {
      return await fn(db);
    } catch (e) {
      if (isMissing(e)) throw new ZadarmaServiceError("precondition", "El programa de socios aún no está preparado: falta aplicar la actualización 0107_zadarma_socios de la base de datos.");
      throw e;
    }
  }
  list() { return this.exec(async (db) => rowsOf(await db.execute(sql`SELECT * FROM zadarma_partner_clients ORDER BY id`)).map(toRow)); }
  byTenant(slug: string) { return this.exec(async (db) => { const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_partner_clients WHERE tenant_slug = ${slug}`)); return r ? toRow(r) : null; }); }
  byProviderUser(id: string) { return this.exec(async (db) => { const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_partner_clients WHERE provider_user_id = ${id}`)); return r ? toRow(r) : null; }); }
  insert(r: NewPartnerClient): Promise<InsertResult> {
    return this.exec(async (db) => {
      try {
        await db.execute(sql`INSERT INTO zadarma_partner_clients (tenant_slug, provider_user_id, email, name, stage, confirmation, created_by) VALUES (${r.tenantSlug}, ${r.providerUserId}, ${r.email}, ${r.name}, ${r.stage}, ${r.confirmation}, ${r.createdBy})`);
      } catch (e) {
        const m = dupEntry(e);
        if (m) return { ok: false, reason: /uq_zadarma_partner_clients_user/.test(m) ? "provider_user" : "tenant" };
        throw e;
      }
      const [row] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_partner_clients WHERE tenant_slug = ${r.tenantSlug}`));
      return { ok: true, row: toRow(row!) };
    });
  }
  update(slug: string, p: PartnerClientPatch) {
    return this.exec(async (db) => {
      const cur = await this.byTenant(slug);
      if (!cur) return null;
      const n = { ...cur, ...p };
      try {
        await db.execute(sql`UPDATE zadarma_partner_clients SET provider_user_id = ${n.providerUserId}, name = ${n.name}, stage = ${n.stage}, confirmation = ${n.confirmation}, last_active = ${n.lastActive == null ? null : n.lastActive ? 1 : 0}, last_balance = ${n.lastBalance}, last_currency = ${n.lastCurrency}, last_synced_at = ${n.lastSyncedAt ? new Date(n.lastSyncedAt) : null} WHERE tenant_slug = ${slug}`);
      } catch (e) {
        if (dupEntry(e)) throw new ZadarmaServiceError("conflict", "Ese usuario de Zadarma ya está vinculado a otra empresa.");
        throw e;
      }
      return this.byTenant(slug);
    });
  }
  remove(slug: string) { return this.exec(async (db) => { await db.execute(sql`DELETE FROM zadarma_partner_clients WHERE tenant_slug = ${slug}`); }); }
}

// ── Servicio ────────────────────────────────────────────────────────────────────

export interface PartnerDeps {
  store: PartnerClientStore;
  partnerApi: ZadarmaDeps["partnerApi"];
  mode: ZadarmaDeps["mode"];
  realActionsOpen: ZadarmaDeps["realActionsOpen"];
  /** Interruptor del registro real de clientes (ZADARMA_PARTNER_REGISTRATION=1). Apagado por defecto. */
  registrationSwitch: () => boolean;
  now: () => Date;
  /** Comunica al registro central lo leído del proveedor para una empresa (opcional; los fallos no se propagan). */
  report?: (tenantSlug: string, facts: ApiFacts) => Promise<void>;
}

export type PartnerAccountView =
  | { available: false; reason: string; kind: "no_credentials" | "not_distributor" | "unavailable" }
  | {
      available: true; balance: number | null; credit: number | null; currency: string;
      /** Porcentajes literales de Zadarma (reseller_fee / user_fee). Cómo se aplican no consta en la API: no se calcula ninguna comisión. */
      resellerFee: number | null; userFee: number | null;
      topups: { available: false; reason: string }; commissions: { available: false; reason: string }; settlements: { available: false; reason: string };
    };

export interface PartnerClientView {
  providerUserId: string | null;
  email: string;
  name: string | null;
  organization: string | null;
  active: boolean | null;
  balance: number | null;
  currency: string | null;
  createdAt: string | null;
  lastLoginAt: string | null;
  tenantSlug: string | null;
  stage: PartnerStage;
  steps: SpainStep[];
}
export type PartnerClientsView =
  | { available: false; reason: string; kind: "no_credentials" | "not_distributor" | "unavailable" }
  | { available: true; total: number; totalPages: number; page: number; clients: PartnerClientView[]; pending: PartnerClientView[]; numbers: { available: false; reason: string } };

export interface RegisterClientInput {
  tenantSlug: string;
  email: string;
  firstName: string;
  lastName?: string;
  organization?: string;
  country?: string;
  city?: string;
  phone?: string;
  language?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const unavailable = (e: unknown): { reason: string; kind: "not_distributor" | "unavailable" } =>
  e instanceof ZadarmaError && e.kind === "not_distributor"
    ? { kind: "not_distributor", reason: "Las claves del socio no tienen acceso al área de socios de Zadarma." }
    : { kind: "unavailable", reason: "Zadarma no ha podido responder ahora. Inténtalo de nuevo en unos minutos." };

export class PartnerService {
  constructor(private readonly d: PartnerDeps) {}

  private async api(): Promise<ZadarmaApi | null> { return this.d.partnerApi(); }

  /** Cuenta del socio: saldo, crédito y porcentajes que informa Zadarma. */
  async account(): Promise<PartnerAccountView> {
    const api = await this.api();
    if (!api) return { available: false, kind: "no_credentials", reason: "Faltan las claves del socio en esta instalación." };
    try {
      const a = await api.resellerAccount();
      return { available: true, balance: a.balance, credit: a.credit, currency: a.currency, resellerFee: a.resellerFee, userFee: a.userFee,
        topups: { available: false, reason: PARTNER_UNAVAILABLE.topups }, commissions: { available: false, reason: PARTNER_UNAVAILABLE.commissions }, settlements: { available: false, reason: PARTNER_UNAVAILABLE.settlements } };
    } catch (e) {
      return { available: false, ...unavailable(e) };
    }
  }

  private view(u: ResellerClient | null, link: PartnerClientRow | null): PartnerClientView {
    const facts: SpainFacts = u
      ? factsFromProviderClient(u)
      : { ...factsFromProviderClient(null, { registrationFiled: link ? link.stage !== "requested" : false }), requested: !!link };
    return {
      providerUserId: u?.id ?? link?.providerUserId ?? null, email: u?.email ?? link?.email ?? "", name: link?.name ?? ([u?.firstName, u?.lastName].filter(Boolean).join(" ") || null), organization: u?.organization ?? null,
      active: u ? u.active : null, balance: u ? u.balance : null, currency: u?.currency ?? null, createdAt: u?.createdAt ?? null, lastLoginAt: u?.lastLoginAt ?? null,
      tenantSlug: link?.tenantSlug ?? null,
      stage: link && !u ? link.stage : u ? stageOf(facts) : "unavailable",
      steps: spainJourney(facts),
    };
  }

  /** Clientes asociados (una página de 50) junto a su vinculación con empresas de Big Elephant. Los pendientes de alta (sin usuario aún) salen aparte. */
  async clients(page = 1): Promise<PartnerClientsView> {
    const api = await this.api();
    if (!api) return { available: false, kind: "no_credentials", reason: "Faltan las claves del socio en esta instalación." };
    let p;
    try {
      p = await api.resellerUsers(page);
    } catch (e) {
      return { available: false, ...unavailable(e) };
    }
    const links = await this.d.store.list();
    const byUser = new Map(links.filter((l) => l.providerUserId).map((l) => [l.providerUserId!, l]));
    return {
      available: true, total: p.total, totalPages: p.totalPages, page: p.page,
      clients: p.clients.map((u) => this.view(u, byUser.get(u.id) ?? null)),
      pending: page > 1 ? [] : links.filter((l) => !l.providerUserId).map((l) => this.view(null, l)),
      numbers: { available: false, reason: PARTNER_UNAVAILABLE.numbers },
    };
  }

  /** Vincula un cliente asociado que YA existe en Zadarma con una empresa de Big Elephant. Solo lectura contra Zadarma. */
  async link(i: { tenantSlug: string; providerUserId: string }, by: number | null): Promise<PartnerClientRow> {
    this.checkSlug(i.tenantSlug);
    if (!/^\d{1,12}$/.test(i.providerUserId)) throw new ZadarmaServiceError("invalid_input", "El identificador del usuario de Zadarma no es válido.");
    const api = await this.api();
    if (!api) throw new ZadarmaServiceError("precondition", "Faltan las claves del socio en esta instalación.");
    let u;
    try { u = await api.findUser({ id: i.providerUserId }); } catch (e) { throw this.fail(e); }
    if (!u) throw new ZadarmaServiceError("not_found", "Ese usuario no es cliente asociado de Big Elephant en Zadarma.");
    const cur = await this.d.store.byTenant(i.tenantSlug);
    if (cur?.providerUserId && cur.providerUserId !== u.id) throw new ZadarmaServiceError("conflict", "Esa empresa ya está vinculada a otro usuario de Zadarma.");
    const taken = await this.d.store.byProviderUser(u.id);
    if (taken && taken.tenantSlug !== i.tenantSlug) throw new ZadarmaServiceError("conflict", "Ese usuario de Zadarma ya está vinculado a otra empresa.");
    const stage = stageOf(factsFromProviderClient(u));
    const patch = { providerUserId: u.id, stage, lastActive: u.active, lastBalance: u.balance, lastCurrency: u.currency, lastSyncedAt: this.d.now().toISOString() };
    if (cur) return (await this.d.store.update(i.tenantSlug, patch))!;
    const r = await this.d.store.insert({ tenantSlug: i.tenantSlug, providerUserId: u.id, email: u.email, name: null, stage, confirmation: "unknown", createdBy: by }, this.d.now());
    if (!r.ok) throw new ZadarmaServiceError("conflict", r.reason === "tenant" ? "Esa empresa ya está vinculada a otro usuario de Zadarma." : "Ese usuario de Zadarma ya está vinculado a otra empresa.");
    return (await this.d.store.update(i.tenantSlug, patch))!;
  }

  /**
   * Registra a un cliente como cliente asociado (POST con efecto: Zadarma escribe al cliente). Cerrado salvo interruptor +
   * autorización de acciones reales + confirmación expresa. Si el correo ya existe como cliente asociado, se vincula sin registrar otra vez.
   */
  async register(i: RegisterClientInput, o: { confirm: boolean; by: number | null }): Promise<PartnerClientRow> {
    if (o.confirm !== true) throw new ZadarmaServiceError("invalid_input", "Confirma expresamente el registro del cliente: Zadarma le enviará un correo.");
    this.checkSlug(i.tenantSlug);
    const email = (i.email ?? "").trim().toLowerCase();
    const firstName = (i.firstName ?? "").trim();
    const country = (i.country ?? "ES").trim().toUpperCase();
    if (!EMAIL_RE.test(email) || email.length > 255) throw new ZadarmaServiceError("invalid_input", "El correo del cliente no es válido.");
    if (!firstName) throw new ZadarmaServiceError("invalid_input", "Falta el nombre del cliente.");
    if (!/^[A-Z]{2}$/.test(country)) throw new ZadarmaServiceError("invalid_input", "El país debe ser un código de dos letras.");
    if (this.d.mode() === "live") {
      if (!this.d.registrationSwitch()) throw new ZadarmaServiceError("forbidden", "El registro de clientes en Zadarma está desactivado en esta instalación.");
      if (!this.d.realActionsOpen()) throw new ZadarmaServiceError("forbidden", "El registro de clientes está cerrado: falta la autorización de esta empresa para acciones reales de telefonía.");
    }
    const api = await this.api();
    if (!api) throw new ZadarmaServiceError("precondition", "Faltan las claves del socio en esta instalación.");
    const cur = await this.d.store.byTenant(i.tenantSlug);
    if (cur?.providerUserId) throw new ZadarmaServiceError("conflict", "Esa empresa ya tiene un cliente asociado en Zadarma.");
    const name = [firstName, i.lastName?.trim()].filter(Boolean).join(" ").slice(0, 160);
    // Se reserva la fila ANTES de llamar: dos registros simultáneos de la misma empresa no pasan los dos.
    if (!cur) {
      const r = await this.d.store.insert({ tenantSlug: i.tenantSlug, providerUserId: null, email, name, stage: "registering", confirmation: "unknown", createdBy: o.by }, this.d.now());
      if (!r.ok) throw new ZadarmaServiceError("conflict", "Ya hay un registro en curso para esa empresa.");
    } else {
      await this.d.store.update(i.tenantSlug, { stage: "registering" });
    }
    const input: RegisterInput = { email, firstName, lastName: i.lastName?.trim() || undefined, organization: i.organization?.trim() || undefined, country, city: i.city?.trim() || undefined, phone: i.phone?.trim() || undefined, language: i.language ?? "es" };
    try {
      // Si una petición anterior se perdió por timeout, el cliente puede existir ya: se consulta antes de registrar otra vez.
      const existing = await api.findUser({ email });
      const res = existing ? ({ kind: "created", userId: existing.id } as const) : await api.registerUser(input);
      if (res.kind === "created") {
        const taken = await this.d.store.byProviderUser(res.userId);
        if (taken && taken.tenantSlug !== i.tenantSlug) throw new ZadarmaServiceError("conflict", "Ese correo ya es cliente asociado vinculado a otra empresa.");
        const created = (await this.d.store.update(i.tenantSlug, { providerUserId: res.userId, stage: "confirmed", confirmation: "created", lastSyncedAt: this.d.now().toISOString() }))!;
        await this.report(i.tenantSlug, null, true);
        return created;
      }
      const waiting = (await this.d.store.update(i.tenantSlug, { stage: "awaiting_confirmation", confirmation: res.kind }))!;
      await this.report(i.tenantSlug, null, true);
      return waiting;
    } catch (e) {
      if (e instanceof ZadarmaServiceError) { await this.d.store.update(i.tenantSlug, { stage: "requested" }); throw e; }
      // Sin respuesta clara: se queda «registrando» y «Actualizar» localiza al cliente por correo. Un rechazo claro devuelve la solicitud a pendiente.
      if (!(e instanceof ZadarmaError && e.uncertain)) await this.d.store.update(i.tenantSlug, { stage: "requested" });
      throw this.fail(e);
    }
  }

  /** Confirma con el código del correo (solo si Zadarma eligió ese modo). Mismo cierre que el registro. */
  async confirmWithCode(tenantSlug: string, code: string, o: { confirm: boolean }): Promise<PartnerClientRow> {
    if (o.confirm !== true) throw new ZadarmaServiceError("invalid_input", "Confirma expresamente la operación.");
    if (this.d.mode() === "live" && (!this.d.registrationSwitch() || !this.d.realActionsOpen())) throw new ZadarmaServiceError("forbidden", "La confirmación de clientes en Zadarma está cerrada en esta instalación.");
    const row = await this.d.store.byTenant(tenantSlug);
    if (!row || row.confirmation !== "code") throw new ZadarmaServiceError("precondition", "Esa empresa no espera un código de confirmación.");
    const api = await this.api();
    if (!api) throw new ZadarmaServiceError("precondition", "Faltan las claves del socio en esta instalación.");
    try {
      const r = await api.confirmRegistration(row.email, code.trim());
      return (await this.d.store.update(tenantSlug, { providerUserId: r.userId, stage: "confirmed" }))!;
    } catch (e) {
      throw this.fail(e);
    }
  }

  /** Relee el estado de UNA empresa en Zadarma (solo lectura) y lo guarda. */
  async refresh(tenantSlug: string): Promise<PartnerClientRow> {
    const row = await this.d.store.byTenant(tenantSlug);
    if (!row) throw new ZadarmaServiceError("not_found", "Esa empresa no está vinculada.");
    const api = await this.api();
    if (!api) throw new ZadarmaServiceError("precondition", "Faltan las claves del socio en esta instalación.");
    let u;
    try { u = await api.findUser(row.providerUserId ? { id: row.providerUserId } : { email: row.email }); } catch (e) { throw this.fail(e); }
    if (!u) return row;
    const taken = await this.d.store.byProviderUser(u.id);
    if (taken && taken.tenantSlug !== tenantSlug) throw new ZadarmaServiceError("conflict", "Ese usuario de Zadarma ya está vinculado a otra empresa.");
    const updated = (await this.d.store.update(tenantSlug, { providerUserId: u.id, stage: stageOf(factsFromProviderClient(u)), lastActive: u.active, lastBalance: u.balance, lastCurrency: u.currency, lastSyncedAt: this.d.now().toISOString() }))!;
    await this.report(tenantSlug, u, true);
    return updated;
  }

  /** Sincroniza (solo lectura) el estado de todas las empresas vinculadas recorriendo la lista del socio. Máximo 20 páginas por pasada. */
  async sync(): Promise<{ pages: number; updated: number }> {
    const api = await this.api();
    if (!api) throw new ZadarmaServiceError("precondition", "Faltan las claves del socio en esta instalación.");
    const links = new Map((await this.d.store.list()).filter((l) => l.providerUserId).map((l) => [l.providerUserId!, l]));
    let page = 1, updated = 0, pages = 0;
    try {
      for (; page <= 20; page++) {
        const p = await api.resellerUsers(page);
        pages++;
        for (const u of p.clients) {
          const l = links.get(u.id);
          if (!l) continue;
          await this.d.store.update(l.tenantSlug, { stage: stageOf(factsFromProviderClient(u)), lastActive: u.active, lastBalance: u.balance, lastCurrency: u.currency, lastSyncedAt: this.d.now().toISOString() });
          updated++;
          await this.report(l.tenantSlug, u, true);
        }
        if (page >= p.totalPages) break;
      }
    } catch (e) {
      throw this.fail(e);
    }
    return { pages, updated };
  }

  /** Hechos que el proveedor confirma de un usuario (solo true/false/null; nada se supone). */
  private async report(tenantSlug: string, u: { active: boolean; balance: number | null } | null, registrationFiled: boolean) {
    if (!this.d.report) return;
    const f = u ? factsFromProviderClient(u) : null;
    await this.d.report(tenantSlug, { registrationFiled, confirmed: f ? f.confirmed : null, funded: f ? f.funded : null }).catch(() => undefined);
  }

  private checkSlug(slug: string) {
    if (!TENANT_SLUG_RE.test(slug ?? "")) throw new ZadarmaServiceError("invalid_input", "El identificador de la empresa no es válido.");
  }
  private fail(e: unknown): ZadarmaServiceError {
    if (e instanceof ZadarmaServiceError) return e;
    if (e instanceof ZadarmaError && e.kind === "not_distributor") return new ZadarmaServiceError("precondition", "Las claves del socio no tienen acceso al área de socios de Zadarma.");
    if (e instanceof ZadarmaError && e.uncertain) return new ZadarmaServiceError("unavailable", "Zadarma no respondió a tiempo. El resultado es incierto: pulsa «Actualizar» antes de repetir.");
    if (e instanceof ZadarmaError && e.kind === "bad_request") return new ZadarmaServiceError("invalid_input", e.providerMessage ?? "Zadarma ha rechazado la petición.");
    return new ZadarmaServiceError("unavailable", "Zadarma no está disponible ahora.");
  }
}

// ── Recorrido de la propia empresa (panel de cada empresa) ───────────────────────

export interface TenantJourneyView {
  steps: SpainStep[];
  /** Lo que depende de los datos de la propia empresa; lo que no se conoce aquí se marca como pendiente de comprobar. */
  accountState: string;
  balance: number | null;
  currency: string | null;
  numbers: { total: number; active: number };
}

/**
 * Recorrido de España visto desde la empresa. Solo usa los datos de ESTA empresa (su cuenta vinculada y sus números): no consulta
 * al socio ni a otras empresas. Mientras la empresa no ha vinculado su cuenta, los hechos del lado de Big Elephant y de Zadarma
 * constan como no disponibles (`null`) en lugar de suponerse.
 */
export async function tenantSpainJourney(d: Pick<ZadarmaDeps, "store">, report?: (facts: ApiFacts) => Promise<void>): Promise<TenantJourneyView> {
  const [account, numbers, onboarding, connectRequest] = await Promise.all([d.store.account(), d.store.numbers(), d.store.getSetting<{ accountPath?: string | null; services?: string[] }>("onboarding"), d.store.getSetting<{ id: number; reported?: string }>("connectRequest")]);
  const linked = account.state === "active";
  const active = numbers.filter((n) => n.status === "active").length;
  const pendingNumbers = numbers.some((n) => ["requested", "docs_pending", "reserved", "pending_activation"].includes(n.status));
  const assigned = numbers.some((n) => n.assignments.length > 0);
  const facts: SpainFacts = {
    requested: connectRequest || account.state !== "none" || onboarding?.accountPath === "create" || numbers.length > 0 ? true : null,
    registrationFiled: account.state === "none" ? null : true,
    confirmed: linked ? true : account.state === "pending_code" || account.state === "pending_link" ? false : null,
    funded: linked && account.balance != null ? account.balance > 0 : null,
    numberOrdered: active > 0 || pendingNumbers ? true : linked ? false : null,
    numberActive: active > 0 ? true : linked ? false : null,
    servicesConfigured: active > 0 ? assigned : null,
  };
  // Lo que la empresa ve en SU numeración se comunica al registro central (solo si ya pidió Connect y solo cuando cambia)
  if (report && connectRequest) {
    const mine: ApiFacts = { numberOrdered: facts.numberOrdered, numberActive: facts.numberActive };
    const key = JSON.stringify(mine);
    if (key !== (connectRequest as { reported?: string }).reported && (mine.numberOrdered != null || mine.numberActive != null)) {
      const ok = await report(mine).then(() => true, () => false);
      if (ok) await d.store.setSetting("connectRequest", { ...connectRequest, reported: key }).catch(() => undefined);
    }
  }
  return { steps: spainJourney(facts), accountState: account.state, balance: linked ? account.balance : null, currency: linked ? account.currency : null, numbers: { total: numbers.length, active } };
}

/**
 * La empresa pide Elephant Connect (telefonía). La solicitud se anota en el registro CENTRAL (plano de control), que impide
 * duplicados: pedirlo dos veces devuelve la misma solicitud abierta. Si el registro central no responde, la solicitud NO se da por
 * hecha (la empresa puede repetirla). En modo simulado el canal es en memoria: no sale ninguna petición.
 */
export async function requestConnect(
  d: Pick<ZadarmaDeps, "store" | "tenantId">,
  channel: ConnectRequestChannel,
  user: { name?: string | null; email?: string | null },
  locale: ConnectLocale,
): Promise<{ id: number; status: string; created: boolean }> {
  try {
    const r = await channel.submit({ tenantId: d.tenantId(), service: "telephony", locale, name: user.name?.trim() || null, email: user.email?.trim().toLowerCase() || null });
    await d.store.setSetting("connectRequest", { id: r.id, requestedAt: new Date().toISOString() });
    return r;
  } catch (e) {
    if (e instanceof ConnectChannelUnavailable) throw new ZadarmaServiceError("unavailable", "No hemos podido registrar tu solicitud ahora mismo. Inténtalo de nuevo en unos minutos.");
    throw e;
  }
}
