/**
 * Autorrenovación de Dinahosting: la activa por defecto y aquí se DESACTIVA tras cada alta (la renovación es manual y
 * solo tras el pago del cliente). Solo dos órdenes, ninguna gasta dinero: `Billing_Autorenew_GetAll` (consulta, con
 * filtro `domain`) y `Billing_Autorenew_SetOff` (`id` del servicio que devuelve la consulta).
 *
 * La documentación no describe la respuesta de la consulta y la cuenta aún no tiene servicios: solo se da por
 * VERIFICADO un «desactivada» explícito. Cualquier otra cosa es «sin verificar» y lo resuelve una persona.
 */
const ENDPOINT = "https://dinahosting.com/special/api.php";
const TIMEOUT_MS = 15_000;

export type AutorenewResult = "off" | "unverified";
export interface DomainAutorenew {
  ensureOff(domain: string): Promise<AutorenewResult>;
}

type Entry = Record<string, unknown>;

/** Estado de autorrenovación de una entrada: `false` desactivada, `true` activada, `null` no reconocible. */
export function autorenewState(entry: Entry): boolean | null {
  const states = Object.entries(entry)
    .filter(([key]) => /^(is_?)?auto_?(renew|renov|renewal|renovate|renovation)(_?(status|state|enabled|active))?$/i.test(key))
    .map(([, v]) => {
      const text = String(v).trim().toLowerCase();
      if (["false", "0", "off", "no"].includes(text)) return false;
      if (["true", "1", "on", "yes", "si", "sí"].includes(text)) return true;
      return null;
    });
  if (!states.length || states.includes(null)) return null;
  return states.includes(true);
}

/** Entradas del dominio EXACTO: una respuesta que no lo nombre no sirve para actuar. */
function entriesOf(data: unknown, domain: string): Array<{ id: number; entry: Entry }> {
  if (!Array.isArray(data)) return [];
  return data.flatMap((x) => {
    if (!x || typeof x !== "object") return [];
    const entry = x as Entry;
    const id = Number(entry.id);
    const named = Object.values(entry).some((v) => typeof v === "string" && v.trim().toLowerCase() === domain.toLowerCase());
    return named && Number.isSafeInteger(id) && id > 0 ? [{ id, entry }] : [];
  });
}

export function createDinahostingAutorenew({ username, password, fetch: request = fetch, log }: { username: string; password: string; fetch?: typeof fetch; log?: (event: string, data: Record<string, unknown>) => void }): DomainAutorenew {
  if (!username.trim() || username.includes(":") || !password) throw new Error("Credenciales de Dinahosting incompletas o no válidas");
  const authorization = `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
  async function send(command: "Billing_Autorenew_GetAll" | "Billing_Autorenew_SetOff", params: Record<string, string>): Promise<unknown> {
    const response = await request(ENDPOINT, { method: "POST", headers: { authorization }, body: new URLSearchParams({ ...params, command, responseType: "Json" }), redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    const json = (await response.json().catch(() => null)) as { responseCode?: unknown; data?: unknown; errors?: unknown } | null;
    if (response.status !== 200 || Number(json?.responseCode) !== 1000 || (Array.isArray(json?.errors) && json.errors.length)) throw new Error(`${command} sin éxito`);
    return json!.data;
  }

  return {
    async ensureOff(domain) {
      try {
        const found = entriesOf(await send("Billing_Autorenew_GetAll", { domain }), domain);
        if (!found.length) {
          log?.("domain_autorenew_not_listed", { domain });
          return "unverified";
        }
        // Se apaga siempre (repetir no cambia nada), se lea bien o no el estado previo
        for (const { id } of found) await send("Billing_Autorenew_SetOff", { id: String(id) });
        const after = entriesOf(await send("Billing_Autorenew_GetAll", { domain }), domain);
        if (after.length && after.every(({ entry }) => autorenewState(entry) === false)) return "off";
        // Solo los NOMBRES de los campos: sirven para reconocer la respuesta tras el primer alta
        log?.("domain_autorenew_unreadable", { domain, fields: after[0] ? Object.keys(after[0].entry).join(",").slice(0, 300) : "" });
        return "unverified";
      } catch (e) {
        log?.("domain_autorenew_failed", { domain, error: e instanceof Error ? e.message.slice(0, 80) : "error" });
        return "unverified";
      }
    },
  };
}
