/**
 * Dirección de un fichero de la biblioteca tal como se entrega al editor y al agente.
 * Subidas antiguas (o hechas sin la dirección pública de la empresa a mano) quedaron guardadas con el host técnico de la
 * instalación (`APP_URL`), que no sirve las imágenes de la empresa. En multiempresa, esa dirección se entrega como la ruta
 * de la propia web (`/files/<id>/<nombre>`); cualquier otra dirección se devuelve intacta. No escribe nada en la base de datos.
 */
export function mediaUrlForOutput(url: string, installationOrigin: string | undefined, multiTenant: boolean): string {
  if (!multiTenant || !installationOrigin) return url;
  const origin = installationOrigin.trim().replace(/\/+$/, "");
  if (!origin || !url.startsWith(`${origin}/files/`)) return url;
  return url.slice(origin.length);
}
