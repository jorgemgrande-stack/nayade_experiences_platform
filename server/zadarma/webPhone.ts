/**
 * Teléfono web de Elephant = widget WebRTC OFICIAL de Zadarma (no hay softphone propio).
 *
 * Reglas:
 *  - Apagado por defecto en cada empresa (`pbxConfig.config.webPhone`): mientras no lo enciende la administración, el cliente no
 *    recibe clave ni direcciones de scripts y el navegador no carga nada de terceros.
 *  - La extensión del teléfono la fija la administración (el navegador NO elige extensión): evita pedir claves de otras extensiones.
 *  - La clave temporal (72 h) se pide al proveedor desde el servidor; la contraseña SIP no interviene ni sale nunca.
 *  - En modo simulado no se entrega dirección de script: no se carga el widget real con claves ficticias.
 *  - El historial de llamadas lo escriben los avisos del proveedor (CallsService); el widget NO registra nada por su cuenta.
 *  - Lo que Zadarma no documenta (argumentos 5.º y 6.º, eventos del widget, formato exacto del login) NO se inventa: ver `unconfirmed`.
 */
import { ZadarmaServiceError, type ZadarmaDeps } from "./deps";
import { PbxService } from "./pbx";

export const WEB_PHONE_SCRIPTS = [
  "https://my.zadarma.com/webphoneWebRTCWidget/v8/js/loader-phone-lib.js?v=23",
  "https://my.zadarma.com/webphoneWebRTCWidget/v8/js/loader-phone-fn.js?v=23",
] as const;

export interface WebPhoneSettings { enabled: boolean; extension: string | null; sipAccount: string | null; changedAt: string | null; changedBy: number | null }
export const EMPTY_WEB_PHONE: WebPhoneSettings = { enabled: false, extension: null, sipAccount: null, changedAt: null, changedBy: null };

export function parseWebPhone(v: unknown): WebPhoneSettings {
  const w = (v ?? {}) as Partial<WebPhoneSettings>;
  const ext = typeof w.extension === "string" && /^\d{3}$/.test(w.extension) ? w.extension : null;
  const acc = typeof w.sipAccount === "string" && /^\d{4,10}$/.test(w.sipAccount) ? w.sipAccount : null;
  return { enabled: w.enabled === true && !!ext, extension: ext, sipAccount: acc, changedAt: typeof w.changedAt === "string" ? w.changedAt : null, changedBy: typeof w.changedBy === "number" ? w.changedBy : null };
}

export type WebPhoneSession =
  | { available: false; reason: "off" | "no_extension" | "simulated" | "closed" | "provider"; message: string }
  | { available: true; key: string; login: string; validForHours: 72; scripts: readonly string[] };

export class WebPhoneService {
  private readonly pbx: PbxService;
  constructor(private readonly d: ZadarmaDeps) { this.pbx = new PbxService(d); }

  async settings(): Promise<WebPhoneSettings & { mode: "simulated" | "live"; extensions: Array<{ number: string; name: string }>; unconfirmed: string[] }> {
    const saved = await this.d.store.pbxConfig();
    const { config } = await this.pbx.get();
    return {
      ...parseWebPhone((saved?.config as { webPhone?: unknown } | undefined)?.webPhone), mode: this.d.mode(), extensions: config.extensions.map((e) => ({ number: e.number, name: e.name })),
      unconfirmed: ["Argumentos 5.º y 6.º del widget", "Eventos de JavaScript del widget", "Formato del login (extensión sola o centralita-extensión)", "Dominio de la empresa registrado en Zadarma"],
    };
  }

  /** Enciende/apaga el teléfono web de ESTA empresa y fija su extensión. Solo administración (lo garantiza el router). */
  async configure(input: { enabled: boolean; extension: string | null; sipAccount?: string | null }, actor: number | null): Promise<WebPhoneSettings> {
    const ext = input.extension?.trim() || null;
    const { config } = await this.pbx.get();
    if (input.enabled) {
      if (!ext || !/^\d{3}$/.test(ext)) throw new ZadarmaServiceError("invalid_input", "Elige la extensión del teléfono web.");
      if (!config.extensions.some((e) => e.number === ext)) throw new ZadarmaServiceError("not_found", "Esa extensión no está en tu centralita.");
    }
    const acc = input.sipAccount?.trim() || null;
    if (acc && !/^\d{4,10}$/.test(acc)) throw new ZadarmaServiceError("invalid_input", "La cuenta SIP son solo cifras (4 a 10).");
    const next: WebPhoneSettings = { enabled: input.enabled, extension: ext, sipAccount: acc, changedAt: new Date().toISOString(), changedBy: actor };
    const saved = await this.d.store.pbxConfig();
    const rest = (saved?.config ?? {}) as Record<string, unknown>;
    await this.d.store.savePbxConfig({ ...config, authorization: rest.authorization, webPhone: next }, actor);
    return next;
  }

  /** Sesión del widget para quien está en la Centralita: clave temporal de la extensión fijada. Nunca devuelve contraseñas. */
  async session(): Promise<WebPhoneSession> {
    const s = parseWebPhone(((await this.d.store.pbxConfig())?.config as { webPhone?: unknown } | undefined)?.webPhone);
    if (!s.enabled) return { available: false, reason: "off", message: "El teléfono web no está activado en tu empresa." };
    if (!s.extension) return { available: false, reason: "no_extension", message: "Falta elegir la extensión del teléfono web." };
    if (this.d.mode() === "simulated") return { available: false, reason: "simulated", message: "Modo simulado: el widget real no se carga." };
    if (!this.d.realActionsOpen()) return { available: false, reason: "closed", message: "El teléfono web está cerrado: falta la autorización de esta empresa para el piloto de telefonía." };
    try {
      const k = await this.pbx.webPhoneKey(s.extension, s.sipAccount);
      return { available: true, key: k.key, login: k.login, validForHours: 72, scripts: WEB_PHONE_SCRIPTS };
    } catch (e) {
      if (e instanceof ZadarmaServiceError) return { available: false, reason: "provider", message: e.message };
      throw e;
    }
  }

  /** Identifica a quien llama/recibe contra los contactos de ESTA empresa (la base de datos de la empresa en curso). */
  async identify(number: string): Promise<{ found: boolean; name: string | null; contactRef: string | null; path: string | null }> {
    if (!/^\+?[\d\s-]{6,20}$/.test(number)) throw new ZadarmaServiceError("invalid_input", "Número no válido.");
    const c = await this.d.contactLookup(number).catch(() => null);
    const m = c?.ref.match(/^client:(\d+)$/);
    return c ? { found: true, name: c.name, contactRef: c.ref, path: m ? `/admin/crm/clientes/${m[1]}` : null } : { found: false, name: null, contactRef: null, path: null };
  }
}
