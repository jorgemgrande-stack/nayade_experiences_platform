/**
 * Telefonía de cada empresa vista desde la administración central: SOLO recuentos y estados, leídos de su base con sus
 * credenciales en una sesión de solo lectura. Nunca teléfonos, titulares, correos, claves, saldo ni contenido de llamadas o SMS.
 * Una empresa sin las tablas (sin la migración 0102) aparece como «sin preparar», no como error.
 */
import { capabilitiesFor, ZADARMA_MODULES, type ZadarmaModule } from "../../shared/zadarma";
import type { LinkModality } from "../../shared/zadarmaPolicy";

export interface TenantTelephony {
  installed: boolean;
  mode: "simulated" | "live" | null;
  linkState: string;
  confirmation: string | null;
  /** Camino elegido en el asistente de la empresa (cuenta existente o alta nueva). */
  accountPath?: "existing" | "create" | null;
  lastSyncAt: number | null;
  numbers: Array<{ status: string; country: string; count: number }>;
  assignments: Array<{ module: string; count: number }>;
  orders: Array<{ state: string; count: number }>;
  documents: Array<{ state: string; count: number }>;
}

/** null = la empresa no tiene base activa. Lanza si no se pudo consultar. */
export type TelephonyTenantProbe = (tenantId: string) => Promise<TenantTelephony | null>;

export interface ProbeConnection {
  query: (sql: string) => Promise<[unknown, unknown]>;
  end: () => Promise<void>;
}

const EMPTY: TenantTelephony = { installed: false, mode: null, linkState: "none", confirmation: null, lastSyncAt: null, numbers: [], assignments: [], orders: [], documents: [] };
const missingTable = (e: unknown) => (e as { code?: string })?.code === "ER_NO_SUCH_TABLE";
const ms = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "null") return null;
  const t = v instanceof Date ? v.getTime() : new Date(String(v)).getTime();
  return Number.isNaN(t) ? null : t;
};

export function mysqlTelephonyProbe(getDsn: (tenantId: string) => Promise<string | null>, connect: (dsn: string) => Promise<ProbeConnection>): TelephonyTenantProbe {
  return async (tenantId) => {
    const dsn = await getDsn(tenantId);
    if (!dsn) return null;
    const c = await connect(dsn);
    const rows = async (sql: string) => (await c.query(sql))[0] as Array<Record<string, unknown>>;
    try {
      await c.query("SET SESSION TRANSACTION READ ONLY");
      let account: Array<Record<string, unknown>>;
      try {
        account = await rows("SELECT mode, state, confirmation, updated_at FROM zadarma_account WHERE id = 1");
      } catch (e) {
        if (missingTable(e)) return { ...EMPTY };
        throw e;
      }
      const numbers = await rows("SELECT status, country, COUNT(*) AS n, MAX(updated_at) AS u FROM zadarma_numbers GROUP BY status, country");
      const assignments = await rows("SELECT module, COUNT(*) AS n FROM zadarma_assignments GROUP BY module");
      const orders = await rows("SELECT state, COUNT(*) AS n FROM zadarma_orders GROUP BY state");
      const documents = await rows("SELECT state, COUNT(*) AS n FROM zadarma_doc_groups GROUP BY state");
      // Ajustes del asistente y última consulta al proveedor: solo esos dos campos (el JSON completo puede llevar un teléfono)
      let settings: Array<Record<string, unknown>> = [];
      try {
        settings = await rows("SELECT name, JSON_UNQUOTE(JSON_EXTRACT(data, '$.accountPath')) AS path, JSON_UNQUOTE(JSON_EXTRACT(data, '$.syncedAt')) AS synced FROM zadarma_settings WHERE name IN ('onboarding', 'snapshot')");
      } catch (e) {
        if (!missingTable(e)) throw e;
      }
      const path = settings.find((r) => r.name === "onboarding")?.path;
      const a = account[0];
      const sync = [ms(settings.find((r) => r.name === "snapshot")?.synced), ms(a?.updated_at), ...numbers.map((r) => ms(r.u))].filter((x): x is number => x !== null);
      return {
        installed: true,
        mode: a ? (a.mode === "live" ? "live" : "simulated") : null,
        linkState: a ? String(a.state) : "none",
        confirmation: a ? String(a.confirmation) : null,
        accountPath: path === "existing" || path === "create" ? path : null,
        lastSyncAt: sync.length ? Math.max(...sync) : null,
        numbers: numbers.map((r) => ({ status: String(r.status), country: String(r.country), count: Number(r.n) })),
        assignments: assignments.map((r) => ({ module: String(r.module), count: Number(r.n) })),
        orders: orders.map((r) => ({ state: String(r.state), count: Number(r.n) })),
        documents: documents.map((r) => ({ state: String(r.state), count: Number(r.n) })),
      };
    } finally {
      await c.end().catch(() => undefined);
    }
  };
}

/** La base no guarda la modalidad como tal: se deduce del camino elegido y de la confirmación (código o enlace = API). */
export function inferModality(t: Pick<TenantTelephony, "linkState" | "confirmation" | "accountPath">): LinkModality | null {
  if (t.linkState === "none") return null;
  if (t.confirmation === "code" || t.confirmation === "link") return "reseller_api";
  return t.accountPath === "create" ? "partner_link" : "existing_account";
}

export interface Incident { code: string; label: string; count: number }

export function incidentsOf(t: TenantTelephony): Incident[] {
  const sum = (rows: Array<{ count: number }>) => rows.reduce((s, r) => s + r.count, 0);
  const out: Incident[] = [
    { code: "account_rejected", label: "Cuenta rechazada", count: t.linkState === "rejected" ? 1 : 0 },
    { code: "account_disconnected", label: "Cuenta desconectada", count: t.linkState === "disconnected" ? 1 : 0 },
    { code: "orders_failed", label: "Pedidos fallidos", count: sum(t.orders.filter((o) => o.state === "failed")) },
    { code: "orders_uncertain", label: "Pedidos sin confirmar", count: sum(t.orders.filter((o) => o.state === "uncertain")) },
    { code: "numbers_suspended", label: "Números suspendidos o fallidos", count: sum(t.numbers.filter((n) => n.status === "suspended" || n.status === "failed")) },
    { code: "documents_rejected", label: "Documentación rechazada", count: sum(t.documents.filter((d) => d.state === "rejected")) },
  ];
  return out.filter((i) => i.count > 0);
}

export interface CompanyTelephonyRow {
  tenantId: string;
  name: string;
  tenantStatus: string;
  data: "ok" | "not_installed" | "unavailable";
  linkState: string | null;
  mode: "simulated" | "live" | null;
  modality: LinkModality | null;
  numberCount: number | null;
  services: ZadarmaModule[];
  licensed: ZadarmaModule[] | null;
  lastSyncAt: number | null;
  incidents: Incident[];
}

export function companyRow(tenant: { id: string; displayName: string; status: string }, probe: TenantTelephony | null | "unavailable", capabilityIds: readonly string[] | null): CompanyTelephonyRow {
  const t = probe && probe !== "unavailable" && probe.installed ? probe : null;
  return {
    tenantId: tenant.id,
    name: tenant.displayName,
    tenantStatus: tenant.status,
    data: probe === "unavailable" || probe === null ? "unavailable" : probe.installed ? "ok" : "not_installed",
    linkState: t?.linkState ?? null,
    mode: t?.mode ?? null,
    modality: t ? inferModality(t) : null,
    numberCount: t ? t.numbers.filter((n) => n.status !== "released").reduce((s, n) => s + n.count, 0) : null,
    services: t ? ZADARMA_MODULES.filter((m) => t.assignments.some((a) => a.module === m && a.count > 0)) : [],
    licensed: capabilityIds ? ZADARMA_MODULES.filter((m) => capabilitiesFor(m).some((c) => capabilityIds.includes(c))) : null,
    lastSyncAt: t?.lastSyncAt ?? null,
    incidents: t ? incidentsOf(t) : [],
  };
}

/** Recorre las empresas con pocas conexiones a la vez. */
export async function mapLimited<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await run(items[i]!);
      }
    }),
  );
  return out;
}
