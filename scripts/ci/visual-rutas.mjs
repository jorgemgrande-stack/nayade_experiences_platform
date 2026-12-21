/** Lectura de rutas /admin del validador visual (entrada `rutas` y fichero `rutas_fichero`). Sin dependencias, probada en scripts/ci/selftest. */
// Git Bash (MSYS) en Windows reescribe un argumento que empieza por «/» (p. ej. `gh -f rutas=/admin/x`) a «C:/Program Files/Git/admin/x».
// Se deshace aquí (la primera ruta de cada entrada llegaba así y se descartaba). Defensa; la causa está en el shell del que lanza (MSYS_NO_PATHCONV=1).
const MSYS = /[A-Za-z]:[\\/](?:Program Files(?: \(x86\))?|Archivos de programa(?: \(x86\))?)[\\/]Git(?=[\\/])/gi;
const limpiar = (t) => String(t ?? "").replace(/\uFEFF/g, "").replace(MSYS, "").replace(/^\s*rutas=/i, "");
export const hayPrefijoMsys = (t) => MSYS.test(String(t ?? "")) && ((MSYS.lastIndex = 0), true);
export function parseRutasFichero(texto) {
  return limpiar(texto).split(/\r?\n/).map((l) => l.replace(/#.*/, "").trim()).filter((x) => x.startsWith("/"));
}
export function parseRutasLista(texto) {
  return limpiar(texto).split(/[\s,]+/).map((x) => x.replace(/^["']|["']$/g, "")).filter((x) => x.startsWith("/"));
}
/** Une fichero y lista sin duplicados, conservando el orden. */
export function unirRutas(fromFile, fromList) {
  return [...new Set([...fromFile, ...fromList])];
}
/** «/admin/a=>/admin/b»: se pide /admin/a y se declara esperada la redirección a /admin/b (no cuenta como defecto). */
export function rutaConRedireccion(entrada) {
  const [path, destino] = String(entrada).split("=>").map((x) => x.trim());
  return destino?.startsWith("/") ? { path, expect: new RegExp("^" + destino.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(/|$|\\?|#)") } : { path: entrada };
}
