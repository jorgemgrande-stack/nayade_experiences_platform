/** Centro de dominios: persistencia (CRM 0057) y lectura del registrador. Solo órdenes de consulta. */
import type mysql from "mysql2/promise";
import type { CenterIncident } from "../../shared/domainCenter";
import type { DinahostingClient } from "../controlPlane/dinahostingClient";
import type { CenterStateStore, ProviderReader, ProviderSnapshot } from "./service";

type Row = mysql.RowDataPacket & Record<string, unknown>;

export class MysqlCenterStateStore implements CenterStateStore {
  private lm: number;
  constructor(
    private pool: mysql.Pool,
    mode: "test" | "live",
  ) {
    this.lm = mode === "live" ? 1 : 0;
  }
  async get<T>(key: string): Promise<T | null> {
    const [rows] = await this.pool.query<Row[]>("SELECT value_json FROM domain_center_state WHERE livemode = ? AND state_key = ?", [this.lm, key]);
    const v = rows[0]?.value_json;
    return v === undefined || v === null ? null : ((typeof v === "string" ? JSON.parse(v) : v) as T);
  }
  async set(key: string, value: unknown, now: number) {
    await this.pool.query("INSERT INTO domain_center_state (livemode, state_key, value_json, updated_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE value_json = VALUES(value_json), updated_at = VALUES(updated_at)", [this.lm, key, JSON.stringify(value), now]);
  }
  async resolutions() {
    const [rows] = await this.pool.query<Row[]>("SELECT incident_key, resolved_by, note, resolved_at, incident_json FROM domain_center_resolutions WHERE livemode = ? ORDER BY resolved_at DESC LIMIT 1000", [this.lm]);
    const parse = (v: unknown) => (v === null || v === undefined ? null : ((typeof v === "string" ? JSON.parse(v) : v) as CenterIncident));
    return new Map(rows.map((r) => [String(r.incident_key), { at: Number(r.resolved_at), by: String(r.resolved_by), note: r.note === null ? null : String(r.note), incident: parse(r.incident_json) }]));
  }
  async resolve(key: string, by: string, note: string | null, now: number, incident: CenterIncident | null) {
    // Quien la resolvió primero queda registrado: repetirlo no lo cambia
    await this.pool.query("INSERT INTO domain_center_resolutions (livemode, incident_key, resolved_by, note, resolved_at, incident_json) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE incident_key = incident_key", [this.lm, key.slice(0, 190), by, note, now, incident ? JSON.stringify(incident) : null]);
  }
}

const text = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "");
const day = (v: unknown) => {
  const t = typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T12:00:00.000Z`) : NaN;
  return Number.isFinite(t) ? t : null;
};

/**
 * Formas confirmadas con la primera alta real (04/12/2026): `Services_GetDomains` → [{domain, endDate}] y
 * `Billing_Autorenew_GetAll` → [{service, serviceFamily: "DOM", autorenew: boolean, endDate}].
 */
export function parseDomains(list: unknown, autorenew: unknown): ProviderSnapshot["domains"] {
  if (!Array.isArray(list)) throw new Error("Lista de dominios no válida");
  const renew = new Map<string, boolean>();
  for (const x of Array.isArray(autorenew) ? (autorenew as Array<Record<string, unknown>>) : []) if (x?.serviceFamily === "DOM" && typeof x.autorenew === "boolean") renew.set(text(x.service), x.autorenew);
  return (list as Array<Record<string, unknown>>).map((x) => {
    const domain = text(x?.domain);
    if (!domain.includes(".")) throw new Error("Dominio no reconocido");
    return { domain, expiresAt: day(x.endDate), autorenew: renew.get(domain) ?? null };
  });
}

export function dinahostingReader(client: Pick<DinahostingClient, "balance">, credentials: { username: string; password: string }, request: typeof fetch = fetch): ProviderReader {
  const authorization = `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`, "utf8").toString("base64")}`;
  async function read(command: "Services_GetDomains" | "Billing_Autorenew_GetAll"): Promise<unknown> {
    const response = await request("https://dinahosting.com/special/api.php", { method: "POST", headers: { authorization }, body: new URLSearchParams({ command, responseType: "Json" }), redirect: "error", signal: AbortSignal.timeout(15_000) });
    const json = (await response.json().catch(() => null)) as { responseCode?: unknown; data?: unknown; errors?: unknown } | null;
    if (response.status !== 200 || Number(json?.responseCode) !== 1000 || (Array.isArray(json?.errors) && json.errors.length)) throw new Error(`${command} sin éxito`);
    return json!.data;
  }
  return {
    balance: () => client.balance(),
    domains: async () => parseDomains(await read("Services_GetDomains"), await read("Billing_Autorenew_GetAll")),
  };
}
