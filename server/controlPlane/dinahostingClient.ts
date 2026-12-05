/**
 * Cliente de la API de Dinahosting (cuenta reseller central de Big Elephant). SOLO servidor, solo en el plano de control.
 *
 * Formato (documentación «DH Api Documentation», sección «Request types → Simple»): POST con pares clave=valor
 * codificados como formulario, `command`, `responseType=Json` y autenticación Basic en la cabecera (nunca AUTH_USER /
 * AUTH_PWD en la petición). `SIMULATE=true` activa la simulación.
 *
 * La documentación NO describe la forma de la respuesta. Se lee `responseCode`, `data` y `errors[].code`, como hace el
 * paquete PHP oficial (v0.9); cualquier otra cosa se rechaza como respuesta no válida. Por confirmar con credenciales.
 *
 * Primera entrega: SOLO consultas. Este módulo no conoce ningún comando que compre, renueve o modifique nada.
 */
const ENDPOINT = "https://dinahosting.com/special/api.php";
const TIMEOUT_MS = 8_000;

export const READ_COMMANDS = [
  "System_TestSimulation",
  "Domain_CheckForRegister",
  "Billing_Price_Domain",
  "Payment_Credit_GetTotal",
  "Payment_Credit_GetDetailed",
  "Domain_Status_Get",
  "User_Data_GetValidLegalForms",
  "Services_GetDomains",
] as const;
export type ReadCommand = (typeof READ_COMMANDS)[number];

/**
 * `transport`: no hubo respuesta (red o tiempo agotado). `http`: estado distinto de 200. `invalid_response`: no es lo
 * que esperamos. `rejected`: el proveedor respondió con un código de error.
 */
export class DinahostingError extends Error {
  constructor(
    readonly kind: "transport" | "http" | "invalid_response" | "rejected",
    message: string,
    readonly code: number | null = null,
  ) {
    super(message);
    this.name = "DinahostingError";
  }
}

export interface ProviderReply {
  code: number;
  data: unknown;
}

export interface Balance {
  totalCents: number;
  creditCents: number | null;
  vouchersCents: number | null;
}

/** Importe en céntimos. La documentación declara `float`; se admite también el texto numérico, nada más. */
function cents(value: unknown, what: string): number {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
  const result = Math.round(n * 100);
  if (!Number.isFinite(n) || n < 0 || !Number.isSafeInteger(result)) throw new DinahostingError("invalid_response", `Dinahosting devolvió ${what} no válido.`);
  return result;
}

export function createDinahostingClient({ username, password, fetch: request = fetch }: { username: string; password: string; fetch?: typeof fetch }) {
  // «:» en el usuario rompería la autenticación Basic
  if (!username.trim() || username.includes(":") || !password) throw new Error("Credenciales de Dinahosting incompletas o no válidas");
  const authorization = `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;

  /** Envía una consulta y devuelve el código y los datos TAL CUAL, sea cual sea el código. */
  async function send(command: ReadCommand, params: Record<string, string> = {}, o: { simulate?: boolean } = {}): Promise<ProviderReply> {
    if (!READ_COMMANDS.includes(command)) throw new Error(`Comando no permitido: ${command}`);
    const body = new URLSearchParams({ ...params, command, responseType: "Json" });
    if (o.simulate) body.set("SIMULATE", "true");
    // redirect "error": las credenciales no siguen una redirección. Los errores nunca incluyen la petición.
    const response = await request(ENDPOINT, { method: "POST", headers: { authorization }, body, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => {
      throw new DinahostingError("transport", "No se pudo conectar con Dinahosting.");
    });
    if (response.status !== 200) throw new DinahostingError("http", `Dinahosting devolvió HTTP ${response.status}.`);
    const json = (await response.json().catch(() => null)) as { responseCode?: unknown; data?: unknown; errors?: unknown } | null;
    const code = json?.responseCode;
    if (!json || typeof code !== "number" || !Number.isInteger(code)) throw new DinahostingError("invalid_response", "Dinahosting devolvió una respuesta no válida.");
    // Algunos errores llegan solo en errors[]: manda el primer código de error
    const first = Array.isArray(json.errors) ? (json.errors[0] as { code?: unknown } | undefined) : undefined;
    const errorCode = typeof first?.code === "number" ? first.code : typeof first?.code === "string" && /^\d+$/.test(first.code) ? Number(first.code) : null;
    return { code: errorCode !== null && (code === 1000 || code === 1001) ? errorCode : code, data: json.data };
  }

  async function read(command: ReadCommand, params?: Record<string, string>, o?: { simulate?: boolean }): Promise<unknown> {
    const reply = await send(command, params, o);
    if (reply.code !== 1000) throw new DinahostingError("rejected", `Dinahosting rechazó la consulta (código ${reply.code}).`, reply.code);
    return reply.data;
  }

  return {
    send,

    /** System_TestSimulation: dice si la petición está en modo simulación. Con SIMULATE debe ser true y sin él, false. */
    async testSimulation(): Promise<{ withFlag: boolean; withoutFlag: boolean; ok: boolean }> {
      const withFlag = await read("System_TestSimulation", {}, { simulate: true });
      const withoutFlag = await read("System_TestSimulation");
      if (typeof withFlag !== "boolean" || typeof withoutFlag !== "boolean") throw new DinahostingError("invalid_response", "Dinahosting devolvió una respuesta de simulación no válida.");
      return { withFlag, withoutFlag, ok: withFlag && !withoutFlag };
    },

    async isAvailable(domain: string): Promise<boolean> {
      const data = await read("Domain_CheckForRegister", { domain });
      if (typeof data !== "boolean") throw new DinahostingError("invalid_response", "Dinahosting devolvió una disponibilidad no válida.");
      return data;
    },

    async price(tld: string, action: "create" | "renew"): Promise<number> {
      return cents(await read("Billing_Price_Domain", { tld, period: "1", action, currency: "EUR" }), "una tarifa");
    },

    /** Dominios de la cuenta reseller (hayan entrado o no por Elephant). Una lista que no se entiende es un error. */
    async accountDomains(): Promise<string[]> {
      const data = await read("Services_GetDomains");
      if (!Array.isArray(data)) throw new DinahostingError("invalid_response", "Dinahosting devolvió una lista de dominios no válida.");
      return data.map((x) => {
        const domain = String((x as { domain?: unknown } | null)?.domain ?? "").trim().toLowerCase().replace(/\.$/, "");
        if (!domain.includes(".")) throw new DinahostingError("invalid_response", "Dinahosting devolvió un dominio no reconocido.");
        return domain;
      });
    },

    /** Formas jurídicas que admite el registrador para un titular que no es persona física. */
    async legalForms(): Promise<{ id: number; name: string }[]> {
      const data = await read("User_Data_GetValidLegalForms");
      if (!Array.isArray(data)) throw new DinahostingError("invalid_response", "Dinahosting devolvió una lista de formas jurídicas no válida.");
      return (data as Array<{ idLegalForm?: unknown; description?: unknown }>)
        .map((x) => ({ id: Number(x.idLegalForm), name: String(x.description ?? "") }))
        .filter((x) => Number.isInteger(x.id) && x.id > 0 && x.name);
    },

    /** Saldo de la cuenta reseller: dato interno de Big Elephant. */
    async balance(): Promise<Balance> {
      const totalCents = cents(await read("Payment_Credit_GetTotal"), "un saldo");
      const detail = (await read("Payment_Credit_GetDetailed")) as { credit?: unknown; bonos?: unknown } | null;
      const optional = (v: unknown) => (v === undefined || v === null ? null : cents(v, "un saldo"));
      return { totalCents, creditCents: optional(detail?.credit), vouchersCents: optional(detail?.bonos) };
    },
  };
}

export type DinahostingClient = ReturnType<typeof createDinahostingClient>;

/** Secretos del plano de control. Sin ellos (o si no son válidos) no hay registrador y nada más cambia. */
export function dinahostingFromEnv(env: Record<string, string | undefined> = process.env): DinahostingClient | null {
  const username = env.CP_DINAHOSTING_API_USER?.trim();
  const password = env.CP_DINAHOSTING_API_PASSWORD;
  if (!username || !password || username.includes(":")) return null;
  return createDinahostingClient({ username, password });
}
