/** Lectura de rutas /admin del validador visual (entrada `rutas` y fichero `rutas_fichero`). Sin dependencias, probada en scripts/ci/selftest. */
export function parseRutasFichero(texto) {
  return String(texto ?? "").replace(/^\uFEFF/, "").split(/\r?\n/).map((l) => l.replace(/\uFEFF/g, "").replace(/#.*/, "").trim()).filter((x) => x.startsWith("/"));
}
export function parseRutasLista(texto) {
  return String(texto ?? "").replace(/\uFEFF/g, "").split(/[\s,]+/).map((x) => x.replace(/^["']|["']$/g, "")).filter((x) => x.startsWith("/"));
}
/** Une fichero y lista sin duplicados, conservando el orden. */
export function unirRutas(fromFile, fromList) {
  return [...new Set([...fromFile, ...fromList])];
}
