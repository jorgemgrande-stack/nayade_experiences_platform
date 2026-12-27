/**
 * Importación por lotes de Elephant Studio (subcomando `batch` de scripts/studio/import.ts). Ver docs/studio/importacion.md §8.
 *
 *   batch validate <carpeta|ficheros...>                                  validación conjunta (sin red ni BD)
 *   batch rehearse <carpeta|ficheros...> --tenant T [--only slug]         ensayo general: no escribe nada
 *   batch apply    <carpeta|ficheros...> --tenant T --actor "Nombre" --state lote.json
 *                  [--only slug] [--batch-size N] [--no-stop-on-error] [--no-pilot-required]
 *   batch status   --state lote.json [--only slug]                        resultado por ficha (sin BD)
 *   batch verify   --tenant T --state lote.json [--only slug]             relee y compara hashes
 * Comunes: --report-json ruta --report-md ruta --dsn-env VAR
 *
 * Solo borradores: `--publish` y `--overwrite` no existen en este modo y se rechazan. Código de salida: 0 correcto,
 * 1 con incidencias/bloqueos, 2 uso incorrecto.
 */
import fs from "node:fs";
import path from "node:path";
import type { BatchInput, BatchState } from "../../server/studioImport/batch";

const VALUE_FLAGS = new Set(["--tenant", "--actor", "--state", "--only", "--batch-size", "--report-json", "--report-md", "--dsn-env"]);
const BOOL_FLAGS = new Set(["--no-stop-on-error", "--no-pilot-required"]);

function die(msg: string): never {
  console.error(msg);
  process.exit(2);
}

export function parseBatchArgs(argv: string[]): { sub: string; pos: string[]; opt: Record<string, string>; bool: Set<string> } {
  const [sub = "", ...rest] = argv;
  const pos: string[] = [];
  const opt: Record<string, string> = {};
  const bool = new Set<string>();
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--publish" || a === "--overwrite" || a === "--apply") die(`${a} no existe en el modo por lotes: solo se importan borradores (use «batch apply»)`);
    if (BOOL_FLAGS.has(a)) bool.add(a);
    else if (VALUE_FLAGS.has(a)) {
      if (i + 1 >= rest.length) die(`Falta el valor de ${a}`);
      opt[a] = rest[++i];
    } else if (a.startsWith("--")) die(`Opción desconocida: ${a}`);
    else pos.push(a);
  }
  return { sub, pos, opt, bool };
}

/** Carpeta (documento-*.json, o todos los .json si no hay ninguno con ese prefijo) o lista de ficheros. */
export function collectInputs(paths: string[]): BatchInput[] {
  const files: string[] = [];
  for (const p of paths) {
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
      const all = fs.readdirSync(p).filter((f) => f.toLowerCase().endsWith(".json")).sort();
      const docs = all.filter((f) => f.startsWith("documento-"));
      files.push(...(docs.length ? docs : all).map((f) => path.join(p, f)));
    } else files.push(p);
  }
  return files.map((file) => {
    try {
      return { file, raw: JSON.parse(fs.readFileSync(file, "utf8")) as unknown };
    } catch (e) {
      return { file, raw: undefined, readError: e instanceof Error ? e.message : String(e) };
    }
  });
}

export function loadState(file: string | undefined): BatchState | null {
  if (!file || !fs.existsSync(file)) return null;
  try {
    const s = JSON.parse(fs.readFileSync(file, "utf8")) as BatchState;
    if (s.version !== 1 || !s.docs) throw new Error("formato de estado desconocido");
    return s;
  } catch (e) {
    return die(`No se puede leer el estado del lote ${file}: ${e instanceof Error ? e.message : e}`);
  }
}

/** Escritura atómica: un corte a mitad no deja un estado a medias. */
export function saveState(file: string, s: BatchState): void {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
  fs.renameSync(tmp, file);
}

export async function runBatchCli(argv: string[], connect: (tenant: string, dsnEnv?: string) => Promise<void>): Promise<void> {
  const { sub, pos, opt, bool } = parseBatchArgs(argv);
  const B = await import("../../server/studioImport/batch");
  const tenant = opt["--tenant"];
  const state = loadState(opt["--state"]);
  const batchSize = opt["--batch-size"] ? Number(opt["--batch-size"]) : undefined;
  if (batchSize !== undefined && (!Number.isInteger(batchSize) || batchSize < 1)) die("--batch-size debe ser un entero positivo");
  let report: import("../../server/studioImport/batch").BatchReport;
  let needsDb = false;

  switch (sub) {
    case "validate":
      if (!pos.length) die("Indique la carpeta o los ficheros del lote");
      report = B.validateBatch(collectInputs(pos), { tenant: tenant ?? "-" });
      break;
    case "status":
      if (!state) die("Indique --state con un fichero de estado existente");
      report = B.batchStatus(state, opt["--only"]);
      break;
    case "rehearse":
    case "apply":
    case "verify": {
      if (!tenant) die("Indique --tenant <empresa>");
      if (sub !== "verify" && !pos.length) die("Indique la carpeta o los ficheros del lote");
      if (sub === "apply" && !opt["--state"]) die("«batch apply» exige --state <ruta> (permite reanudar y verificar)");
      if (sub === "apply" && !opt["--actor"]) die("«batch apply» exige --actor \"Nombre\": identifica al operador real");
      if (sub === "verify" && !state) die("«batch verify» exige --state con el estado de un lote ya aplicado");
      needsDb = true;
      await connect(tenant, opt["--dsn-env"]);
      const inputs = sub === "verify" ? [] : collectInputs(pos);
      const actor = opt["--actor"] ?? `cli:${process.env.USERNAME ?? process.env.USER ?? "operador"}`;
      report = await B.withStudioBatchDeps(tenant, async (deps) => {
        if (sub === "rehearse") return B.rehearseBatch(inputs, deps, { tenant, actor, only: opt["--only"], state });
        if (sub === "verify") return B.verifyBatch(state!, deps, { tenant, actor, only: opt["--only"] });
        const stateFile = opt["--state"]!;
        const res = await B.applyBatch(inputs, deps, {
          tenant, actor, only: opt["--only"], batchSize, state, stopOnError: !bool.has("--no-stop-on-error"), requirePilot: !bool.has("--no-pilot-required"),
          persist: (s) => saveState(stateFile, s),
        });
        if (res.report.documents.length || fs.existsSync(stateFile) || Object.keys(res.state.docs).length) saveState(stateFile, res.state);
        return res.report;
      });
      break;
    }
    default:
      return die(`Orden de lote desconocida: «${sub}» (validate, rehearse, apply, status, verify)`);
  }

  const jsonPath = opt["--report-json"];
  const mdPath = opt["--report-md"];
  for (const f of [jsonPath, mdPath]) if (f) fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true });
  if (jsonPath) fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));
  if (mdPath) fs.writeFileSync(mdPath, B.batchReportToMarkdown(report));
  if (!jsonPath && !mdPath) console.log(B.batchReportToMarkdown(report));
  if (sub === "rehearse") console.error("[ensayo] No se ha escrito nada.");
  if (needsDb) {
    const { closeAllDatabases } = await import("../../server/_core/dbRegistry");
    await closeAllDatabases();
  }
  process.exit(report.ok ? 0 : 1);
}
