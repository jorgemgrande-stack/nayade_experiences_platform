/**
 * Elephant Studio — bloque «Prueba gratuita» (shared/trialSignup.ts): a qué plano de control habla la web de esta empresa.
 *
 * El alta, la verificación del correo, la empresa, el plan en prueba, el acceso inicial y los correos son del plano de control
 * (`/cp/v1/public/trial`, server/trials/api.ts). Aquí solo se decide SI esta empresa puede ofrecer el alta y cuál es la
 * dirección pública de ese plano; la API pública no lleva credenciales. Todo es configuración (nada de empresas fijas en código):
 *
 *  - `STUDIO_TRIAL_ENDPOINTS` (NUEVO, reutilizable): JSON `{"<empresa>": "https://…/cp/v1/public"}`; cada empresa apunta a SU
 *    plano de control. Tiene prioridad sobre las dos siguientes.
 *  - `STUDIO_TRIAL_CP_URL` + `STUDIO_TRIAL_TENANT_IDS` (forma original): una dirección común y la lista de empresas (separadas por
 *    comas) que pueden ofrecerla. Vacío: ninguna.
 *  - `STUDIO_TRIAL_SIMULATE_TENANT_IDS` (NUEVO, laboratorio): empresas cuyo bloque recorre el flujo COMPLETO con un plano de control
 *    simulado en el navegador (shared/trialSimulator.ts): no sale ninguna petición, no se crea nada ni se envía ningún correo.
 *    Solo es para pruebas de aceptación; una empresa con la simulación activa nunca habla con el plano real.
 *
 * Solo https (http únicamente en el propio equipo, para el laboratorio).
 */
import { safeEndpoint } from "../../shared/trialSignup";

export interface StudioTrialConfig {
  /** Dirección pública del plano de control; null si esta empresa no puede ofrecer el alta (o está en simulación) */
  endpoint: string | null;
  /** Modo laboratorio: el navegador simula el plano de control; nunca coexiste con un `endpoint` real */
  simulate: boolean;
}

const list = (v: string | undefined) => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);

/** Mapa empresa → dirección, de `STUDIO_TRIAL_ENDPOINTS`; un JSON roto o con valores no válidos no activa nada. */
function endpointMap(raw: string | undefined): Record<string, string> {
  if (!raw?.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const safe = safeEndpoint(v);
      if (safe && /^[A-Za-z0-9_.-]{1,64}$/.test(k)) out[k] = safe;
    }
    return out;
  } catch {
    return {};
  }
}

export function resolveTrialEndpoint(env: Record<string, string | undefined>, tenantId: string): StudioTrialConfig {
  if (list(env.STUDIO_TRIAL_SIMULATE_TENANT_IDS).includes(tenantId)) return { endpoint: null, simulate: true };
  const own = endpointMap(env.STUDIO_TRIAL_ENDPOINTS)[tenantId];
  if (own) return { endpoint: own, simulate: false };
  if (!list(env.STUDIO_TRIAL_TENANT_IDS).includes(tenantId)) return { endpoint: null, simulate: false };
  return { endpoint: safeEndpoint(env.STUDIO_TRIAL_CP_URL), simulate: false };
}
