/**
 * Bloques de las páginas de la web de cada empresa (servidor): validación y saneado de lo que guarda el editor,
 * conversión de las páginas antiguas en HTML a bloques sin perder contenido, resumen en HTML (buscadores, búsqueda
 * del panel) y datos de la empresa ({{nombre}}, {{telefono}}…) al servir la página.
 *
 * El texto con formato pasa por la misma lista blanca que el resto de páginas (`sanitizeRichHtml`). Las direcciones de
 * enlaces e imágenes solo admiten rutas de la propia web, http(s), correo y teléfono.
 */
import { normalizeFraming, normalizeResponsive } from "../../shared/studio/responsive";
import { normalizeButtonPrecision, type ButtonPrecision } from "../../shared/studio/buttonPrecision";
import { normalizeVis } from "../../shared/studio/widthVisibility";
import { normalizeBlockLink, safeHref } from "../../shared/studio/blockLink";
import { normalizeFit } from "../../shared/studio/fit";
import { normalizeSpace } from "../../shared/studio/spacing";
import { normalizeLayers } from "../../shared/studio/layers";
import { normalizeItemAppearance } from "../../shared/studio/itemAppearance";
import { normalizeDivider } from "../../shared/studio/divider";
import { normalizeInteract } from "../../shared/studio/interactions";
import { normalizeTypo } from "../../shared/studio/typo";
import { normalizeLook } from "../../shared/studio/look";
import { normalizePosition } from "../../shared/studio/position";
import { normalizeBoxModel } from "../../shared/studio/boxModel";
import { normalizeVector } from "../../shared/studio/vector";
import { normalizeAnim } from "../../shared/studio/anim";
import { isPartColor } from "../../shared/studio/parts";
import { normalizeComp } from "../../shared/studio/components";
import { normalizeParts } from "../../shared/studio/parts";
import { normalizePartLooks } from "../../shared/studio/partLooks";
import { normalizeEffects } from "../../shared/studio/effects";
import { normalizeSectionDevices } from "../../shared/studio/sectionDevices";
import { madridDateKey } from "../utils/timezone";
import { sanitizeRichHtml } from "./htmlSanitize";
import { inlineTitleHtml, titleHasRuns, titleRunsText } from "../../shared/studio/titleRuns";
import { sanitizeHtmlBlock } from "../../shared/studio/htmlBlock";
import { normalizeTabStates } from "../../shared/studio/tabStates";
import { renderSiteTokens, type SiteTokenData } from "./templates/starterSite";
import { COLUMN_PADS, COLUMN_VALIGNS, type ColumnStyle,
  ANCHOR_RE, SCHEDULE_DAY_RE, BLOCK_ALIGNS, BLOCK_ANIMATIONS, BLOCK_BACKGROUNDS, BLOCK_BORDERS, BLOCK_GRAD_ANGLES, BLOCK_TONES, BLOCK_FONTS, BLOCK_GRADIENTS, BLOCK_HEADING_COLORS, BLOCK_HEADING_SIZES,
  BLOCK_BG_FITS, BLOCK_BG_MOBILES, BLOCK_BG_MOTIONS, BLOCK_CONTENT_WIDTHS, BLOCK_CONTENT_YS, BLOCK_MARGINS, BLOCK_MIN_HEIGHTS, BLOCK_OVERLAY_DIRS, BLOCK_MOBILE_ALIGNS, BLOCK_MOBILE_SPACINGS, BLOCK_OVERLAYS, BLOCK_RADII, BLOCK_SHADOWS, BLOCK_SPACINGS, BLOCK_TEXT_SIZES, BLOCK_TYPES,
  blockLabel, cleanBlockLabel, DEFAULT_BLOCK_STYLE, defaultBlockData, DEVICES, isDefaultStyle, newBlockId, NOT_NESTABLE, PAGE_LIMITS, SECTION_MAX_DEPTH,
  BLOCK_COLOR_RE, IMAGE_FOCUS, IMAGE_RATIOS, CUSTOM_RATIO, SPANS_RE, sectionColumnCount, type BlockDataMap, type BlockStyle, type BlockType, type GalleryImage, type PageBlock, type CarouselMedia
} from "../../shared/pageBlocks";
import { GLOBAL_ACCENTS, GLOBAL_KEY_RE } from "../../shared/studio/globalBlocks";
import { videoEmbedUrl } from "../../shared/videoEmbed";
import { safeMapEmbed, safeMapLink } from "../../shared/mapEmbed";
import { sanitizeSvg } from "../../shared/studio/svgSafe";
import { FEATURE_ICON_KEYS, moduleDef, type FieldDef } from "../../shared/studio/modules";
import { modalSlugFrom, uniqueModalSlug } from "../../shared/studio/modal";
import { siteRelativeFileUrl } from "../../shared/imageUpload";
import { normalizeLocalDateTime } from "../../shared/studio/countdown";
import { QUOTE_DEFAULT_NOTICE, normalizeDefaultPlan, normalizeVisibleKeys } from "../../shared/studio/quoteBlock";
import { CONFIGURATOR_DEFAULT_PATHS, normalizeConfiguratorPath } from "../../shared/studio/configuratorUrl";
import { cleanAnchorPrefix } from "../../shared/studio/filterList";
import { fieldParam } from "../../shared/studio/formPrefill";
import { cleanAnchor } from "../../shared/studio/anchors";
import { migrateLegacyComparison } from "../../shared/studio/comparison";
import { cleanUpdatedAt, cleanVersionCode, relatedDocs } from "../../shared/studio/legalDoc";

export class PageBlocksError extends Error {}

/** `static_pages.content` es TEXT (64 KB). El HTML resumido (buscadores, mapa del sitio) debe caber ANTES de escribir nada. */
export const SUMMARY_HTML_MAX_BYTES = 65000;

export function assertSummaryFits(html: string): string {
  const bytes = Buffer.byteLength(html, "utf8");
  if (bytes > SUMMARY_HTML_MAX_BYTES) throw new PageBlocksError(`La página es demasiado grande para publicarla (${Math.ceil(bytes / 1024)} KB de contenido; el máximo es ${Math.floor(SUMMARY_HTML_MAX_BYTES / 1024)} KB). Divídela en dos páginas o quita contenido; no se ha guardado nada.`);
  return html;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function str(v: unknown, max: number = PAGE_LIMITS.short): string {
  if (typeof v !== "string" && typeof v !== "number") return "";
  return String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max);
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

/** Enlace de un botón: ruta de la web (/contacto), ancla, http(s), correo o teléfono. Lo demás, vacío. */
/** Un único enlace a campo de una colección (`{{campo.foto}}`, `{{campo.enlace.url}}`): válido como dirección en una plantilla de ficha. */
const FIELD_LINK_RE = /^\{\{campo\.[a-z][a-z0-9_]{0,39}(\.(url|alt|label))?\}\}$/;
export function safeLink(v: unknown): string {
  // Una sola lista de esquemas permitidos (BE-14): la misma para botones, menú y enlace de componente
  return safeHref(v);
}

/**
 * Imagen: subida a la web (ruta propia) o http(s). Un fichero de Multimedia de la empresa se guarda como ruta
 * (`/files/<id>/<nombre>`): se ve igual en cualquiera de sus dominios (el de la plataforma, el propio, la vista
 * previa) y no depende del dominio desde el que se subió.
 */
export function safeImage(v: unknown): string {
  const s = str(v, PAGE_LIMITS.url).replace(/\s+/g, "");
  if (!s) return "";
  if (FIELD_LINK_RE.test(s)) return s;
  const own = siteRelativeFileUrl(s);
  if (own !== s) return own;
  if (/^\/(?!\/)/.test(s) || /^https?:\/\/[^\s]+$/i.test(s)) return s;
  return "";
}

function richHtml(v: unknown): string {
  if (typeof v !== "string") return "";
  if (v.length > PAGE_LIMITS.html) throw new PageBlocksError("Uno de los textos es demasiado largo. Divídelo en varios bloques.");
  // El editor deja <div> al pulsar Intro en algunos navegadores: se conserva (la lista blanca lo admite)
  const html = sanitizeRichHtml(v).trim();
  return /^(<p>\s*(<br>)?\s*<\/p>|<br>)*$/i.test(html) ? "" : html;
}

/** BE-05: titular con fragmentos: HTML en línea (span con estilo, negrita…) sin bloques; solo se guarda si lleva formato. */
function titleRichHtml(v: unknown): string {
  if (typeof v !== "string") return "";
  if (v.length > 4000) throw new PageBlocksError("Uno de los titulares es demasiado largo.");
  return inlineTitleHtml(sanitizeRichHtml(v));
}

/** BE-05: `title` es siempre el texto plano de `titleRich` (una sola verdad para buscadores, agentes y conocimiento). */
function syncTitleRich<T extends Record<string, unknown>>(d: T): T {
  const r = d.titleRich;
  if (!("titleRich" in d)) return d;
  const { titleRich: _drop, ...rest } = d;
  if (typeof r !== "string" || !r) return rest as T;
  const title = titleRunsText(r).slice(0, PAGE_LIMITS.title);
  // Sin ningún formato (solo texto) no se guarda la versión con fragmentos: el texto pasa al titular normal
  return (titleHasRuns(r) ? { ...rest, titleRich: r, title } : { ...rest, title }) as T;
}

function blockId(v: unknown): string {
  return typeof v === "string" && /^[a-z0-9-]{1,40}$/i.test(v) ? v : newBlockId();
}

/** ES-045: botón de precisión; solo se guarda si dice algo. */
function bxField(d: Record<string, unknown>): { bx?: ButtonPrecision } {
  const bx = normalizeButtonPrecision(d.bx);
  return bx ? { bx } : {};
}

/** Datos de un bloque, completos y saneados. */
function normalizeData(type: BlockType, d: Record<string, unknown>): PageBlock["data"] {
  switch (type) {
    case "hero": {
      const extra = optionalFields("hero", d);
      if (typeof extra.videoUrl === "string") {
        const video = safeHeroVideo(extra.videoUrl);
        if (video) extra.videoUrl = video;
        else delete extra.videoUrl;
      }
      return syncTitleRich({ title: str(d.title, PAGE_LIMITS.title), subtitle: str(d.subtitle), imageUrl: safeImage(d.imageUrl), imageAlt: str(d.imageAlt), buttonLabel: str(d.buttonLabel, 80), buttonUrl: safeLink(d.buttonUrl), ...extra }) as PageBlock["data"];
    }
    case "text":
      return { ...(str(d.eyebrow, 80) ? { eyebrow: str(d.eyebrow, 80) } : {}), title: str(d.title, PAGE_LIMITS.title), html: richHtml(d.html), align: oneOf(d.align, ["left", "center"] as const, "left") };
    case "image":
      return {
        url: safeImage(d.url), alt: str(d.alt), caption: str(d.caption), size: oneOf(d.size, ["medium", "wide"] as const, "medium"),
        ratio: oneOf(d.ratio, IMAGE_RATIOS, "auto"), ratioMobile: oneOf(d.ratioMobile, IMAGE_RATIOS, "auto"),
        focusX: oneOf(d.focusX, IMAGE_FOCUS, "50"), focusY: oneOf(d.focusY, IMAGE_FOCUS, "50"),
        ...optionalFields("image", d),
      };
    case "gallery": {
      const raw = Array.isArray(d.images) ? d.images : [];
      if (raw.length > PAGE_LIMITS.galleryImages) throw new PageBlocksError(`Una galería admite hasta ${PAGE_LIMITS.galleryImages} imágenes.`);
      const images: GalleryImage[] = raw
        .map((i) => (typeof i === "string" ? { url: safeImage(i), alt: "" } : isObj(i) ? { url: safeImage(i.url), alt: str(i.alt) } : null))
        .filter((i): i is GalleryImage => !!i && !!i.url);
      return {
        title: str(d.title, PAGE_LIMITS.title), images,
        layout: oneOf(d.layout, ["grid", "masonry", "carousel"] as const, "grid"), lightbox: oneOf(d.lightbox, ["on", "off"] as const, "on"),
      };
    }
    case "button":
      return { label: str(d.label, 80), url: safeLink(d.url), variant: oneOf(d.variant, ["primary", "outline", "link"] as const, "primary"), align: oneOf(d.align, ["left", "center"] as const, "center"), ...optionalFields("button", d), ...bxField(d) };
    case "columns": {
      const { ratio, ratioMobile } = optionalFields("columns", d);
      return {
        ...(str(d.eyebrow, 80) ? { eyebrow: str(d.eyebrow, 80) } : {}),
        title: str(d.title, PAGE_LIMITS.title), html: richHtml(d.html), imageUrl: safeImage(d.imageUrl), imageAlt: str(d.imageAlt),
        imagePosition: oneOf(d.imagePosition, ["left", "right"] as const, "right"), buttonLabel: str(d.buttonLabel, 80), buttonUrl: safeLink(d.buttonUrl),
        ...(ratio ? { ratio } : {}), ...(ratioMobile ? { ratioMobile } : {}),
      } as PageBlock["data"];
    }
    case "contact_form":
      return { title: str(d.title, PAGE_LIMITS.title), intro: str(d.intro, 500), buttonLabel: str(d.buttonLabel, 60) || "Enviar mensaje" };
    case "separator":
      return { kind: oneOf(d.kind, ["line", "space"] as const, "line") };
    case "video": {
      const v = normalizeBySchema(type, d) as { title: string; url: string; caption: string };
      // Solo una dirección web: el reproductor se elige al pintar (YouTube o Vimeo)
      return { ...v, url: /^https:\/\//i.test(safeLink(v.url)) ? safeLink(v.url) : "" };
    }
    case "html": {
      // Código HTML estático: la misma lista blanca que ve el lienzo (shared/studio/htmlBlock.ts); se anota lo que se retiró
      const clean = sanitizeHtmlBlock((d as { html?: unknown }).html);
      // Al reabrir el borrador el HTML ya está limpio: se conserva el aviso anterior hasta que el editor lo da por visto
      const before = Array.isArray(d.removed) ? (d.removed as unknown[]).filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 160)).slice(0, 12) : [];
      return { html: clean.html, removed: clean.removed.length ? clean.removed : before };
    }
    case "comparison": {
      // Bloque antiguo (plan1..3 + a..c): se lee como columnas sin perder nada; el espejo plan1..3 se mantiene por compatibilidad
      const src = Array.isArray(d.cols) ? d : { ...d, ...migrateLegacyComparison(d) };
      const c0 = normalizeBySchema(type, src) as unknown as BlockDataMap["comparison"];
      // CAP-05: anclas de fila ya limpias
      const c = { ...c0, rows: c0.rows.map((r) => { const a = cleanAnchor(r.anchor); const { anchor: _drop, ...rest } = r; return a ? { ...rest, anchor: a } : rest; }) };
      const names = (c.cols ?? []).map((x) => x.name);
      return { ...c, plan1: names[0] ?? "", plan2: names[1] ?? "", plan3: names[2] ?? "" };
    }
    case "podcast": {
      const p = normalizeBySchema(type, d) as unknown as BlockDataMap["podcast"];
      // El audio, solo por https o desde la propia web
      return { ...p, episodes: p.episodes.map((e) => ({ ...e, audioUrl: /^(https:\/\/|\/(?![\/\\]))/i.test(safeImage(e.audioUrl)) ? safeImage(e.audioUrl) : "" })) };
    }
    case "quote": {
      const q = normalizeBySchema(type, d) as unknown as BlockDataMap["quote"];
      // Solo claves de catálogo válidas; el mensaje fijo nunca queda vacío (es una garantía hacia quien cotiza)
      return { ...q, defaultPlan: normalizeDefaultPlan(q.defaultPlan), visibleKeys: normalizeVisibleKeys(q.visibleKeys), notice: q.notice.trim() || QUOTE_DEFAULT_NOTICE, requestLabel: q.requestLabel.trim() || "Solicitar presupuesto", contractLabel: q.contractLabel.trim() || "Contratar" };
    }
    case "tabs":
    case "accordion": {
      // CAP-11/21: las anclas se guardan ya limpias (minúsculas, números y guiones)
      const t = normalizeBySchema(type, d) as unknown as { items: Array<{ anchor?: string }> };
      return { ...t, items: t.items.map((x) => { const a = cleanAnchor(x.anchor); const { anchor: _drop, ...rest } = x; return a ? { ...rest, anchor: a } : rest; }) } as PageBlock["data"];
    }
    case "form": {
      // CAP-07: el parámetro de precarga es una clave (minúsculas, números y guiones); lo demás se descarta
      const f = normalizeBySchema(type, d) as unknown as BlockDataMap["form"];
      return { ...f, fields: f.fields.map((x) => { const p = fieldParam(x.param ?? ""); const { param: _drop, ...rest } = x; return p ? { ...rest, param: p } : rest; }) };
    }
    case "filter_list": {
      const f = normalizeBySchema(type, d) as unknown as BlockDataMap["filter_list"];
      return { ...f, anchorPrefix: cleanAnchorPrefix(f.anchorPrefix) };
    }
    case "configurator": {
      const q = normalizeBySchema(type, d) as unknown as BlockDataMap["configurator"];
      // Igual que el cotizador (claves válidas, mensaje fijo nunca vacío) y rutas solo del propio sitio o https: nunca javascript: ni //host
      const P = CONFIGURATOR_DEFAULT_PATHS;
      return { ...q, defaultPlan: normalizeDefaultPlan(q.defaultPlan), visibleKeys: normalizeVisibleKeys(q.visibleKeys), notice: q.notice.trim() || QUOTE_DEFAULT_NOTICE, requestLabel: q.requestLabel.trim() || "Solicitar presupuesto", contractLabel: q.contractLabel.trim() || "Contratar", trialLabel: q.trialLabel.trim() || "Probar gratis 15 días", contractPath: normalizeConfiguratorPath(q.contractPath, P.contract), requestPath: normalizeConfiguratorPath(q.requestPath, P.request), trialPath: normalizeConfiguratorPath(q.trialPath, P.trial) };
    }
    case "button_group": {
      const g = normalizeBySchema(type, d) as unknown as BlockDataMap["button_group"];
      // ES-045: cada botón del grupo puede llevar su propio `bx` (mismas capacidades que un botón independiente)
      const rawItems = Array.isArray(d.items) ? d.items.filter(isObj) : [];
      const items = g.items.map((it, i) => {
        const ibx = normalizeButtonPrecision(rawItems[i]?.bx);
        return ibx ? { ...it, bx: ibx } : it;
      });
      return { ...g, items, ...bxField(d) } as PageBlock["data"];
    }
    case "global_ref": {
      // Solo la clave del global y el acento de este uso: lo expandido (resolved/status/name) vive en el lienzo, nunca se guarda
      const key = typeof d.globalKey === "string" ? d.globalKey.trim() : "";
      return { globalKey: GLOBAL_KEY_RE.test(key) ? key : "", accent: oneOf(d.accent, GLOBAL_ACCENTS, "auto") };
    }
    case "legal_doc": {
      const l = normalizeBySchema(type, d) as unknown as BlockDataMap["legal_doc"];
      // Fecha real AAAA-MM-DD y versión corta y segura; las filas de «otros documentos» sin texto o sin destino no se guardan
      return { ...l, updatedAt: cleanUpdatedAt(l.updatedAt), versionCode: cleanVersionCode(l.versionCode), related: relatedDocs(l.related) };
    }
    case "map": {
      const m = normalizeBySchema(type, d) as unknown as BlockDataMap["map"];
      // Proveedores y formatos cerrados: lo que no sea un mapa admitido no se guarda
      return { ...m, embedUrl: safeMapEmbed(m.embedUrl)?.src ?? "", linkUrl: safeMapLink(m.linkUrl), locationSlug: /^[a-z0-9-]{1,128}$/.test(m.locationSlug) ? m.locationSlug : "" };
    }
    case "heading":
      return syncTitleRich(normalizeBySchema(type, d)) as PageBlock["data"];
    default:
      // Módulos de Elephant Studio: validados con el esquema de campos del registro (shared/studio/modules.ts)
      return normalizeBySchema(type, d) as PageBlock["data"];
  }
}

/** Datos de un módulo según el esquema de sus campos. Lo que falta toma el valor inicial del módulo. */
export function normalizeBySchema(type: BlockType, d: Record<string, unknown>): Record<string, unknown> {
  const def = moduleDef(type);
  if (!def) throw new PageBlocksError("La página tiene un bloque que no se reconoce.");
  const initial = defaultBlockData(type) as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const f of def.fields) if (!isOptional(f)) out[f.key] = normalizeField(f, d[f.key], initial[f.key]);
  return { ...out, ...optionalFields(type, d) };
}

const isOptional = (f: FieldDef): boolean => "optional" in f && !!f.optional;

/** Campos opcionales: solo se guardan si dicen algo distinto de «como de serie». */
function optionalFields(type: BlockType, d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of moduleDef(type)?.fields ?? []) {
    if (!isOptional(f) || d[f.key] === undefined) continue;
    const unset = f.kind === "select" ? f.options[0].value : "";
    const value = normalizeField(f, d[f.key], unset);
    // Una lista opcional vacía tampoco se guarda (las páginas anteriores no cambian al volver a guardarse)
    if (Array.isArray(value) ? value.length > 0 : value !== "" && value !== unset) out[f.key] = value;
  }
  return out;
}

/** Vídeo de fondo: YouTube o Vimeo, o un archivo de vídeo propio o por https. */
function safeHeroVideo(value: string): string {
  if (videoEmbedUrl(value)) return value;
  const link = safeLink(value);
  return /^(https:\/\/|\/(?![\/\\]))[^\s"'<>]+\.(mp4|webm)(\?[^\s"'<>]*)?$/i.test(link) ? link : "";
}

function columnStyle(raw: unknown): ColumnStyle {
  const v = isObj(raw) ? raw : {};
  const out: ColumnStyle = {};
  if (typeof v.bg === "string" && BLOCK_COLOR_RE.test(v.bg)) out.bg = v.bg.toLowerCase();
  for (const k of ["padX", "padY"] as const) {
    const p = v[k];
    if (p !== "0" && COLUMN_PADS.includes(p as never)) out[k] = p as ColumnStyle["padX"];
  }
  if (v.valign !== "top" && COLUMN_VALIGNS.includes(v.valign as never)) out.valign = v.valign as ColumnStyle["valign"];
  return out;
}

function normalizeField(f: FieldDef, v: unknown, initial: unknown): unknown {
  switch (f.kind) {
    case "text": {
      // ES-013: código SVG propio → se reconstruye por lista blanca; si no es seguro o está roto, se descarta (queda el icono de serie)
      if (f.svg) {
        if (typeof v !== "string" || !v.trim()) return "";
        const r = sanitizeSvg(v);
        return r.ok ? r.svg : "";
      }
      return str(v, f.max);
    }
    case "rich":
      return f.headline ? titleRichHtml(v) : richHtml(v);
    case "image":
      return safeImage(v);
    case "link":
      return safeLink(v);
    case "select": {
      const values = f.options.map((o) => o.value);
      return oneOf(v, values, typeof initial === "string" && values.includes(initial) ? initial : values[0]);
    }
    case "icon":
      return oneOf(v, FEATURE_ICON_KEYS, "check");
    case "color":
      return typeof v === "string" && BLOCK_COLOR_RE.test(v) ? v.toLowerCase() : "";
    case "datetime":
      return normalizeLocalDateTime(v);
    case "category":
      return typeof v === "string" && /^[a-z0-9-]{1,64}$/.test(v) ? v : "";
    case "product":
      return typeof v === "string" && /^[a-z0-9-]{1,128}$/.test(v) ? v : "";
    case "location":
      return typeof v === "string" && /^[a-z0-9-]{1,128}$/.test(v) ? v : "";
    case "collection":
      return typeof v === "string" && /^[a-z0-9-]{1,40}$/.test(v) ? v : "";
    case "collectionField":
      return typeof v === "string" && /^[a-z][a-z0-9_]{0,39}$/.test(v) ? v : "";
    case "media": {
      const raw = Array.isArray(v) ? v : [];
      if (raw.length > f.max) throw new PageBlocksError(`El carrusel admite hasta ${f.max} fotos y vídeos.`);
      return raw
        .map((i): CarouselMedia | null => {
          if (!isObj(i)) return null;
          const secs = clampInt(i.seconds, 2, 60, 0);
          const caption = str(i.caption, 200);
          const base = { url: safeImage(i.url), alt: str(i.alt), ...(secs ? { seconds: secs } : {}), ...(caption ? { caption } : {}) };
          if (i.kind === "free") {
            const html = richHtml(i.html);
            const bg = typeof i.bg === "string" && BLOCK_COLOR_RE.test(i.bg) ? i.bg.toLowerCase() : "";
            // Una diapositiva libre recién añadida aún sin contenido sigue siendo una diapositiva: se conserva (solo las fotos sin imagen se descartan)
            return { ...base, kind: "free", html, ...(bg ? { bg } : {}), ...(i.keep === "on" ? { keep: "on" as const } : {}) };
          }
          if (i.kind !== "video") return base.url ? base : null;
          const link = str(i.videoUrl, 500);
          const videoUrl = videoEmbedUrl(link) ? link : "";
          return videoUrl || base.url ? { ...base, kind: "video", videoUrl, title: str(i.title, PAGE_LIMITS.title) } : null;
        })
        .filter((i): i is CarouselMedia => !!i);
    }
    case "quoteCatalog":
      // Claves del catálogo (las comprueba el servidor contra el catálogo al calcular, nunca el navegador)
      return f.pick === "plan" ? normalizeDefaultPlan(v) : normalizeVisibleKeys(v);
    case "priceRef":
      // No se descarta lo ilegible: una referencia rota sigue siendo «enlazada e indisponible», nunca «sin referencia»
      return typeof v === "string" ? v.trim().slice(0, 64) : "";
    case "fieldRef":
    case "fieldValue":
      return str(v, 200);
    case "stateColors":
      return normalizeTabStates(v);
    case "order": {
      // Una permutación de las partes conocidas: lo desconocido se descarta, lo que falta se añade al final; el orden de serie no se guarda
      const all = f.options.map((o) => o.value);
      const given = typeof v === "string" ? v.split(",").filter((x, i, a) => all.includes(x) && a.indexOf(x) === i) : [];
      if (!given.length) return "";
      const full = [...given, ...all.filter((x) => !given.includes(x))].join(",");
      return full === all.join(",") ? "" : full;
    }
    case "checks": {
      const picked = typeof v === "string" ? v.split(",") : [];
      const out = f.options.map((o) => o.value).filter((o) => picked.includes(o));
      return out.length ? out.join(",") : typeof initial === "string" ? initial : "";
    }
    case "images": {
      const raw = Array.isArray(v) ? v : [];
      if (raw.length > f.max) throw new PageBlocksError(`Una galería admite hasta ${f.max} imágenes.`);
      return raw
        .map((i) => (isObj(i) ? { url: safeImage(i.url), alt: str(i.alt) } : null))
        .filter((i): i is GalleryImage => !!i && !!i.url);
    }
    case "list": {
      const raw = Array.isArray(v) ? v : [];
      if (raw.length > (f.big ? f.max : Math.min(f.max, PAGE_LIMITS.listItems))) throw new PageBlocksError(`«${f.label}» admite hasta ${f.max} elementos.`);
      return raw.filter(isObj).map((item) => {
        const o: Record<string, unknown> = {};
        for (const sub of f.fields) {
          if ("sparse" in sub && sub.sparse) {
            // Sub-campo disperso: solo se guarda si dice algo distinto de «como de serie»
            if (item[sub.key] === undefined) continue;
            const unset = sub.kind === "select" ? sub.options[0].value : "";
            const value = normalizeField(sub, item[sub.key], unset);
            if (value !== "" && value !== unset) o[sub.key] = value;
            continue;
          }
          o[sub.key] = normalizeField(sub, item[sub.key], f.newItem[sub.key]);
        }
        // BE-07: apariencia propia del elemento (solo si dice algo; sin ella, hereda la del bloque)
        if (f.appearance) {
          const app = normalizeItemAppearance(item.app, { isColor: isPartColor, safeUrl: safeImage });
          if (app) o.app = app;
        }
        return o;
      });
    }
  }
}

/** Entero acotado (lo que no sea un número toma el valor de serie). */
function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

/** Diseño del bloque (lista cerrada de valores), o nada si es el de serie. */
export function normalizeStyle(v: unknown): BlockStyle | undefined {
  if (!isObj(v)) return undefined;
  const hide = Array.isArray(v.hideOn) ? v.hideOn : [];
  const style: BlockStyle = {
    background: oneOf(v.background, BLOCK_BACKGROUNDS, "none"),
    bgColor: typeof v.bgColor === "string" && BLOCK_COLOR_RE.test(v.bgColor) ? v.bgColor.toLowerCase() : "",
    gradient: oneOf(v.gradient, BLOCK_GRADIENTS, "brand"),
    bgColor2: typeof v.bgColor2 === "string" && BLOCK_COLOR_RE.test(v.bgColor2) ? v.bgColor2.toLowerCase() : "",
    gradAngle: oneOf(v.gradAngle, BLOCK_GRAD_ANGLES, "180"),
    textColor: typeof v.textColor === "string" && BLOCK_COLOR_RE.test(v.textColor) ? v.textColor.toLowerCase() : "",
    accentColor: typeof v.accentColor === "string" && BLOCK_COLOR_RE.test(v.accentColor) ? v.accentColor.toLowerCase() : "",
    tone: oneOf(v.tone, BLOCK_TONES, "auto"),
    padX: oneOf(v.padX, BLOCK_SPACINGS, "0"),
    bgImage: safeImage(v.bgImage),
    overlay: oneOf(v.overlay, BLOCK_OVERLAYS, "dark"),
    padTop: oneOf(v.padTop, BLOCK_SPACINGS, "0"),
    padBottom: oneOf(v.padBottom, BLOCK_SPACINGS, "0"),
    marginTop: oneOf(v.marginTop, BLOCK_MARGINS, "0"),
    marginBottom: oneOf(v.marginBottom, BLOCK_MARGINS, "0"),
    headingFont: oneOf(v.headingFont, BLOCK_FONTS, "auto"),
    textFont: oneOf(v.textFont, BLOCK_FONTS, "auto"),
    headingSize: oneOf(v.headingSize, BLOCK_HEADING_SIZES, "auto"),
    textSize: oneOf(v.textSize, BLOCK_TEXT_SIZES, "auto"),
    align: oneOf(v.align, BLOCK_ALIGNS, "auto"),
    headingColor: oneOf(v.headingColor, BLOCK_HEADING_COLORS, "auto"),
    border: oneOf(v.border, BLOCK_BORDERS, "none"),
    radius: oneOf(v.radius, BLOCK_RADII, "0"),
    shadow: oneOf(v.shadow, BLOCK_SHADOWS, "none"),
    hideOn: DEVICES.filter((d) => hide.includes(d)),
    showFrom: typeof v.showFrom === "string" && SCHEDULE_DAY_RE.test(v.showFrom) ? v.showFrom : "",
    showUntil: typeof v.showUntil === "string" && SCHEDULE_DAY_RE.test(v.showUntil) ? v.showUntil : "",
    mobileAlign: oneOf(v.mobileAlign, BLOCK_MOBILE_ALIGNS, "auto"),
    mobileSpacing: oneOf(v.mobileSpacing, BLOCK_MOBILE_SPACINGS, "same"),
    anchor: typeof v.anchor === "string" && ANCHOR_RE.test(v.anchor) ? v.anchor : "",
    animation: oneOf(v.animation, BLOCK_ANIMATIONS, "none"),
    minHeight: oneOf(v.minHeight, BLOCK_MIN_HEIGHTS, "auto"),
    minHeightPx: clampInt(v.minHeightPx, 120, 1600, 600),
    coverFill: v.coverFill === "on" ? "on" : "off",
    btnText: oneOf(v.btnText, ["keep", "auto", "light", "dark"] as const, "keep"),
    textStrength: oneOf(v.textStrength, ["keep", "100", "90", "80"] as const, "keep"),
    btnLook: oneOf(v.btnLook, ["keep", "sober"] as const, "keep"),
    minHeightM: v.minHeightM === 0 || v.minHeightM === "0" ? 0 : clampInt(v.minHeightM, 240, 2000, 0),
    contentY: oneOf(v.contentY, BLOCK_CONTENT_YS, "center"),
    contentWidth: oneOf(v.contentWidth, BLOCK_CONTENT_WIDTHS, "auto"),
    overlayDir: oneOf(v.overlayDir, BLOCK_OVERLAY_DIRS, "flat"),
    overlayOpacity: clampInt(v.overlayOpacity, 0, 100, 0),
    bgX: clampInt(v.bgX, 0, 100, 50),
    bgY: clampInt(v.bgY, 0, 100, 50),
    bgZoom: clampInt(v.bgZoom, 100, 250, 100),
    bgMobile: oneOf(v.bgMobile, BLOCK_BG_MOBILES, "same"),
    bgXM: clampInt(v.bgXM, 0, 100, 50),
    bgYM: clampInt(v.bgYM, 0, 100, 50),
    bgZoomM: clampInt(v.bgZoomM, 100, 250, 100),
    bgFitM: oneOf(v.bgFitM, BLOCK_BG_FITS, "cover"),
    bgMotion: oneOf(v.bgMotion, BLOCK_BG_MOTIONS, "off"),
    bgMotionAmount: clampInt(v.bgMotionAmount, 2, 25, 9),
    bgMotionSeconds: clampInt(v.bgMotionSeconds, 6, 60, 20),
    longText: v.longText === "wrap" ? "wrap" : "off",
  };
  // Degradado, imagen y capa solo se guardan con su fondo
  if (style.background !== "gradient") style.gradient = DEFAULT_BLOCK_STYLE.gradient;
  if (style.background !== "color") {
    style.bgColor = "";
    style.bgColor2 = "";
  }
  if (!style.bgColor2) style.gradAngle = DEFAULT_BLOCK_STYLE.gradAngle;
  if (style.background !== "image") {
    style.bgImage = "";
    style.overlay = DEFAULT_BLOCK_STYLE.overlay;
    style.overlayDir = DEFAULT_BLOCK_STYLE.overlayDir;
    style.overlayOpacity = DEFAULT_BLOCK_STYLE.overlayOpacity;
    style.bgX = DEFAULT_BLOCK_STYLE.bgX;
    style.bgY = DEFAULT_BLOCK_STYLE.bgY;
    style.bgZoom = DEFAULT_BLOCK_STYLE.bgZoom;
    style.bgMobile = DEFAULT_BLOCK_STYLE.bgMobile;
    style.bgMotion = DEFAULT_BLOCK_STYLE.bgMotion;
    style.bgMotionAmount = DEFAULT_BLOCK_STYLE.bgMotionAmount;
    style.bgMotionSeconds = DEFAULT_BLOCK_STYLE.bgMotionSeconds;
  }
  if (style.bgMotion === "off") {
    style.bgMotionAmount = DEFAULT_BLOCK_STYLE.bgMotionAmount;
    style.bgMotionSeconds = DEFAULT_BLOCK_STYLE.bgMotionSeconds;
  }
  if (style.background !== "image" || style.bgMobile !== "own") {
    style.bgXM = DEFAULT_BLOCK_STYLE.bgXM;
    style.bgYM = DEFAULT_BLOCK_STYLE.bgYM;
    style.bgZoomM = DEFAULT_BLOCK_STYLE.bgZoomM;
    style.bgFitM = DEFAULT_BLOCK_STYLE.bgFitM;
  }
  if (style.minHeight !== "custom") style.minHeightPx = DEFAULT_BLOCK_STYLE.minHeightPx;
  return isDefaultStyle(style) ? undefined : style;
}

/**
 * Lista de bloques que envía el editor, validada y saneada. Un tipo desconocido o demasiados bloques se rechazan con
 * un mensaje para la persona; los datos que sobran se descartan y los que faltan toman su valor vacío.
 */
export function normalizeBlocks(raw: unknown): PageBlock[] {
  if (!Array.isArray(raw)) throw new PageBlocksError("El contenido de la página no es válido.");
  if (raw.length > PAGE_LIMITS.blocks) throw new PageBlocksError(`Una página admite hasta ${PAGE_LIMITS.blocks} bloques.`);
  return normalizeList(raw, { seen: new Set(), total: 0, tolerant: false, modalSlugs: new Set() }, 0);
}

/** Lectura tolerante (lo guardado): lo que no se reconoce se omite en lugar de romper la página. */
export function readStoredBlocks(raw: unknown): PageBlock[] {
  if (!Array.isArray(raw)) return [];
  return normalizeList(raw, { seen: new Set(), total: 0, tolerant: true, modalSlugs: new Set() }, 0);
}

/**
 * Identificadores ya usados y bloques contados en TODO el árbol (las secciones y lo que llevan dentro cuentan uno a
 * uno). En la lectura tolerante, un bloque dañado se omite (también dentro de una columna) sin perder el resto.
 */
interface NormalizeCtx {
  seen: Set<string>;
  total: number;
  tolerant: boolean;
  /** Identificadores de las ventanas emergentes ya usados en la página */
  modalSlugs: Set<string>;
}

function normalizeList(raw: unknown[], ctx: NormalizeCtx, depth: number): PageBlock[] {
  const out: PageBlock[] = [];
  for (const b of raw) {
    if (!ctx.tolerant) {
      out.push(normalizeOne(b, ctx, depth));
      continue;
    }
    try {
      out.push(normalizeOne(b, ctx, depth));
    } catch {
      /* bloque antiguo o dañado: no se muestra */
    }
  }
  return out;
}

/** Saneado de las propiedades del registro `blockExt` (salvo `interact`, que necesita el tipo de bloque). */
const EXT_NORMALIZERS: Record<string, (raw: unknown, h: { isColor: (v: unknown) => boolean; safeUrl: (v: unknown) => string }) => unknown> = {
  typo: normalizeTypo,
  look: normalizeLook,
  partLooks: normalizePartLooks,
  pos: normalizePosition,
  box: normalizeBoxModel,
  vec: normalizeVector,
  anim: normalizeAnim,
  /** ES-037: solo `true` se guarda */
  locked: (raw) => (raw === true ? true : undefined),
  unclip: (raw) => (raw === true ? true : undefined),
  padInBox: (raw) => (raw === true ? true : undefined),
  comp: normalizeComp,
  /** ES-045: botones de precisión de todo el bloque */
  bx: normalizeButtonPrecision,
  /** BE-13: reglas de visibilidad por intervalos de anchura */
  vis: normalizeVis,
  /** BE-14: enlace de componente completo (destino y apertura saneados; sin destino válido no se guarda) */
  link: normalizeBlockLink,
  /** BE-09: escalado proporcional de composiciones */
  fit: normalizeFit,
};

function normalizeOne(b: unknown, ctx: NormalizeCtx, depth: number): PageBlock {
  if (!isObj(b) || typeof b.type !== "string" || !(BLOCK_TYPES as readonly string[]).includes(b.type)) {
    throw new PageBlocksError("La página tiene un bloque que no se reconoce.");
  }
  const type = b.type as BlockType;
  if (depth > 0 && type === "modal") throw new PageBlocksError("Una ventana emergente solo puede ir a nivel de página: no dentro de columnas ni de otra ventana.");
  if (depth > 0 && NOT_NESTABLE.includes(type)) throw new PageBlocksError(`«${blockLabel(type)}» ocupa todo el ancho: no puede ir dentro de una columna.`);
  if (type === "section" && depth >= SECTION_MAX_DEPTH) throw new PageBlocksError("Solo se puede poner una sección con columnas dentro de otra (un nivel).");
  if (++ctx.total > PAGE_LIMITS.blocks) throw new PageBlocksError(`Una página admite hasta ${PAGE_LIMITS.blocks} bloques.`);
  let id = blockId(b.id);
  while (ctx.seen.has(id)) id = newBlockId();
  ctx.seen.add(id);
  const style = normalizeStyle(b.style);
  const d = isObj(b.data) ? b.data : {};
  const data = type === "section" ? normalizeSection(d, ctx, depth) : type === "modal" ? normalizeModal(d, ctx, depth) : normalizeData(type, d);
  const responsive = normalizeResponsive(b.responsive);
  const effects = normalizeEffects(b.effects);
  const parts = normalizeParts(b.parts);
  const space = normalizeSpace(b.space);
  const label = cleanBlockLabel(b.label);
  const layers = normalizeLayers(b.layers, isPartColor, safeImage);
  const divider = normalizeDivider(b.divider, isPartColor);
  const interact = normalizeInteract(b.interact, {
    // Una reacción nunca se salta las reglas de contenido: su cambio pasa por el mismo saneado que el bloque
    data: (p) => (type === "section" || type === "modal" ? {} : pickPatched(p, normalizeData(type, { ...d, ...p }) as Record<string, unknown>, d)),
    style: (p) => pickPatched(p, (normalizeStyle({ ...(isObj(b.style) ? b.style : {}), ...p }) ?? {}) as Record<string, unknown>, isObj(b.style) ? b.style : {}) as Partial<BlockStyle>,
    // Estilos y efectos, tipografía, posición y dimensiones: cada cambio pasa por el mismo saneado que la propiedad del bloque
    ext: (k, p) => {
      const v = EXT_NORMALIZERS[k](p, { isColor: isPartColor, safeUrl: safeImage });
      return isObj(v) ? v : undefined;
    },
  });
  // Resto de propiedades del registro `blockExt` (cada una con su saneado; sin valor válido no se guarda)
  const ext: Record<string, unknown> = interact ? { interact } : {};
  for (const [k, fn] of Object.entries(EXT_NORMALIZERS)) {
    const v = fn(b[k], { isColor: isPartColor, safeUrl: safeImage });
    if (v !== undefined) ext[k] = v;
  }
  // El conjunto solo existe entre bloques de la página
  const g = depth === 0 && isObj(b.group) ? b.group : null;
  const name = g && typeof g.name === "string" ? g.name.trim().slice(0, 60) : "";
  const group = g && name && typeof g.id === "string" && /^[a-z0-9_-]{1,64}$/i.test(g.id) ? { id: g.id, name } : undefined;
  return { id, type, ...(group ? { group } : {}), data: withFraming(type, d, data as Record<string, unknown>), ...(style ? { style } : {}), ...(responsive ? { responsive } : {}), ...(effects ? { effects } : {}), ...(parts ? { parts } : {}), ...(space ? { space } : {}), ...(label ? { label } : {}), ...(layers ? { layers } : {}), ...(divider ? { divider } : {}), ...ext } as PageBlock;
}

/** De un cambio parcial, los campos que el saneado del bloque conserva (ya saneados) y que cambian el original. */
function pickPatched(patch: Record<string, unknown>, clean: Record<string, unknown>, original: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(patch)) {
    if (k in clean && JSON.stringify(clean[k]) !== JSON.stringify(original[k])) out[k] = clean[k];
  }
  return out;
}

/** Encuadre por dispositivo e imagen para móvil: solo se guardan si existen (los bloques de antes no cambian). */
function withFraming(type: BlockType, raw: Record<string, unknown>, data: Record<string, unknown>): PageBlock["data"] {
  const extra = (r: Record<string, unknown>, mobileImage: boolean) => {
    const framing = normalizeFraming(r.framing);
    const mobileImageUrl = mobileImage ? safeImage(r.mobileImageUrl) : "";
    return { ...(framing ? { framing } : {}), ...(mobileImageUrl ? { mobileImageUrl } : {}) };
  };
  if (type === "hero" || type === "image") return { ...data, ...extra(raw, true) } as unknown as PageBlock["data"];
  if (type === "slideshow" && Array.isArray(data.slides)) {
    const sent = (Array.isArray(raw.slides) ? raw.slides : []).filter(isObj);
    return { ...data, slides: (data.slides as Record<string, unknown>[]).map((s, i) => ({ ...s, ...extra(sent[i] ?? {}, false) })) } as unknown as PageBlock["data"];
  }
  return data as unknown as PageBlock["data"];
}

/** Sección con columnas: tantas columnas como pide su reparto; lo que sobre pasa a la última (no se pierde). */
function normalizeSection(d: Record<string, unknown>, ctx: NormalizeCtx, depth: number): BlockDataMap["section"] {
  const base = normalizeBySchema("section", d) as Omit<BlockDataMap["section"], "columns">;
  const lists = (Array.isArray(d.columns) ? d.columns : []).map((c) => (isObj(c) && Array.isArray(c.blocks) ? (c.blocks as unknown[]) : []));
  const n = sectionColumnCount(base.layout);
  // ES-004: proporciones propias solo si son válidas y coinciden con el número de columnas
  const frClean = typeof d.fr === "string" && CUSTOM_RATIO.test(d.fr) && sectionColumnCount(d.fr) === n ? d.fr : undefined;
  if (frClean === undefined) delete (base as { fr?: string }).fr;
  else (base as { fr?: string }).fr = frClean;
  // ES-004: rejilla de 12 solo si es válida y coincide con el número de columnas
  const spansClean = typeof d.spans === "string" && SPANS_RE.test(d.spans) && sectionColumnCount(d.spans) === n ? d.spans : undefined;
  if (spansClean === undefined) delete (base as { spans?: string }).spans;
  else (base as { spans?: string }).spans = spansClean;
  const columns = Array.from({ length: n }, (_, i) => ({ blocks: normalizeList(i < n - 1 ? (lists[i] ?? []) : lists.slice(n - 1).flat(), ctx, depth + 1) }));
  const styles = Array.from({ length: n }, (_, i) => columnStyle(Array.isArray(d.columnStyles) ? d.columnStyles[i] : null));
  const devices = normalizeSectionDevices(d.devices, n);
  return { ...base, columns, ...(styles.some((s) => Object.keys(s).length) ? { columnStyles: styles } : {}), ...(devices ? { devices } : {}) };
}

/**
 * Ventana emergente: datos del esquema, identificador del enlace válido y único en la página, y una sola columna con los
 * módulos de dentro (si llegan varias, se juntan: no se pierde contenido). Sin ventanas ni módulos de ancho completo dentro.
 */
function normalizeModal(d: Record<string, unknown>, ctx: NormalizeCtx, depth: number): BlockDataMap["modal"] {
  const base = normalizeBySchema("modal", d) as Omit<BlockDataMap["modal"], "columns">;
  const wanted = ANCHOR_RE.test(base.slug) ? base.slug : modalSlugFrom(base.title);
  const slug = uniqueModalSlug(wanted, ctx.modalSlugs);
  ctx.modalSlugs.add(slug);
  const lists = (Array.isArray(d.columns) ? d.columns : []).map((c) => (isObj(c) && Array.isArray(c.blocks) ? (c.blocks as unknown[]) : []));
  return { ...base, slug, columns: [{ blocks: normalizeList(lists.flat(), ctx, depth + 1) }] };
}

// ─── Resumen en HTML ──────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * HTML equivalente a los bloques (sin el formulario): se guarda como contenido de la página para los buscadores, el
 * mapa del sitio, la búsqueda del panel y las comprobaciones de los textos legales. Saneado con la lista blanca.
 */
export function blocksToHtml(blocks: PageBlock[]): string {
  const parts: string[] = [];
  const h = (lvl: number, t: string) => (t ? `<h${lvl}>${esc(t)}</h${lvl}>` : "");
  const img = (u: string, a: string) => (u ? `<img src="${esc(u)}" alt="${esc(a)}">` : "");
  const link = (u: string, l: string) => (u && l ? `<p><a href="${esc(u)}">${esc(l)}</a></p>` : "");
  blocks.forEach((b, i) => {
    switch (b.type) {
      case "hero":
        parts.push(h(1, b.data.title), b.data.subtitle ? `<p>${esc(b.data.subtitle)}</p>` : "", img(b.data.imageUrl, b.data.imageAlt), link(b.data.buttonUrl, b.data.buttonLabel));
        break;
      case "text":
        parts.push(b.data.eyebrow ? `<p>${esc(b.data.eyebrow)}</p>` : "", h(i === 0 ? 1 : 2, b.data.title), b.data.html);
        break;
      case "image":
        parts.push(img(b.data.url, b.data.alt), b.data.caption ? `<p>${esc(b.data.caption)}</p>` : "");
        break;
      case "gallery":
        parts.push(h(2, b.data.title), ...b.data.images.map((g) => img(g.url, g.alt)));
        break;
      case "button":
        parts.push(link(b.data.url, b.data.label));
        break;
      case "columns":
        parts.push(b.data.eyebrow ? `<p>${esc(b.data.eyebrow)}</p>` : "", h(2, b.data.title), b.data.html, img(b.data.imageUrl, b.data.imageAlt), link(b.data.buttonUrl, b.data.buttonLabel));
        break;
      case "contact_form":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "");
        break;
      case "separator":
        if (b.data.kind === "line") parts.push("<hr>");
        break;
      case "heading":
        parts.push(b.data.eyebrow ? `<p>${esc(b.data.eyebrow)}</p>` : "", h(Number(b.data.level.slice(1)), b.data.title), b.data.subtitle ? `<p>${esc(b.data.subtitle)}</p>` : "");
        break;
      case "features":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "");
        if (b.data.items.length) parts.push(`<ul>${b.data.items.map((it) => `<li>${it.eyebrow ? `${esc(it.eyebrow)} · ` : ""}<strong>${esc(it.title)}</strong> ${esc(it.text)}</li>`).join("")}</ul>`);
        break;
      case "testimonials":
        parts.push(b.data.eyebrow ? `<p>${esc(b.data.eyebrow)}</p>` : "", h(2, b.data.title), b.data.subtitle ? `<p>${esc(b.data.subtitle)}</p>` : "", ...b.data.items.map((it) => `<blockquote><p>${esc(it.quote)}</p><p>${esc([it.author, it.role].filter(Boolean).join(", "))}</p></blockquote>`));
        break;
      case "faq":
        parts.push(b.data.eyebrow ? `<p>${esc(b.data.eyebrow)}</p>` : "", h(2, b.data.title), ...b.data.items.map((it) => `${h(3, it.question)}<p>${esc(it.answer)}</p>`));
        break;
      case "cta":
        parts.push(b.data.eyebrow ? `<p>${esc(b.data.eyebrow)}</p>` : "", h(2, b.data.title), b.data.text ? `<p>${esc(b.data.text)}</p>` : "", link(b.data.buttonUrl, b.data.buttonLabel), link(b.data.secondaryUrl, b.data.secondaryLabel));
        break;
      case "html":
        // Sin la hoja de estilos: aquí solo importa el contenido
        parts.push(b.data.html.replace(/^<style>[\s\S]*?<\/style>/, ""));
        break;
      case "video":
        parts.push(h(2, b.data.title), link(b.data.url, b.data.caption || b.data.title || "Ver el vídeo"));
        break;
      case "before_after":
        parts.push(h(2, b.data.title), img(b.data.beforeImageUrl, b.data.beforeAlt), img(b.data.afterImageUrl, b.data.afterAlt), b.data.caption ? `<p>${esc(b.data.caption)}</p>` : "");
        break;
      case "announcement":
        parts.push(b.data.text ? `<p>${esc(b.data.text)}</p>` : "", link(b.data.linkUrl, b.data.linkLabel));
        break;
      case "countdown":
        parts.push(h(2, b.data.title), link(b.data.buttonUrl, b.data.buttonLabel));
        break;
      case "podcast":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "", ...b.data.episodes.map((e) => `${h(3, e.title)}<p>${esc(e.text)}</p>`));
        break;
      case "pricebox":
        parts.push(h(2, b.data.title), b.data.description ? `<p>${esc(b.data.description)}</p>` : "", b.data.priceRefPlan ? "" : `<p>${esc([b.data.price, b.data.period].filter(Boolean).join(" "))}</p>`, link(b.data.buttonUrl, b.data.buttonLabel));
        break;
      case "tabs":
        parts.push(b.data.eyebrow ? `<p>${esc(b.data.eyebrow)}</p>` : "", h(2, b.data.title), ...b.data.items.map((t) => `${h(3, t.label)}<p>${esc(t.text)}</p>`));
        break;
      case "timeline":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "", ...b.data.items.map((t) => `${h(3, [t.date, t.title].filter(Boolean).join(" · "))}<p>${esc(t.text)}</p>`));
        break;
      case "quote":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "", `<p>${esc(b.data.notice)}</p>`);
        break;
      case "configurator":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "", `<p>${esc(b.data.notice)}</p>`);
        break;
      case "comparison":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "", `<ul>${b.data.rows.map((r) => `<li>${esc(r.feature)}</li>`).join("")}</ul>`, ...(b.data.cols ?? []).map((c) => link(c.ctaUrl ?? "", c.ctaLabel ?? "")));
        break;
      case "icon":
        parts.push(b.data.linkUrl ? link(b.data.linkUrl, b.data.label || b.data.alt) : b.data.label ? `<p>${esc(b.data.label)}</p>` : "");
        break;
      case "spacer":
      case "page_accent":
        break;
      case "floating":
        parts.push(link(b.data.url, b.data.label));
        break;
      case "button_group":
        parts.push(...b.data.items.map((it) => link(it.url, it.label)));
        break;
      case "accordion":
        parts.push(b.data.eyebrow ? `<p>${esc(b.data.eyebrow)}</p>` : "", h(2, b.data.title), ...b.data.items.map((it) => `${h(3, it.title)}<p>${esc(it.text)}</p>`));
        break;
      case "products":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "", link("/tienda", b.data.buttonLabel));
        break;
      case "blog_posts":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "", link("/blog", b.data.buttonLabel));
        break;
      case "upcoming_dates":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "");
        break;
      case "newsletter":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "");
        break;
      case "trial_signup":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "");
        break;
      case "legal_doc":
        parts.push(h(i === 0 ? 1 : 2, b.data.title), b.data.html);
        break;
      case "contribution":
        parts.push(h(1, b.data.title), b.data.subtitle ? `<p>${esc(b.data.subtitle)}</p>` : "", ...String(b.data.body ?? "").split(/\n{2,}/).filter(Boolean).map((p) => `<p>${esc(p)}</p>`));
        break;
      case "site_reviews":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "");
        break;
      case "slideshow":
        b.data.slides.forEach((s, n) =>
          parts.push(h(n === 0 && i === 0 ? 1 : 2, s.title), s.text ? `<p>${esc(s.text)}</p>` : "", img(s.imageUrl, s.imageAlt), link(s.buttonUrl, s.buttonLabel), link(s.button2Url, s.button2Label)),
        );
        break;
      case "carousel":
        parts.push(h(2, b.data.title), ...b.data.images.map((g) => (g.kind === "video" ? img(g.url, g.alt) + link(g.videoUrl ?? "", g.title || "Vídeo") : img(g.url, g.alt))));
        break;
      case "filter_list":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "");
        b.data.items.forEach((it) => parts.push(h(3, it.title), it.text ? `<p>${esc(it.text)}</p>` : "", link(it.linkUrl, it.linkLabel || it.title)));
        break;
      case "collection_list":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "");
        break;
      case "global_ref":
        // Su texto lo aporta el global publicado al regenerar la página (server/studioGlobalBlocksService.ts)
        break;
      case "map":
        parts.push(h(2, b.data.title), b.data.address ? `<p>${esc(b.data.address)}</p>` : "", link(b.data.linkUrl, b.data.linkLabel || "Abrir mapa"));
        break;
      case "cards":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "");
        b.data.items.forEach((c) => parts.push(c.eyebrow ? `<p>${esc(c.eyebrow)}</p>` : "", h(3, c.title), c.meta ? `<p>${esc(c.meta.replace(/\s*\n\s*/g, " · "))}</p>` : "", c.text ? `<p>${esc(c.text)}</p>` : "", c.price ? `<p>${esc([c.priceLabel, c.price, c.priceNote].filter(Boolean).join(" "))}</p>` : "", img(c.imageUrl, c.imageAlt), link(c.buttonUrl, c.buttonLabel), ...(b.data.variant === "flip" ? [h(4, c.backTitle ?? ""), c.backText ? `<p>${esc(c.backText)}</p>` : "", img(c.backImageUrl ?? "", c.backImageAlt ?? ""), link(c.backButtonUrl ?? "", c.backButtonLabel ?? "")] : [])));
        break;
      case "form":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "");
        break;
      case "pricing":
        parts.push(h(2, b.data.title), b.data.intro ? `<p>${esc(b.data.intro)}</p>` : "");
        b.data.plans.forEach((p) => {
          const feats = p.features.split(/\n/).map((x) => x.trim()).filter(Boolean);
          parts.push(h(3, p.name), `<p>${esc([p.price, p.period].filter(Boolean).join(" "))}</p>`, feats.length ? `<ul>${feats.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "", link(p.buttonUrl, p.buttonLabel));
        });
        break;
      case "stats":
        parts.push(h(2, b.data.title), b.data.items.length ? `<ul>${b.data.items.map((s) => `<li>${esc(`${s.value}${s.suffix} ${s.label}`)}</li>`).join("")}</ul>` : "");
        break;
      case "logos":
        parts.push(h(2, b.data.title), ...b.data.logos.map((g) => img(g.url, g.alt)));
        break;
      case "section":
        parts.push(blocksToHtml(b.data.columns.flatMap((c) => c.blocks)));
        break;
      case "modal":
        // El contenido de la ventana (cerrada) también va en el resumen para buscadores y búsqueda del panel
        parts.push(h(2, b.data.title), img(b.data.imageUrl, b.data.imageAlt), blocksToHtml(b.data.columns.flatMap((c) => c.blocks)));
        break;
    }
  });
  return sanitizeRichHtml(parts.join(""));
}

// ─── Páginas antiguas (HTML) → bloques ────────────────────────────────────────

const VOID = new Set(["br", "hr", "img"]);

interface Segment {
  tag: string | null;
  outer: string;
  inner: string;
}

/** Elementos de primer nivel de un HTML ya saneado (etiquetas equilibradas). */
function topLevel(html: string): Segment[] {
  const out: Segment[] = [];
  const re = /<(\/?)([a-z0-9]+)\b[^>]*>/gi;
  let depth = 0;
  let start = 0;
  let openTag: string | null = null;
  let innerStart = 0;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const closing = m[1] === "/";
    const tag = m[2].toLowerCase();
    if (depth === 0) {
      const text = html.slice(last, m.index);
      if (text.trim()) out.push({ tag: null, outer: text, inner: text });
      if (closing) {
        last = re.lastIndex;
        continue;
      }
      if (VOID.has(tag)) {
        out.push({ tag, outer: m[0], inner: "" });
        last = re.lastIndex;
        continue;
      }
      openTag = tag;
      start = m.index;
      innerStart = re.lastIndex;
      depth = 1;
      continue;
    }
    if (VOID.has(tag)) continue;
    if (!closing) depth++;
    else {
      depth--;
      if (depth === 0) {
        out.push({ tag: openTag, outer: html.slice(start, re.lastIndex), inner: html.slice(innerStart, m.index) });
        last = re.lastIndex;
      }
    }
  }
  if (depth > 0) out.push({ tag: openTag, outer: html.slice(start), inner: html.slice(innerStart) });
  else {
    const tail = html.slice(last);
    if (tail.trim()) out.push({ tag: null, outer: tail, inner: tail });
  }
  return out;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };

/** Texto sin etiquetas, con las entidades básicas resueltas (para campos de texto simple). */
export function htmlText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z0-9]+);/gi, (all, e: string) => {
      if (ENTITIES[e.toLowerCase()] !== undefined) return ENTITIES[e.toLowerCase()];
      if (/^#x/i.test(e)) return String.fromCodePoint(parseInt(e.slice(2), 16));
      if (e.startsWith("#")) return String.fromCodePoint(Number(e.slice(1)));
      return all;
    })
    .replace(/\s+/g, " ")
    .trim();
}

function attr(tagSrc: string, name: string): string {
  const m = new RegExp(`\\b${name}="([^"]*)"`, "i").exec(tagSrc);
  return m ? htmlText(m[1]) : "";
}

/** Imágenes de un elemento que solo contiene imágenes (y espacios o saltos de línea), o null. */
function onlyImages(inner: string): GalleryImage[] | null {
  const imgs = Array.from(inner.matchAll(/<img\b[^>]*>/gi)).map((m) => ({ url: safeImage(attr(m[0], "src")), alt: attr(m[0], "alt").slice(0, PAGE_LIMITS.short) }));
  if (!imgs.length || imgs.some((i) => !i.url)) return null;
  const rest = inner.replace(/<img\b[^>]*>/gi, "").replace(/<\/?(br|span|a|figure|div|p)\b[^>]*>/gi, "");
  return rest.trim() ? null : imgs;
}

/**
 * Convierte una página antigua (HTML) en bloques sin perder contenido: cada título de sección (h1/h2) abre un bloque
 * de texto con ese título; las imágenes sueltas pasan a bloques de imagen (o galería) y las líneas, a separadores. El
 * resto (párrafos, listas, tablas, h3…) se conserva tal cual dentro del texto. Los marcadores {{…}} se mantienen.
 */
export function htmlToBlocks(input: string): PageBlock[] {
  // Imágenes sin dirección válida (el saneado ya quitó la peligrosa): no muestran nada
  const html = sanitizeRichHtml(String(input ?? "")).replace(/<img(?![^>]*\bsrc=)[^>]*>/gi, "");
  const blocks: PageBlock[] = [];
  let title = "";
  let body = "";
  const flush = () => {
    if (title || body.trim()) blocks.push({ id: newBlockId(), type: "text", data: { title: title.slice(0, PAGE_LIMITS.title), html: body.trim(), align: "left" } });
    title = "";
    body = "";
  };
  for (const s of topLevel(html)) {
    if (s.tag === "h1" || s.tag === "h2") {
      const t = htmlText(s.inner);
      // Un título largo o con formato que no cabe en el campo de título se conserva dentro del texto
      if (t.length > PAGE_LIMITS.title) {
        body += s.outer;
        continue;
      }
      flush();
      title = t;
      continue;
    }
    if (s.tag === "hr") {
      flush();
      blocks.push({ id: newBlockId(), type: "separator", data: { kind: "line" } });
      continue;
    }
    const imgs = s.tag === "img" ? onlyImages(s.outer) : s.tag && ["p", "div", "figure", "span", "a"].includes(s.tag) && !/<figcaption/i.test(s.inner) ? onlyImages(s.inner) : null;
    if (imgs && !(s.tag === "a")) {
      flush();
      if (imgs.length === 1) blocks.push({ id: newBlockId(), type: "image", data: { url: imgs[0].url, alt: imgs[0].alt, caption: "", size: "medium", ratio: "auto", ratioMobile: "auto", focusX: "50", focusY: "50" } });
      else blocks.push({ id: newBlockId(), type: "gallery", data: { title: "", images: imgs.slice(0, PAGE_LIMITS.galleryImages), layout: "grid", lightbox: "on" } });
      continue;
    }
    body += s.tag === null ? `<p>${s.outer.trim()}</p>` : s.outer;
  }
  flush();
  // Un texto muy largo (página legal extensa) se reparte para no superar el límite de cada bloque
  return blocks.flatMap((b) => (b.type === "text" && b.data.html.length > PAGE_LIMITS.html ? splitLongText(b) : [b])).slice(0, PAGE_LIMITS.blocks);
}

function splitLongText(b: Extract<PageBlock, { type: "text" }>): PageBlock[] {
  const out: PageBlock[] = [];
  let cur = "";
  for (const s of topLevel(b.data.html)) {
    if (cur && cur.length + s.outer.length > PAGE_LIMITS.html) {
      out.push({ id: newBlockId(), type: "text", data: { title: out.length ? "" : b.data.title, html: cur, align: "left" } });
      cur = "";
    }
    cur += s.outer.slice(0, PAGE_LIMITS.html);
  }
  if (cur) out.push({ id: newBlockId(), type: "text", data: { title: out.length ? "" : b.data.title, html: cur, align: "left" } });
  return out;
}

// ─── Datos de la empresa al servir ────────────────────────────────────────────

const TOKEN_RE = /\{\{\s*([a-z_]+)\s*\}\}/g;

/** Texto simple con los datos de la empresa (sin escapar: lo pinta React). Un dato que falta queda vacío. */
/**
 * Texto con vigencia: `{{hasta:2026-11-23|Precio de introducción 333 €}}` se muestra hasta el 23/11/2026 inclusive (día de
 * Europe/Madrid, como la caducidad de las variantes de producto) y después desaparece solo, sin tocar la página.
 */
const TIMED_RE = /\{\{\s*hasta:(\d{4}-\d{2}-\d{2})\|([^{}]*)\}\}/g;
export function expireTimedText(s: string, now: Date = new Date()): string {
  if (!s.includes("{{")) return s;
  const today = madridDateKey(now);
  return s.replace(TIMED_RE, (_all, until: string, text: string) => (today <= until ? text : ""));
}

function plainTokens(s: string, data: SiteTokenData): string {
  return expireTimedText(s).replace(TOKEN_RE, (all, k: string) => (k in data || ["nombre", "razon_social", "nif", "domicilio", "email", "telefono", "direccion"].includes(k) ? String(data[k as keyof SiteTokenData] ?? "").trim() : all));
}

/** Bloques listos para la web: con los datos de la empresa en sus textos (en el HTML, ya escapados). */
export function renderBlockTokens(blocks: PageBlock[], data: SiteTokenData): PageBlock[] {
  return blocks.map((b) => {
    if (b.type === "section") return { ...b, data: { ...b.data, columns: b.data.columns.map((c) => ({ blocks: renderBlockTokens(c.blocks, data) })) } };
    const d: Record<string, unknown> = { ...b.data };
    for (const [k, v] of Object.entries(d)) {
      if (typeof v !== "string") continue;
      d[k] = k === "html" ? renderSiteTokens(expireTimedText(v), data) : plainTokens(v, data);
    }
    // Los módulos de dentro de una ventana emergente llevan también los datos de la empresa
    if (b.type === "modal") d.columns = b.data.columns.map((c) => ({ blocks: renderBlockTokens(c.blocks, data) }));
    if (b.type === "gallery") d.images = b.data.images.map((g) => ({ ...g, alt: plainTokens(g.alt, data) }));
    // Listas de los módulos (ventajas, opiniones, preguntas): texto simple en cada elemento
    // Listas de los módulos (ventajas, opiniones, preguntas, diapositivas, tarjetas…): texto simple en cada elemento
    for (const [k, v] of Object.entries(d)) {
      if (k === "images" || !Array.isArray(v)) continue;
      d[k] = v.map((it) => (isObj(it) ? Object.fromEntries(Object.entries(it).map(([ik, iv]) => [ik, typeof iv === "string" ? plainTokens(iv, data) : iv])) : it));
    }
    return { ...b, data: d } as PageBlock;
  });
}
