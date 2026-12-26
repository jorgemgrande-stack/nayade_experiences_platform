/** Carga el escenario base y, encima, cualquier `ref-*.mjs` de esta carpeta (fixtures de los otros agentes, orden alfabético). */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { NOMBRES_ESCENARIO } from "./escenarios.mjs";

const carpeta = path.dirname(fileURLToPath(import.meta.url));
export { NOMBRES_ESCENARIO };

export async function cargarEscenario(id) {
  // Con marca de tiempo: al cambiar de escenario se releen los fixtures editados sin reiniciar el servidor
  const { construirEscenario } = await import(pathToFileURL(path.join(carpeta, "escenarios.mjs")).href + "?t=" + Date.now());
  const esc = construirEscenario(id);
  const extras = fs.readdirSync(carpeta).filter((n) => /^ref-.*\.mjs$/.test(n)).sort();
  for (const n of extras) {
    const mod = await import(pathToFileURL(path.join(carpeta, n)).href + "?t=" + Date.now());
    const aporte = typeof mod.default === "function" ? mod.default(esc) : mod.default;
    Object.assign(esc.fixtures, aporte ?? {});
    esc.extras = [...(esc.extras ?? []), n];
  }
  return esc;
}
