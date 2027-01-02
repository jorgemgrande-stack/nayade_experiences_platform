/**
 * Elephant Studio: revisión antes de publicar. Señala lo que casi siempre se queda por descuido (una foto sin elegir,
 * un botón sin destino o a una sección que ya no está, un audio que no se va a oír, un texto de ejemplo). Solo avisa:
 * quien publica decide.
 */
import { videoEmbedUrl } from "../videoEmbed";
import { carouselItemEmpty, slideshowSlideEmpty } from "./emptySlide";
import { safeMapEmbed } from "../mapEmbed";
import { blockLabel, hiddenEverywhere, SUMMARY_HTML_MAX_BYTES, type PageBlock } from "../pageBlocks";
import { modalHref, pageModals } from "./modal";
import { crumbsOwnerId } from "./crumbsBlock";
import { BLOCK_HASH } from "./groups";
import { countBlocks, findBlock, walk } from "./tree";
import { interactionProblems } from "./interactions";
import { cleanUpdatedAt, hasExampleText } from "./legalDoc";
import { contrastRatio, MIN_TEXT_CONTRAST } from "./contrast";
import { linkProblem, type SiteLinkPage } from "./linkAudit";
import { readPriceRef, type PriceRef, type ProjectionStatus } from "../priceRef";

export interface PublishIssue {
  blockId: string;
  /** Nombre del bloque (sin traducir) */
  block: string;
  /** Frase en español con {parámetros}, para traducirla en el editor */
  message: string;
  params?: Record<string, string | number>;
  /** Un error que impide publicar (el resto solo avisa). */
  blocking?: boolean;
}

/** Vigencia incoherente: «Desde» posterior a «Hasta». El bloque no se vería nunca. Pura y compartida con el servidor. */
export function scheduleOrderError(style: { showFrom?: string; showUntil?: string } | undefined): boolean {
  return !!style?.showFrom && !!style?.showUntil && style.showFrom > style.showUntil;
}

/** Arranques de los textos de ejemplo con los que nacen los bloques y las plantillas. */
const SAMPLE = /^(Escribe aquí|Escribe tu|Tu titular|Nombre del cliente|(Primera|Segunda|Tercera) ventaja|Explica en una frase|Explica cómo|Cuenta (aquí|qué|quiénes|en una frase|cómo)|Destaca (otro motivo|un servicio)|Describe este servicio|Una frase que explique|Y aquí (su respuesta|el de)|Otra pregunta habitual|Nuev[oa] (botón|diapositiva|episodio|plan|apartado|hito|ventaja|pestaña))/;

/** Botón o enlace: el texto que se ve y la clave de su destino. */
const LINKS: ReadonlyArray<[string, string]> = [["buttonLabel", "buttonUrl"], ["button2Label", "button2Url"], ["secondaryLabel", "secondaryUrl"], ["linkLabel", "linkUrl"], ["label", "url"]];

/** Textos de enlace que no dicen a dónde llevan (accesibilidad: un lector de pantalla los lee fuera de contexto). */
export const VAGUE_LINK = /^(aquí|click aquí|clic aquí|haz clic aquí|pulsa aquí|más|ver más|leer más|saber más|mas info|más info|click here|here|read more|more|hier|hier klicken|mehr|mehr lesen)$/i;
/** ES-033: umbrales a partir de los cuales se orienta sobre el peso de la página. */
export const HEAVY_BLOCKS = 40;
export const HEAVY_IMAGES = 30;
/** A partir de aquí se avisa de que la página está cerca del tope del resumen publicado. */
export const SUMMARY_HTML_WARN_BYTES = Math.floor(SUMMARY_HTML_MAX_BYTES * 0.9);
const HEX6 = /^#[0-9a-f]{6}$/i;

const AUDIO_OK = /^(https:\/\/|\/(?![/\\]))/i;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const list = (v: unknown) => (Array.isArray(v) ? (v as Array<Record<string, unknown>>) : []);

/** Lo que se sabe del catálogo de precios al revisar: estado de cada referencia (clave «plan|tarifa») y si hay una fuente conectada. */
export interface PriceReview { status: Record<string, ProjectionStatus>; connected: boolean }
export const priceRefKey = (r: Pick<PriceRef, "plan" | "tariff" | "source">) => (r.source === "own" ? `own:${r.plan}|${r.tariff}` : `${r.plan}|${r.tariff}`);
/** Referencias legibles y distintas de los planes enlazados de todos los bloques de precios (también dentro de secciones). */
export function collectPriceRefs(blocks: PageBlock[]): PriceRef[] {
  const seen = new Map<string, PriceRef>();
  walk(blocks, ({ block }) => {
    if (block.type !== "pricing") return;
    for (const p of list((block.data as unknown as Record<string, unknown>).plans)) {
      const r = readPriceRef(p);
      if (r.kind === "ref") seen.set(priceRefKey(r.ref), r.ref);
    }
  });
  return Array.from(seen.values());
}

/**
 * Imágenes de un bloque sin texto alternativo. Una imagen marcada como decorativa no cuenta (alt vacío a propósito). Pura y
 * compartida con el servidor; no mira los vídeos ni las imágenes que aún no se han elegido.
 */
export function imagesWithoutAlt(type: string, d: Record<string, unknown>): number {
  let n = 0;
  const check = (url: unknown, alt: unknown) => {
    if (str(url) && !str(alt)) n++;
  };
  if (type === "image") {
    if (str(d.decorative) !== "on") check(d.url, d.alt);
    return n;
  }
  if (type === "gallery" || type === "carousel") {
    list(d.images).forEach((i) => i.kind !== "video" && check(i.url, i.alt));
    return n;
  }
  if (type === "before_after") {
    check(d.beforeImageUrl, d.beforeAlt);
    check(d.afterImageUrl, d.afterAlt);
    return n;
  }
  // Portadas, columnas, diapositivas, tarjetas y ventajas: la foto (`imageUrl`) y su descripción (`imageAlt`), en el bloque y en sus elementos
  check(d.imageUrl, d.imageAlt);
  for (const v of Object.values(d)) if (Array.isArray(v)) (v as Array<Record<string, unknown>>).forEach((x) => x && typeof x === "object" && check(x.imageUrl, x.imageAlt));
  return n;
}

/** `captchaReady`: si la empresa tiene las claves del antirrobots (undefined = no se sabe todavía: no se avisa). */
/** `trialOpen`: si la empresa tiene abierto el alta automática de la prueba gratuita (undefined = no se sabe todavía: no se avisa). */
/** Textos de enlace que no se entienden fuera de su frase (WCAG 2.4.4). */
const GENERIC_LINK_TEXT = /^(aqu[ií]|pulsa aqu[ií]|haz clic aqu[ií]|clic aqu[ií]|click aqu[ií]|pincha aqu[ií]|click here|here|hier|hier klicken|klicke hier)[.!…]*$/i;

export function prePublishIssues(blocks: PageBlock[], price?: PriceReview, captchaReady?: boolean, trialOpen?: boolean, site?: readonly SiteLinkPage[], summaryBytes?: number): PublishIssue[] {
  const issues: PublishIssue[] = [];
  const modals = new Set(pageModals(blocks).map((m) => modalHref(m.slug)));
  // ST-20: dos bloques con la misma ancla duplican el id en la página y el enlace va al primero
  const anchorOwners = new Map<string, string[]>();
  walk(blocks, ({ block }) => {
    const a = block.style?.anchor;
    if (a) anchorOwners.set(a, [...(anchorOwners.get(a) ?? []), block.id]);
  });
  anchorOwners.forEach((ids, anchor) => {
    if (ids.length < 2) return;
    for (const id of ids.slice(1)) {
      const found = findBlock(blocks, id)?.block;
      if (found) issues.push({ blockId: id, block: blockLabel(found.type), message: "La ancla «{anchor}» ya la usa otro bloque de la página: los enlaces irían siempre al primero. Cámbiala.", params: { anchor }, blocking: true });
    }
  });
  // ES-032/034: estructura de títulos de la página (un solo H1, sin saltar niveles). Solo avisa.
  let prevLevel = 0;
  let firstH1: string | null = null;
  walk(blocks, ({ block }) => {
    if (block.type !== "heading" || hiddenEverywhere(block.style)) return;
    const level = Number(String((block.data as unknown as Record<string, unknown>).level ?? "h2").slice(1)) || 2;
    const push = (message: string, params?: PublishIssue["params"]) => issues.push({ blockId: block.id, block: blockLabel(block.type), message, ...(params ? { params } : {}) });
    if (level === 1) {
      if (firstH1) push("La página tiene más de un título principal (H1): los buscadores y los lectores de pantalla esperan uno solo. Cambia este a «Sección (H2)».");
      else firstH1 = block.id;
    }
    if (prevLevel && level > prevLevel + 1) push("El título salta de H{from} a H{to}: no te saltes niveles (los lectores de pantalla usan la jerarquía para orientarse).", { from: prevLevel, to: level });
    prevLevel = level;
  });
  const anchors = new Set(anchorOwners.keys());
  const crumbsOwner = crumbsOwnerId(blocks);
  walk(blocks, ({ block }) => {
    const add = (message: string, params?: PublishIssue["params"]) => {
      if (!issues.some((i) => i.blockId === block.id && i.message === message && JSON.stringify(i.params) === JSON.stringify(params))) issues.push({ blockId: block.id, block: blockLabel(block.type), message, ...(params ? { params } : {}) });
    };
    const d = block.data as unknown as Record<string, unknown>;
    // ES-008: el editor siempre pinta el formulario; la web publicada solo si la empresa tiene el alta abierta (no se activa nada desde aquí)
    if (block.type === "trial_signup" && str(d.mode) !== "verify" && trialOpen === false) add("El alta automática de la prueba gratuita no está disponible en esta empresa: en la web publicada se mostrará el aviso de registro cerrado (y el enlace de alta asistida, si lo has indicado), no el formulario.");
    // ES-034: texto y fondo elegidos por la persona con poco contraste (recomendado ≥ 4,5:1)
    const tc = block.style?.textColor, bc = block.style?.bgColor;
    if (tc && bc && HEX6.test(tc) && HEX6.test(bc)) {
      const ratio = contrastRatio(tc, bc);
      if (ratio !== null && ratio < MIN_TEXT_CONTRAST) add("El texto y el fondo de este bloque tienen poco contraste ({ratio}:1; lo recomendable es {min}:1 o más): cuesta leerlo.", { ratio: Math.round(ratio * 10) / 10, min: MIN_TEXT_CONTRAST });
    }
    // Migas en un bloque oculto en algún dispositivo: ahí no habrá migas (la franja superior no las repone)
    if (block.id === crumbsOwner && block.style?.hideOn?.length && !hiddenEverywhere(block.style)) add("Las migas de este bloque están ocultas en algún dispositivo: ahí la página no tendrá migas.");
    // ST-21: oculto en móvil, tableta y ordenador a la vez
    if (hiddenEverywhere(block.style)) add("Este bloque está oculto en todos los dispositivos: no se verá en ninguno.");
    if (scheduleOrderError(block.style)) {
      const msg = "La vigencia empieza ({from}) después de acabar ({until}): el bloque no se vería nunca. Corrige las fechas.";
      issues.push({ blockId: block.id, block: blockLabel(block.type), message: msg, params: { from: block.style!.showFrom!, until: block.style!.showUntil! }, blocking: true });
    }

    // ST-15 / ST-17: un formulario que no puede recoger lo que el CRM necesita, o que nadie podría enviar
    if (block.type === "form") {
      const fields = list(d.fields);
      const blocker = (message: string, params?: PublishIssue["params"]) => {
        if (!issues.some((i) => i.blockId === block.id && i.message === message && JSON.stringify(i.params) === JSON.stringify(params))) issues.push({ blockId: block.id, block: blockLabel(block.type), message, ...(params ? { params } : {}), blocking: true });
      };
      if (str(d.captcha) === "on" && captchaReady === false) add("La verificación antirrobots está activada pero la empresa no tiene sus claves en Integraciones: el servidor rechazaría todos los envíos de este formulario.");
      const real = fields.filter((f) => f.kind !== "hidden");
      if (!real.length) blocker("El formulario no tiene ningún campo que rellenar: nadie podría enviarlo.");
      const roles = (r: string) => fields.filter((f) => f.role === r).length;
      if (real.length && !roles("email")) add("El formulario no tiene ningún campo con el uso «Correo»: las solicitudes llegarían al CRM sin forma de responder.");
      if (real.length && !roles("name") && !(roles("first_name") || roles("last_name"))) add("El formulario no tiene ningún campo con el uso «Nombre»: las solicitudes llegarían al CRM como «Contacto web».");
      for (const r of ["email", "name", "phone"] as const) if (roles(r) > 1) add("Hay {n} campos con el uso «{role}»: el CRM solo usará el primero.", { n: roles(r), role: r === "email" ? "Correo" : r === "name" ? "Nombre" : "Teléfono" });
      fields.forEach((f, i) => {
        const label = str(f.label) || `#${i + 1}`;
        // ES-034: un campo sin etiqueta no se puede entender con un lector de pantalla
        if (f.kind !== "hidden" && !str(f.label)) add("El campo {n} del formulario no tiene etiqueta: las personas que usan lector de pantalla no sabrán qué se les pide.", { n: i + 1 });
        if (["select", "radio", "multi"].includes(String(f.kind)) && !str(f.options).split(/\r?\n/).some((o) => o.trim())) {
          if (f.required === "on") blocker("El campo obligatorio «{label}» no tiene opciones: nadie podría enviar el formulario.", { label });
          else add("El campo «{label}» no tiene opciones que elegir.", { label });
        }
        const ref = str(f.showIf);
        if (ref && !fields.some((g, gi) => gi < i && str(g.label) === ref && ["select", "radio", "multi", "checkbox"].includes(String(g.kind)))) add("El campo «{label}» solo se muestra si «{ref}», pero esa pregunta no existe antes de él: se mostrará siempre.", { label, ref });
      });
    }

    if (block.type === "image" && !str(d.url)) add("La imagen no está elegida: no se verá.");
    if (block.type === "image" && str(d.url) && str(d.frame) && str(d.frame) !== "none" && !str(d.alt)) add("La captura enmarcada no tiene descripción: la necesitan los lectores de pantalla y los buscadores.");
    if (block.type === "legal_doc") {
      if (hasExampleText(d)) issues.push({ blockId: block.id, block: blockLabel(block.type), message: "El documento legal aún contiene texto de ejemplo ([EJEMPLO…]): sustitúyelo por el texto revisado antes de publicar.", blocking: true });
      if (!str(d.versionCode)) add("El documento legal no indica su versión: los formularios no podrán guardar qué versión se aceptó.");
      if (!cleanUpdatedAt(d.updatedAt)) add("El documento legal no tiene una fecha de actualización válida (AAAA-MM-DD).");
    }
    // CAP-19: una foto sin descripción no la entienden ni los lectores de pantalla ni los buscadores (solo avisa: puede ser decorativa)
    const noAlt = imagesWithoutAlt(block.type, d);
    if (noAlt) add(noAlt === 1 ? "Una imagen no tiene descripción (texto alternativo): los lectores de pantalla y los buscadores no sabrán qué muestra. Descríbela o márcala como decorativa." : "{n} imágenes no tienen descripción (texto alternativo): los lectores de pantalla y los buscadores no sabrán qué muestran.", noAlt === 1 ? undefined : { n: noAlt });
    if (block.type === "slideshow") list(d.slides).forEach((s, i) => !str(s.imageUrl) && !slideshowSlideEmpty(s as never) && add("La diapositiva {n} no tiene foto.", { n: i + 1 }));
    // Diapositivas vacías: no se publican (salvo que se marquen para conservarlas)
    if (block.type === "slideshow") list(d.slides).forEach((s, i) => slideshowSlideEmpty(s as never) && add("La diapositiva {n} está vacía y no se publicará. Añádele contenido o márcala para conservarla.", { n: i + 1 }));
    if (block.type === "carousel") list(d.images).forEach((s, i) => s.kind === "free" && carouselItemEmpty(s as never) && add("La diapositiva libre {n} del carrusel está vacía y no se publicará. Añádele contenido o márcala para conservarla.", { n: i + 1 }));
    if (block.type === "gallery" && !list(d.images).some((i) => str(i.url))) add("La galería no tiene ninguna imagen: no se verá.");
    // Aviso suave: las fotos sin archivo se omiten en la web 
    if (block.type === "gallery" || block.type === "carousel") {
      const empty = list(d.images).filter((i) => i.kind !== "video" && i.kind !== "free" && !str(i.url)).length;
      if (empty) add("{n} imágenes sin archivo no se verán en la web.", { n: empty });
    }
    // ES-034: enlaces y botones que un lector de pantalla no puede distinguir (sin texto, o con «aquí» a secas)
    if (block.type === "button" && str(d.url) && !str(d.label)) add("El botón lleva a otra página pero no tiene texto: los lectores de pantalla lo anunciarán sin decir qué hace.");
    if (block.type === "icon" && str(d.linkUrl) && !str(d.label) && !str(d.alt)) add("El icono enlaza a otra página pero no tiene texto ni descripción: los lectores de pantalla no sabrán a dónde lleva.");
    for (const text of block.type === "button" ? [str(d.label)] : block.type === "features" ? list(d.items).map((i) => str(i.linkLabel)) : []) {
      if (GENERIC_LINK_TEXT.test(text.trim())) add("El enlace «{text}» no dice a dónde lleva: usa un texto que se entienda solo (por ejemplo, «Ver las tarifas»).", { text });
    }
    // ES-034: un vídeo o un mapa sin título accesible se anuncia como «marco» sin más
    if ((block.type === "video" || block.type === "map") && !str(d.title) && !str(d.caption)) add("Este {kind} no tiene título: los lectores de pantalla lo anunciarán sin decir qué es.", { kind: block.type === "video" ? "vídeo" : "mapa" });
    if (block.type === "before_after" && !(str(d.beforeImageUrl) && str(d.afterImageUrl))) add("Faltan las dos fotos de antes y después: no se verá.");
    if (block.type === "html" && list(d.removed).length) add("El bloque de código HTML retiró contenido no admitido: {items}.", { items: (d.removed as unknown as string[]).join(", ") });
    // Un plan enlazado al catálogo con la referencia ilegible se verá «No disponible» y no se podrá contratar (nunca el precio escrito a mano).
    // Si el plan está retirado lo sabe solo la fuente publicada (Web): eso se ve en el chip del inspector, no aquí.
    if (block.type === "pricing") list(d.plans).forEach((p, i) => {
      const name = str(p.name) || `${i + 1}`;
      const read = readPriceRef(p);
      if (read.kind === "broken") return add("El plan «{name}» tiene una referencia de precio que no se puede leer: se verá «No disponible» y no se podrá contratar. Elige otro plan del catálogo o pasa a «Escrito a mano».", { name });
      if (read.kind !== "ref" || !price) return;
      // Solo se avisa con un estado CONOCIDO; mientras carga no se dice nada. Nada se cambia ni se bloquea: el precio escrito a mano se conserva
      const st = price.status[priceRefKey(read.ref)];
      if (!st || st === "loading") return;
      if (st === "error") {
        // La consulta falló: es la única evidencia fiable de que la fuente no responde (no de que el plan esté retirado)
        return add(price.connected ? "No se pudo consultar el catálogo de precios ahora: el plan «{name}» se verá «No disponible» y no se podrá contratar hasta que vuelva. Puedes guardar y publicar igualmente." : "El catálogo de precios aún no está conectado: el plan «{name}» se verá «No disponible» y no se podrá contratar.", { name });
      }
      if (st.state === "retired") return add("El plan «{name}» está enlazado a un plan retirado del catálogo: se verá «No disponible» y no se podrá contratar. El precio escrito a mano se conserva: elige otro plan o pasa a «Escrito a mano».", { name });
      if (st.state === "unavailable") add(price.connected ? "El catálogo marca como no disponible el plan «{name}»: se verá «No disponible» y no se podrá contratar." : "El catálogo de precios aún no está conectado: el plan «{name}» se verá «No disponible» y no se podrá contratar.", { name });
    });
    if (block.type === "video" && !str(d.url)) add("El vídeo no tiene dirección: no se verá.");
    if (block.type === "carousel") list(d.images).forEach((s, i) => s.kind === "video" && !videoEmbedUrl(str(s.videoUrl)) && add("El vídeo {n} del carrusel no tiene un enlace de YouTube o Vimeo: no se verá.", { n: i + 1 }));
    if (block.type === "map" && d.source === "custom" && !safeMapEmbed(d.embedUrl) && !str(d.address)) add("El mapa no tiene un enlace admitido ni una dirección: no se verá.");
    if (block.type === "podcast") {
      const episodes = list(d.episodes);
      if (!episodes.some((e) => AUDIO_OK.test(str(e.audioUrl)))) add("Ningún episodio tiene un audio que se pueda oír: el módulo no se verá. Pega la dirección https del archivo.");
      else episodes.forEach((e, i) => !AUDIO_OK.test(str(e.audioUrl)) && add("El episodio {n} no tiene una dirección de audio válida (tiene que empezar por https://).", { n: i + 1 }));
    }

    // Botones y enlaces del bloque y de sus elementos (la columna de una sección se revisa bloque a bloque)
    const visit = (o: Record<string, unknown>) => {
      for (const [labelKey, urlKey] of LINKS) {
        if (!(urlKey in o)) continue;
        const label = str(o[labelKey]);
        const url = str(o[urlKey]);
        if (urlKey === "url" && !(labelKey in o)) continue;
        // Un botón sin destino pero con una acción al pulsarlo (pestañas convertidas) sí hace algo
        const acts = o === d && block.type === "button" && !!block.interact?.on?.some((r) => r.on === "click");
        if (label && !acts && (!url || url === "#" || url === "https://")) add("El botón «{label}» no tiene destino.", { label });
        else if (url.startsWith(BLOCK_HASH) && !findBlock(blocks, url.slice(BLOCK_HASH.length))) add("El botón «{label}» lleva a una sección que ya no está en la página.", { label: label || "…" });
        else if (label && VAGUE_LINK.test(label)) add("El enlace «{label}» no dice a dónde lleva: usa un texto que se entienda solo (por ejemplo «Ver los precios»).", { label });
        if (/^#[a-z0-9_-]{1,64}$/i.test(url) && !url.startsWith("#modal-") && !url.startsWith(BLOCK_HASH) && !anchors.has(url.slice(1))) add("El botón «{label}» lleva a «{url}», pero ninguna sección de esta página tiene esa ancla (si la ancla está en un bloque global, ignora este aviso).", { label: label || "…", url });
        else if (url.startsWith("#modal-") && !modals.has(url)) add("El botón «{label}» abre una ventana que ya no está en la página.", { label: label || "…" });
        // ES-024: destinos que llevan a una página sin publicar, inexistente, sin cifrar o de pruebas
        const lp = site && url ? linkProblem(url, site) : null;
        if (lp === "draft") add("El botón «{label}» lleva a «{url}», una página que aún no está publicada: quien lo pulse verá un error.", { label: label || "…", url });
        else if (lp === "unknown") add("El botón «{label}» lleva a «{url}», que no coincide con ninguna página de tu web: revisa la dirección.", { label: label || "…", url });
        else if (lp === "insecure") add("El botón «{label}» usa una dirección sin cifrar (http): los navegadores avisarán a quien lo pulse.", { label: label || "…" });
        else if (lp === "testing") add("El botón «{label}» lleva a una dirección de pruebas («{url}»): cámbiala por la definitiva.", { label: label || "…", url });
      }
      for (const [k, v] of Object.entries(o)) {
        if (k === "columns") continue;
        if (Array.isArray(v)) v.forEach((x) => x && typeof x === "object" && visit(x as Record<string, unknown>));
        else if (typeof v === "string") {
          const text = v.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
          if (SAMPLE.test(text)) add("Queda el texto de ejemplo «{text}».", { text: text.length > 40 ? `${text.slice(0, 39)}…` : text });
        }
      }
    };
    visit(d);
  });
  // Tope del resumen publicado: la medida (`summaryBytes`) la da el servidor con el mismo código que publica; sin ella no se dice nada
  if (summaryBytes !== undefined && summaryBytes > SUMMARY_HTML_WARN_BYTES && blocks[0]) {
    const over = summaryBytes > SUMMARY_HTML_MAX_BYTES;
    issues.unshift({
      blockId: blocks[0].id, block: "Página",
      message: over ? "Los textos y enlaces de la página ocupan {kb} KB y el máximo para publicarla es {max} KB. Divídela en dos páginas o quita contenido." : "La página está cerca del tamaño máximo para publicarse: sus textos y enlaces ocupan {kb} KB de {max} KB.",
      params: { kb: Math.ceil(summaryBytes / 1024), max: Math.floor(SUMMARY_HTML_MAX_BYTES / 1024) },
      ...(over ? { blocking: true } : {}),
    });
  }
  // ES-033: páginas pesadas (se avisa una sola vez, en el primer bloque; solo orienta)
  const total = countBlocks(blocks);
  if (total > HEAVY_BLOCKS && blocks[0]) issues.push({ blockId: blocks[0].id, block: "Página", message: "La página tiene {n} bloques: en móviles lentos puede tardar en cargar. Considera dividirla en dos páginas.", params: { n: total } });
  let imgs = 0;
  walk(blocks, ({ block }) => {
    const d = block.data as unknown as Record<string, unknown>;
    for (const k of ["images", "slides", "items"]) imgs += list(d[k]).filter((i) => str(i.url) || str(i.imageUrl)).length;
    if (str(d.imageUrl)) imgs += 1;
  });
  if (imgs > HEAVY_IMAGES && blocks[0]) issues.push({ blockId: blocks[0].id, block: "Página", message: "La página carga unas {n} imágenes: comprime las fotos o reparte el contenido para que se abra más rápido.", params: { n: imgs } });
  // ES-038: interacciones con destinos que ya no existen o que se disparan a sí mismas
  for (const p of interactionProblems(blocks)) {
    const found = findBlock(blocks, p.blockId)?.block;
    issues.push({ blockId: p.blockId, block: found ? blockLabel(found.type) : "Bloque", message: p.message, ...(p.severity === "error" ? { blocking: true } : {}) });
  }
  return issues;
}
