/**
 * Importación ASISTIDA Y POR LOTES de Elephant Studio. Compone `runImport` (el motor de un documento, sin cambios) sobre
 * un conjunto de documentos (p. ej. una ficha de producto por fichero) y añade lo que un operador necesita para no lanzar
 * N comandos a mano: validación conjunta, ensayo general, detección de conflictos ANTES de escribir, piloto primero,
 * lotes controlados con parada ante el primer error, reanudación (estado JSON), consulta por ficha y verificación posterior.
 *
 * Reglas:
 *  - Solo BORRADOR: el modo por lotes no tiene `publish` ni `overwrite`. Un documento con páginas `status: "published"`
 *    se degrada a borrador con un aviso (el estado del documento original no se modifica en disco).
 *  - Sin conflictos resueltos no se aplica nada: una página que ya existe y no creó la importación, o editada a mano.
 *  - Idempotente: repetir el comando salta lo ya hecho (estado) y, además, el motor devuelve `unchanged` por hash.
 *  - Todo va a través de `ImportDeps` (un tenant = un conjunto de puertos): sin estado global; puertos en memoria en pruebas.
 *  - Este módulo no toca el sistema de ficheros: la CLI (scripts/studio/importBatch.ts) lee los documentos y guarda el estado.
 */
import { validateImportDocument, isTranslation, type ImportDocument } from "../../shared/studioImport";
import { canonicalJson, pageStateHash, runImport, sha256Hex, type ImportDeps, type ImportReport, type PageStatus } from "./engine";

// ─── Tipos ────────────────────────────────────────────────────────────────────

export interface BatchInput {
  /** Nombre o ruta del fichero (solo informativo y para derivar la clave). */
  file: string;
  /** Contenido JSON ya parseado (o `undefined` si no se pudo leer; en ese caso `readError`). */
  raw: unknown;
  readError?: string;
}

export interface PreparedDoc {
  /** Clave de la ficha en el lote: slug de su primera página (o nombre del fichero). */
  key: string;
  file: string;
  doc: ImportDocument;
  /** Hash del contenido del documento (tras degradar a borrador). */
  docHash: string;
}

export interface BatchProblem {
  key?: string;
  file?: string;
  kind: "unreadable" | "invalid" | "duplicate_key" | "duplicate_slug";
  message: string;
}

export interface BatchWarning {
  key?: string;
  kind: "published_degraded" | "duplicate_media_source" | "empty_document";
  message: string;
}

export interface BatchConflict {
  key: string;
  slug: string;
  reason: "exists_not_imported" | "edited_by_hand";
  message: string;
}

export type DocStatus = "pending" | "done" | "error" | "skipped";

export interface DocPageState {
  slug: string;
  status: PageStatus;
  contentHash?: string;
  /** Hash del estado de la página justo tras escribirla (lo que `verify` espera encontrar). */
  writtenHash?: string;
  locale?: string | null;
  reason?: string;
  error?: string;
}

export interface BatchDocState {
  file: string;
  docHash: string;
  status: DocStatus;
  attempts: number;
  pilot?: boolean;
  runId?: string;
  pages: DocPageState[];
  error?: string;
  updatedAt: string;
}

export interface BatchState {
  version: 1;
  batchId: string;
  tenant: string;
  actor?: string;
  createdAt: string;
  updatedAt: string;
  docs: Record<string, BatchDocState>;
}

export interface BatchDocReport {
  key: string;
  file: string;
  status: DocStatus | "would_apply" | "not_run";
  runId?: string;
  pilot?: boolean;
  pages: Array<{ slug: string; status: PageStatus; reason?: string; error?: string }>;
  media: { created: number; reused: number; duplicates: number; errors: number };
  error?: string;
}

export interface BatchReport {
  batchId: string;
  tenant: string;
  mode: "validate" | "dry-run" | "apply" | "verify" | "status";
  actor: string;
  startedAt: string;
  finishedAt: string;
  /** El lote no se ha podido ni ensayar ni aplicar (problemas, conflictos, falta de actor o de piloto…). */
  refused: string[];
  problems: BatchProblem[];
  warnings: BatchWarning[];
  conflicts: BatchConflict[];
  documents: BatchDocReport[];
  summary: {
    documents: number;
    pages: Record<PageStatus, number>;
    docStatus: Record<DocStatus | "would_apply" | "not_run", number>;
    errors: number;
  };
  /** Fichas que quedan por importar tras esta pasada. */
  remaining: string[];
  ok: boolean;
}

export interface BatchOptions {
  tenant: string;
  actor: string;
  /** Solo esta ficha (piloto). */
  only?: string;
  /** Máximo de fichas que se procesan en esta pasada (lote controlado). Por defecto, todas las pendientes. */
  batchSize?: number;
  /** Parar ante el primer error relevante (error o página omitida). Por defecto, sí. */
  stopOnError?: boolean;
  /** Exigir que haya un piloto aplicado antes de aplicar el resto (por defecto, sí). */
  requirePilot?: boolean;
  /** Estado previo (reanudación). */
  state?: BatchState | null;
  batchId?: string;
  /** Se llama tras CADA ficha con el estado ya actualizado, para persistirlo (reanudación tras una interrupción). */
  persist?: (state: BatchState) => void | Promise<void>;
  now?: () => number;
}

const PAGE_STATUSES: PageStatus[] = ["created", "updated", "unchanged", "skipped", "error"];
const DOC_STATUSES = ["pending", "done", "error", "skipped", "would_apply", "not_run"] as const;
const counts = <T extends string>(keys: readonly T[]) => Object.fromEntries(keys.map((k) => [k, 0])) as Record<T, number>;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ─── Preparación y validación del conjunto ───────────────────────────────────

function keyOf(file: string, doc: ImportDocument): string {
  if (doc.pages[0]) return doc.pages[0].slug;
  const base = file.split(/[\\/]/).pop() ?? file;
  return base.replace(/\.json$/i, "").replace(/^documento-/, "");
}

/** Valida cada documento y el conjunto: slugs repetidos entre documentos, referencias rotas (por documento) y medios repetidos. */
export function prepareBatch(inputs: BatchInput[]): { docs: PreparedDoc[]; problems: BatchProblem[]; warnings: BatchWarning[] } {
  const docs: PreparedDoc[] = [];
  const problems: BatchProblem[] = [];
  const warnings: BatchWarning[] = [];
  for (const inp of inputs) {
    if (inp.readError) {
      problems.push({ file: inp.file, kind: "unreadable", message: `No se puede leer ${inp.file}: ${inp.readError}` });
      continue;
    }
    const v = validateImportDocument(inp.raw);
    if (!v.ok || !v.doc) {
      for (const e of v.errors) problems.push({ file: inp.file, kind: "invalid", message: `${inp.file}: ${e}` });
      continue;
    }
    const key = keyOf(inp.file, v.doc);
    let doc = v.doc;
    if (doc.pages.some((p) => p.status === "published")) {
      // El lote es solo borrador: se degrada (copia; el fichero original no cambia)
      doc = { ...doc, pages: doc.pages.map((p) => ({ ...p, status: "draft" as const })) };
      warnings.push({ key, kind: "published_degraded", message: `«${key}»: el documento traía páginas con status «published»; el lote solo importa borradores y las degrada` });
    }
    if (!doc.pages.length) warnings.push({ key, kind: "empty_document", message: `«${key}»: el documento no tiene páginas` });
    docs.push({ key, file: inp.file, doc, docHash: sha256Hex(canonicalJson(doc)) });
  }
  const byKey = new Map<string, PreparedDoc>();
  const bySlug = new Map<string, string>();
  const bySource = new Map<string, string>();
  for (const d of docs) {
    if (byKey.has(d.key)) problems.push({ key: d.key, file: d.file, kind: "duplicate_key", message: `La ficha «${d.key}» aparece en dos ficheros (${byKey.get(d.key)!.file} y ${d.file})` });
    byKey.set(d.key, d);
    for (const p of d.doc.pages) {
      const prev = bySlug.get(p.slug);
      if (prev && prev !== d.key) problems.push({ key: d.key, file: d.file, kind: "duplicate_slug", message: `La dirección «${p.slug}» está en las fichas «${prev}» y «${d.key}»` });
      else if (prev === d.key) continue; // repetido dentro del mismo documento: ya lo dice el validador
      bySlug.set(p.slug, d.key);
    }
    for (const m of d.doc.media) {
      const prev = bySource.get(m.sourceUrl);
      if (prev && prev !== d.key) warnings.push({ key: d.key, kind: "duplicate_media_source", message: `El medio ${m.sourceUrl} se repite en «${prev}» y «${d.key}» (se reutiliza, no se duplica)` });
      else if (!prev) bySource.set(m.sourceUrl, d.key);
    }
  }
  return { docs, problems, warnings };
}

/** Conflictos que impedirían escribir: página existente que no creó la importación, o editada a mano. Solo lectura. */
export async function findConflicts(docs: PreparedDoc[], deps: ImportDeps): Promise<BatchConflict[]> {
  const out: BatchConflict[] = [];
  for (const d of docs) {
    for (const p of d.doc.pages) {
      if (isTranslation(d.doc, p)) continue; // las traducciones no las compara el motor
      const state = await deps.pages.getState(p.slug);
      if (!state) continue;
      const record = await deps.store.getPageRecord(p.slug);
      if (!record) out.push({ key: d.key, slug: p.slug, reason: "exists_not_imported", message: `«${p.slug}» ya existe y no la creó una importación` });
      else if (pageStateHash(state) !== record.writtenHash) out.push({ key: d.key, slug: p.slug, reason: "edited_by_hand", message: `«${p.slug}» se ha modificado a mano desde la última importación` });
    }
  }
  return out;
}

// ─── Informe ─────────────────────────────────────────────────────────────────

function newReport(mode: BatchReport["mode"], o: { tenant: string; actor: string; batchId: string }, now: () => number): BatchReport {
  const t = new Date(now()).toISOString();
  return {
    batchId: o.batchId, tenant: o.tenant, mode, actor: o.actor, startedAt: t, finishedAt: t, refused: [], problems: [], warnings: [], conflicts: [], documents: [],
    summary: { documents: 0, pages: counts(PAGE_STATUSES), docStatus: counts(DOC_STATUSES), errors: 0 }, remaining: [], ok: false,
  };
}

function finalize(r: BatchReport, now: () => number): BatchReport {
  r.summary.documents = r.documents.length;
  for (const d of r.documents) {
    r.summary.docStatus[d.status]++;
    for (const p of d.pages) r.summary.pages[p.status]++;
  }
  r.summary.errors = r.problems.length + r.conflicts.length + r.refused.length + r.documents.filter((d) => d.status === "error" || d.status === "skipped").length;
  r.finishedAt = new Date(now()).toISOString();
  r.ok = r.summary.errors === 0;
  return r;
}

function docReport(key: string, d: PreparedDoc | undefined, rep: ImportReport | null, status: BatchDocReport["status"], extra: Partial<BatchDocReport> = {}): BatchDocReport {
  const m = rep?.summary.media;
  return {
    key, file: d?.file ?? "", status, pages: (rep?.pages ?? []).map((p) => ({ slug: p.slug, status: p.status, reason: p.reason, error: p.error })),
    media: { created: m?.created ?? 0, reused: (m?.reused ?? 0) + (m?.reused_by_source ?? 0), duplicates: m?.duplicate_in_batch ?? 0, errors: m?.error ?? 0 },
    ...(rep?.errors.length ? { error: rep.errors.join("; ") } : {}), ...extra,
  };
}

// ─── Validación conjunta y ensayo general ────────────────────────────────────

/** Solo validación del conjunto (sin red, sin BD). */
export function validateBatch(inputs: BatchInput[], o: { tenant: string; batchId?: string; now?: () => number }): BatchReport {
  const now = o.now ?? Date.now;
  const prep = prepareBatch(inputs);
  const r = newReport("validate", { tenant: o.tenant, actor: "-", batchId: o.batchId ?? "validacion" }, now);
  r.problems = prep.problems;
  r.warnings = prep.warnings;
  r.documents = prep.docs.map((d) => docReport(d.key, d, null, "not_run"));
  return finalize(r, now);
}

/** Ensayo general: valida el conjunto, detecta conflictos y ejecuta cada documento con `apply:false` (no escribe nada). */
export async function rehearseBatch(inputs: BatchInput[], deps: ImportDeps, o: BatchOptions): Promise<BatchReport> {
  const now = o.now ?? Date.now;
  const batchId = o.state?.batchId ?? o.batchId ?? newBatchId(now);
  const r = newReport("dry-run", { tenant: o.tenant, actor: o.actor, batchId }, now);
  const prep = prepareBatch(inputs);
  r.problems = prep.problems;
  r.warnings = prep.warnings;
  if (prep.problems.length) r.refused.push("El conjunto no es válido: corrija los problemas antes de continuar");
  const docs = selectDocs(prep.docs, o.only, r);
  if (r.refused.length) return finalize(r, now);
  r.conflicts = await findConflicts(docs, deps);
  if (r.conflicts.length) r.refused.push("Hay conflictos sin resolver: no se aplicaría nada hasta resolverlos");
  for (const d of docs) {
    const rep = await runImport(d.doc, deps, { apply: false, actor: o.actor, tenant: o.tenant, runId: `ensayo-${d.key}`.slice(0, 64) });
    const bad = rep.summary.errors > 0 || rep.summary.pages.error > 0 || rep.summary.pages.skipped > 0;
    r.documents.push(docReport(d.key, d, rep, bad ? "error" : "would_apply"));
  }
  return finalize(r, now);
}

function selectDocs(all: PreparedDoc[], only: string | undefined, r: BatchReport): PreparedDoc[] {
  if (!only) return all;
  const d = all.filter((x) => x.key === only);
  if (!d.length) r.refused.push(`No hay ninguna ficha «${only}» en el conjunto (fichas: ${all.map((x) => x.key).join(", ") || "ninguna"})`);
  return d;
}

export function newBatchId(now: () => number = Date.now): string {
  return `lote-${now().toString(36)}-${sha256Hex(String(Math.random())).slice(0, 4)}`;
}

export function emptyState(batchId: string, tenant: string, now: () => number = Date.now): BatchState {
  const t = new Date(now()).toISOString();
  return { version: 1, batchId, tenant, createdAt: t, updatedAt: t, docs: {} };
}

// ─── Aplicación por lotes ────────────────────────────────────────────────────

/**
 * Aplica el lote SOLO como borrador. Rechaza (sin escribir) si el conjunto es inválido, si falta el actor, si hay
 * conflictos o si no hay piloto previo (y no se indica `only`). Procesa como mucho `batchSize` fichas pendientes, en orden,
 * y se detiene ante el primer error relevante salvo `stopOnError:false`. Persiste el estado tras cada ficha.
 */
export async function applyBatch(inputs: BatchInput[], deps: ImportDeps, o: BatchOptions): Promise<{ report: BatchReport; state: BatchState }> {
  const now = o.now ?? Date.now;
  const batchId = o.state?.batchId ?? o.batchId ?? newBatchId(now);
  if (o.state && o.state.tenant !== o.tenant) throw new Error(`El estado del lote es de la empresa «${o.state.tenant}», no de «${o.tenant}»`);
  const state: BatchState = o.state ?? emptyState(batchId, o.tenant, now);
  state.actor = o.actor;
  const r = newReport("apply", { tenant: o.tenant, actor: o.actor, batchId }, now);
  const stop = o.stopOnError !== false;
  if (!o.actor || !o.actor.trim()) r.refused.push("Falta el operador (--actor): una importación real exige identificar a quien la lanza");
  const prep = prepareBatch(inputs);
  r.problems = prep.problems;
  r.warnings = prep.warnings;
  if (prep.problems.length) r.refused.push("El conjunto no es válido: corrija los problemas antes de aplicar");
  const selected = selectDocs(prep.docs, o.only, r);
  if (r.refused.length) return { report: finalize(r, now), state };

  // Conflictos: solo de las fichas aún no hechas (una ficha ya importada por este lote tiene su registro al día)
  const todo = selected.filter((d) => !(state.docs[d.key]?.status === "done" && state.docs[d.key].docHash === d.docHash));
  r.conflicts = await findConflicts(todo, deps);
  if (r.conflicts.length) r.refused.push("Hay conflictos sin resolver: no se escribe nada. Resuélvalos (o retire esas fichas del conjunto) y repita");
  const anyDone = Object.values(state.docs).some((d) => d.status === "done");
  if (!o.only && o.requirePilot !== false && todo.length > 1 && !anyDone) r.refused.push("Aplique primero la ficha piloto (--only <ficha>) y revísela antes de importar el resto");
  if (r.refused.length) return { report: finalize(r, now), state };

  const limit = o.batchSize && o.batchSize > 0 ? o.batchSize : Infinity;
  let processed = 0;
  let halted = false;
  for (const d of selected) {
    const prev = state.docs[d.key];
    if (prev?.status === "done" && prev.docHash === d.docHash) {
      r.documents.push({ key: d.key, file: d.file, status: "done", runId: prev.runId, pilot: prev.pilot, pages: prev.pages.map((p) => ({ slug: p.slug, status: p.status, reason: p.reason })), media: { created: 0, reused: 0, duplicates: 0, errors: 0 } });
      continue;
    }
    if (halted || processed >= limit) {
      r.documents.push(docReport(d.key, d, null, "pending", { pages: [] }));
      r.remaining.push(d.key);
      continue;
    }
    processed++;
    const attempts = (prev?.attempts ?? 0) + 1;
    const runId = `${batchId}-${sha256Hex(d.key).slice(0, 8)}-${attempts}`.slice(0, 64);
    let rep: ImportReport | null = null;
    let failure: string | undefined;
    try {
      // `publish` y `overwrite` NO se pasan nunca: el lote es solo borrador y no reescribe lo ajeno
      rep = await runImport(d.doc, deps, { apply: true, actor: o.actor, tenant: o.tenant, runId });
    } catch (e) {
      failure = errMsg(e);
    }
    const pages: DocPageState[] = [];
    for (const p of rep?.pages ?? []) {
      const rec = p.status === "error" || p.status === "skipped" ? null : await deps.store.getPageRecord(p.slug).catch(() => null);
      pages.push({ slug: p.slug, status: p.status, locale: p.locale ?? null, reason: p.reason, error: p.error, contentHash: rec?.contentHash, writtenHash: rec?.writtenHash });
    }
    const hasError = !!failure || !rep || rep.summary.errors > 0 || pages.some((p) => p.status === "error");
    const hasSkip = pages.some((p) => p.status === "skipped");
    const status: DocStatus = hasError ? "error" : hasSkip ? "skipped" : "done";
    state.docs[d.key] = {
      file: d.file, docHash: d.docHash, status, attempts, pilot: !!o.only || prev?.pilot, runId, pages,
      ...(failure ? { error: failure } : rep?.errors.length ? { error: rep.errors.join("; ") } : {}), updatedAt: new Date(now()).toISOString(),
    };
    state.updatedAt = state.docs[d.key].updatedAt;
    await o.persist?.(state);
    r.documents.push(docReport(d.key, d, rep, status, { runId, pilot: state.docs[d.key].pilot, ...(failure ? { error: failure } : {}) }));
    if (status !== "done" && stop) halted = true;
  }
  if (halted) r.refused.push("Parada ante el primer error relevante (--stop-on-error). Revise el informe y repita el comando para reanudar");
  r.remaining = selected.filter((d) => state.docs[d.key]?.status !== "done" || state.docs[d.key].docHash !== d.docHash).map((d) => d.key);
  return { report: finalize(r, now), state };
}

// ─── Estado y verificación ───────────────────────────────────────────────────

/** Resultado individual por ficha a partir del estado persistido (sin red ni BD). */
export function batchStatus(state: BatchState, key?: string, now: () => number = Date.now): BatchReport {
  const r = newReport("status", { tenant: state.tenant, actor: state.actor ?? "-", batchId: state.batchId }, now);
  const keys = key ? [key] : Object.keys(state.docs);
  for (const k of keys) {
    const d = state.docs[k];
    if (!d) {
      r.refused.push(`La ficha «${k}» no figura en el estado del lote`);
      continue;
    }
    r.documents.push({ key: k, file: d.file, status: d.status, runId: d.runId, pilot: d.pilot, pages: d.pages.map((p) => ({ slug: p.slug, status: p.status, reason: p.reason, error: p.error })), media: { created: 0, reused: 0, duplicates: 0, errors: 0 }, ...(d.error ? { error: d.error } : {}) });
    if (d.status !== "done") r.remaining.push(k);
  }
  return finalize(r, now);
}

export interface VerifyDiscrepancy {
  key: string;
  slug: string;
  kind: "missing" | "modified" | "record_mismatch" | "published";
  message: string;
}

export interface VerifyReport extends BatchReport {
  discrepancies: VerifyDiscrepancy[];
  verified: number;
}

/**
 * Relee cada página importada (puerto de páginas) y compara el hash de lo que hay con el que quedó escrito. Detecta:
 * página desaparecida, modificada a mano tras importar, registro de importación que no coincide con el estado del lote y
 * página publicada (el lote solo escribe borradores).
 */
export async function verifyBatch(state: BatchState, deps: ImportDeps, o: { tenant: string; actor?: string; only?: string; now?: () => number }): Promise<VerifyReport> {
  const now = o.now ?? Date.now;
  if (state.tenant !== o.tenant) throw new Error(`El estado del lote es de la empresa «${state.tenant}», no de «${o.tenant}»`);
  const r = newReport("verify", { tenant: o.tenant, actor: o.actor ?? state.actor ?? "-", batchId: state.batchId }, now) as VerifyReport;
  r.discrepancies = [];
  r.verified = 0;
  const keys = o.only ? [o.only] : Object.keys(state.docs);
  for (const k of keys) {
    const d = state.docs[k];
    if (!d) {
      r.refused.push(`La ficha «${k}» no figura en el estado del lote`);
      continue;
    }
    const rep: BatchDocReport = { key: k, file: d.file, status: d.status, runId: d.runId, pages: [], media: { created: 0, reused: 0, duplicates: 0, errors: 0 } };
    for (const p of d.pages) {
      if (!p.writtenHash) {
        rep.pages.push({ slug: p.slug, status: p.status, reason: "sin hash que verificar (no escrita por el lote)" });
        continue;
      }
      r.verified++;
      const found: VerifyDiscrepancy[] = [];
      const s = await deps.pages.getState(p.slug);
      if (!s) found.push({ key: k, slug: p.slug, kind: "missing", message: `«${p.slug}» ya no existe` });
      else {
        if (pageStateHash(s) !== p.writtenHash) found.push({ key: k, slug: p.slug, kind: "modified", message: `«${p.slug}» no coincide con lo escrito por el lote (modificada a mano)` });
        if (s.isPublished) found.push({ key: k, slug: p.slug, kind: "published", message: `«${p.slug}» está publicada; el lote solo escribe borradores` });
        const rec = await deps.store.getPageRecord(p.slug);
        if (!rec || rec.writtenHash !== p.writtenHash || (p.contentHash && rec.contentHash !== p.contentHash)) found.push({ key: k, slug: p.slug, kind: "record_mismatch", message: `«${p.slug}»: el registro de importación no coincide con el estado del lote` });
      }
      r.discrepancies.push(...found);
      rep.pages.push({ slug: p.slug, status: p.status, ...(found.length ? { error: found.map((f) => f.kind).join(",") } : {}) });
    }
    r.documents.push(rep);
  }
  finalize(r, now);
  r.ok = r.ok && r.discrepancies.length === 0;
  r.summary.errors += r.discrepancies.length;
  return r;
}

// ─── Markdown ────────────────────────────────────────────────────────────────

export function batchReportToMarkdown(r: BatchReport | VerifyReport): string {
  const L: string[] = [];
  const modo = { validate: "validación", "dry-run": "ensayo general (no se ha escrito nada)", apply: "aplicado (solo borradores)", verify: "verificación", status: "estado" }[r.mode];
  L.push(`# Informe de lote ${r.batchId}`, "", `- Empresa: \`${r.tenant}\``, `- Modo: **${modo}**`, `- Operador: ${r.actor}`, `- Inicio: ${r.startedAt} · Fin: ${r.finishedAt}`, `- Resultado: **${r.ok ? "correcto" : "con incidencias"}**`, "");
  const p = r.summary.pages;
  L.push("## Resumen", "", `- Fichas: ${r.summary.documents}`, `- Páginas: ${p.created} creadas, ${p.updated} actualizadas, ${p.unchanged} sin cambios, ${p.skipped} omitidas, ${p.error} con error`, `- Pendientes: ${r.remaining.length ? r.remaining.join(", ") : "ninguna"}`, "");
  if (r.refused.length) L.push("## Bloqueos", "", ...r.refused.map((x) => `- ${x}`), "");
  if (r.problems.length) L.push("## Problemas del conjunto", "", ...r.problems.map((x) => `- ${x.message}`), "");
  if (r.conflicts.length) L.push("## Conflictos", "", ...r.conflicts.map((x) => `- [${x.key}] ${x.message}`), "");
  if (r.warnings.length) L.push("## Avisos", "", ...r.warnings.map((x) => `- ${x.message}`), "");
  if (r.documents.length) {
    L.push("## Fichas", "", "| Ficha | Estado | Páginas | Detalle |", "|---|---|---|---|");
    for (const d of r.documents) L.push(`| ${d.key}${d.pilot ? " (piloto)" : ""} | ${d.status} | ${d.pages.map((x) => `${x.slug}: ${x.status}`).join("; ")} | ${d.error ?? d.pages.map((x) => x.error ?? x.reason).filter(Boolean).join("; ")} |`);
    L.push("");
  }
  const dis = (r as VerifyReport).discrepancies;
  if (dis?.length) L.push("## Discrepancias", "", ...dis.map((x) => `- [${x.key}] ${x.kind}: ${x.message}`), "");
  return L.join("\n");
}

/** Ejecuta `fn` con los puertos reales ligados a UN tenant (BD y almacén de ese tenant). */
export async function withStudioBatchDeps<T>(tenant: string, fn: (deps: ImportDeps) => Promise<T>): Promise<T> {
  const { withTenantDb } = await import("../_core/dbRegistry");
  const { realImportDeps } = await import("./adapters");
  return withTenantDb(tenant, () => fn(realImportDeps()));
}
