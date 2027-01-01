/**
 * Elephant Studio ES-049: herramientas de edición para agentes de IA autorizados.
 *
 * Una sola capa de dominio, la del editor: leer, modificar, validar, guardar borradores, publicar y recuperar versiones pasan por el MISMO
 * saneado (`normalizeBlocks`), las MISMAS comprobaciones previas (`prePublishIssues`, `interactionProblems`) y la MISMA persistencia
 * (`pageBuilderDb`, a través del puerto `AgentPagePort`) que usa una persona desde Studio. Nada de SQL ni de atajos: lo que una herramienta
 * escribe es un borrador normal que un diseñador humano abre y edita después con el inspector (principio de equivalencia humano-IA).
 *
 * Garantías en cada llamada, en este orden:
 *   1. identidad y empresa vienen del CONTEXTO del servidor (jamás de un parámetro de la herramienta);
 *   2. nivel de permiso de Studio (lectura / edición / publicación) comprobado antes de ejecutar;
 *   3. límite de frecuencia por persona y empresa;
 *   4. entrada validada con esquema estricto (claves desconocidas rechazadas) y con tamaño acotado;
 *   5. escritura con control de concurrencia optimista (`rev`) y, además, bajo el cerrojo de página de `pageBuilderDb`;
 *   6. registro de auditoría de cada llamada (también las rechazadas), sin contenido de la página ni secretos.
 */
import { z } from "zod";
import { BLOCK_CATALOG, BLOCK_TYPES, DEFAULT_BLOCK_STYLE, DEVICES, PAGE_LIMITS, PAGE_TEMPLATES, type Device, type PageBlock, type PageTemplateKey } from "../shared/pageBlocks";
import { GLOBAL_CATEGORIES } from "../shared/studio/globalBlocks";
import { parseChromeParts } from "../shared/studio/chrome";
import { PAGE_INPUT_RE } from "../shared/studio/pagePaths";
import { AgentOpError, applyOps, blockSummary, locate, pageOutline, type AgentOp } from "../shared/studio/agentOps";
import { interactionProblems } from "../shared/studio/interactions";
import { prePublishIssues } from "../shared/studio/prePublish";
import { DEVICE_PROPS, effectiveValue, propsFor } from "../shared/studio/responsive";
import { BLOCK_EXT_KEYS } from "../shared/studio/blockExt";
import { findBlock, walk } from "../shared/studio/tree";
import { PageBlocksError, normalizeBlocks } from "./_core/pageBlocks";
import { UPLOAD_IMAGE_TYPES } from "../shared/studio/uploadImageTypes";
import { SITE_CHROME_KEYS, ThemeValueError, cleanThemeValues } from "./_core/theme";

// ─── Errores y contexto ────────────────────────────────────────────────────────────────────────────────────────────

export type AgentErrorCode = "ENTRADA_NO_VALIDA" | "PERMISO_DENEGADO" | "NO_ENCONTRADO" | "CONFLICTO" | "VALIDACION" | "LIMITE" | "NO_DISPONIBLE" | "HERRAMIENTA_DESCONOCIDA";

/** Error con código estable que el agente puede interpretar (y un mensaje en claro con qué hacer). */
export class AgentToolError extends Error {
  constructor(readonly code: AgentErrorCode, message: string, readonly detail?: Record<string, unknown>) {
    super(message);
    this.name = "AgentToolError";
  }
}

export type ToolLevel = "read" | "edit" | "publish" | "admin";

export interface AgentPageInfo { slug: string; title: string; isPublished: boolean; hasDraft: boolean; isHome: boolean; updatedAt: string | null; metaTitle?: string | null; metaDescription?: string | null; inHeader?: boolean; inFooter?: boolean; isLegal?: boolean }
/** Bloque global (biblioteca de la empresa: los componentes y variantes de ES-039 se apoyan en ellos). */
export interface AgentGlobalSummary { id: number; key: string; name: string; description: string | null; category: string; status: string; version: number; publishedVersion: number; pending: boolean; livePages: number; draftPages: number }
export interface AgentGlobalDetail extends AgentGlobalSummary { draft: PageBlock[]; published: PageBlock[] | null }
export interface AgentNewPage { title: string; slug: string; template: PageTemplateKey; metaDescription?: string | null; addToMenu: boolean }
export interface AgentPageSettings { slug: string; newSlug?: string; title: string; metaTitle?: string | null; metaDescription?: string | null }
export interface AgentVersionInfo { id: number; number: number; publishedAt: string | null; author: string | null; note: string; blockCount: number; isCurrent: boolean }
export interface AgentMediaInfo { id: number; url: string; name: string; mimeType: string | null; size: number | null }
export interface AgentEditorState { slug: string; title: string; isPublished: boolean; blocks: PageBlock[]; source: "draft" | "published" | "converted" | "empty"; draftSavedAt: string | null; token: string }

/**
 * Puerto de datos: la ÚNICA puerta a la persistencia. En producción se implementa con `pageBuilderDb` (ver studioAgentPort.ts), que ya
 * resuelve la empresa del contexto del servidor; en las pruebas, con un repositorio en memoria. Sus errores de concurrencia
 * se señalan con `AgentConflict`.
 */
export interface AgentPagePort {
  listPages(): Promise<AgentPageInfo[]>;
  getEditor(slug: string): Promise<AgentEditorState | null>;
  getPublished(slug: string): Promise<PageBlock[] | null>;
  /** Guarda el borrador si `baseToken` sigue siendo el vigente; si no, lanza `AgentConflict`. */
  saveDraft(slug: string, blocks: PageBlock[], guard: { baseToken: string; owner: string }): Promise<{ token: string }>;
  publish(slug: string, author: string, guard: { baseToken: string; owner: string }): Promise<{ token: string }>;
  listVersions(slug: string): Promise<AgentVersionInfo[]>;
  restoreVersion(slug: string, id: number, guard: { baseToken: string; owner: string }): Promise<{ token: string }>;
  discardDraft(slug: string): Promise<void>;
  listMedia(): Promise<AgentMediaInfo[]>;
  /** Sube una imagen a la biblioteca de medios con la misma validación que la interfaz */
  uploadMedia(input: { name: string; mimeType: string; data: Buffer }, actorId: string): Promise<{ id: number; url: string; size: number }>;
  /** Captura (JPEG) de la página publicada de la propia web en un dispositivo */
  capturePage(input: { path: string; device: Device }): Promise<{ jpeg: Buffer; width: number; height: number }>;
  // ── Paridad con el resto de Studio (las mismas funciones que usa el editor; la empresa es la del servidor) ──
  /** `menuWarning`: la página se creó pero su enlace NO se añadió al menú */
  createPage(input: AgentNewPage): Promise<{ slug: string; menuWarning?: string }>;
  updatePageSettings(input: AgentPageSettings, actor: { id: string; name: string }): Promise<{ slug: string }>;
  duplicatePage(slug: string): Promise<{ slug: string }>;
  setPageInMenu(slug: string, zone: "header" | "footer", inMenu: boolean): Promise<void>;
  setHomePage(slug: string): Promise<void>;
  /** Ajustes de cabecera, pie y apariencia del sitio (solo las claves de `SITE_CHROME_KEYS`) */
  getSiteChrome(): Promise<Record<string, string>>;
  saveSiteChrome(clean: Record<string, string>): Promise<string[]>;
  listGlobals(): Promise<AgentGlobalSummary[]>;
  getGlobal(id: number): Promise<AgentGlobalDetail>;
  createGlobal(input: { name: string; description?: string | null; category?: string; blocks: unknown[] }, actorId: string): Promise<{ id: number; key: string; version: number }>;
  saveGlobalDraft(input: { id: number; expectedVersion: number; blocks?: unknown[]; name?: string; description?: string | null; category?: string }, actorId: string): Promise<{ version: number }>;
  publishGlobal(input: { id: number; confirmLivePages?: number; note?: string | null }, actorId: string): Promise<{ publishedVersion: number; livePages: number; draftPages: number }>;
  unpublishGlobal(input: { id: number; confirmLivePages?: number }, actorId: string): Promise<{ livePages: number }>;
}

export class AgentConflict extends Error {
  constructor(readonly currentToken: string) {
    super("La página ha cambiado desde que la leíste.");
    this.name = "AgentConflict";
  }
}

export interface AgentAuditEvent {
  at: string;
  tenantId: string;
  actorId: string;
  tool: string;
  ok: boolean;
  slug?: string;
  code?: AgentErrorCode | "ERROR_INTERNO";
  revBefore?: string;
  revAfter?: string;
  /** Resumen sin contenido: número de operaciones, ids afectados… */
  detail?: Record<string, unknown>;
}

export interface AgentToolContext {
  /** Empresa de la sesión (del servidor): solo sirve para aislar el historial y la frecuencia; los datos los aísla el puerto. */
  tenantId: string;
  actor: { id: string; name: string };
  /** ¿La sesión tiene este nivel de Studio? (corporativa: capacidades; panel: administración). Lo decide el servidor. */
  allow: (level: "edit" | "publish" | "admin") => boolean;
  port: AgentPagePort;
  audit: (e: AgentAuditEvent) => void;
  /** ES-049: límite por SCOPE del token (solo vía bearer), además de `allow` (permisos humanos vigentes): lo efectivo es la intersección. Ausente = sin límite (cookie). */
  scopeAllows?: (level: ToolLevel) => boolean;
  now: () => number;
  limiter: AgentRateLimiter;
  history: AgentHistory;
}

// ─── Frecuencia e historial de cambios ───────────────────────────────────────────────────────────────────────────

/** Ventana deslizante por clave (empresa + persona). Lecturas y escrituras tienen cupos distintos. */
export class AgentRateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private readonly max: { read: number; write: number } = { read: 120, write: 30 }, private readonly windowMs = 60_000) {}
  take(key: string, kind: "read" | "write", now: number): { ok: boolean; retryAfterMs: number } {
    const k = `${kind}|${key}`;
    const list = (this.hits.get(k) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length >= this.max[kind]) {
      this.hits.set(k, list);
      return { ok: false, retryAfterMs: Math.max(1, this.windowMs - (now - list[0])) };
    }
    list.push(now);
    this.hits.set(k, list);
    if (this.hits.size > 2000) this.hits.delete(this.hits.keys().next().value as string);
    return { ok: true, retryAfterMs: 0 };
  }
}

interface HistoryEntry { before: PageBlock[]; after: PageBlock[]; /** revisión resultante de aplicar esta entrada */ token: string; tool: string }
interface Stacks { undo: HistoryEntry[]; redo: HistoryEntry[] }
export const MAX_UNDO = 20;

/**
 * Historial de DESHACER/REHACER de lo que hacen las herramientas, por empresa + persona + página. Vive en la memoria del proceso (límite
 * declarado): si el servidor se reinicia se pierde, pero la recuperación duradera sigue siendo el historial de versiones y los puntos
 * de restauración del propio Studio. Deshacer solo actúa si la página sigue como la dejó la última herramienta (misma `rev`).
 */
export class AgentHistory {
  private map = new Map<string, Stacks>();
  private key = (t: string, a: string, s: string) => `${t}|${a}|${s}`;
  stacks(t: string, a: string, s: string): Stacks {
    const k = this.key(t, a, s);
    let st = this.map.get(k);
    if (!st) {
      st = { undo: [], redo: [] };
      this.map.set(k, st);
      if (this.map.size > 300) this.map.delete(this.map.keys().next().value as string);
    }
    return st;
  }
  push(t: string, a: string, s: string, e: HistoryEntry) {
    const st = this.stacks(t, a, s);
    st.undo.push(e);
    if (st.undo.length > MAX_UNDO) st.undo.shift();
    st.redo = [];
  }
  clear(t: string, a: string, s: string) { this.map.delete(this.key(t, a, s)); }
}

export const sharedLimiter = new AgentRateLimiter();
export const sharedHistory = new AgentHistory();

// ─── Esquemas ─────────────────────────────────────────────────────────────────────────────────────────────────────

const slug = z.string().regex(PAGE_INPUT_RE).describe("Dirección de la página (por ejemplo «inicio» o «servicios/spa»)");
const rev = z.string().min(1).max(64).describe("Revisión de la página que leíste (campo `rev`). Si otra persona o agente la cambió desde entonces, la operación se rechaza con CONFLICTO");
/** Imagen de entrada por herramienta: lo que cabe en una llamada (300 000 caracteres de JSON) con margen para el resto de campos. */
const MAX_B64_CHARS = 280_000;
export const MAX_MEDIA_BYTES = 200_000;
const globalId = z.number().int().positive();
const blockId = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
const device = z.enum(DEVICES);
const json = z.record(z.string(), z.unknown());

const place = z.object({
  padre: z.string().max(64).nullable().optional().describe("Id de la sección que contiene el destino; null o ausente = la propia página"),
  columna: z.number().int().min(0).max(5).optional().describe("Número de columna (desde 0) dentro de la sección"),
  posicion: z.number().int().min(0).max(500).optional().describe("Posición (desde 0) en esa lista; ausente = al final"),
}).strict();

const patch = z.object({
  datos: json.optional().describe("Campos de contenido del bloque (se fusionan con los actuales)"),
  estilo: json.optional().describe("Campos de estilo del bloque (fondo, espacios, tipografía básica…; se fusionan)"),
  propiedades: json.optional().describe("Propiedades de bloque: responsive, space, label, layers, divider, group, effects, parts, interact, typo, look, pos, box, vec, anim, vis (cada una se sustituye entera). vis = visibilidad por intervalos de anchura en px: {rules:[{k:'from'|'until'|'between'|'hideBetween',a:px,b?:px}]} (200-4000 px, máx. 6; 'oculto hasta 560' = {k:'from',a:561}); se suma a los interruptores por dispositivo (style.hideOn), que mandan"),
  quitar: z.array(z.string().max(30)).max(20).optional().describe("Propiedades de bloque que se eliminan"),
}).strict();

const op = z.discriminatedUnion("op", [
  z.object({ op: z.literal("crear"), tipo: z.enum(BLOCK_TYPES), datos: json.optional(), cambios: patch.optional(), lugar: place.optional() }).strict(),
  z.object({ op: z.literal("modificar"), id: blockId, cambios: patch }).strict(),
  z.object({ op: z.literal("mover"), id: blockId, lugar: place }).strict(),
  z.object({ op: z.literal("duplicar"), id: blockId }).strict(),
  z.object({ op: z.literal("eliminar"), id: blockId }).strict(),
  z.object({ op: z.literal("visibilidad"), ids: z.array(blockId).min(1).max(60), dispositivo: device, oculto: z.boolean() }).strict(),
]);

/** Tamaño máximo (caracteres de JSON) de los argumentos de una llamada. */
export const MAX_ARGS_CHARS = 300_000;
/** Tamaño máximo de una respuesta; por encima se pide leer por partes. */
export const MAX_RESULT_CHARS = 400_000;

// ─── Definición de herramientas ──────────────────────────────────────────────────────────────────────────────────

export interface AgentTool<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  level: ToolLevel;
  /** `write` cambia datos (no se ejecuta con un usuario de solo lectura) */
  kind: "read" | "write";
  available: boolean;
  input: S;
  run: (ctx: AgentToolContext, input: z.infer<S>) => Promise<unknown>;
}

function tool<S extends z.ZodType>(def: AgentTool<S>): AgentTool {
  return def as unknown as AgentTool;
}

const strict = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();

async function needEditor(ctx: AgentToolContext, s: string): Promise<AgentEditorState> {
  const ed = await ctx.port.getEditor(s);
  if (!ed) throw new AgentToolError("NO_ENCONTRADO", `La página «${s}» no existe (o no es de tu empresa). Usa listar_paginas.`);
  return ed;
}

const errorProblems = (blocks: PageBlock[]) => new Set(interactionProblems(blocks).filter((p) => p.severity === "error").map((p) => `${p.blockId}|${p.ruleId ?? ""}|${p.code}`));

/** Sanea con el normalizador del editor; un problema de contenido se devuelve como VALIDACION con el mensaje del editor. */
function sanitize(blocks: PageBlock[]): PageBlock[] {
  try {
    return normalizeBlocks(blocks);
  } catch (e) {
    if (e instanceof PageBlocksError) throw new AgentToolError("VALIDACION", e.message);
    throw e;
  }
}

function conflict(current: string): AgentToolError {
  return new AgentToolError("CONFLICTO", "La página ha cambiado desde que la leíste (otra persona, otra pestaña u otra herramienta). No se ha guardado nada: vuelve a leerla con leer_pagina y repite el cambio sobre la revisión nueva.", { revActual: current });
}

/** Mira qué claves enviadas no han quedado tal cual tras el saneado (valores ajustados o descartados por seguridad). */
function ajustes(ops: readonly AgentOp[], saved: PageBlock[]): string[] {
  const out: string[] = [];
  for (const o of ops) {
    if (o.op !== "modificar") continue;
    const f = findBlock(saved, o.id);
    if (!f) continue;
    const b = f.block as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(o.cambios.datos ?? {})) if (JSON.stringify((b.data as Record<string, unknown>)?.[k]) !== JSON.stringify(v)) out.push(`${o.id}: datos.${k} se ha ajustado o descartado al sanearlo`);
    for (const [k, v] of Object.entries(o.cambios.estilo ?? {})) if (JSON.stringify((b.style as Record<string, unknown> | undefined)?.[k]) !== JSON.stringify(v)) out.push(`${o.id}: estilo.${k} se ha ajustado o descartado al sanearlo`);
    for (const k of Object.keys(o.cambios.propiedades ?? {})) if (b[k] === undefined) out.push(`${o.id}: la propiedad «${k}» no es válida y se ha descartado`);
  }
  return out;
}

/** Cauce único de escritura de contenido: conflicto → operaciones → saneado → comprobación de interacciones → guardado → historial. */
async function commit(ctx: AgentToolContext, toolName: string, s: string, baseRev: string, ops: readonly AgentOp[]) {
  const ed = await needEditor(ctx, s);
  if (ed.token !== baseRev) throw conflict(ed.token);
  let applied;
  try {
    applied = applyOps(ed.blocks, ops, PAGE_LIMITS.blocks);
  } catch (e) {
    if (e instanceof AgentOpError) throw new AgentToolError("VALIDACION", e.message);
    throw e;
  }
  const saneados = sanitize(applied.blocks);
  const before = errorProblems(ed.blocks);
  const nuevos = interactionProblems(saneados).filter((p) => p.severity === "error" && !before.has(`${p.blockId}|${p.ruleId ?? ""}|${p.code}`));
  if (nuevos.length) throw new AgentToolError("VALIDACION", `Las interacciones tendrían errores: ${nuevos.map((p) => p.message).join(" ")}`, { problemas: nuevos });
  const saved = await saveGuarded(ctx, s, saneados, baseRev);
  ctx.history.push(ctx.tenantId, ctx.actor.id, s, { before: ed.blocks, after: saneados, token: saved.token, tool: toolName });
  return { revAnterior: baseRev, rev: saved.token, creados: applied.creados, avisos: ajustes(ops, saneados), totalBloques: countAll(saneados) };
}

async function saveGuarded(ctx: AgentToolContext, s: string, blocks: PageBlock[], baseToken: string) {
  try {
    return await ctx.port.saveDraft(s, blocks, { baseToken, owner: ctx.actor.id });
  } catch (e) {
    if (e instanceof AgentConflict) throw conflict(e.currentToken);
    if (e instanceof PageBlocksError) throw new AgentToolError("VALIDACION", e.message);
    throw e;
  }
}

function countAll(blocks: PageBlock[]): number {
  let n = 0;
  walk(blocks, () => n++);
  return n;
}

/** Estilo efectivo de un bloque (valores por defecto + los suyos + los de un dispositivo). */
function effective(b: PageBlock, dev?: Device) {
  const own = (b.style ?? {}) as unknown as Record<string, unknown>;
  const estilo = { ...(DEFAULT_BLOCK_STYLE as unknown as Record<string, unknown>), ...own };
  const porDispositivo: Record<string, string> = {};
  if (dev) for (const p of propsFor(b.type)) porDispositivo[p] = effectiveValue(b as never, p, dev);
  return { estilo, ...(dev ? { dispositivo: dev, valoresPorDispositivo: porDispositivo, oculto: !!b.style?.hideOn?.includes(dev) } : {}) };
}

function blockDetail(blocks: PageBlock[], id: string, dev?: Device) {
  const f = findBlock(blocks, id);
  if (!f) throw new AgentToolError("NO_ENCONTRADO", `El bloque «${id}» no existe en esa página. Usa leer_pagina para ver los ids.`);
  const b = f.block as unknown as Record<string, unknown>;
  const ext: Record<string, unknown> = {};
  for (const k of BLOCK_EXT_KEYS) if (b[k] !== undefined) ext[k] = b[k];
  const hijos = f.block.type === "section" || f.block.type === "modal" ? f.block.data.columns.map((c, i) => ({ columna: i, bloques: c.blocks.map((x) => x.id) })) : undefined;
  return { bloque: f.block, ubicacion: locate(blocks, id), propiedadesExtendidas: ext, efectivo: effective(f.block, dev), ...(hijos ? { hijos } : {}), editablePorPersona: true };
}

const origen = z.enum(["borrador", "publicada"]).default("borrador").describe("«borrador» = lo que se está editando; «publicada» = lo que ve la web");
async function blocksOf(ctx: AgentToolContext, s: string, from: "borrador" | "publicada") {
  if (from === "publicada") {
    await needEditor(ctx, s);
    const pub = await ctx.port.getPublished(s);
    if (!pub) throw new AgentToolError("NO_ENCONTRADO", "Esa página no tiene versión publicada.");
    return { blocks: pub, rev: null as string | null };
  }
  const ed = await needEditor(ctx, s);
  return { blocks: ed.blocks, rev: ed.token as string | null };
}

const notAvailable = (name: string, why: string): AgentTool => tool({
  name, description: `NO DISPONIBLE. ${why}`, level: "read", kind: "read", available: false, input: strict({ slug: slug.optional() }),
  run: async () => { throw new AgentToolError("NO_DISPONIBLE", why); },
});

/** ¿Puede ESTA llamada usar una herramienta de ese nivel? Misma regla que `executeTool`: permiso humano vigente ∩ scope del token. */
function levelUsable(ctx: AgentToolContext, level: ToolLevel): boolean {
  const human = level === "read" ? ctx.allow("edit") : ctx.allow(level);
  return human && (!ctx.scopeAllows || ctx.scopeAllows(level));
}

/** Cambios que alteran la web VIVA aunque la herramienta sea de edición: exigen además el nivel de publicar (permiso humano ∩ scope). */
function needPublishFor(ctx: AgentToolContext, why: string): void {
  if (!levelUsable(ctx, "publish")) throw new AgentToolError("PERMISO_DENEGADO", `${why} cambia la web publicada: exige el permiso de publicación (concedido al conectar y vigente en tu usuario).`);
}

export const AGENT_TOOLS: AgentTool[] = [
  // ── Lectura ──
  tool({
    name: "consultar_capacidades", description: "Dice qué puedes hacer con esta conexión: el nivel efectivo (leer, editar, publicar, administrar), las herramientas disponibles y los límites de uso. Es el cruce de los permisos concedidos al conectar, los permisos actuales de la persona y la licencia; nunca los amplía y no devuelve datos sensibles.", level: "read", kind: "read", available: true,
    input: strict({}),
    run: async (ctx) => {
      const niveles = { leer: levelUsable(ctx, "read"), editar: levelUsable(ctx, "edit"), publicar: levelUsable(ctx, "publish"), administrar: levelUsable(ctx, "admin") };
      return {
        via: ctx.scopeAllows ? "conexion_oauth" : "sesion",
        persona: ctx.actor.name,
        niveles,
        herramientas: AGENT_TOOLS.filter((t) => t.available && levelUsable(ctx, t.level)).map((t) => ({ nombre: t.name, nivel: t.level, tipo: t.kind })),
        limites: { lecturasPorMinuto: 120, escriturasPorMinuto: 30, maxCaracteresPeticion: MAX_ARGS_CHARS, maxCaracteresRespuesta: MAX_RESULT_CHARS },
        nota: "Publicar y administrar exigen además un permiso concedido al conectar y que la persona lo tenga hoy. Si algo cambia, vuelve a llamar a esta herramienta.",
      };
    },
  }),
  tool({
    name: "listar_paginas", description: "Lista las páginas de la empresa (dirección, título, si está publicada y si tiene borrador).", level: "read", kind: "read", available: true,
    input: strict({}),
    run: async (ctx) => ({ paginas: await ctx.port.listPages() }),
  }),
  tool({
    name: "listar_tipos_bloque", description: "Catálogo de tipos de componente que se pueden crear (tipo, nombre y descripción).", level: "read", kind: "read", available: true,
    input: strict({}),
    run: async () => ({ tipos: BLOCK_CATALOG.map((b) => ({ tipo: b.type, nombre: b.label, descripcion: b.description })), propiedadesExtendidas: Array.from(BLOCK_EXT_KEYS) }),
  }),
  tool({
    name: "leer_pagina",
    description: "Lee una página: revisión (`rev`, imprescindible para escribir), origen del contenido y jerarquía de componentes. Con `detalle: completo` incluye además todos los bloques con sus propiedades.",
    level: "read", kind: "read", available: true,
    input: strict({ slug, detalle: z.enum(["esquema", "completo"]).default("esquema") }),
    run: async (ctx, i) => {
      const ed = await needEditor(ctx, i.slug);
      const out: Record<string, unknown> = { slug: ed.slug, titulo: ed.title, publicada: ed.isPublished, origen: ed.source, borradorGuardado: ed.draftSavedAt, rev: ed.token, totalBloques: countAll(ed.blocks), jerarquia: pageOutline(ed.blocks) };
      if (i.detalle === "completo") out.bloques = ed.blocks;
      return out;
    },
  }),
  tool({
    name: "leer_bloque", description: "Lee un componente con TODAS sus propiedades (datos, estilo, responsive, interacciones, tipografía, posición, dimensiones, vectorial, animación), su ubicación y sus estilos efectivos (por dispositivo si lo indicas).", level: "read", kind: "read", available: true,
    input: strict({ slug, id: blockId, dispositivo: device.optional(), origen }),
    run: async (ctx, i) => {
      const { blocks, rev: r } = await blocksOf(ctx, i.slug, i.origen);
      return { rev: r, ...blockDetail(blocks, i.id, i.dispositivo) };
    },
  }),
  tool({
    name: "leer_publicada", description: "Lee lo que está publicado ahora en la web (jerarquía y, con `detalle: completo`, los bloques).", level: "read", kind: "read", available: true,
    input: strict({ slug, detalle: z.enum(["esquema", "completo"]).default("esquema") }),
    run: async (ctx, i) => {
      const { blocks } = await blocksOf(ctx, i.slug, "publicada");
      return { slug: i.slug, totalBloques: countAll(blocks), jerarquia: pageOutline(blocks), ...(i.detalle === "completo" ? { bloques: blocks } : {}) };
    },
  }),
  tool({
    name: "listar_versiones", description: "Historial de versiones publicadas de una página (de la más reciente a la más antigua) para poder recuperar una.", level: "read", kind: "read", available: true,
    input: strict({ slug }),
    run: async (ctx, i) => { await needEditor(ctx, i.slug); return { versiones: await ctx.port.listVersions(i.slug) }; },
  }),
  tool({
    name: "listar_medios", description: "Lista los archivos de la biblioteca de medios de la empresa (id, URL, nombre, tipo, tamaño). Usa estas URL en los componentes de imagen.", level: "read", kind: "read", available: true,
    input: strict({ limite: z.number().int().min(1).max(200).default(50) }),
    run: async (ctx, i) => { const all = await ctx.port.listMedia(); return { total: all.length, medios: all.slice(0, i.limite) }; },
  }),
  tool({
    name: "previsualizar",
    description: "Vista estructural de la página tal como se presenta en un dispositivo: qué bloques se ven, cuáles se ocultan y los valores efectivos de tamaño, alineación y espacios de ese dispositivo. No dibuja píxeles (para capturas ver capturar_pagina).",
    level: "read", kind: "read", available: true,
    input: strict({ slug, dispositivo: device, origen }),
    run: async (ctx, i) => {
      const { blocks, rev: r } = await blocksOf(ctx, i.slug, i.origen);
      const visibles: unknown[] = [];
      const ocultos: string[] = [];
      walk(blocks, ({ block, depth }) => {
        if (block.style?.hideOn?.includes(i.dispositivo)) { ocultos.push(block.id); return; }
        visibles.push({ id: block.id, tipo: block.type, profundidad: depth, resumen: blockSummary(block), ...effective(block, i.dispositivo) , ...(block.pos ? { posicion: block.pos } : {}), ...(block.box ? { dimensiones: block.box } : {}) });
      });
      return { rev: r, dispositivo: i.dispositivo, visibles: visibles.length, ocultos, bloques: visibles.map((v) => { const x = v as Record<string, unknown>; const { estilo: _e, ...rest } = x; return rest; }) };
    },
  }),
  tool({
    name: "validar_pagina",
    description: "Valida la página sin guardar nada: contenido que el editor rechazaría, errores que impiden publicar, avisos (accesibilidad, enlaces, peso) y problemas de interacciones (destinos rotos, bucles). Úsalo antes de publicar.",
    level: "read", kind: "read", available: true,
    input: strict({ slug, origen }),
    run: async (ctx, i) => {
      const { blocks, rev: r } = await blocksOf(ctx, i.slug, i.origen);
      let saneado: PageBlock[] | null = null;
      let contenido: string | null = null;
      try { saneado = normalizeBlocks(blocks); } catch (e) { contenido = e instanceof PageBlocksError ? e.message : "El contenido no es válido."; }
      const issues = prePublishIssues(saneado ?? blocks);
      const inter = interactionProblems(saneado ?? blocks);
      const bloqueantes = issues.filter((x) => x.blocking).map((x) => ({ bloque: x.blockId, mensaje: x.message.replace(/\{(\w+)\}/g, (_, k) => String(x.params?.[k] ?? "")) }));
      const avisos = issues.filter((x) => !x.blocking).map((x) => ({ bloque: x.blockId, mensaje: x.message.replace(/\{(\w+)\}/g, (_, k) => String(x.params?.[k] ?? "")) }));
      const errInter = inter.filter((p) => p.severity === "error");
      return {
        rev: r, valida: !contenido && !bloqueantes.length && !errInter.length, puedePublicarse: !contenido && !bloqueantes.length,
        errorContenido: contenido, bloqueantes, avisos,
        interacciones: { errores: errInter, avisos: inter.filter((p) => p.severity === "warning") },
      };
    },
  }),
  tool({
    name: "listar_globales", description: "Biblioteca de bloques globales de la empresa (componentes reutilizables y sus variantes: ES-039): id, nombre, estado, versión y en cuántas páginas se usan.", level: "read", kind: "read", available: true,
    input: strict({}),
    run: async (ctx) => ({ globales: await siteCall(() => ctx.port.listGlobals()) }),
  }),
  tool({
    name: "leer_global", description: "Lee un bloque global con su borrador y su contenido publicado. Usa su `version` como `versionEsperada` al guardar.", level: "read", kind: "read", available: true,
    input: strict({ id: globalId }),
    run: async (ctx, i) => ({ global: await siteCall(() => ctx.port.getGlobal(i.id)) }),
  }),
  tool({
    name: "leer_cabecera_pie", description: "Lee los ajustes de cabecera, pie y apariencia de TODA la web (botón, teléfono, navegación, logotipo, pie, partes con estilo propio: ES-044). Las claves son las que admite guardar_cabecera_pie. Exige el nivel de administración de Studio, como la pantalla de ajustes de la interfaz.", level: "admin", kind: "read", available: true,
    input: strict({}),
    run: async (ctx) => {
      const valores = await ctx.port.getSiteChrome();
      return { valores, partes: parseChromeParts(valores.site_chrome_parts) ?? null, clavesAdmitidas: Array.from(SITE_CHROME_KEYS) };
    },
  }),
  tool({
    name: "capturar_pagina",
    description: "Captura de imagen (JPEG en base64, `imagenBase64`) de la página PUBLICADA tal como la ve un visitante, en escritorio (1440 px), tableta (768) o móvil (390), hasta 4000 px de alto. Solo la propia web de la empresa, sin sesión ni cookies; una captura a la vez. Para ver el borrador usa previsualizar.",
    level: "read", kind: "read", available: true,
    input: strict({ slug, dispositivo: device.default("desktop") }),
    run: async (ctx, i) => {
      const r = await captureOf(ctx, i.slug, i.dispositivo);
      return { slug: i.slug, dispositivo: i.dispositivo, tipo: "image/jpeg", ancho: r.width, alto: r.height, bytes: r.jpeg.length, imagenBase64: r.jpeg.toString("base64") };
    },
  }),
  tool({
    name: "comparar_con_referencia",
    description: "Compara la captura de la página PUBLICADA con una imagen de referencia (PNG, JPEG o WebP en base64, hasta ~200 KB) con el mismo comparador que Studio (ES-048): porcentaje de coincidencia, regiones con más diferencia y aviso de proporciones. No devuelve imágenes.",
    level: "read", kind: "read", available: true,
    input: strict({ slug, dispositivo: device.default("desktop"), referenciaBase64: z.string().min(16).max(MAX_B64_CHARS).regex(/^[A-Za-z0-9+/]+={0,2}$/), tolerancia: z.number().int().min(0).max(50).default(8) }),
    run: async (ctx, i) => {
      const ref = Buffer.from(i.referenciaBase64, "base64");
      const cap = await import("./studioAgentCapture");
      const { compareImages } = await import("../shared/studio/refCompare");
      let refImg;
      try { refImg = await cap.decodeRgba(ref); } catch (e) { if (e instanceof cap.CaptureError) throw new AgentToolError("VALIDACION", e.message); throw e; }
      const shot = await captureOf(ctx, i.slug, i.dispositivo);
      const mine = await cap.decodeRgba(shot.jpeg);
      const { result } = compareImages(mine, refImg, i.tolerancia);
      return { slug: i.slug, dispositivo: i.dispositivo, coincidenciaPorcentaje: result.matchPercent, pixelesDistintos: result.differentPixels, pixelesTotales: result.totalPixels, tolerancia: result.tolerance, regiones: result.topRegions, avisoProporciones: result.aspectWarning, diferenciaProporcionesPorcentaje: result.aspectDiffPercent, tamanosDistintos: result.sizeMismatch, ancho: result.width, alto: result.height };
    },
  }),
  tool({
    name: "subir_medio",
    description: "Sube una imagen a la biblioteca de medios (base64, hasta ~200 KB; JPEG, PNG, WebP, GIF, AVIF o SVG seguro) con la MISMA validación que la subida de la interfaz (tipo real del contenido, tamaño máximo de la empresa, SVG sin scripts, cuota). Devuelve la URL para usarla en los componentes. Para archivos mayores usa la biblioteca de medios de Studio.",
    level: "edit", kind: "write", available: true,
    input: strict({ nombre: z.string().trim().min(1).max(120).regex(/^[^\\/\0]+$/, "Sin rutas ni barras"), tipo: z.enum(UPLOAD_IMAGE_TYPES), datosBase64: z.string().min(8).max(MAX_B64_CHARS).regex(/^[A-Za-z0-9+/]+={0,2}$/, "Base64 no válido") }),
    run: async (ctx, i) => {
      const data = Buffer.from(i.datosBase64, "base64");
      if (data.length === 0 || data.length > MAX_MEDIA_BYTES) throw new AgentToolError("ENTRADA_NO_VALIDA", `La imagen debe pesar entre 1 byte y ${MAX_MEDIA_BYTES} bytes por esta vía.`);
      return siteCall(() => ctx.port.uploadMedia({ name: i.nombre, mimeType: i.tipo, data }, ctx.actor.id));
    },
  }),

  // ── Edición (siempre sobre el BORRADOR; no publican) ──
  tool({
    name: "crear_bloque", description: "Crea un componente (también contenedores: tipo `section` con columnas; un componente anidado se crea con `lugar.padre` y `lugar.columna`). Devuelve el id nuevo y la nueva `rev`.", level: "edit", kind: "write", available: true,
    input: strict({ slug, rev, tipo: z.enum(BLOCK_TYPES), datos: json.optional(), cambios: patch.optional(), lugar: place.optional() }),
    run: (ctx, i) => commit(ctx, "crear_bloque", i.slug, i.rev, [{ op: "crear", tipo: i.tipo, datos: i.datos, cambios: i.cambios, lugar: i.lugar }]),
  }),
  tool({
    name: "modificar_bloque", description: "Modifica varias propiedades de un componente en una sola operación (datos, estilo y propiedades de bloque como responsive, tipografía, posición, interacciones o animación). Los valores se sanean igual que en el editor.", level: "edit", kind: "write", available: true,
    input: strict({ slug, rev, id: blockId, cambios: patch }),
    run: (ctx, i) => commit(ctx, "modificar_bloque", i.slug, i.rev, [{ op: "modificar", id: i.id, cambios: i.cambios }]),
  }),
  tool({
    name: "mover_bloque", description: "Reordena un componente o lo mueve a otra sección/columna.", level: "edit", kind: "write", available: true,
    input: strict({ slug, rev, id: blockId, lugar: place }),
    run: (ctx, i) => commit(ctx, "mover_bloque", i.slug, i.rev, [{ op: "mover", id: i.id, lugar: i.lugar }]),
  }),
  tool({
    name: "duplicar_bloque", description: "Duplica un componente (con todo lo que contiene) justo detrás del original.", level: "edit", kind: "write", available: true,
    input: strict({ slug, rev, id: blockId }),
    run: (ctx, i) => commit(ctx, "duplicar_bloque", i.slug, i.rev, [{ op: "duplicar", id: i.id }]),
  }),
  tool({
    name: "eliminar_bloque", description: "Elimina un componente del borrador (recuperable con deshacer o con una versión anterior).", level: "edit", kind: "write", available: true,
    input: strict({ slug, rev, id: blockId }),
    run: (ctx, i) => commit(ctx, "eliminar_bloque", i.slug, i.rev, [{ op: "eliminar", id: i.id }]),
  }),
  tool({
    name: "aplicar_lote", description: "Aplica varias operaciones EN ORDEN y de forma atómica (o se guardan todas o ninguna): crear, modificar, mover, duplicar, eliminar y mostrar/ocultar por dispositivo. Máximo 50 operaciones.", level: "edit", kind: "write", available: true,
    input: strict({ slug, rev, operaciones: z.array(op).min(1).max(50) }),
    run: (ctx, i) => commit(ctx, "aplicar_lote", i.slug, i.rev, i.operaciones as AgentOp[]),
  }),
  tool({
    name: "configurar_interacciones",
    description: "Configura las interacciones de un componente (reglas «cuando… hacer…» y reacciones a estados: ES-038). `interact: null` las elimina. Se valida con las mismas comprobaciones del editor (destinos rotos, bucles) antes de guardar.",
    level: "edit", kind: "write", available: true,
    input: strict({ slug, rev, id: blockId, interact: json.nullable() }),
    run: async (ctx, i) => {
      const r = await commit(ctx, "configurar_interacciones", i.slug, i.rev, [{ op: "modificar", id: i.id, cambios: i.interact === null ? { quitar: ["interact"] } : { propiedades: { interact: i.interact } } }]);
      const ed = await needEditor(ctx, i.slug);
      return { ...r, avisosInteracciones: interactionProblems(ed.blocks).filter((p) => p.severity === "warning") };
    },
  }),
  tool({
    name: "configurar_animacion", description: "Configura la animación de un componente (propiedad `anim`, ES-042). `anim: null` la elimina.", level: "edit", kind: "write", available: true,
    input: strict({ slug, rev, id: blockId, anim: json.nullable() }),
    run: (ctx, i) => commit(ctx, "configurar_animacion", i.slug, i.rev, [{ op: "modificar", id: i.id, cambios: i.anim === null ? { quitar: ["anim"] } : { propiedades: { anim: i.anim } } }]),
  }),
  tool({
    name: "crear_pagina", description: "Crea una página nueva en BORRADOR (sin publicar) con los bloques de una plantilla, como «Nueva página» en Studio. Con `enMenuCabecera` se añade al menú en vivo (o al borrador de cabecera y pie si lo hay): exige el permiso de publicación. Si la respuesta trae `avisoMenu`, la página se creó pero el enlace NO se añadió: díselo a la persona. Después se rellena con las herramientas de bloques usando la `rev` que devuelve.", level: "edit", kind: "write", available: true,
    input: strict({ slug, titulo: z.string().trim().min(1).max(200), plantilla: z.enum(PAGE_TEMPLATES.map((t) => t.key) as unknown as [PageTemplateKey, ...PageTemplateKey[]]).default("blank"), metaDescripcion: z.string().trim().max(300).nullish(), enMenuCabecera: z.boolean().default(false) }),
    run: async (ctx, i) => {
      if (i.enMenuCabecera) needPublishFor(ctx, "Añadir la página al menú de la cabecera");
      const creada = await siteCall(() => ctx.port.createPage({ title: i.titulo, slug: i.slug, template: i.plantilla, metaDescription: i.metaDescripcion ?? null, addToMenu: i.enMenuCabecera }));
      const ed = await needEditor(ctx, i.slug);
      return { slug: i.slug, rev: ed.token, totalBloques: countAll(ed.blocks), publicada: false, ...(creada.menuWarning ? { enMenuCabecera: false, avisoMenu: creada.menuWarning } : {}) };
    },
  }),
  tool({
    name: "configurar_pagina", description: "Cambia el título, la dirección y los textos para buscadores de una página (como «Ajustes de la página»). Al cambiar la dirección se crea una redirección 301. Lo que no envíes se conserva. En una página YA publicada (o la portada) cambia la web en vivo: exige el permiso de publicación.", level: "edit", kind: "write", available: true,
    input: strict({ slug, titulo: z.string().trim().min(1).max(200).optional(), nuevaDireccion: z.string().regex(PAGE_INPUT_RE).optional(), metaTitulo: z.string().trim().max(200).nullish(), metaDescripcion: z.string().trim().max(300).nullish() }),
    run: async (ctx, i) => {
      const cur = (await ctx.port.listPages()).find((p) => p.slug === i.slug);
      if (!cur) throw new AgentToolError("NO_ENCONTRADO", `La página «${i.slug}» no existe (o no es de tu empresa). Usa listar_paginas.`);
      // Título, dirección (301) y textos SEO de una página YA publicada o de la portada cambian la web en vivo al instante (no hay borrador de ajustes)
      if (cur.isPublished || cur.isHome) needPublishFor(ctx, "Cambiar los ajustes de una página publicada");
      // Cambiar la dirección arrastra a las subpáginas y reescribe los enlaces de menú: si la página, o cualquier descendiente, está publicada
      // (o es la portada) o tiene entrada de menú, el cambio llega a la web en vivo aunque la página tocada sea un borrador.
      const renames = !!i.nuevaDireccion && i.nuevaDireccion !== i.slug;
      const afectadas = (await ctx.port.listPages()).filter((p) => p.slug === i.slug || (renames && p.slug.startsWith(`${i.slug}/`)));
      if (afectadas.some((p) => p.isPublished || p.isHome || p.inHeader || p.inFooter)) needPublishFor(ctx, "Cambiar los ajustes de una página que está en el menú o que tiene subpáginas publicadas");
      const r = await siteCall(() => ctx.port.updatePageSettings({ slug: i.slug, ...(i.nuevaDireccion ? { newSlug: i.nuevaDireccion } : {}), title: i.titulo ?? cur.title, metaTitle: i.metaTitulo === undefined ? cur.metaTitle ?? null : i.metaTitulo, metaDescription: i.metaDescripcion === undefined ? cur.metaDescription ?? null : i.metaDescripcion }, ctx.actor));
      const ed = await needEditor(ctx, r.slug);
      return { slug: r.slug, rev: ed.token };
    },
  }),
  tool({
    name: "duplicar_pagina", description: "Copia una página (en borrador, sin menú) con el contenido que se ve en su editor.", level: "edit", kind: "write", available: true,
    input: strict({ slug }),
    run: async (ctx, i) => {
      await needEditor(ctx, i.slug);
      const r = await siteCall(() => ctx.port.duplicatePage(i.slug));
      const ed = await needEditor(ctx, r.slug);
      return { slug: r.slug, rev: ed.token };
    },
  }),
  tool({
    name: "crear_global", description: "Crea un bloque global (componente reutilizable) en borrador con los bloques indicados. No cambia ninguna página ni la web hasta publicar_global.", level: "edit", kind: "write", available: true,
    input: strict({ nombre: z.string().trim().min(1).max(300), descripcion: z.string().max(600).nullish(), categoria: z.enum(GLOBAL_CATEGORIES).optional(), bloques: z.array(z.unknown()).min(1).max(40) }),
    run: async (ctx, i) => ({ ...(await siteCall(() => ctx.port.createGlobal({ name: i.nombre, description: i.descripcion ?? null, category: i.categoria, blocks: i.bloques }, ctx.actor.id))), publicado: false }),
  }),
  tool({
    name: "guardar_global", description: "Guarda el BORRADOR de un bloque global (contenido, nombre, descripción o categoría). Nunca cambia la web. Con `versionEsperada` obsoleta devuelve CONFLICTO.", level: "edit", kind: "write", available: true,
    input: strict({ id: globalId, versionEsperada: z.number().int().min(0), bloques: z.array(z.unknown()).max(40).optional(), nombre: z.string().max(300).optional(), descripcion: z.string().max(600).nullish(), categoria: z.enum(GLOBAL_CATEGORIES).optional() }),
    run: async (ctx, i) => siteCall(() => ctx.port.saveGlobalDraft({ id: i.id, expectedVersion: i.versionEsperada, blocks: i.bloques, name: i.nombre, description: i.descripcion, category: i.categoria }, ctx.actor.id)),
  }),
  tool({
    name: "guardar_borrador", description: "Sustituye el borrador completo de la página por la lista de bloques indicada (saneada como en el editor). Para cambios puntuales usa las demás herramientas.", level: "edit", kind: "write", available: true,
    input: strict({ slug, rev, bloques: z.array(z.unknown()).max(PAGE_LIMITS.blocks) }),
    run: async (ctx, i) => {
      const ed = await needEditor(ctx, i.slug);
      if (ed.token !== i.rev) throw conflict(ed.token);
      const saneados = sanitize(i.bloques as PageBlock[]);
      const saved = await saveGuarded(ctx, i.slug, saneados, i.rev);
      ctx.history.push(ctx.tenantId, ctx.actor.id, i.slug, { before: ed.blocks, after: saneados, token: saved.token, tool: "guardar_borrador" });
      return { revAnterior: i.rev, rev: saved.token, totalBloques: countAll(saneados) };
    },
  }),
  tool({
    name: "deshacer", description: "Deshace el último cambio hecho con estas herramientas en esa página. Solo si la página sigue como la dejó ese cambio (si alguien más la tocó, devuelve CONFLICTO; entonces usa listar_versiones). El historial vive en la memoria del servidor: se pierde si se reinicia.", level: "edit", kind: "write", available: true,
    input: strict({ slug, rev }),
    run: (ctx, i) => stepHistory(ctx, i.slug, i.rev, "undo"),
  }),
  tool({
    name: "rehacer", description: "Rehace el último cambio deshecho (mismas condiciones que deshacer).", level: "edit", kind: "write", available: true,
    input: strict({ slug, rev }),
    run: (ctx, i) => stepHistory(ctx, i.slug, i.rev, "redo"),
  }),

  // ── Publicación y versiones (cambian lo que ve la web) ──
  tool({
    name: "publicar", description: "Publica el borrador de la página en la web. Exige el permiso de publicar y que la página no tenga errores bloqueantes (ver validar_pagina). Deja una versión recuperable.", level: "publish", kind: "write", available: true,
    input: strict({ slug, rev }),
    run: async (ctx, i) => {
      const ed = await needEditor(ctx, i.slug);
      if (ed.token !== i.rev) throw conflict(ed.token);
      if (ed.source !== "draft") throw new AgentToolError("VALIDACION", "No hay cambios pendientes de publicar (no existe borrador).");
      try {
        const r = await ctx.port.publish(i.slug, `${ctx.actor.name} (agente IA)`, { baseToken: i.rev, owner: ctx.actor.id });
        ctx.history.clear(ctx.tenantId, ctx.actor.id, i.slug);
        return { publicada: true, revAnterior: i.rev, rev: r.token };
      } catch (e) {
        if (e instanceof AgentConflict) throw conflict(e.currentToken);
        if (e instanceof PageBlocksError) throw new AgentToolError("VALIDACION", e.message);
        throw e;
      }
    },
  }),
  tool({
    name: "publicar_global", description: "Publica un bloque global: se refleja en todas las páginas ya publicadas que lo usan. Exige confirmar el alcance con `confirmarPaginasEnVivo` = número de páginas publicadas afectadas (mira listar_globales).", level: "publish", kind: "write", available: true,
    input: strict({ id: globalId, confirmarPaginasEnVivo: z.number().int().min(0).max(100_000).optional(), nota: z.string().max(300).nullish() }),
    run: async (ctx, i) => siteCall(() => ctx.port.publishGlobal({ id: i.id, confirmLivePages: i.confirmarPaginasEnVivo, note: i.nota ?? null }, ctx.actor.id)),
  }),
  tool({
    name: "retirar_global", description: "Retira un bloque global publicado (las páginas dejan de mostrarlo). Exige confirmar el alcance igual que publicar_global.", level: "publish", kind: "write", available: true,
    input: strict({ id: globalId, confirmarPaginasEnVivo: z.number().int().min(0).max(100_000).optional() }),
    run: async (ctx, i) => siteCall(() => ctx.port.unpublishGlobal({ id: i.id, confirmLivePages: i.confirmarPaginasEnVivo }, ctx.actor.id)),
  }),
  tool({
    name: "guardar_cabecera_pie", description: "Guarda ajustes de cabecera, pie y apariencia de TODA la web (cambia la web en vivo; si la empresa tiene un borrador de cabecera y pie abierto en Studio, los de cabecera y pie van a ese borrador y se publican desde Studio). Exige el nivel de administración de Studio, igual que `integrations.themeSave` en la interfaz. Solo las claves de leer_cabecera_pie; se validan con las mismas reglas que Studio (listas cerradas, colores, enlaces). Valor vacío = volver al predeterminado.", level: "admin", kind: "write", available: true,
    input: strict({ valores: z.record(z.string().max(64), z.string().max(2000)).refine((v) => Object.keys(v).length >= 1 && Object.keys(v).length <= 40, "Entre 1 y 40 ajustes") }),
    run: async (ctx, i) => {
      const fuera = Object.keys(i.valores).filter((k) => !(SITE_CHROME_KEYS as readonly string[]).includes(k));
      if (fuera.length) throw new AgentToolError("ENTRADA_NO_VALIDA", `Ajustes no admitidos: ${fuera.slice(0, 5).join(", ")}. Admitidos: leer_cabecera_pie → clavesAdmitidas.`);
      let clean: Record<string, string>;
      try { clean = cleanThemeValues(i.valores); } catch (e) {
        if (e instanceof ThemeValueError) throw new AgentToolError("VALIDACION", `${e.key}: ${e.message}`);
        throw e;
      }
      return { guardados: await ctx.port.saveSiteChrome(clean) };
    },
  }),
  tool({
    name: "establecer_menu", description: "Añade o quita una página del menú de la cabecera o del pie (cambia la navegación en vivo, salvo que haya un borrador de cabecera y pie abierto en Studio: entonces va a él).", level: "publish", kind: "write", available: true,
    input: strict({ slug, zona: z.enum(["header", "footer"]), enMenu: z.boolean() }),
    run: async (ctx, i) => { await needEditor(ctx, i.slug); await siteCall(() => ctx.port.setPageInMenu(i.slug, i.zona, i.enMenu)); return { slug: i.slug, zona: i.zona, enMenu: i.enMenu }; },
  }),
  tool({
    name: "establecer_portada", description: "Elige qué página es la portada de la web (cambia la web en vivo).", level: "publish", kind: "write", available: true,
    input: strict({ slug }),
    run: async (ctx, i) => { await needEditor(ctx, i.slug); await siteCall(() => ctx.port.setHomePage(i.slug)); return { portada: i.slug }; },
  }),
  tool({
    name: "restaurar_version", description: "Recupera una versión anterior publicada COMO BORRADOR (la web no cambia hasta publicar). El borrador actual se sustituye (queda un punto de restauración).", level: "publish", kind: "write", available: true,
    input: strict({ slug, rev, versionId: z.number().int().positive() }),
    run: async (ctx, i) => {
      const ed = await needEditor(ctx, i.slug);
      if (ed.token !== i.rev) throw conflict(ed.token);
      try {
        const r = await ctx.port.restoreVersion(i.slug, i.versionId, { baseToken: i.rev, owner: ctx.actor.id });
        ctx.history.clear(ctx.tenantId, ctx.actor.id, i.slug);
        return { restaurada: true, revAnterior: i.rev, rev: r.token };
      } catch (e) {
        if (e instanceof AgentConflict) throw conflict(e.currentToken);
        if (e instanceof PageBlocksError) throw new AgentToolError("NO_ENCONTRADO", e.message);
        throw e;
      }
    },
  }),
];

async function captureOf(ctx: AgentToolContext, s: string, dev: Device) {
  const page = (await ctx.port.listPages()).find((p) => p.slug === s);
  if (!page) throw new AgentToolError("NO_ENCONTRADO", `La página «${s}» no existe (o no es de tu empresa). Usa listar_paginas.`);
  if (!page.isPublished) throw new AgentToolError("VALIDACION", "La captura solo existe para páginas publicadas. Para ver el borrador usa previsualizar.");
  return siteCall(() => ctx.port.capturePage({ path: page.isHome ? "/" : `/${s}`, device: dev }));
}

/** Errores de dominio de páginas y globales → códigos estables de la herramienta. */
async function siteCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AgentToolError) throw e;
    if (e instanceof AgentConflict) throw conflict(e.currentToken);
    if (e instanceof PageBlocksError) {
      const code = (e as { code?: string }).code;
      if (code === "NOT_FOUND") throw new AgentToolError("NO_ENCONTRADO", e.message);
      if (code === "CONFLICT") throw new AgentToolError("CONFLICTO", e.message);
      throw new AgentToolError("VALIDACION", e.message);
    }
    throw e;
  }
}

async function stepHistory(ctx: AgentToolContext, s: string, baseRev: string, dir: "undo" | "redo") {
  const ed = await needEditor(ctx, s);
  if (ed.token !== baseRev) throw conflict(ed.token);
  const st = ctx.history.stacks(ctx.tenantId, ctx.actor.id, s);
  const from = dir === "undo" ? st.undo : st.redo;
  const top = from[from.length - 1];
  if (!top) throw new AgentToolError("NO_ENCONTRADO", dir === "undo" ? "No hay nada que deshacer en esta página." : "No hay nada que rehacer en esta página.");
  if (top.token !== baseRev) {
    throw new AgentToolError("CONFLICTO", "La página ya no está como la dejó el último cambio de estas herramientas (la tocó otra persona o se reinició el servidor). No se deshace nada; consulta listar_versiones para recuperar una versión.", { revActual: ed.token });
  }
  const target = dir === "undo" ? top.before : top.after;
  const saved = await saveGuarded(ctx, s, target, baseRev);
  from.pop();
  (dir === "undo" ? st.redo : st.undo).push({ before: top.before, after: top.after, token: saved.token, tool: top.tool });
  return { revAnterior: baseRev, rev: saved.token, [dir === "undo" ? "deshecho" : "rehecho"]: top.tool, totalBloques: countAll(target), puedeDeshacer: st.undo.length, puedeRehacer: st.redo.length };
}

export const TOOL_NAMES = AGENT_TOOLS.map((t) => t.name);
export function findTool(name: string): AgentTool | undefined { return AGENT_TOOLS.find((t) => t.name === name); }

/** Catálogo para `tools/list`: nombre, descripción, nivel y esquema JSON de la entrada. */
export function toolCatalog(): Array<{ name: string; description: string; level: ToolLevel; kind: "read" | "write"; available: boolean; inputSchema: unknown }> {
  return AGENT_TOOLS.map((t) => ({ name: t.name, description: t.description, level: t.level, kind: t.kind, available: t.available, inputSchema: z.toJSONSchema(t.input, { io: "input", unrepresentable: "any" }) }));
}

// ─── Ejecución ────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Ejecuta una herramienta con todas las garantías. Devuelve siempre un objeto: `{ ok: true, resultado }` o `{ ok: false, error: { codigo, mensaje } }`
 * (una llamada rechazada o fallida también deja su rastro de auditoría).
 */
export async function executeTool(ctx: AgentToolContext, name: string, rawArgs: unknown): Promise<{ ok: true; resultado: unknown } | { ok: false; error: { codigo: AgentErrorCode | "ERROR_INTERNO"; mensaje: string; detalle?: Record<string, unknown> } }> {
  const def = findTool(name);
  const slugOf = (isObj(rawArgs) && typeof rawArgs.slug === "string" ? rawArgs.slug : undefined);
  const audit = (e: Partial<AgentAuditEvent>) => { try { ctx.audit({ at: new Date(ctx.now()).toISOString(), tenantId: ctx.tenantId, actorId: ctx.actor.id, tool: name, ok: false, ...(slugOf ? { slug: slugOf } : {}), ...e }); } catch { /* auditar nunca rompe */ } };
  try {
    if (!def) throw new AgentToolError("HERRAMIENTA_DESCONOCIDA", `La herramienta «${name}» no existe. Consulta el catálogo con tools/list.`);
    if (def.level !== "read" && !ctx.allow(def.level)) {
      throw new AgentToolError("PERMISO_DENEGADO", def.level === "admin" ? "Tu usuario no tiene permiso de administración de Studio." : def.level === "publish" ? "Tu usuario no tiene permiso de publicación." : "Tu usuario no tiene permiso de edición de contenidos.");
    }
    if (def.level === "read" && !ctx.allow("edit")) throw new AgentToolError("PERMISO_DENEGADO", "Tu usuario no tiene acceso a Elephant Studio.");
    if (ctx.scopeAllows && !ctx.scopeAllows(def.level)) throw new AgentToolError("PERMISO_DENEGADO", "La conexión no tiene el permiso necesario para esta herramienta (revisa los permisos concedidos al conectar).");
    const lim = ctx.limiter.take(`${ctx.tenantId}|${ctx.actor.id}`, def.kind, ctx.now());
    if (!lim.ok) throw new AgentToolError("LIMITE", `Demasiadas llamadas. Espera ${Math.ceil(lim.retryAfterMs / 1000)} s e inténtalo de nuevo.`, { reintentarEnMs: lim.retryAfterMs });
    if (JSON.stringify(rawArgs ?? {}).length > MAX_ARGS_CHARS) throw new AgentToolError("ENTRADA_NO_VALIDA", "La llamada es demasiado grande. Divídela en operaciones más pequeñas.");
    const parsed = def.input.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      throw new AgentToolError("ENTRADA_NO_VALIDA", `Parámetros no válidos: ${parsed.error.issues.slice(0, 5).map((x) => `${x.path.join(".") || "(raíz)"}: ${x.message}`).join("; ")}`);
    }
    const resultado = await def.run(ctx, parsed.data);
    if (JSON.stringify(resultado).length > MAX_RESULT_CHARS) throw new AgentToolError("LIMITE", "El resultado es demasiado grande. Pide el esquema o lee los bloques por separado con leer_bloque.");
    const r = resultado as Record<string, unknown> | null;
    audit({ ok: true, ...(r && typeof r.revAnterior === "string" ? { revBefore: r.revAnterior } : {}), ...(r && typeof r.rev === "string" ? { revAfter: r.rev } : {}), detail: auditDetail(def, parsed.data) });
    return { ok: true, resultado };
  } catch (e) {
    if (e instanceof AgentToolError) {
      audit({ code: e.code, detail: { motivo: e.message.slice(0, 120) } });
      return { ok: false, error: { codigo: e.code, mensaje: e.message, ...(e.detail ? { detalle: e.detail } : {}) } };
    }
    audit({ code: "ERROR_INTERNO" });
    return { ok: false, error: { codigo: "ERROR_INTERNO", mensaje: "Error interno al ejecutar la herramienta. No se ha guardado nada a medias; vuelve a leer la página e inténtalo de nuevo." } };
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function auditDetail(def: AgentTool, input: unknown): Record<string, unknown> {
  const i = isObj(input) ? input : {};
  const d: Record<string, unknown> = { nivel: def.level };
  if (typeof i.id === "string") d.bloque = i.id;
  if (Array.isArray(i.operaciones)) d.operaciones = i.operaciones.length;
  if (typeof i.tipo === "string") d.tipo = i.tipo;
  if (typeof i.versionId === "number") d.version = i.versionId;
  if (typeof i.datosBase64 === "string") d.bytesBase64 = i.datosBase64.length;
  if (typeof i.dispositivo === "string") d.dispositivo = i.dispositivo;
  if (typeof i.id === "number") d.global = i.id;
  if (isObj(i.valores)) d.ajustes = Object.keys(i.valores).slice(0, 40);
  return d;
}
