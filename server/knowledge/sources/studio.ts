/**
 * Fuente «studio» de Elephant Knowledge: extractor del contenido PUBLICADO del CMS (Elephant Studio), sin rastrear HTTP.
 *
 * Lee la BD de la empresa a través de `StudioReader` (SQL parametrizado en producción, memoria en pruebas) y produce
 * candidatos de entrada con identificador estable `source='studio'`, `source_ref='page:<id>[:block:<blockId>:q:<huella>]'`, `lang`.
 *
 * Reglas (auditoría): solo páginas publicadas y bloques de página real (sin «:» en pageSlug: nada de `borrador:`/`version:`/`punto:`);
 * blog publicado y no programado; traducciones solo `validated` y `published_blocks`; ajustes solo de la lista blanca;
 * sin formularios, envíos, menús, pie ni rutas privadas; precio jamás como hecho vigente; contenido = dato no confiable.
 */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../../_core/dbRegistry";
import { KB_PUBLIC_SETTING_KEYS } from "../../kbPublicSettings";
import { contentHash, KNOWLEDGE_LIMITS, type KnowledgeKind } from "../../../shared/knowledge";
import { isMissingTable, type EntryInput } from "../store";
import { extractBlocks, htmlToText, questionKey, stripControl, type WalkInput } from "./studioBlocks";

export const STUDIO_SOURCE = "studio";

// ── Modelo leído de la BD ─────────────────────────────────────────────────────
export interface StudioPage { id: number; slug: string; title: string; metaDescription: string | null; isPublished: boolean; legacyContent: string | null }
export interface StudioBlockRow { id: number; pageSlug: string; blockType: string; sortOrder: number; data: unknown; isVisible: boolean }
export interface StudioTranslation {
  pageId: number; locale: string; slug: string; publishedSlug: string | null; title: string; status: string;
  /** Solo lo publicado. El borrador no se lee nunca. */
  publishedBlocks: unknown[] | null;
}
export interface StudioPost { id: number; slug: string; title: string; excerpt: string | null; content: string | null; category: string | null; status: string; publishedAt: number | null }
export interface StudioSetting { key: string; value: string | null }

export interface StudioReader {
  pages(): Promise<StudioPage[]>;
  blocks(): Promise<StudioBlockRow[]>;
  translations(): Promise<StudioTranslation[]>;
  /** Idiomas adicionales validados por una persona. */
  validatedLocales(): Promise<string[]>;
  /** Idioma principal de la web (por defecto «es»). */
  defaultLocale(): Promise<string>;
  posts(): Promise<StudioPost[]>;
  /** Solo se pide la lista blanca; el extractor la vuelve a comprobar. */
  settings(keys: readonly string[]): Promise<StudioSetting[]>;
}

// ── Implementación SQL (BD de la empresa en curso) ────────────────────────────
type Row = Record<string, any>;
const rowsOf = (res: unknown): Row[] => (res as [Row[]])[0];
const parseJson = (v: unknown): unknown => { if (typeof v !== "string") return v ?? null; try { return JSON.parse(v); } catch { return null; } };
const optional = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => { try { return await fn(); } catch (e) { if (isMissingTable(e)) return fallback; throw e; } };

export class TenantDbStudioReader implements StudioReader {
  private async db() {
    const db = await getTenantDatabase();
    if (!db) throw new Error("Base de datos no disponible");
    return db;
  }
  async pages() {
    const db = await this.db();
    return rowsOf(await db.execute(sql`SELECT id, slug, title, metaDescription, isPublished, content FROM static_pages ORDER BY id`)).map((r) => ({
      id: Number(r.id), slug: String(r.slug), title: String(r.title ?? ""), metaDescription: r.metaDescription ?? null, isPublished: r.isPublished === 1 || r.isPublished === true, legacyContent: r.content ?? null,
    }));
  }
  async blocks() {
    const db = await this.db();
    return rowsOf(await db.execute(sql`SELECT id, pageSlug, blockType, sortOrder, data, isVisible FROM page_blocks WHERE pageSlug NOT LIKE ${"%:%"} ORDER BY pageSlug, sortOrder, id`)).map((r) => ({
      id: Number(r.id), pageSlug: String(r.pageSlug), blockType: String(r.blockType), sortOrder: Number(r.sortOrder ?? 0), data: parseJson(r.data), isVisible: r.isVisible === 1 || r.isVisible === true,
    }));
  }
  async translations() {
    const db = await this.db();
    // draft_blocks NO se selecciona: el borrador nunca sale de la base de datos.
    return optional(async () => rowsOf(await db.execute(sql`SELECT page_id, locale, slug, published_slug, title, status, published_blocks FROM page_translations WHERE status = ${"validated"}`)).map((r) => {
      const b = parseJson(r.published_blocks);
      return { pageId: Number(r.page_id), locale: String(r.locale), slug: String(r.slug), publishedSlug: r.published_slug ?? null, title: String(r.title ?? ""), status: String(r.status), publishedBlocks: Array.isArray(b) ? b : null };
    }), [] as StudioTranslation[]);
  }
  async validatedLocales() {
    const db = await this.db();
    return optional(async () => rowsOf(await db.execute(sql`SELECT locale FROM site_locales WHERE status = ${"validated"}`)).map((r) => String(r.locale)), [] as string[]);
  }
  async defaultLocale() {
    const db = await this.db();
    return optional(async () => { const r = rowsOf(await db.execute(sql`SELECT locale FROM site_locales WHERE is_default = 1 LIMIT 1`))[0]; return r ? String(r.locale) : "es"; }, "es");
  }
  async posts() {
    const db = await this.db();
    return optional(async () => rowsOf(await db.execute(sql`SELECT id, slug, title, excerpt, content, category, status, published_at FROM blog_posts WHERE status = ${"published"} ORDER BY id`)).map((r) => ({
      id: Number(r.id), slug: String(r.slug), title: String(r.title ?? ""), excerpt: r.excerpt ?? null, content: r.content ?? null, category: r.category ?? null, status: String(r.status), publishedAt: r.published_at == null ? null : Number(r.published_at),
    })), [] as StudioPost[]);
  }
  async settings(keys: readonly string[]) {
    if (keys.length === 0) return [];
    const db = await this.db();
    const list = sql.join(keys.map((k) => sql`${k}`), sql`, `);
    return rowsOf(await db.execute(sql`SELECT \`key\`, value FROM site_settings WHERE \`key\` IN (${list})`)).map((r) => ({ key: String(r.key), value: r.value ?? null }));
  }
}

// ── Implementación en memoria (pruebas) ───────────────────────────────────────
export class MemoryStudioReader implements StudioReader {
  pagesData: StudioPage[] = [];
  blocksData: StudioBlockRow[] = [];
  translationsData: StudioTranslation[] = [];
  locales: string[] = [];
  main = "es";
  postsData: StudioPost[] = [];
  /** Un lector de pruebas devuelve TODO lo que tenga (también lo no autorizado): el extractor debe filtrar. */
  settingsData: StudioSetting[] = [];
  async pages() { return this.pagesData; }
  async blocks() { return this.blocksData; }
  async translations() { return this.translationsData; }
  async validatedLocales() { return this.locales; }
  async defaultLocale() { return this.main; }
  async posts() { return this.postsData; }
  async settings(_keys: readonly string[]) { return this.settingsData; }
}

// ── Extracción ────────────────────────────────────────────────────────────────
export interface StudioCandidate { sourceRef: string; lang: string; input: EntryInput }

export interface StudioExtraction {
  candidates: StudioCandidate[];
  /** Motivo → cantidad de elementos descartados (no son altas ni errores). */
  excluded: Record<string, number>;
  unknownBlockTypes: Record<string, number>;
}

export interface ExtractOptions { now?: number; baseUrl?: string | null }

const PRIVATE_SLUG = /^\/?(admin|crm|panel|login|logout|registro|cuenta|mi-cuenta|checkout|carrito|api|portal|privado|private|intranet|reset|verificar|confirmar)(\/|-|$)/i;
const SENSITIVE_KEY = /secret|token|password|passwd|pass|api[_-]?key|credential|private|iban|bank|banco|webhook|signing|auth/i;

const SETTING_KIND: Record<string, KnowledgeKind> = {
  company_name: "company", tagline: "company", about: "company", phone: "contact", email: "contact", whatsapp: "contact",
  address: "location", schedule: "schedule", cancellation_policy: "policy", booking_policy: "policy", faqs: "faq",
  legalCompanyName: "company", legalCompanyCif: "company", legalCompanyAddress: "location", legalCompanyCity: "location", legalCompanyZip: "location",
  legalCompanyProvince: "location", legalCompanyEmail: "contact", legalCompanyPhone: "contact",
};
const SETTING_LABEL: Record<string, string> = {
  company_name: "Nombre de la empresa", tagline: "Lema", about: "Quiénes somos", phone: "Teléfono", email: "Correo de contacto", whatsapp: "WhatsApp",
  address: "Dirección", schedule: "Horario", cancellation_policy: "Política de cancelación", booking_policy: "Política de reservas", faqs: "Preguntas frecuentes",
  legalCompanyName: "Razón social", legalCompanyCif: "CIF", legalCompanyAddress: "Domicilio fiscal", legalCompanyCity: "Ciudad (datos legales)", legalCompanyZip: "Código postal (datos legales)",
  legalCompanyProvince: "Provincia (datos legales)", legalCompanyEmail: "Correo legal", legalCompanyPhone: "Teléfono legal",
};

/** Rótulos en alemán para webs cuyo idioma principal es «de» (no se mezclan idiomas en una misma entrada). */
const SETTING_LABEL_DE: Record<string, string> = {
  company_name: "Name des Unternehmens", tagline: "Slogan", about: "Über uns", phone: "Telefon", email: "Kontakt-E-Mail", whatsapp: "WhatsApp",
  address: "Adresse", schedule: "Öffnungszeiten", cancellation_policy: "Stornierungsbedingungen", booking_policy: "Buchungsbedingungen", faqs: "Häufige Fragen",
  legalCompanyName: "Firmenname", legalCompanyCif: "Steuernummer (CIF)", legalCompanyAddress: "Steuerlicher Sitz", legalCompanyCity: "Stadt (rechtliche Angaben)", legalCompanyZip: "Postleitzahl (rechtliche Angaben)",
  legalCompanyProvince: "Provinz (rechtliche Angaben)", legalCompanyEmail: "Rechtliche E-Mail", legalCompanyPhone: "Rechtliches Telefon",
};
const settingLabel = (key: string, lang: string) => (lang.toLowerCase().startsWith("de") ? SETTING_LABEL_DE[key] : undefined) ?? SETTING_LABEL[key] ?? key;

const cut = (s: string, max: number) => (s.length <= max ? s : s.slice(0, max - 1).trimEnd() + "…");
const oneLine = (s: string) => stripControl(s).replace(/\s+/g, " ").trim();

function build(p: { kind: KnowledgeKind; title: string; question?: string | null; answer?: string | null; content?: string | null; lang: string; url: string | null; sourceRef: string; tags: string[]; category?: string | null }): StudioCandidate {
  const title = cut(oneLine(p.title) || "Sin título", KNOWLEDGE_LIMITS.titleMax);
  const question = p.question ? cut(oneLine(p.question), KNOWLEDGE_LIMITS.questionMax) : null;
  const answer = p.answer ? cut(stripControl(p.answer).trim(), KNOWLEDGE_LIMITS.answerMax) : null;
  const content = p.content ? cut(stripControl(p.content).trim(), KNOWLEDGE_LIMITS.contentMax) : null;
  const input: EntryInput = {
    kind: p.kind, title, question, answer, content, category: p.category ?? null, lang: p.lang, tags: Array.from(new Set(p.tags)).slice(0, KNOWLEDGE_LIMITS.tagsMax),
    // Contenido importado: nace pendiente de revisión y SIN clasificar (denegado por defecto a los asistentes).
    level: null, channels: [], status: "pending_review", origin: "imported", source: STUDIO_SOURCE, sourceRef: p.sourceRef, url: p.url, priority: 0,
    validFrom: null, validUntil: null, conflictKey: null, manualOverride: false, dynamic: false,
    hash: contentHash([title, question, answer, content, p.lang, p.url]),
  };
  return { sourceRef: p.sourceRef, lang: p.lang, input };
}

const bump = (m: Record<string, number>, k: string, n = 1) => { if (n > 0) m[k] = (m[k] ?? 0) + n; };
const mergeCounts = (into: Record<string, number>, from: Record<string, number>) => { for (const [k, v] of Object.entries(from)) bump(into, k, v); };

export async function extractStudio(reader: StudioReader, opts: ExtractOptions = {}): Promise<StudioExtraction> {
  const now = opts.now ?? Date.now();
  const base = (opts.baseUrl ?? "").replace(/\/+$/, "");
  const urlOf = (path: string) => `${base}${path.startsWith("/") ? path : `/${path}`}` || null;
  const [pages, blockRows, translations, locales, mainLang, posts] = await Promise.all([
    reader.pages(), reader.blocks(), reader.translations(), reader.validatedLocales(), reader.defaultLocale(), reader.posts(),
  ]);
  const settings = await reader.settings(KB_PUBLIC_SETTING_KEYS);
  const excluded: Record<string, number> = {};
  const unknownBlockTypes: Record<string, number> = {};
  const candidates: StudioCandidate[] = [];
  const main = mainLang || "es";

  const emitPage = (page: StudioPage, lang: string, title: string, path: string, blocks: WalkInput[], metaDescription: string | null, legacy: string | null) => {
    // La vigencia (showFrom/showUntil) y los tokens «hasta:» se evalúan con el reloj inyectado, no con el real.
    const x = extractBlocks(blocks, now);
    mergeCounts(excluded, x.excluded);
    mergeCounts(unknownBlockTypes, x.unknownTypes);
    const lines = [...x.lines];
    if (blocks.length === 0 && legacy) lines.push(...htmlToText(legacy).split("\n").filter(Boolean));
    const meta = metaDescription ? htmlToText(metaDescription) : "";
    const url = urlOf(path);
    const tags = ["studio", `pagina:${page.slug}`];
    if (lines.length > 0) {
      candidates.push(build({
        kind: "web", title, content: [meta, ...lines].filter(Boolean).join("\n"), lang, url, sourceRef: `page:${page.id}`, tags,
      }));
    } else if (x.faqs.length === 0) bump(excluded, "page_without_text");
    const seen = new Map<string, number>();
    for (const f of x.faqs) {
      const k = questionKey(f.question);
      const n = (seen.get(`${f.blockId}:${k}`) ?? 0) + 1;
      seen.set(`${f.blockId}:${k}`, n);
      candidates.push(build({
        kind: "faq", title: f.question, question: f.question, answer: f.answer, lang, url, tags, category: title,
        sourceRef: `page:${page.id}:block:${f.blockId}:q:${k}${n > 1 ? `-${n}` : ""}`,
      }));
    }
  };

  // Páginas del idioma principal.
  const byId = new Map(pages.map((p) => [p.id, p]));
  const blocksBySlug = new Map<string, StudioBlockRow[]>();
  for (const b of blockRows) {
    // Defensa en profundidad: aunque el lector ya filtre, jamás pasan prefijos de borrador, versión o punto de restauración.
    if (b.pageSlug.includes(":")) { bump(excluded, "block_reserved_slug"); continue; }
    const l = blocksBySlug.get(b.pageSlug) ?? [];
    l.push(b);
    blocksBySlug.set(b.pageSlug, l);
  }
  const publishedPage = (p: StudioPage): boolean => {
    if (!p.isPublished) return false;
    if (p.slug.includes(":") || PRIVATE_SLUG.test(p.slug)) return false;
    return true;
  };
  for (const p of pages) {
    if (!p.isPublished) { bump(excluded, "page_unpublished"); continue; }
    if (p.slug.includes(":") || PRIVATE_SLUG.test(p.slug)) { bump(excluded, "page_private_route"); continue; }
    const rows = (blocksBySlug.get(p.slug) ?? []).sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
    const walk: WalkInput[] = rows.map((r) => ({ id: String(r.id), type: r.blockType, data: r.data, visible: r.isVisible }));
    emitPage(p, main, p.title, `/${p.slug}`, walk, p.metaDescription, p.legacyContent);
  }

  // Traducciones: solo validadas, de un idioma validado, de una página publicada, y SOLO el contenido publicado.
  const okLocales = new Set(locales.map((l) => l.toLowerCase()));
  for (const t of translations) {
    if (t.status !== "validated") { bump(excluded, "translation_draft"); continue; }
    if (!okLocales.has(t.locale.toLowerCase())) { bump(excluded, "translation_locale_not_validated"); continue; }
    const page = byId.get(t.pageId);
    if (!page || !publishedPage(page)) { bump(excluded, "translation_page_unpublished"); continue; }
    if (!t.publishedBlocks) { bump(excluded, "translation_without_published_content"); continue; }
    const walk: WalkInput[] = t.publishedBlocks
      .filter((b): b is Record<string, unknown> => !!b && typeof b === "object")
      .map((b) => ({ id: String(b.id ?? ""), type: String(b.type ?? ""), data: b.data, style: b.style }))
      .filter((b) => b.id !== "");
    emitPage(page, t.locale, t.title || page.title, `/${t.locale}/${t.publishedSlug || t.slug}`, walk, null, null);
  }

  // Blog: publicado y con fecha ya cumplida (lo programado en el futuro aún no es público).
  for (const post of posts) {
    if (post.status !== "published") { bump(excluded, "blog_not_published"); continue; }
    if (post.publishedAt == null) { bump(excluded, "blog_without_date"); continue; }
    if (post.publishedAt > now) { bump(excluded, "blog_scheduled"); continue; }
    const body = [post.excerpt ? htmlToText(post.excerpt) : "", post.content ? htmlToText(post.content) : ""].filter(Boolean).join("\n");
    if (!body) { bump(excluded, "page_without_text"); continue; }
    candidates.push(build({ kind: "web", title: post.title, content: body, lang: main, url: urlOf(`/blog/${post.slug}`), sourceRef: `post:${post.id}`, tags: ["studio", "blog", ...(post.category ? [post.category.toLowerCase()] : [])] }));
  }

  // Ajustes: lista blanca explícita + red de seguridad por nombre sospechoso. Nada más sale de site_settings.
  const allowed = new Set<string>(KB_PUBLIC_SETTING_KEYS);
  for (const s of settings) {
    if (!allowed.has(s.key)) { bump(excluded, "setting_not_whitelisted"); continue; }
    if (SENSITIVE_KEY.test(s.key)) { bump(excluded, "setting_sensitive_name"); continue; }
    const value = s.value == null ? "" : htmlToText(s.value);
    if (!value) { bump(excluded, "setting_empty"); continue; }
    const label = settingLabel(s.key, main);
    if (s.key === "faqs") {
      let parsed: unknown = null;
      try { parsed = JSON.parse(s.value ?? ""); } catch { /* texto libre */ }
      if (Array.isArray(parsed)) {
        const seen = new Map<string, number>();
        for (const it of parsed) {
          const q = htmlToText(String((it as any)?.question ?? "")), a = htmlToText(String((it as any)?.answer ?? ""));
          if (!q || !a) continue;
          const k = questionKey(q), n = (seen.get(k) ?? 0) + 1;
          seen.set(k, n);
          candidates.push(build({ kind: "faq", title: q, question: q, answer: a, lang: main, url: null, tags: ["studio", "ajuste"], sourceRef: `setting:faqs:q:${k}${n > 1 ? `-${n}` : ""}` }));
        }
        continue;
      }
    }
    candidates.push(build({ kind: SETTING_KIND[s.key] ?? "info", title: label, content: value, lang: main, url: null, tags: ["studio", "ajuste"], sourceRef: `setting:${s.key}` }));
  }

  // Cada identificador (sourceRef, lang) debe ser único: si dos elementos colisionan, el primero gana y el resto se cuenta.
  const seenKeys = new Set<string>();
  const unique = candidates.filter((c) => { const k = `${c.sourceRef}|${c.lang}`; if (seenKeys.has(k)) { bump(excluded, "duplicate_identifier"); return false; } seenKeys.add(k); return true; });
  return { candidates: unique, excluded, unknownBlockTypes };
}
