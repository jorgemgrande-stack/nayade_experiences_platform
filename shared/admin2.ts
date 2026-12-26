/**
 * Big Elephant Admin 2.0: activación de la nueva interfaz del administrador (lógica pura, sin React).
 *
 * La interfaz nueva es una capa visual aditiva y reversible: nada de lo funcional depende de ella. Se decide, por orden de
 * prioridad, así (la primera fuente que opina gana):
 *
 *  1. `?be=1` / `?be=0` en la dirección: laboratorio y revisiones; se recuerda en el navegador.
 *  2. La preferencia de la persona en este navegador (`be.admin2` = 1 | 0).
 *  3. El ajuste de la empresa `admin_ui_version` (= "2"), que llega por `config.getPublicSettings` como cualquier ajuste público.
 *  4. Apagada (la interfaz de siempre).
 *
 * PILOTO: mientras dure, la interfaz solo puede ENCENDERSE en las empresas de ADMIN2_PILOT_TENANTS. El servidor oculta el ajuste
 * y rechaza encenderlo en las demás, y la dirección / el navegador solo pueden forzar el encendido en un entorno de laboratorio
 * (localhost); en producción solo pueden apagarla.
 *
 * Apagar es siempre posible sin perder datos: basta quitar el ajuste de la empresa o forzar `?be=0`.
 */
export const ADMIN2_SETTING_KEY = "admin_ui_version";
export const ADMIN2_LOCAL_KEY = "be.admin2";
export const ADMIN2_QUERY_PARAM = "be";
/** Valor del ajuste de la empresa que enciende la interfaz nueva. */
export const ADMIN2_ON_VALUE = "2";
/** Valor del ajuste que la apaga a propósito en una empresa del piloto (sin ajuste, el piloto la tiene encendida). */
export const ADMIN2_OFF_VALUE = "0";
/** Atributo que se pone en <html> mientras la interfaz nueva está activa (todos los estilos nuevos cuelgan de él). */
export const ADMIN2_ATTRIBUTE = "data-be-admin";
/** Marca pública (no se guarda): el servidor la añade a getPublicSettings solo en las empresas del piloto, para ofrecer la primera activación desde la interfaz anterior. */
export const ADMIN2_PILOT_MARKER_KEY = "admin_ui_pilot";

/** Empresas en las que se puede encender la interfaz nueva (piloto interno). */
export const ADMIN2_PILOT_TENANTS: readonly string[] = ["big-elephant"];
export const admin2AllowedForTenant = (tenantId: string | null | undefined): boolean => ADMIN2_PILOT_TENANTS.includes((tenantId ?? "").trim().toLowerCase());
/**
 * Valor efectivo del ajuste que ve el cliente. En las empresas del piloto la interfaz nueva es la predeterminada: solo un «0» explícito
 * (apagado a propósito) la desactiva. En las demás empresas el ajuste no existe para el cliente.
 */
export const admin2EffectiveSetting = (tenantId: string | null | undefined, stored: string | null | undefined): string | undefined =>
  admin2AllowedForTenant(tenantId) ? ((stored ?? "").trim() === ADMIN2_OFF_VALUE ? ADMIN2_OFF_VALUE : ADMIN2_ON_VALUE) : undefined;
/** ¿Es un entorno de laboratorio donde la dirección / el navegador pueden forzar el encendido? */
export const isAdmin2LabHost = (hostname: string): boolean => /^(localhost|[a-z0-9-]+\.localhost|127\.0\.0\.1|\[::1\])$/.test(hostname);

export type Admin2Source = "query" | "local" | "company" | "off";
export interface Admin2Decision {
  active: boolean;
  source: Admin2Source;
}

const flag = (v: string | null | undefined): boolean | null => (v === "1" ? true : v === "0" ? false : null);

export function resolveAdmin2(input: { query?: string | null; local?: string | null; company?: string | null; allowForceOn?: boolean }): Admin2Decision {
  const allow = input.allowForceOn ?? true;
  // Fuera del laboratorio, un «1» de la dirección o del navegador no cuenta (no se puede saltar el piloto); un «0» siempre.
  const q = flag(input.query);
  if (q !== null && (q === false || allow)) return { active: q, source: "query" };
  const l = flag(input.local);
  if (l !== null && (l === false || allow)) return { active: l, source: "local" };
  if ((input.company ?? "").trim() === ADMIN2_ON_VALUE) return { active: true, source: "company" };
  return { active: false, source: "off" };
}
