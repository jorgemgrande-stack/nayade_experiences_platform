/**
 * Importación remota de contenidos de Elephant Studio desde restore-drill (orden `studio-import` de backup-job).
 *
 * El repositorio de Core es PÚBLICO y el registro del flujo de GitHub también: aquí NO se imprime ningún título, texto, slug,
 * URL ni nombre de fichero de los documentos. La salida son solo recuentos, identificadores de lote y huellas. Los documentos,
 * el estado y los informes detallados viven CIFRADOS (BACKUP_KEYS) en un prefijo privado del bucket de copias de Railway
 * (`studio-import/<empresa>/…`), al que solo accede el servicio restore-drill. Ver docs/runbooks/STUDIO_IMPORT_REMOTO.md.
 *
 * Garantías fijas en el código (no hay opción para cambiarlas):
 *  - empresa `big-elephant` y operador fijos; solo borradores nuevos (el motor por lotes no recibe publish ni overwrite);
 *  - nada se escribe sin un ensayo previo registrado para la misma huella (documentos + commit + empresa);
 *  - el piloto exige 1 documento, exactamente 1 página creada y 0 errores; los lotes exigen un piloto correcto y son de ≤ 8 fichas;
 *  - la reversión solo retira páginas creadas por el lote, sin publicar y sin editar a mano.
 */
import crypto from "node:crypto";
import type { BackupStorage } from "../_core/ops/backupStorage";
import { decryptBuffer, encryptBuffer, type Keyring } from "../_core/ops/backupCrypto";
import { pageStateHash, type ImportDeps } from "../studioImport/engine";
import type { BatchInput, BatchReport, BatchState, PreparedDoc, VerifyReport } from "../studioImport/batch";

export const STUDIO_TENANT = "big-elephant";
export const STUDIO_ACTOR = "Claude Migración (orden de Dirección 21/12)";
export const STUDIO_BATCH_SIZE = 8;
const MAX_FILES = 60;
const NAME_RE = /^[A-Za-z0-9._-]{1,120}\.json$/;
/** Segunda carpeta de la fuente privada (`--set=adicionales`): prefijo, paquete, huella, estado y reversión PROPIOS e independientes; sin piloto. */
export const STUDIO_SET = "adicionales";
export const STUDIO_SET_DIR = "studio-import-privado-adicionales";
const keysOf = (set?: StudioSet) => {
  const PREFIX = set ? `studio-import/${STUDIO_TENANT}/${set}` : `studio-import/${STUDIO_TENANT}`;
  return {
    manifest: `${PREFIX}/paquete.json`,
    doc: (name: string) => `${PREFIX}/docs/${name}`,
    state: `${PREFIX}/estado.json`,
    rehearsal: (hash: string) => `${PREFIX}/ensayos/${hash}.json`,
    report: (id: string) => `${PREFIX}/informes/${id}.json`,
    /** Bandeja de entrada: documentos en claro depositados por Dirección en el bucket privado; `preparar` los cifra y los borra. */
    tray: `${PREFIX}/bandeja/`,
  };
};
type Keys = ReturnType<typeof keysOf>;

export type StudioSet = typeof STUDIO_SET;
export type StudioOp = "preparar" | "validar" | "ensayo" | "piloto" | "lote" | "verificar" | "estado" | "revertir" | "piloto-completo" | "lotes";

export interface StudioParams {
  op: StudioOp;
  apply: boolean;
  sha?: string;
  planHash?: string;
  sourceRef?: string;
  /** `preparar`: huella de documentos autorizada (sha256sum de los .json); si no coincide, no se copia nada. */
  docsHash?: string;
  lote?: string;
  /** Segunda carpeta de documentos (sin piloto); sin valor = la carpeta original con su piloto. */
  set?: StudioSet;
}

export interface SourceFile {
  name: string;
  data: Buffer;
}

export interface StudioIO {
  storage: BackupStorage;
  ring: Keyring;
  /** Lee los documentos de la fuente privada en un commit concreto (solo `preparar`). */
  fetchSource: (ref: string, dir?: string) => Promise<SourceFile[]>;
  /** ¿El proceso corre en modo multiempresa? Si no, las operaciones con la BD se rechazan (nunca se asigna el modo desde aquí). */
  multiTenant: () => boolean;
  /** Ejecuta `fn` con los puertos reales de la empresa (BD y almacén de `big-elephant`). */
  withDeps: <T>(fn: (deps: ImportDeps) => Promise<T>) => Promise<T>;
  /** Una línea con recuentos. NUNCA recibe contenido de los documentos. */
  out: (o: Record<string, unknown>) => void;
  now?: () => number;
}

interface Manifest {
  version: 1;
  tenant: string;
  sourceRef: string;
  docsHash: string;
  pilotFile: string;
  files: Array<{ name: string; sha256: string; bytes: number }>;
  preparedAt: string;
}

interface Rehearsal {
  planHash: string;
  docsHash: string;
  sha: string;
  ok: boolean;
  documents: number;
  at: string;
}

/** `pilotoVerificado`: huella del plan con la que una pasada completa dejó el piloto aplicado y verificado (requisito de `lotes`). */
type StudioState = BatchState & { reverted?: number; pilotoVerificado?: string };

const sha256 = (b: Buffer | string) => crypto.createHash("sha256").update(b).digest("hex");
const tally = <T>(xs: T[], f: (x: T) => string) => xs.reduce<Record<string, number>>((o, x) => ((o[f(x)] = (o[f(x)] ?? 0) + 1), o), {});

/** Huella de los documentos: la misma que `sha256sum *.json | LC_ALL=C sort -k2 | sha256sum` (líneas «<sha256>  <nombre>»). */
export function docsHashOf(files: Array<{ name: string; sha256: string }>): string {
  const lines = [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).map((f) => `${f.sha256}  ${f.name}\n`);
  return sha256(lines.join(""));
}

/** Huella del plan autorizado: documentos + commit del código + empresa. Ensayo y aplicación deben coincidir. */
export function planHashOf(docsHash: string, sha: string, set?: StudioSet): string {
  return sha256(`studio-import-v1|${set ? `${set}|` : ""}${STUDIO_TENANT}|${docsHash}|${sha}`);
}

async function putPrivate(io: StudioIO, key: string, data: Buffer): Promise<void> {
  await io.storage.putBuffer(key, encryptBuffer(data, io.ring, `studio-import:${key}`));
}
async function getPrivate(io: StudioIO, key: string): Promise<Buffer | null> {
  const raw = await io.storage.getBuffer(key);
  return raw ? decryptBuffer(raw, io.ring, `studio-import:${key}`) : null;
}
const putJson = (io: StudioIO, key: string, v: unknown) => putPrivate(io, key, Buffer.from(JSON.stringify(v)));
async function getJson<T>(io: StudioIO, key: string): Promise<T | null> {
  const b = await getPrivate(io, key);
  return b ? (JSON.parse(b.toString("utf8")) as T) : null;
}

class Refuse extends Error {}
class Stop extends Error {}
const refuse = (m: string): never => {
  throw new Refuse(m);
};

async function loadPackage(io: StudioIO, K: Keys): Promise<{ manifest: Manifest; inputs: BatchInput[] }> {
  const manifest = await getJson<Manifest>(io, K.manifest);
  if (!manifest) return refuse("No hay paquete de documentos preparado (ejecute studio-import-preparar)");
  const inputs: BatchInput[] = [];
  for (const f of manifest.files) {
    const b = await getPrivate(io, K.doc(f.name));
    if (!b || sha256(b) !== f.sha256) return refuse("El paquete privado no coincide con su huella");
    try {
      inputs.push({ file: f.name, raw: JSON.parse(b.toString("utf8")) as unknown });
    } catch {
      inputs.push({ file: f.name, raw: undefined, readError: "JSON no legible" });
    }
  }
  if (docsHashOf(manifest.files) !== manifest.docsHash) return refuse("La huella del paquete no es coherente");
  return { manifest, inputs };
}

async function loadState(io: StudioIO, K: Keys): Promise<StudioState | null> {
  const s = await getJson<StudioState>(io, K.state);
  if (s && (s.version !== 1 || s.tenant !== STUDIO_TENANT)) return refuse("El estado privado no es de la empresa autorizada");
  return s;
}

function planOf(sha: string | undefined, planHash: string | undefined, manifest: Manifest, set?: StudioSet): string {
  if (!sha || !/^[0-9a-f]{40}$/.test(sha)) return refuse("Falta el commit (--sha)");
  const expected = planHashOf(manifest.docsHash, sha, set);
  if (planHash !== undefined && planHash !== expected) return refuse("La huella autorizada no coincide con los documentos y el commit actuales");
  return expected;
}

function counts(r: BatchReport) {
  return {
    documentos: r.summary.documents,
    paginas: r.summary.pages,
    fichas: r.summary.docStatus,
    errores: r.summary.errors,
    omitidas: r.summary.pages.skipped,
    restantes: r.remaining.length,
    bloqueos: r.refused.length,
    problemas: tally(r.problems, (p) => p.kind),
    avisos: tally(r.warnings, (w) => w.kind),
    conflictos: tally(r.conflicts, (c) => c.reason),
    ok: r.ok,
  };
}

/** Conjunto de documentos de cada alcance: piloto, o lote N = tramo N de 8 del resto (ordenado por nombre de fichero). */
function scopeFiles(manifest: Manifest, prepared: PreparedDoc[], lote: string | undefined): { files: string[]; pilot: boolean } {
  if (lote === "piloto") return { files: [manifest.pilotFile], pilot: true };
  const n = Number(lote);
  if (!Number.isInteger(n) || n < 1) return refuse("Indique el número de lote (1, 2, …)");
  const rest = prepared.map((d) => d.file).filter((f) => f !== manifest.pilotFile).sort();
  const slice = rest.slice((n - 1) * STUDIO_BATCH_SIZE, n * STUDIO_BATCH_SIZE);
  if (!slice.length) return refuse(`El lote ${n} no existe (hay ${Math.ceil(rest.length / STUDIO_BATCH_SIZE)} lotes)`);
  return { files: slice, pilot: false };
}

export async function runStudioOp(p: StudioParams, io: StudioIO): Promise<{ code: number }> {
  const B = await import("../studioImport/batch");
  const now = io.now ?? Date.now;
  const guarded = io;
  io = { ...guarded, withDeps: (fn) => (guarded.multiTenant() ? guarded.withDeps(fn) : refuse("restore-drill no corre en modo multiempresa: no se toca ninguna base ni almacén")) };
  const K = keysOf(p.set);
  const out = (o: Record<string, unknown>) => io.out({ orden: `studio-import-${p.op}`, tenant: STUDIO_TENANT, ...(p.set ? { conjunto: p.set } : {}), ...o });
  try {
    if (p.set && (p.op === "piloto" || p.op === "piloto-completo")) return refuse("La segunda carpeta no tiene piloto: use ensayo y lotes") as never;
    if (p.op === "preparar") {
      const fromTray = p.sourceRef === "bandeja";
      if (!p.sourceRef || (!fromTray && !/^[0-9a-f]{7,40}$/.test(p.sourceRef))) return refuse("Falta la fuente privada (commit o «bandeja»)") as never;
      const trayObjs = fromTray ? (await io.storage.list(K.tray)).filter((o) => o.key.toLowerCase().endsWith(".json")) : [];
      const src: SourceFile[] = fromTray ? await Promise.all(trayObjs.map(async (o) => ({ name: o.key.slice(K.tray.length), data: (await io.storage.getBuffer(o.key)) ?? Buffer.alloc(0) }))) : await io.fetchSource(p.sourceRef, p.set ? STUDIO_SET_DIR : undefined);
      if (!src.length || src.length > MAX_FILES) return refuse(`El paquete debe tener entre 1 y ${MAX_FILES} documentos`) as never;
      if (src.some((f) => !NAME_RE.test(f.name))) return refuse("Hay nombres de fichero no admitidos") as never;
      const pilots = p.set ? [{ name: "" }] : src.filter((f) => /essential/i.test(f.name));
      if (pilots.length !== 1) return refuse(`Debe haber exactamente un documento Essential (hay ${pilots.length})`) as never;
      const prev = await loadState(io, K);
      const files = src.map((f) => ({ name: f.name, sha256: sha256(f.data), bytes: f.data.length }));
      const docsHash = docsHashOf(files);
      if (!p.docsHash || p.docsHash !== docsHash) return refuse("La huella de los documentos de la fuente no coincide con la autorizada: no se copia nada") as never;
      const old = await getJson<Manifest>(io, K.manifest);
      if (old && old.docsHash !== docsHash && prev && Object.keys(prev.docs).length) return refuse("Ya hay importaciones aplicadas: no se sustituyen los documentos (revierta antes)") as never;
      for (const f of src) await putPrivate(io, K.doc(f.name), f.data);
      const manifest: Manifest = { version: 1, tenant: STUDIO_TENANT, sourceRef: p.sourceRef, docsHash, pilotFile: pilots[0].name, files, preparedAt: new Date(now()).toISOString() };
      await putJson(io, K.manifest, manifest);
      // Los originales en claro de la bandeja se retiran en cuanto el paquete cifrado queda guardado
      for (const o of trayObjs) await io.storage.delete(o.key);
      out({ documentos: files.length, origen: fromTray ? "bandeja" : "repositorio privado", bytes: files.reduce((s, f) => s + f.bytes, 0), huellaDocumentos: docsHash, ok: true });
      return { code: 0 };
    }

    if (p.op === "piloto-completo") {
      // Ejecución A: preparar + validar + ensayo + piloto (simulación y aplicación) + verificar, con la huella calculada aquí
      if (!p.docsHash || !p.sha || !p.sourceRef) return refuse("Faltan fuente, huella de documentos o commit") as never;
      const step = async (op: StudioOp, extra: Partial<StudioParams> = {}) => {
        const r = await runStudioOp({ ...p, op, apply: false, ...extra }, io);
        if (r.code !== 0) throw new Stop(op);
      };
      const plan0 = planHashOf(p.docsHash, p.sha);
      await step("preparar");
      await step("validar");
      await step("ensayo");
      const w = { planHash: plan0 };
      await step("piloto", w);
      await step("piloto", { ...w, apply: true });
      await step("verificar", w);
      const st = await loadState(io, K);
      if (!st) return refuse("Sin estado tras el piloto") as never;
      st.pilotoVerificado = plan0;
      await putJson(io, K.state, st);
      out({ pilotoVerificado: true, huellaEnsayo: plan0, ok: true });
      return { code: 0 };
    }

    // Ruta de la bandeja (bucket y prefijo, sin credenciales) para quien deposite los documentos
    const tray = io.storage.describe().replace(/@.*$/, "") + K.tray;
    if (p.op === "estado" && !(await getJson<Manifest>(io, K.manifest))) {
      out({ paquete: "sin preparar", bandeja: tray, ok: true });
      return { code: 0 };
    }

    const { manifest, inputs } = await loadPackage(io, K);

    if (p.op === "validar") {
      const r = B.validateBatch(inputs, { tenant: STUDIO_TENANT });
      await putJson(io, K.report(`${now()}-validar`), r);
      out({ ...counts(r), huellaDocumentos: manifest.docsHash });
      return { code: r.ok ? 0 : 1 };
    }

    if (p.op === "estado") {
      const st = await loadState(io, K);
      if (!st) {
        out({ aplicadas: 0, pendientes: manifest.files.length, huellaDocumentos: manifest.docsHash, piloto: "pendiente", ok: true });
        return { code: 0 };
      }
      const r = B.batchStatus(st);
      const rest = manifest.files.map((f) => f.name).filter((f) => f !== manifest.pilotFile).sort();
      const doneFiles = new Set(Object.values(st.docs).filter((d) => d.status === "done").map((d) => d.file));
      const lotes = Array.from({ length: Math.ceil(rest.length / STUDIO_BATCH_SIZE) }, (_, i) => rest.slice(i * STUDIO_BATCH_SIZE, (i + 1) * STUDIO_BATCH_SIZE).every((f) => doneFiles.has(f)));
      out({ ...counts(r), piloto: p.set ? "no aplica" : doneFiles.has(manifest.pilotFile) ? "correcto" : "pendiente", lotesCompletos: lotes.filter(Boolean).length, lotesTotales: lotes.length, revertidas: st.reverted ?? 0, huellaDocumentos: manifest.docsHash, loteId: st.batchId });
      return { code: 0 };
    }

    const plan = planOf(p.sha, p.planHash, manifest, p.set);

    if (p.op === "ensayo") {
      const st = await loadState(io, K);
      const r = await io.withDeps((deps) => B.rehearseBatch(inputs, deps, { tenant: STUDIO_TENANT, actor: STUDIO_ACTOR, state: st }));
      const rec: Rehearsal = { planHash: plan, docsHash: manifest.docsHash, sha: p.sha!, ok: r.ok, documents: r.summary.documents, at: new Date(now()).toISOString() };
      await putJson(io, K.rehearsal(plan), rec);
      await putJson(io, K.report(`${now()}-ensayo`), r);
      out({ ...counts(r), huellaEnsayo: plan, huellaDocumentos: manifest.docsHash });
      return { code: r.ok ? 0 : 1 };
    }

    // A partir de aquí, todo lo que puede escribir: huella autorizada obligatoria y ensayo previo correcto de ESA huella
    if (!p.planHash) return refuse("Falta la huella autorizada (--plan-hash)") as never;
    const rehearsal = await getJson<Rehearsal>(io, K.rehearsal(plan));
    if (!rehearsal?.ok) return refuse("No hay un ensayo correcto previo para estos documentos y este commit (ejecute studio-import-ensayo)") as never;
    const state = await loadState(io, K);
    const prepared = B.prepareBatch(inputs).docs;
    const pilotDone = !p.set && !!state && Object.values(state.docs).some((d) => d.status === "done" && d.pilot && d.file === manifest.pilotFile);

    if (p.op === "lotes") {
      // Ejecución B: lotes 1..N en orden, cada uno con simulación, aplicación y verificación individual; para ante el primer error
      if (!p.set && (!state?.pilotoVerificado || state.pilotoVerificado !== plan || !pilotDone)) return refuse("El piloto debe estar aplicado y verificado con esta huella (ejecución previa del piloto completo)") as never;
      const total = Math.ceil((manifest.files.length - (p.set ? 0 : 1)) / STUDIO_BATCH_SIZE);
      const step = async (op: StudioOp, extra: Partial<StudioParams> = {}) => {
        const r = await runStudioOp({ ...p, op, apply: false, ...extra }, io);
        if (r.code !== 0) throw new Stop(`${op} ${extra.lote ?? ""}`);
      };
      if (!p.set || state) await step("verificar");
      for (let n = 1; n <= total; n++) {
        await step("lote", { lote: String(n) });
        await step("lote", { lote: String(n), apply: true });
      }
      await step("verificar");
      out({ lotes: total, lotesCompletos: total, ok: true });
      return { code: 0 };
    }

    if (p.op === "verificar") {
      if (!state) return refuse("No hay estado: no hay nada que verificar") as never;
      const v = (await io.withDeps((deps) => B.verifyBatch(state, deps, { tenant: STUDIO_TENANT, actor: STUDIO_ACTOR }))) as VerifyReport;
      await putJson(io, K.report(`${now()}-verificar`), v);
      out({ ...counts(v), verificadas: v.verified, discrepancias: tally(v.discrepancies, (d) => d.kind) });
      return { code: v.ok ? 0 : 1 };
    }

    if (p.op === "piloto" || p.op === "lote") {
      const scope = scopeFiles(manifest, prepared, p.op === "piloto" ? "piloto" : p.lote);
      const scoped = inputs.filter((i) => scope.files.includes(i.file));
      const docs = prepared.filter((d) => scope.files.includes(d.file));
      if (docs.length !== scope.files.length) return refuse("Hay documentos del alcance que no son válidos (ejecute studio-import-validar)") as never;
      if (scope.pilot) {
        if (pilotDone) {
          out({ piloto: "ya aplicado", escrituras: 0, ok: true });
          return { code: 0 };
        }
        if (docs[0].doc.pages.length !== 1) return refuse("El documento piloto debe tener exactamente 1 página") as never;
      } else if (!pilotDone && !p.set) return refuse("El piloto Essential debe estar aplicado y correcto antes de los lotes") as never;

      if (!p.apply) {
        const r = await io.withDeps((deps) => B.rehearseBatch(scoped, deps, { tenant: STUDIO_TENANT, actor: STUDIO_ACTOR, state }));
        out({ simulacion: true, escrituras: 0, ...counts(r) });
        return { code: r.ok ? 0 : 1 };
      }

      const res = await io.withDeps(async (deps) => {
        const applied = await B.applyBatch(scoped, deps, {
          tenant: STUDIO_TENANT, actor: STUDIO_ACTOR, batchSize: STUDIO_BATCH_SIZE, stopOnError: true, requirePilot: false, state,
          ...(scope.pilot ? { only: docs[0].key } : {}),
          persist: (s) => putJson(io, K.state, s),
        });
        await putJson(io, K.state, applied.state);
        const keys = Object.entries(applied.state.docs).filter(([, d]) => scope.files.includes(d.file) && d.status === "done").map(([k]) => k);
        let verified = 0;
        const discrepancies: Record<string, number> = {};
        for (const k of keys) {
          const v = await B.verifyBatch(applied.state, deps, { tenant: STUDIO_TENANT, actor: STUDIO_ACTOR, only: k });
          verified += v.verified;
          for (const d of v.discrepancies) discrepancies[d.kind] = (discrepancies[d.kind] ?? 0) + 1;
        }
        return { ...applied, verified, discrepancies, keys };
      });
      await putJson(io, K.report(`${now()}-${p.op}`), res.report);
      const bad = Object.values(res.discrepancies).reduce((a, b) => a + b, 0);
      let ok = res.report.ok && bad === 0;
      if (scope.pilot) ok = ok && res.report.summary.documents === 1 && res.report.summary.pages.created === 1 && res.report.summary.errors === 0;
      out({ simulacion: false, ...counts(res.report), verificadas: res.verified, discrepancias: res.discrepancies, loteId: res.state.batchId, ...(scope.pilot ? { pilotoCorrecto: ok } : {}), ok });
      return { code: ok ? 0 : 1 };
    }

    if (p.op === "revertir") {
      if (!state) return refuse("No hay estado: no hay nada que revertir") as never;
      const keys = Object.entries(state.docs).filter(([, d]) => {
        if (p.lote === "todo") return true;
        if (p.lote === "piloto") return d.file === manifest.pilotFile;
        return scopeFiles(manifest, prepared, p.lote).files.includes(d.file);
      });
      const tot = { fichas: keys.length, paginas: 0, retiradas: 0, bloqueadas: { publicada: 0, editada: 0, ajena: 0 } };
      const done: string[] = [];
      await io.withDeps(async (deps) => {
        for (const [key, d] of keys) {
          let blocked = false;
          const removable: string[] = [];
          for (const pg of d.pages) {
            const rec = await deps.store.getPageRecord(pg.slug);
            const cur = await deps.pages.getState(pg.slug);
            tot.paginas++;
            if (!cur) continue; // ya no existe
            if (!rec || !rec.importRunId.startsWith(state.batchId)) { tot.bloqueadas.ajena++; blocked = true; continue; }
            if (cur.isPublished) { tot.bloqueadas.publicada++; blocked = true; continue; }
            if (pageStateHash(cur) !== rec.writtenHash) { tot.bloqueadas.editada++; blocked = true; continue; }
            removable.push(pg.slug);
          }
          if (blocked) continue;
          if (p.apply) {
            for (const slug of removable) {
              if (!deps.pages.remove) return refuse("El puerto de páginas no permite retirar");
              await deps.pages.remove(slug);
              tot.retiradas++;
            }
            done.push(key);
          } else tot.retiradas += removable.length;
        }
      });
      if (p.apply) {
        if (done.length) delete state.pilotoVerificado;
        for (const k of done) delete state.docs[k];
        state.reverted = (state.reverted ?? 0) + done.length;
        state.updatedAt = new Date(now()).toISOString();
        await putJson(io, K.state, state);
      }
      const blockedTotal = tot.bloqueadas.publicada + tot.bloqueadas.editada + tot.bloqueadas.ajena;
      out({ simulacion: !p.apply, ...tot, ok: blockedTotal === 0 });
      return { code: blockedTotal === 0 ? 0 : 1 };
    }
    return refuse("Orden no reconocida") as never;
  } catch (e) {
    // Nunca el mensaje de una excepción de la BD o del motor: puede citar un slug o un texto. Solo clase y código.
    const kind = e instanceof Stop ? `detenido en ${e.message.trim()}` : e instanceof Refuse ? e.message : `${e instanceof Error ? e.name : "Error"}${(e as { code?: string })?.code ? ` ${(e as { code?: string }).code}` : ""}`;
    io.out({ orden: `studio-import-${p.op}`, tenant: STUDIO_TENANT, ...(p.set ? { conjunto: p.set } : {}), ok: false, motivo: kind });
    return { code: 1 };
  }
}

/** Fuente privada real: repositorio privado de GitHub, token SOLO en variables del servicio restore-drill (nunca en GitHub). */
export function githubSource(env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): (ref: string, dir?: string) => Promise<SourceFile[]> {
  return async (ref, dirOverride) => {
    const token = env.STUDIO_IMPORT_GH_TOKEN;
    const repo = env.STUDIO_IMPORT_SOURCE_REPO || "jorgemgrande-stack/bigelephant-web";
    const dir = (dirOverride || env.STUDIO_IMPORT_SOURCE_DIR || "studio-import-privado").replace(/^\/+|\/+$/g, "");
    if (!token) return refuse("Falta STUDIO_IMPORT_GH_TOKEN en restore-drill (token de solo lectura del repositorio privado)");
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || !/^[A-Za-z0-9_./-]+$/.test(dir)) return refuse("Fuente privada no válida");
    const headers = { Authorization: `Bearer ${token}`, "User-Agent": "es-studio-import", "X-GitHub-Api-Version": "2022-11-28" };
    const list = await fetchImpl(`https://api.github.com/repos/${repo}/contents/${dir}?ref=${ref}`, { headers: { ...headers, Accept: "application/vnd.github+json" } });
    if (!list.ok) return refuse(`La fuente privada no responde (HTTP ${list.status})`);
    const entries = (await list.json()) as Array<{ name: string; type: string; path: string }>;
    const files: SourceFile[] = [];
    for (const e of entries.filter((x) => x.type === "file" && x.name.toLowerCase().endsWith(".json"))) {
      const r = await fetchImpl(`https://api.github.com/repos/${repo}/contents/${e.path}?ref=${ref}`, { headers: { ...headers, Accept: "application/vnd.github.raw+json" } });
      if (!r.ok) return refuse(`No se pudo leer un documento de la fuente privada (HTTP ${r.status})`);
      files.push({ name: e.name, data: Buffer.from(await r.arrayBuffer()) });
    }
    return files;
  };
}
