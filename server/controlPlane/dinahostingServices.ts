/**
 * Correo y traslados en Dinahosting. `Billing_Buy_Hosting` y `Billing_Transfer_Domain` GASTAN DINERO: este proveedor
 * solo se construye con el modo `real` del tipo correspondiente.
 *
 * La documentación pública no describe la forma de las respuestas ni la codificación de listas y estructuras en un
 * formulario, y la cuenta aún no tiene servicios. Todo lo que no se reconoce se trata como «no se sabe»: nunca como
 * éxito, y los DNS no se tocan. POR CONFIRMAR con la primera operación autorizada.
 */
import { resolveMx, resolveNs } from "node:dns/promises";
import type { Registrant } from "../../shared/domainOrders";
import { MAIL_PLAN, TRANSFER_STATES, type Mailbox, type MxRecord, type TransferState } from "../../shared/domainServices";
import type { SearchTld } from "../../shared/domainSearch";
import type { PublicDns, ServicesProvider } from "../commerce/domainServices";
import { createDinahostingAutorenew } from "./dinahostingAutorenew";
import { classifyRegistration, type RegistrationOutcome } from "./dinahostingOutcome";
import { DinahostingError, type DinahostingClient } from "./dinahostingClient";
import { registrationParams } from "./dinahostingRegistration";
import { MAIL_OPS } from "../../shared/mailAdmin";
import type { MailParam } from "../commerce/mailAdmin";
import { simulatedMail } from "./dinahostingMailSim";

/** Comandos de correo que se pueden enviar: los del catálogo y sus lecturas. Ninguno compra nada. */
const MAIL_COMMANDS: ReadonlySet<string> = new Set([
  ...Object.values(MAIL_OPS).map((o) => o.command),
  ...["Email_Account_GetAll", "Email_Account_Get", "Email_Account_GetCopyTo", "Email_UsedSpace_Get", "Email_Redirection_GetAll", "Email_Autoresponse_Get", "Email_Filter_GetAll", "Email_Filter_GetGeolocalization", "Email_Antispam_GetConfig", "Email_Antispam_GetScore", "Email_Antispam_GetWhitelist", "Email_Antispam_GetBlacklist", "Email_Antivirus_GetConfig", "Email_Dkim_IsActive", "Email_Dkim_Get", "TlsMail_Get", "GetMailInfo", "Import_ListAll", "GetDaysWithBackups", "Backup_GetEmailAccounts", "Backup_GetStatus"].map((c) => `Hosting_${c}`),
]);

/** Formulario de la API: listas como `clave[0]`, `clave[1]`… (codificación por confirmar con el primer servicio real). */
export function mailForm(params: Record<string, MailParam>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) v.forEach((x, i) => (out[`${k}[${i}]`] = x));
    else out[k] = String(v);
  }
  return out;
}

const ENDPOINT = "https://dinahosting.com/special/api.php";

export const publicDns: PublicDns = {
  async nameservers(domain) {
    return (await resolveNs(domain)).map((x) => x.toLowerCase().replace(/\.$/, "")).sort();
  },
  async mx(domain) {
    try {
      return (await resolveMx(domain)).map((r) => ({ host: "@", value: r.exchange.toLowerCase(), priority: r.priority }));
    } catch (e) {
      // Sin registros MX: no hay otro correo. Cualquier otro fallo es «no se sabe»
      if (["ENODATA", "ENOTFOUND"].includes((e as { code?: string }).code ?? "")) return [];
      throw e;
    }
  },
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const hostName = (v: unknown) => text(v).toLowerCase().replace(/\.$/, "");

/** MX de una respuesta con forma reconocible; `null` si no se entiende. */
export function parseMx(data: unknown): MxRecord[] | null {
  if (!Array.isArray(data)) return null;
  const out: MxRecord[] = [];
  for (const x of data as Array<Record<string, unknown>>) {
    const value = hostName(x?.address ?? x?.value ?? x?.destination);
    const priority = Number(x?.priority ?? x?.preference);
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(value) || !Number.isInteger(priority)) return null;
    const host = text(x?.hostname ?? x?.host);
    out.push({ host: host || "@", value, priority });
  }
  return out;
}

export interface DinahostingServicesDeps {
  username: string;
  password: string;
  client: DinahostingClient;
  fetch?: typeof fetch;
  log?: (event: string, data: Record<string, unknown>) => void;
}

export function createDinahostingServices({ username, password, client, fetch: request = fetch, log }: DinahostingServicesDeps): ServicesProvider {
  const authorization = `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
  const autorenew = createDinahostingAutorenew({ username, password, fetch: request, log });

  async function send(command: string, params: Record<string, string>): Promise<{ code: number; data: unknown }> {
    const response = await request(ENDPOINT, { method: "POST", headers: { authorization }, body: new URLSearchParams({ ...params, command, responseType: "Json" }), redirect: "error", signal: AbortSignal.timeout(30_000) });
    if (response.status !== 200) throw new DinahostingError("http", `Dinahosting devolvió HTTP ${response.status}.`);
    const json = (await response.json().catch(() => null)) as { responseCode?: unknown; data?: unknown; errors?: unknown } | null;
    const first = Array.isArray(json?.errors) ? (json.errors[0] as { code?: unknown } | undefined) : undefined;
    let code = Number(json?.responseCode);
    if (!Number.isInteger(code)) throw new DinahostingError("invalid_response", "Respuesta no válida.");
    if ((code === 1000 || code === 1001) && Number(first?.code) > 0) code = Number(first?.code);
    return { code, data: json?.data };
  }
  async function ok(command: string, params: Record<string, string>): Promise<unknown> {
    const reply = await send(command, params);
    if (reply.code !== 1000) throw new DinahostingError("rejected", `Orden rechazada (código ${reply.code}).`, reply.code);
    return reply.data;
  }
  /** Una orden que gasta dinero: se envía una vez, sin reintentos. */
  async function spend(command: string, params: Record<string, string>): Promise<RegistrationOutcome> {
    try {
      const { code } = await send(command, params);
      return code === 1000 || code === 1001 ? classifyRegistration({ code }) : classifyRegistration(new DinahostingError("rejected", "rechazada", code));
    } catch {
      return "uncertain";
    }
  }
  const cents = (v: unknown) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new DinahostingError("invalid_response", "Precio no válido.");
    return Math.round(n * 100);
  };

  return {
    legalForms: () => client.legalForms(),
    mailPriceCents: async (action) => cents(await ok("Billing_Price_Hosting", { period: String(MAIL_PLAN.months), hostingType: String(MAIL_PLAN.hostingType), serverOs: "LINUX", action, currency: "EUR" })),
    transferPriceCents: async (tld: SearchTld, action) => cents(await ok("Billing_Price_Domain", { tld, period: "1", action, currency: "EUR" })),
    balanceCents: async () => (await client.balance()).totalCents,
    isRegistered: async (domain) => !(await client.isAvailable(domain)),
    inAccount: async (domain) => (await client.accountDomains()).includes(domain),
    buyMail: (domain) => spend("Billing_Buy_Hosting", { hosting: domain, period: String(MAIL_PLAN.months), hostingType: String(MAIL_PLAN.hostingType), serverOs: "LINUX" }),
    renewMail: (domain) => spend("Billing_Renew_Hosting", { hosting: domain, period: String(MAIL_PLAN.months) }),
    async mailExists(domain) {
      const data = await ok("Services_GetHostings", {});
      if (!Array.isArray(data)) return null;
      return data.some((x) => (typeof x === "string" ? [x] : Object.values((x ?? {}) as Record<string, unknown>)).some((v) => hostName(v) === domain));
    },
    async mailboxes(domain): Promise<Mailbox[]> {
      const data = await ok("Hosting_Email_Account_GetAll", { hosting: domain });
      const rows = Array.isArray(data) ? data : data && typeof data === "object" ? Object.values(data) : null;
      if (!rows) throw new DinahostingError("invalid_response", "Lista de buzones no válida.");
      return rows.map((x) => {
        const account = text(typeof x === "string" ? x : ((x as Record<string, unknown>)?.account ?? (x as Record<string, unknown>)?.name)).split("@")[0]!;
        if (!account) throw new DinahostingError("invalid_response", "Buzón no reconocido.");
        return { account };
      });
    },
    createMailbox: async (domain, account, secret) => void (await ok("Hosting_Email_Account_Create", { hosting: domain, account, password: secret })),
    async mailCall(command, params) {
      if (!MAIL_COMMANDS.has(command)) throw new DinahostingError("rejected", "Comando no permitido.");
      return send(command, mailForm(params));
    },
    async mailServers(domain) {
      const info = (await ok("Hosting_GetMailInfo", { hosting: domain })) as Record<string, unknown> | null;
      const server = hostName(info?.mailserver ?? info?.server ?? info?.hostname);
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(server)) {
        log?.("domain_mail_info_unreadable", { fields: Object.keys(info ?? {}).join(",").slice(0, 200) });
        return null;
      }
      return [{ host: "@", value: server, priority: 10 }];
    },
    async zoneMx(domain) {
      try {
        return parseMx(await ok("Domain_Zone_GetTypeMX", { domain }));
      } catch {
        return null; // la zona no está en Dinahosting
      }
    },
    async replaceMx(domain, current, next) {
      // Primero se añaden los nuevos: si algo falla, el correo anterior sigue entrando
      for (const r of next) await ok("Domain_Zone_AddTypeMX", { domain, ...(r.host === "@" ? {} : { host: r.host }), priority: String(r.priority), value: r.value });
      for (const r of current) if (!next.some((n) => n.value === r.value)) await ok("Domain_Zone_DeleteTypeMX", { domain, host: r.host === "@" ? "" : r.host, address: r.value });
    },
    async startTransfer(domain, registrant: Registrant, nameservers) {
      const params = registrationParams(domain, registrant);
      delete params.command;
      delete params.responseType;
      nameservers.slice(0, 8).forEach((ns, i) => (params[`dnss[${i}]`] = ns));
      return spend("Billing_Transfer_Domain", params);
    },
    async transferState(domain) {
      const reply = await send("Domain_Transfer_GetStatus", { domain });
      // 2304: «no es un traslado entrante»
      if (reply.code === 2304 || reply.code === 2303) return null;
      if (reply.code !== 1000) throw new DinahostingError("rejected", "Estado no disponible.", reply.code);
      const state = text(reply.data).toUpperCase() as TransferState;
      return TRANSFER_STATES.includes(state) ? state : "UNKNOWN";
    },
    async sendAuthcode(domain, code) {
      await ok("Domain_Transfer_SetAuthcode", { domain, newAuthcode: code });
      await ok("Domain_Transfer_Restart", { domain });
    },
    async expiryOf(domain) {
      const t = Date.parse(text(await ok("Domain_GetExpirationDate", { domain })));
      return Number.isFinite(t) && t > Date.now() ? t : null;
    },
    autorenewOff: async (domain) => (await autorenew.ensureOff(domain)) === "off",
  };
}

/**
 * Simulado: consulta precios y registro REALES (solo lectura) y nunca envía nada que gaste o modifique. El nombre del
 * dominio decide el camino: «rechazo», «incierto», «pendiente», «autorizacion» (pide código) y «fallo» (traslado).
 */
export function simulatedServices(client: Pick<DinahostingClient, "isAvailable" | "price" | "legalForms" | "accountDomains">, options: { mailCents?: { create: number; renew: number } } = {}): ServicesProvider {
  const mailSim = simulatedMail();
  const coded = new Set<string>();
  const looked = new Map<string, number>();
  const name = (domain: string) => domain.split(".")[0] ?? "";
  const outcome = (domain: string): RegistrationOutcome => (name(domain).includes("rechazo") ? "rejected" : name(domain).includes("incierto") ? "uncertain" : name(domain).includes("pendiente") ? "pending" : "success");
  const mail = options.mailCents ?? { create: 1500, renew: 3000 };
  return {
    legalForms: () => client.legalForms(),
    mailPriceCents: async (action) => mail[action],
    transferPriceCents: async (tld, action) => {
      if (action === "renew") return client.price(tld, "renew");
      return ({ es: 470, com: 1089, net: 1214, org: 1110 } as const)[tld];
    },
    balanceCents: async () => Number.MAX_SAFE_INTEGER,
    isRegistered: async (domain) => !(await client.isAvailable(domain)),
    inAccount: async (domain) => (await client.accountDomains()).includes(domain),
    buyMail: async (domain) => outcome(domain),
    renewMail: async (domain) => outcome(domain),
    mailExists: async (domain) => (name(domain).includes("incierto") ? true : null),
    mailboxes: async (domain) => Array.from(mailSim.domains.get(domain)?.boxes.keys() ?? [], (account) => ({ account })),
    createMailbox: async (domain, account) => void (await mailSim.call("Hosting_Email_Account_Create", { hosting: domain, account })),
    mailCall: mailSim.call,
    mailServers: async (domain) => [{ host: "@", value: `mail.${domain}`, priority: 10 }],
    zoneMx: async (domain) => (name(domain).includes("externo") ? null : [{ host: "@", value: "mx.otro-proveedor.example", priority: 10 }]),
    replaceMx: async () => undefined,
    startTransfer: async (domain) => outcome(domain),
    async transferState(domain) {
      if (name(domain).includes("fallo")) return "REJECTED";
      if (name(domain).includes("autorizacion") && !coded.has(domain)) return "WAIT_AUTH";
      const n = (looked.get(domain) ?? 0) + 1;
      looked.set(domain, n);
      return n === 1 ? "WAIT_APROB" : "ACTIVE";
    },
    sendAuthcode: async (domain) => void coded.add(domain),
    expiryOf: async () => Date.now() + 365 * 86_400_000,
    autorenewOff: async () => true,
  };
}
