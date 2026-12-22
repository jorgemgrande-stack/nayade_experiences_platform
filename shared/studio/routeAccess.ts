/**
 * Quién puede abrir Elephant Studio (/admin/studio/*) en la interfaz. Solo presentación: el servidor autoriza cada operación.
 * Mismo criterio que el menú del panel (entrada «Elephant Studio»: roles ["admin"]) y la misma excepción que el servidor
 * (sesión corporativa de Mi Big Elephant con capacidades de Studio). No define permisos nuevos.
 */
export type StudioRouteAccess = "allowed" | "denied" | "loading";

export const STUDIO_NAV_ROLES: readonly string[] = ["admin"];

export const STUDIO_SERVER_PERMISSION = "settings.manage";

export function studioRouteAccess(o: {
  role: string | null | undefined;
  /** Respuesta de cms.studioPermissions; undefined mientras carga o si falló. */
  corporate: { restricted: boolean } | undefined;
  corporateSettled: boolean;
  /** Respuesta de auth.myPermissions (la misma que usa el servidor para settings.manage); undefined mientras carga o si falló. */
  permissions?: readonly string[] | undefined;
  permissionsSettled?: boolean;
  /** auth.myPermissions falló: el servidor sigue siendo la autoridad, no se convierte el fallo en «sin acceso». */
  permissionsFailed?: boolean;
}): StudioRouteAccess {
  if (o.role && STUDIO_NAV_ROLES.includes(o.role)) return "allowed";
  if (!o.corporateSettled || o.permissionsSettled === false) return "loading";
  if (o.permissions?.includes(STUDIO_SERVER_PERMISSION)) return "allowed";
  if (o.corporate?.restricted) return "allowed";
  if (o.permissionsFailed) return "allowed";
  return "denied";
}
