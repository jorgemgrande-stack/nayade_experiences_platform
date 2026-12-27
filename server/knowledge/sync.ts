/**
 * Sincronización incremental de una fuente automática hacia knowledge_entries (hoy: «studio»).
 *
 * `preview` simula sin escribir. `apply` solo funciona si la fuente está activada en knowledge_sources (nace desactivada).
 * Reglas: una corrección manual nunca se sobrescribe (decideSync → keep_manual_flag_review: solo se informa); lo que desaparece
 * de la fuente pasa a `obsolete`; todo lo nuevo o cambiado vuelve a `pending_review` (no llega a un asistente sin que una
 * persona lo apruebe); el nivel y los canales que ya eligió la persona se conservan. Idempotente.
 */
import { decideSync, SOURCE_CHANGED_TAG, type KnowledgeEntry, type SyncDecision } from "../../shared/knowledge";
import type { EntryInput, KnowledgeStore } from "./store";
import { extractStudio, STUDIO_SOURCE, type ExtractOptions, type StudioReader } from "./sources/studio";

export type SyncMode = "preview" | "apply";
export interface SyncItem { action: SyncDecision; sourceRef: string; lang: string; title: string; /** Primeras líneas del contenido propuesto (vista previa). */ excerpt?: string }
export interface SyncResult {
  mode: SyncMode;
  /** Verdadero si se escribió en la base de datos. */
  applied: boolean;
  /** Motivo por el que `apply` no escribió nada. */
  blocked: "source_disabled" | "empty_extraction_guard" | null;
  counts: { create: number; update: number; unchanged: number; obsolete: number; reactivate: number; keepManualReview: number };
  excluded: Record<string, number>;
  unknownBlockTypes: Record<string, number>;
  /** Detalle (limitado a 300) de lo que no está sin cambios. */
  items: SyncItem[];
}

const keyOf = (ref: string | null, lang: string | null) => `${ref ?? ""}|${(lang ?? "").toLowerCase()}`;
const numericId = (e: KnowledgeEntry) => Number(e.id.replace(/^k:/, ""));

const toInput = (e: KnowledgeEntry): EntryInput => ({
  kind: e.kind, title: e.title, question: e.question, answer: e.answer, content: e.content, category: e.category, lang: e.lang, tags: e.tags, level: e.level,
  channels: e.channels, status: e.status, origin: e.origin, source: e.source, sourceRef: e.sourceRef, url: e.url, priority: e.priority, validFrom: e.validFrom,
  validUntil: e.validUntil, conflictKey: e.conflictKey, manualOverride: e.manualOverride, dynamic: e.dynamic, hash: e.hash,
});

export async function syncStudio(
  deps: { reader: StudioReader; store: KnowledgeStore; now?: () => number },
  opts: { mode: SyncMode; actor?: number | null; allowEmpty?: boolean } & Pick<ExtractOptions, "baseUrl">,
): Promise<SyncResult> {
  const now = (deps.now ?? Date.now)();
  // Se extrae ANTES de tocar nada: si la lectura falla, no se escribe nada (y no se da por «desaparecido» lo que no se pudo leer).
  const ex = await extractStudio(deps.reader, { now, baseUrl: opts.baseUrl });
  const existing = (await deps.store.list()).filter((e) => e.source === STUDIO_SOURCE);
  const byKey = new Map(existing.map((e) => [keyOf(e.sourceRef, e.lang), e]));
  const incoming = new Map(ex.candidates.map((c) => [keyOf(c.sourceRef, c.lang), c]));

  const counts = { create: 0, update: 0, unchanged: 0, obsolete: 0, reactivate: 0, keepManualReview: 0 };
  const items: SyncItem[] = [];
  type Op = () => Promise<unknown>;
  const ops: Op[] = [];
  const note = (action: SyncDecision, sourceRef: string, lang: string, title: string, excerpt?: string) => { if (items.length < 300) items.push({ action, sourceRef, lang, title, excerpt }); };
  const excerptOf = (i: EntryInput) => [i.question, i.answer, i.content].filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 240);
  const actor = opts.actor ?? null;

  Array.from(incoming.entries()).forEach(([k, c]) => {
    const cur = byKey.get(k) ?? null;
    const d = decideSync(cur, { hash: c.input.hash });
    if (d === "unchanged") { counts.unchanged++; return; }
    if (d === "keep_manual_flag_review") {
      counts.keepManualReview++; note(d, c.sourceRef, c.lang, cur!.title, excerptOf(c.input));
      // El texto de la persona NO se toca; solo se deja una marca persistente para que se revise frente a la web.
      if (!cur!.tags.includes(SOURCE_CHANGED_TAG)) ops.push(() => deps.store.update(numericId(cur!), { ...toInput(cur!), tags: [...cur!.tags, SOURCE_CHANGED_TAG] }, actor));
      return;
    }
    if (d === "create") { counts.create++; note(d, c.sourceRef, c.lang, c.input.title, excerptOf(c.input)); ops.push(() => deps.store.create(c.input, actor)); return; }
    if (d === "update" || d === "reactivate") {
      d === "update" ? counts.update++ : counts.reactivate++;
      note(d, c.sourceRef, c.lang, c.input.title, excerptOf(c.input));
      // Se conserva lo que decidió la persona (nivel, canales, prioridad, etiquetas añadidas); el contenido y la huella son de la fuente.
      // Archivado o desactivado por la persona se respeta; lo demás vuelve a revisión.
      const keepStatus = cur!.status === "archived" || cur!.status === "disabled";
      const next: EntryInput = d === "update"
        ? { ...toInput(cur!), kind: c.input.kind, title: c.input.title, question: c.input.question, answer: c.input.answer, content: c.input.content, url: c.input.url, category: c.input.category, hash: c.input.hash, status: keepStatus ? cur!.status : "pending_review" }
        : { ...toInput(cur!), status: keepStatus ? cur!.status : "pending_review" };
      ops.push(() => deps.store.update(numericId(cur!), next, actor));
    }
  });
  Array.from(byKey.entries()).forEach(([k, cur]) => {
    if (incoming.has(k)) return;
    const d = decideSync(cur, null);
    if (d !== "obsolete") { counts.unchanged++; return; }
    // Lo archivado o desactivado a mano ya no se sirve: no se toca.
    if (cur.status === "archived" || cur.status === "disabled") { counts.unchanged++; return; }
    counts.obsolete++;
    note(d, cur.sourceRef ?? "", cur.lang ?? "", cur.title);
    ops.push(() => deps.store.update(numericId(cur), { ...toInput(cur), status: "obsolete" }, actor));
  });

  const base: SyncResult = { mode: opts.mode, applied: false, blocked: null, counts, excluded: ex.excluded, unknownBlockTypes: ex.unknownBlockTypes, items };
  if (opts.mode === "preview") return base;

  const source = (await deps.store.sources()).find((s) => s.source === STUDIO_SOURCE);
  if (!source?.enabled) return { ...base, blocked: "source_disabled" };
  // Salvaguarda: una lectura vacía de una fuente que ya tenía contenido casi seguro es un fallo, no «la web se vació».
  if (ex.candidates.length === 0 && existing.some((e) => e.status !== "obsolete") && !opts.allowEmpty) return { ...base, blocked: "empty_extraction_guard" };
  for (const op of ops) await op();
  return { ...base, applied: true };
}
