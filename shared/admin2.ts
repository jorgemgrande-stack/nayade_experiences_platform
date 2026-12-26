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
 * PREDETERMINADA PARA TODAS LAS EMPRESAS (Dirección, 26/12/2026): el servidor da «2» a toda empresa, existente o nueva, sin que haga falta
 * `?be=1`, ningún interruptor ni una primera activación. Solo se respeta una desactivación explícita de contingencia:
 *   - por persona y navegador: `?be=0` (o la preferencia `be.admin2` = 0);
 *   - por empresa: el ajuste `admin_ui_version` = "0" (acción de administración `config.setAdminUiVersion`, también desde la interfaz anterior);
 *   - global, sin desplegar código: la variable de entorno del Core ADMIN2_GLOBAL_OFF=1 (el servidor da "0" a todas las empresas y rechaza
 *     encenderla por empresa mientras esté puesta). Quitarla la restablece.
 * La dirección / el navegador solo pueden forzar el ENCENDIDO en un entorno de laboratorio (localhost); en producción solo pueden apagarla.
 * No hay migración: el ajuste vive en system_settings (tabla de todas las empresas) y no existe hasta que alguien apaga la interfaz.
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
/** Marca pública (no se guarda): el servidor la añade a getPublicSettings (salvo desactivación global) para que la interfaz anterior ofrezca volver a la nueva a quien la apagó. */
export const ADMIN2_PILOT_MARKER_KEY = "admin_ui_pilot";

/** Interruptor global de contingencia (variable de entorno del Core ADMIN2_GLOBAL_OFF): «1», «true» o «si» apagan la interfaz nueva en TODAS las empresas. */
export const ADMIN2_GLOBAL_OFF_ENV = "ADMIN2_GLOBAL_OFF";
export const isAdmin2GloballyOff = (env: Record<string, string | undefined>): boolean => ["1", "true", "si", "sí"].includes((env[ADMIN2_GLOBAL_OFF_ENV] ?? "").trim().toLowerCase());
/** ¿Se puede ENCENDER la interfaz nueva en una empresa? Siempre, salvo la desactivación global de contingencia. */
export const admin2CanEnable = (globalOff: boolean): boolean => !globalOff;
/**
 * Valor efectivo del ajuste que ve el cliente. La interfaz nueva es la predeterminada de toda empresa: solo la desactivación global o un «0»
 * explícito de la empresa (apagada a propósito) la desactivan. Cualquier otro valor guardado (vacío, antiguo, «2») equivale a encendida.
 */
export const admin2EffectiveSetting = (stored: string | null | undefined, globalOff = false): string =>
  globalOff || (stored ?? "").trim() === ADMIN2_OFF_VALUE ? ADMIN2_OFF_VALUE : ADMIN2_ON_VALUE;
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
