/**
 * Elephant Studio — bloque «Prueba gratuita» (shared/trialSignup.ts): a qué plano de control habla la web de esta empresa.
 *
 * El alta, la verificación del correo, la empresa, el plan en prueba (15 días, sin tarjeta), el acceso inicial y los
 * correos son del plano de control (`/cp/v1/public/trial`, server/trials/api.ts). Aquí solo se decide SI esta empresa
 * puede ofrecer el alta y cuál es la dirección pública de ese plano; la API pública no lleva credenciales.
 *
 *  - `STUDIO_TRIAL_CP_URL`: dirección pública del plano de control (`https://…/cp/v1/public`), solo https
 *    (http únicamente en el propio equipo, para el laboratorio). Sin ella, el bloque no ofrece el alta.
 *  - `STUDIO_TRIAL_TENANT_IDS`: empresas (identificadores, separados por comas) cuyas páginas pueden ofrecerla. Vacío:
 *    ninguna. La prueba es un producto de Big Elephant: otra empresa no puede dar de alta pruebas en su plano de control.
 */
import { safeEndpoint } from "../../shared/trialSignup";

export interface StudioTrialConfig {
  /** Dirección pública del plano de control; null si esta empresa no puede ofrecer el alta */
  endpoint: string | null;
}

export function resolveTrialEndpoint(env: Record<string, string | undefined>, tenantId: string): StudioTrialConfig {
  const allowed = (env.STUDIO_TRIAL_TENANT_IDS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (!allowed.includes(tenantId)) return { endpoint: null };
  return { endpoint: safeEndpoint(env.STUDIO_TRIAL_CP_URL) };
}
