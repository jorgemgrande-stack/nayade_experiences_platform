/**
 * Comprobación previa para «Conectar con Meta» (Embedded Signup) con empresas externas. Solo mira QUÉ variables de la
 * plataforma están definidas (nunca sus valores) y devuelve lo que falta, para que Dirección lo confirme en Railway.
 * No llama a Meta ni escribe nada.
 */
import { metaPlatform } from "./metaSignup";

export interface SignupReadinessItem {
  key: string;
  ok: boolean;
  /** Qué falta y quién lo aporta. */
  hint: string;
}

export interface SignupReadiness {
  /** La ventana de Meta puede abrirse (app y configuración definidas). */
  platformReady: boolean;
  /** Empresas con el botón abierto: ninguna, algunas, o todas (`*`). */
  scope: "none" | "some" | "all";
  items: SignupReadinessItem[];
}

export function signupReadiness(env: Record<string, string | undefined> = process.env): SignupReadiness {
  const has = (k: string) => !!(env[k] ?? "").trim();
  const p = metaPlatform(env);
  const scope = !p || p.tenants.size === 0 ? "none" : p.tenants.has("*") ? "all" : "some";
  const items: SignupReadinessItem[] = [
    { key: "ES_WA_APP_ID", ok: has("ES_WA_APP_ID"), hint: "Identificador de la app de Meta (numérico). Lo aporta Dirección tras la aprobación de Meta." },
    { key: "ES_WA_APP_SECRET", ok: has("ES_WA_APP_SECRET"), hint: "Secreto de la app de Meta. Solo se carga en Railway; nunca en el repositorio." },
    { key: "ES_WA_SIGNUP_CONFIG_ID", ok: has("ES_WA_SIGNUP_CONFIG_ID"), hint: "Configuración de «Inicio de sesión para empresas» creada en Meta (numérica)." },
    { key: "ES_WA_SIGNUP_ORIGIN", ok: !!p?.origin, hint: "Dominio central https:// autorizado en Meta donde se abre la ventana (sin él, el de cada empresa, que Meta debe autorizar uno a uno)." },
    { key: "ES_WA_SIGNUP_TENANTS", ok: scope !== "none", hint: "Empresas con el botón abierto: empezar por una piloto, nunca «*» de entrada." },
  ];
  return { platformReady: !!p, scope, items };
}
