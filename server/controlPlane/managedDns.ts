/**
 * DNS automático para «Conectar a mi web» en dominios cuya zona está en nuestra cuenta de Dinahosting.
 *
 * Reglas:
 *  - La cuenta del registrador es común a todas las empresas: solo se actúa sobre un dominio que ESA empresa registró
 *    aquí (pedido real registrado). Sin eso, los registros se ponen a mano como hasta ahora.
 *  - La zona tiene que ser AUTORITATIVA en Dinahosting (sus servidores de nombres): si el dominio usa DNS de otro,
 *    escribir en nuestra zona no tendría efecto y se dan las instrucciones manuales.
 *  - Solo subdominios (p. ej. `www`): nunca la raíz de la zona, y nunca registros MX. El correo no se toca.
 *  - Si en ese nombre ya hay una web (A, AAAA o CNAME a otro sitio) no se sustituye sin confirmación expresa.
 *  - Añadir lo que ya está no se repite. Lo que no se entiende se deja para hacerlo a mano.
 *  - Solo en los nombres que la configuración autorice (`CP_DOMAIN_AUTO_DNS_HOSTS`).
 *  - Si al sustituir una web no se puede poner el registro nuevo, se restauran los registros anteriores.
 *  - Quien decide que el dominio queda conectado sigue siendo la comprobación HTTPS; aquí no se activa nada.
 */
import dns from "node:dns/promises";
import { isApexDomain, registrableDomain, relativeName } from "../../shared/customDomains";

export type DnsRecordType = "TXT" | "CNAME";
export interface WantedRecord {
  type: DnsRecordType;
  fqdn: string;
  value: string;
}
/** `conflict`: hay otra web en ese nombre (se informa qué). `failed`: no se ha podido; se muestra para ponerlo a mano. */
export type ApplyResult = { result: "present" | "created" | "failed" } | { result: "conflict"; current: string[] };

export interface ManagedDns {
  /** Zona gestionada para ese nombre y esa empresa, o `null`. */
  zoneFor(tenantId: string, host: string): Promise<string | null>;
  apply(zone: string, record: WantedRecord): Promise<ApplyResult>;
  /** Sustituye los registros web de ese nombre (solo A, AAAA y CNAME) y crea el pedido. */
  replace(zone: string, record: WantedRecord): Promise<ApplyResult>;
}

export interface PublicRecords {
  ns(zone: string): Promise<string[]>;
  txt(name: string): Promise<string[]>;
  cname(name: string): Promise<string[]>;
  a(name: string): Promise<string[]>;
  aaaa(name: string): Promise<string[]>;
}

/** «No hay registro» es una lista vacía; cualquier otro fallo se propaga (no se actúa a ciegas). */
const empty = async <T>(p: Promise<T[]>): Promise<T[]> => {
  try {
    return await p;
  } catch (e) {
    if (["ENODATA", "ENOTFOUND"].includes((e as { code?: string }).code ?? "")) return [];
    throw e;
  }
};
/** Servidores de nombres de Dinahosting (los de sus cuentas, confirmados con la primera alta real). */
export const AUTHORITATIVE = /(^|\.)(gestiondecuenta\.com|dinahosting\.com)\.?$/i;

export const systemRecords: PublicRecords = {
  ns: (z) => empty(dns.resolveNs(z)),
  txt: async (n) => (await empty(dns.resolveTxt(n))).map((c) => c.join("")),
  cname: (n) => empty(dns.resolveCname(n)),
  a: (n) => empty(dns.resolve4(n)),
  aaaa: (n) => empty(dns.resolve6(n)),
};

const clean = (v: string) => v.trim().toLowerCase().replace(/\.$/, "");
/** Etiquetas que solo usamos nosotros y la plataforma: su valor antiguo se puede sustituir sin preguntar. */
const OWN_LABELS = /^_(elephant-verify|railway-verify|acme-challenge)(\.|$)/;
const ENDPOINT = "https://dinahosting.com/special/api.php";
const EXISTS = new Set([2302]);

/** `CP_DOMAIN_AUTO_DNS_HOSTS`: nombres separados por comas, o `*`. Vacío: ninguno. */
export function autoDnsHosts(raw: string | undefined): (host: string) => boolean {
  const list = new Set((raw ?? "").split(",").map(clean).filter(Boolean));
  return (host) => list.has("*") || list.has(clean(host));
}

export interface DinahostingDnsDeps {
  username: string;
  password: string;
  /** Dominios registrados aquí por esa empresa (zonas que puede gestionar). */
  ownedZones: (tenantId: string) => Promise<string[]>;
  /** Nombres en los que se puede actuar; sin él, cualquiera de una zona propia. */
  allowedHost?: (host: string) => boolean;
  records?: PublicRecords;
  fetch?: typeof fetch;
  log?: (event: string, data: Record<string, unknown>) => void;
}

export function createDinahostingDns({ username, password, ownedZones, allowedHost = () => true, records = systemRecords, fetch: request = fetch, log }: DinahostingDnsDeps): ManagedDns {
  if (!username.trim() || username.includes(":") || !password) throw new Error("Credenciales de Dinahosting incompletas o no válidas");
  const authorization = `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;

  async function send(command: string, params: Record<string, string>): Promise<number> {
    const response = await request(ENDPOINT, { method: "POST", headers: { authorization }, body: new URLSearchParams({ ...params, command, responseType: "Json" }), redirect: "error", signal: AbortSignal.timeout(15_000) });
    const json = (await response.json().catch(() => null)) as { responseCode?: unknown; errors?: unknown } | null;
    const first = Array.isArray(json?.errors) ? (json.errors[0] as { code?: unknown } | undefined) : undefined;
    const code = Number(json?.responseCode);
    if (response.status !== 200 || !Number.isInteger(code)) return 0;
    return (code === 1000 || code === 1001) && Number(first?.code) > 0 ? Number(first?.code) : code;
  }
  const ok = (code: number) => code === 1000 || code === 1001;

  /** Nombre relativo dentro de la zona; nunca la raíz. */
  function hostIn(zone: string, fqdn: string): string {
    const host = relativeName(fqdn, zone);
    if (host === "@" || host === clean(fqdn) || !host) throw new Error("Nombre fuera de la zona o raíz: no se toca");
    return host;
  }

  async function state(record: WantedRecord): Promise<{ present: boolean; other: string[] }> {
    if (record.type === "TXT") return { present: (await records.txt(record.fqdn)).includes(record.value), other: [] };
    const cname = (await records.cname(record.fqdn)).map(clean);
    if (cname.includes(clean(record.value))) return { present: true, other: [] };
    if (cname.length) return { present: false, other: cname.map((x) => `CNAME ${x}`) };
    return { present: false, other: [...(await records.a(record.fqdn)).map((x) => `A ${x}`), ...(await records.aaaa(record.fqdn)).map((x) => `AAAA ${x}`)] };
  }

  async function add(zone: string, host: string, record: WantedRecord): Promise<number> {
    return record.type === "TXT"
      ? send("Domain_Zone_AddTypeTXT", { domain: zone, hostname: host, text: record.value })
      : send("Domain_Zone_AddTypeCname", { domain: zone, hostname: host, destinationHostname: clean(record.value) });
  }

  async function apply(zone: string, record: WantedRecord): Promise<ApplyResult> {
    try {
      const host = hostIn(zone, record.fqdn);
      const before = await state(record);
      if (before.present) return { result: "present" };
      if (before.other.length) return { result: "conflict", current: before.other };
      let code = await add(zone, host, record);
      // Un TXT nuestro con un valor antiguo (otro intento de conexión) se sustituye
      if (EXISTS.has(code) && record.type === "TXT" && OWN_LABELS.test(host)) {
        await send("Domain_Zone_DeleteTypeTXT", { domain: zone, hostname: host });
        code = await add(zone, host, record);
      }
      if (ok(code)) return { result: "created" };
      log?.("domain_dns_add_failed", { zone, type: record.type, code });
      // «Ya existe» sin verse todavía en el DNS público: no se pisa
      return EXISTS.has(code) && record.type === "CNAME" ? { result: "conflict", current: [] } : { result: "failed" };
    } catch (e) {
      log?.("domain_dns_apply_failed", { zone, error: e instanceof Error ? e.name : "error" });
      return { result: "failed" };
    }
  }

  return {
    async zoneFor(tenantId, host) {
      const name = clean(host);
      if (isApexDomain(name) || !allowedHost(name)) return null;
      const zone = registrableDomain(name);
      if (!(await ownedZones(tenantId)).map(clean).includes(zone)) return null;
      const servers = await records.ns(zone).catch(() => [] as string[]);
      return servers.length && servers.every((x) => AUTHORITATIVE.test(clean(x))) ? zone : null;
    },
    apply,
    async replace(zone, record) {
      if (record.type !== "CNAME") return apply(zone, record);
      // Lo que había en ese nombre, para devolverlo si el registro nuevo no entra
      const removed: Array<{ command: string; params: Record<string, string> }> = [];
      const restore = async () => {
        for (const r of removed.splice(0)) {
          const code = await send(r.command, r.params).catch(() => 0);
          log?.(ok(code) || EXISTS.has(code) ? "domain_dns_restored" : "domain_dns_restore_failed", { zone, command: r.command, code });
        }
      };
      try {
        const host = hostIn(zone, record.fqdn);
        const at = { domain: zone, hostname: host };
        // Solo los registros web de ese nombre: nunca MX ni TXT
        const cnames = (await records.cname(record.fqdn)).map(clean);
        if (cnames.length) {
          if (ok(await send("Domain_Zone_DeleteTypeCname", at))) removed.push({ command: "Domain_Zone_AddTypeCname", params: { ...at, destinationHostname: cnames[0]! } });
        } else {
          const a = await records.a(record.fqdn);
          const aaaa = await records.aaaa(record.fqdn);
          for (const ip of a) if (ok(await send("Domain_Zone_DeleteTypeA", { ...at, ip }))) removed.push({ command: "Domain_Zone_AddTypeA", params: { ...at, ip } });
          for (const ip of aaaa) if (ok(await send("Domain_Zone_DeleteTypeAAAA", { ...at, ip }))) removed.push({ command: "Domain_Zone_AddTypeAAAA", params: { ...at, ip } });
        }
        let code = await add(zone, host, record);
        if (EXISTS.has(code)) {
          // Había un CNAME todavía sin propagar
          await send("Domain_Zone_DeleteTypeCname", { domain: zone, hostname: host });
          code = await add(zone, host, record);
        }
        if (ok(code)) return { result: "created" };
        log?.("domain_dns_replace_failed", { zone, code });
        await restore();
        return { result: "failed" };
      } catch (e) {
        log?.("domain_dns_replace_failed", { zone, error: e instanceof Error ? e.name : "error" });
        // Sin respuesta no se sabe si el nuevo entró: devolver el anterior falla sin efecto si el nombre ya tiene CNAME
        await restore();
        return { result: "failed" };
      }
    },
  };
}
