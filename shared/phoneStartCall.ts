/** Estados de la acción compartida «Llamar con Elephant Voice» (ver client/src/pages/admin/telefonia/startCall.ts). */
export type StartCallStatus =
  | "loading"
  | "voice_not_contracted"
  | "pending_setup"
  | "no_extension"
  | "no_permission"
  | "provider_issue"
  | "ready";

/** Estado de la acción a partir de los datos reales (sin inferir nada del widget). Pura para poder probarla. */
export function resolveStartCallStatus(i: {
  contracted: boolean | "loading";
  session: { available: boolean; reason?: string } | undefined;
  sessionError: { code?: string } | null;
}): StartCallStatus {
  if (i.contracted === "loading") return "loading";
  if (!i.contracted) return "voice_not_contracted";
  if (i.sessionError) return i.sessionError.code === "FORBIDDEN" || i.sessionError.code === "UNAUTHORIZED" ? "no_permission" : "provider_issue";
  if (!i.session) return "loading";
  if (i.session.available) return "ready";
  if (i.session.reason === "no_extension") return "no_extension";
  if (i.session.reason === "provider") return "provider_issue";
  return "pending_setup"; // off / closed / simulated: el teléfono web no está activado o autorizado todavía
}

