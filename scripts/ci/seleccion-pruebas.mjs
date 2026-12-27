// Selección de pruebas de la validación previa (docs/elephant-source/DESPLIEGUE_RAPIDO.md).
//
// Entrada: la lista de ficheros cambiados (una ruta por línea, stdin) y el árbol de pruebas del repositorio.
// Salida (stdout): líneas `clave=valor` para GITHUB_OUTPUT:
//   modo=completa|afectadas|documentacion     motivo=<texto>
//   relacionados=<ficheros de código para `vitest related`, separados por espacios>
//   unitarias=<pruebas sin base de datos que se añaden siempre>       mysql=<pruebas con base de datos afectadas>
// Ante cualquier duda (entrada vacía, ruta rara, cambio de alcance global) el modo es `completa`.
import fs from "node:fs";
import path from "node:path";
import { DOCS_LEIDOS_POR_PRUEBAS } from "./docsOnly.mjs";

/** Cambios cuyo alcance no se puede acotar: validación completa. */
const GLOBAL = [
  /^package\.json$/, /^pnpm-lock\.yaml$/, /^pnpm-workspace\.yaml$/, /^tsconfig[^/]*\.json$/, /^vite[^/]*\.config\.[mc]?ts$/, /^vitest\.config\.[mc]?ts$/,
  /^drizzle\//, /^drizzle\.config\.ts$/, /^db\//, /^\.github\//, /^scripts\//, /^deploy\//, /^Dockerfile/, /^railway\./, /^patches\//,
  /^server\/_core\//, /^server\/testSetup\.ts$/, /^server\/authGuard\.ts$/, /^server\/db\.ts$/, /^server\/migrationRunner/,
];

/** Zonas con comportamiento que hay que probar siempre que cambien, importen lo que importen. */
export const DOMINIOS = [
  {
    nombre: "venta online (carrito, checkout y cobro de la tienda)",
    si: [/^server\/routers\.ts$/, /testSale/i, /checkout/i, /^server\/(stripe|paymentsConnect)\//, /shopOrders/i, /editionPurchase/i, /recurringSessions/i,
      /^client\/src\/(pages\/(ProductDetail|Checkout|Shop)\.tsx|components\/CartDrawer\.tsx|contexts\/CartContext)/, /^shared\/(storefront|offerMode|purchaseState|supplementCart)\.ts$/],
    unitarias: ["server/testSale.test.ts", "server/circuitoVentaOnline.test.ts", "server/compraConvocatoria.test.ts"],
  },
];

const CODIGO = /\.(ts|tsx|mjs|cjs|js|json)$/;
const SOLO_DOC = /^docs\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.md$/;
const RUTA = /^[\w@.\-/ ()\[\]áéíóúñÁÉÍÓÚÑ]+$/;
export const MAX_CAMBIOS = 80;

const nombreSin = (f) => path.posix.basename(f).replace(/\.(test\.)?[a-z]+$/, "");

/**
 * @param {string[]} cambios rutas cambiadas
 * @param {{ pruebas: string[], leer: (f: string) => string, existe: (f: string) => boolean }} repo
 */
export function seleccionar(cambios, repo) {
  const completa = (motivo) => ({ modo: "completa", motivo, relacionados: [], unitarias: [], mysql: [] });
  const files = cambios.map((c) => c.trim()).filter(Boolean);
  if (files.length === 0) return completa("sin cambios detectables");
  if (files.length > MAX_CAMBIOS) return completa(`demasiados ficheros (${files.length})`);
  const rara = files.find((f) => !RUTA.test(f) || f.includes(".."));
  if (rara) return completa(`ruta no reconocida: ${rara}`);
  if (files.every((f) => SOLO_DOC.test(f) && !Object.hasOwn(DOCS_LEIDOS_POR_PRUEBAS, f))) return { modo: "documentacion", motivo: "solo documentación no ejecutable", relacionados: [], unitarias: [], mysql: [] };
  const global = files.find((f) => GLOBAL.some((re) => re.test(f)));
  if (global) return completa(`cambio de alcance global: ${global}`);

  const unitarias = new Set();
  const mysql = new Set();
  const añadir = (t) => {
    if (!repo.existe(t)) return;
    (/\.mysql\.test\.ts$/.test(t) ? mysql : unitarias).add(t);
  };
  for (const f of files) if (/\.test\.ts$/.test(f)) añadir(f);
  for (const f of files) if (Object.hasOwn(DOCS_LEIDOS_POR_PRUEBAS, f)) añadir(DOCS_LEIDOS_POR_PRUEBAS[f]);
  for (const d of DOMINIOS) if (files.some((f) => d.si.some((re) => re.test(f)))) d.unitarias.forEach(añadir);
  // Pruebas que importan o leen un fichero cambiado (muchas comprueban el código fuente y no lo importan)
  const nombres = files.filter((f) => CODIGO.test(f) && !/\.test\.ts$/.test(f)).map(nombreSin).filter((n) => n.length > 3 && n !== "index");
  const muyComun = new Set(["routers", "schema", "types", "utils", "config"]);
  const buscados = nombres.filter((n) => !muyComun.has(n));
  if (buscados.length) {
    const re = new RegExp(`(?:/|\\b)(?:${buscados.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?:\\.tsx?|["'\`])`);
    for (const t of repo.pruebas) if (re.test(repo.leer(t))) añadir(t);
  }
  const relacionados = files.filter((f) => CODIGO.test(f) && !/\.test\.ts$/.test(f) && repo.existe(f));
  return { modo: "afectadas", motivo: `${files.length} fichero(s) acotados`, relacionados, unitarias: [...unitarias].sort(), mysql: [...mysql].sort() };
}

function listarPruebas(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.posix.join(dir, e.name);
    if (e.isDirectory()) out.push(...listarPruebas(p));
    else if (/\.test\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

async function main() {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  const r = seleccionar(raw.split("\n"), { pruebas: listarPruebas("server"), leer: (f) => fs.readFileSync(f, "utf8"), existe: (f) => fs.existsSync(f) });
  const linea = (k, v) => console.log(`${k}=${Array.isArray(v) ? v.map((x) => (/[ ()\[\]]/.test(x) ? `"${x}"` : x)).join(" ") : v}`);
  linea("modo", r.modo);
  linea("motivo", r.motivo);
  linea("relacionados", r.relacionados);
  linea("unitarias", r.unitarias);
  linea("mysql", r.mysql);
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) main().catch((e) => { console.log("modo=completa"); console.log(`motivo=error en la selección: ${e.message}`); });
