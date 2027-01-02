/**
 * Constructor de la web de cada empresa: modelo de bloques de sus páginas (portada, servicios, contacto…).
 *
 * Una página es una lista ordenada de bloques. Cada bloque tiene un tipo y sus datos; el texto con formato (negrita,
 * listas, enlaces) se guarda como HTML de lista blanca, saneado en el servidor (server/_core/pageBlocks.ts). La misma
 * lista se pinta en la web pública y en la vista previa (client/src/components/site/PageBlocksView.tsx).
 *
 * Aquí solo hay tipos, valores iniciales, plantillas y reglas de la dirección de la página: nada de servidor.
 */

import { remapVecIds } from "./studio/vector";
import type { Framing, Responsive } from "./studio/responsive";
import type { BlockSpace } from "./studio/spacing";
import type { BgLayer } from "./studio/layers";
import type { BlockDivider } from "./studio/divider";
import type { BlockExt } from "./studio/blockExt";
import type { PartStyles } from "./studio/parts";
import { remapEffects, type BlockEffect } from "./studio/effects";

export const BLOCK_TYPES = [
  "hero", "text", "image", "gallery", "button", "columns", "contact_form", "separator",
  // Elephant Studio (shared/studio/modules.ts): módulos registrados con su esquema de campos
  "heading", "features", "testimonials", "faq", "cta", "video", "products", "html",
  // Contenido del CMS
  "blog_posts",
  // Carruseles y presentación
  "slideshow", "carousel", "cards",
  // Formularios
  "form",
  // Marketing
  "pricing", "stats", "logos",
  // Color de acento de toda la página (CAP-01): una sola vez, en cualquier sitio; no se ve en la web
  "page_accent",
  // Caja de precio suelta con estado semántico, precio manual o enlazado al catálogo y botón con parámetros (CAP-22)
  "pricebox",
  // Estructura: contenedor con columnas y módulos dentro
  "section",
  // Ventana emergente (modal) con módulos dentro (shared/studio/modal.ts)
  "modal",
  // Convocatorias (E-4): próximas fechas de los productos de la tienda
  "upcoming_dates",
  // Newsletter: inscripción pública con doble confirmación (server/newsletter)
  "newsletter",
  // Prueba gratuita: alta con verificación del correo en el plano de control (shared/trialSignup.ts)
  "trial_signup",
  // Documento legal administrable: índice lateral, versión y fecha (shared/studio/legalDoc.ts)
  "legal_doc",
  // Aportación voluntaria: importe libre, pago único por Stripe (no es una reserva)
  "contribution",
  // Opiniones de clientes del sitio (con formulario opcional): tabla reviews, entityType 'site'
  "site_reviews",
  // Comparador, avisos, audio y contenido con interacción (client/src/components/site/ExtraBlocks.tsx)
  "before_after", "announcement", "countdown", "podcast", "tabs", "timeline", "comparison",
  // Elementos básicos de diseño
  "icon", "spacer", "button_group", "accordion",
  // ES-019: elemento flotante (botón fijo en una esquina de la pantalla) con enlace, visibilidad por desplazamiento y por dispositivo
  "floating",
  // Mapa de una sede o de las oficinas de la empresa (shared/mapEmbed.ts)
  "map",
  // Cotizador (CAP-09): calcula con el catálogo publicado, sin contratar nada (shared/studio/quoteEngine.ts)
  "quote",
  // Configurador comercial: el cotizador con el contrato de la web original (parámetros plan/items…, prueba gratuita y contratación)
  "configurator",
  // Lista filtrable y buscable por tipo, modalidad y texto, con grupos y contadores (shared/studio/filterList.ts)
  "filter_list",
  // Listado de una colección de Studio (CAP-03): sus fichas publicadas con el mismo buscador y filtros de la lista filtrable
  "collection_list",
  // Bloque global vinculado (CAP-20): referencia a un bloque definido una vez (shared/studio/globalBlocks.ts); el servidor y el lienzo lo expanden
  "global_ref",
  // Migas de pan automáticas (shared/studio/crumbsBlock.ts): dónde está la página dentro del sitio
  "breadcrumbs",
] as const;
export interface ComparisonColData { name: string; summary?: string; highlighted?: "on" | "off"; priceRefPlan?: string; priceRefTariff?: string; priceRefV?: string; priceRefSource?: string; ctaLabel?: string; ctaUrl?: string; ctaStyle?: "outline" | "primary" | "link" }
export interface ComparisonRowData { /** CAP-05: ancla propia de la fila */ anchor?: string; feature: string; a: string; b: string; c: string; kind?: "text" | "price" | "group"; key?: "on" | "off"; d?: string; e?: string; f?: string; g?: string; h?: string; /** Solo filas de grupo */ fold?: "on" | "off"; note?: string; /** Fila que sigue a la vista con su grupo plegado */ pin?: "on" | "off" }
export type BlockType = (typeof BLOCK_TYPES)[number];
/** Elemento de una lista filtrable: texto libre que escribe o importa quien edita; los filtros se deducen de estos valores */
export interface FilterListItem { group: string; title: string; text: string; linkUrl: string; linkLabel: string; type: string; mode: string; tags: string }

export interface GalleryImage {
  url: string;
  alt: string;
}

/** Elemento del carrusel: una foto o, con `kind: "video"`, un vídeo (`url` es entonces su imagen de portada). */
export interface CarouselMedia extends GalleryImage {
  /** CAP-10: segundos que este elemento permanece en pantalla con el avance automático (2-60); vacío = el del bloque */
  seconds?: number;
  kind?: "video" | "free";
  /** ES-046: diapositiva libre: texto con formato (títulos, listas, imágenes, enlaces), fondo de color y/o imagen (`url`) */
  html?: string;
  bg?: string;
  videoUrl?: string;
  title?: string;
  /** ES-046: texto breve bajo la diapositiva (opcional) */
  caption?: string;
  /** Diapositiva libre en blanco: «on» = se publica aunque no tenga nada */
  keep?: "on";
}

/** Estilos de botón de los módulos con varios botones (cabecera, planes de precios…) */
export const BUTTON_STYLES = ["primary", "outline", "light", "link"] as const;
export type ButtonStyle = (typeof BUTTON_STYLES)[number];
/** Enlace complementario de la cabecera (junto al botón o bajo él), con icono opcional */
export interface HeroLink { label: string; url: string; icon?: string }

export type ColumnsRatio = "4-3" | "16-10" | "16-9" | "3-2" | "1-1" | "4-5" | "natural";
export const IMAGE_RATIOS = ["auto", "1-1", "5-4", "4-3", "3-2", "2-1"] as const;
export type ImageRatio = (typeof IMAGE_RATIOS)[number];
/** CAP-12: marco de captura, sombra e inclinación (la primera opción de cada lista es «sin valor») */
export const IMAGE_FRAMES = ["none", "browser", "phone", "tablet"] as const;
export type ImageFrame = (typeof IMAGE_FRAMES)[number];
export type FrameDots = "color" | "first" | "muted" | "none";
export const IMAGE_SHADOWS = ["m", "none", "s", "l"] as const;
export type ImageShadow = (typeof IMAGE_SHADOWS)[number];
export const IMAGE_TILTS = ["none", "left", "right"] as const;
export type ImageTilt = (typeof IMAGE_TILTS)[number];
export const IMAGE_FOCUS = ["0", "20", "35", "50", "65", "80", "100"] as const;
export type ImageFocus = (typeof IMAGE_FOCUS)[number];

export interface BlockDataMap {
  /** Cabecera con imagen de fondo, título, subtítulo y botón */
  hero: {
    title: string; subtitle: string; imageUrl: string; imageAlt: string; buttonLabel: string; buttonUrl: string; mobileImageUrl?: string; framing?: Framing;
    /** Segunda parte del titular (mismo H1), con su color y salto de línea */
    titleHighlight?: string; titleBreak?: "line" | "inline"; titleColor?: string; highlightColor?: string;
    /** BE-05: titular con formato por fragmentos (HTML en línea saneado); `title` guarda el texto plano equivalente */
    titleRich?: string;
    /** Vídeo de fondo (YouTube, Vimeo o archivo); la imagen queda de respaldo */
    videoUrl?: string;
    /** Texto dentro de la foto: nunca estrecha el fondo */
    textWidth?: "auto" | "narrow" | "medium" | "wide" | "full"; textY?: "center" | "top" | "bottom"; textPad?: "auto" | "none" | "s" | "l";
    gapSubtitle?: HeroGap; gapSubtitleTablet?: HeroGap; gapSubtitleMobile?: HeroGap;
    gapButton?: HeroGap; gapButtonTablet?: HeroGap; gapButtonMobile?: HeroGap;
    /** Antetítulo sobre el titular, estilo del botón principal, botón secundario y enlaces complementarios */
    eyebrow?: string; buttonStyle?: ButtonStyle;
    secondaryLabel?: string; secondaryUrl?: string; secondaryStyle?: ButtonStyle;
    links?: HeroLink[];
    /** «split»: la imagen va enmarcada a un lado y el fondo es el del bloque (Diseño › Fondo). «fade»: foto al 60 % a la derecha fundida con ese fondo; en pantallas estrechas, tarjeta 16:10 bajo el texto */
    layout?: "background" | "split" | "fade";
    /** Foto lateral («split»/«fade»): «high» pide descargarla antes */
    imagePriority?: "auto" | "high";
    /** Migas de pan automáticas antes del antetítulo (ausente = no) */
    crumbs?: "off" | "on"; crumbsSeparator?: "chevron" | "slash";
  };
  /** Título y texto con formato */
  text: { /** Antetítulo sobre el título (opcional) */ eyebrow?: string; title: string; html: string; align: "left" | "center" };
  image: {
    url: string; alt: string; caption: string; size: "medium" | "wide";
    /** Proporción de la foto en ordenador y en móvil («auto»: la de la imagen) y punto que se mantiene visible al recortar */
    ratio: ImageRatio; ratioMobile: ImageRatio; focusX: ImageFocus; focusY: ImageFocus;
    mobileImageUrl?: string; framing?: Framing;
    shape?: "default" | "circle";
    /** «on»: sin archivo, la web pinta un recuadro con la proporción elegida */
    emptySlot?: OnOff;
    /** CAP-12: marco de captura (navegador, móvil o tableta), con dirección ficticia editable, sombra e inclinación; sin valor = sin marco */
    frame?: ImageFrame; frameUrl?: string; frameShadow?: ImageShadow; frameTilt?: ImageTilt;
    /** Barra de la ventana de navegador: título, puntos y color propios */
    frameTitle?: string; frameDots?: FrameDots; frameBarColor?: string;
    /** «on»: imagen decorativa, sin descripción a propósito (alt vacío; los lectores de pantalla la omiten). Ausente = hay que describirla. */
    decorative?: "on" | "off";
  };
  /** Galería: en rejilla, mosaico (alturas libres) o carrusel; con visor a pantalla completa opcional */
  gallery: { title: string; images: GalleryImage[]; layout: "grid" | "masonry" | "carousel"; lightbox: OnOff };
  button: { label: string; url: string; variant: "primary" | "outline" | "link"; align: "left" | "center"; /** Parámetros dinámicos del enlace, una línea `clave=valor` (shared/studio/linkParams.ts) */ params?: string; /** ES-045: botón de precisión */ bx?: import("./studio/buttonPrecision").ButtonPrecision };
  /** Sección a dos columnas: texto (con botón opcional) e imagen */
  columns: { /** Antetítulo independiente sobre el titular (opcional) */ eyebrow?: string; title: string; html: string; imageUrl: string; imageAlt: string; imagePosition: "left" | "right"; buttonLabel: string; buttonUrl: string; /** Proporción de la foto (ausente = 4:3) y la propia del móvil (ausente = la de ordenador) */ ratio?: ColumnsRatio; ratioMobile?: ColumnsRatio | "same" };
  /** Formulario de contacto: cada envío entra en el CRM como oportunidad y cliente */
  contact_form: { title: string; intro: string; buttonLabel: string };
  separator: { kind: "line" | "space" };
  /** Título suelto con antetítulo y subtítulo */
  heading: { eyebrow: string; title: string; subtitle: string; level: "h1" | "h2" | "h3"; align: "left" | "center";
    /** CAP-01: palabra o frase resaltada del titular, con su color (el del acento si no se elige) */
    titleHighlight?: string; titleBreak?: "line" | "inline"; highlightColor?: string;
    /** BE-05: titular con formato por fragmentos (HTML en línea saneado); `title` guarda el texto plano equivalente */
    titleRich?: string };
  /** CAP-01: color de acento de TODA la página (botones, enlaces y detalles de todas las secciones; una sección puede tener el suyo) */
  page_accent: { color: string };
  /** ES-019: botón o etiqueta fija en una esquina; no ocupa sitio en la página */
  floating: { label: string; url: string; icon: string; side: "right" | "left"; offset: "low" | "high"; showAfter: "0" | "300" | "800"; hideOnMobile: "no" | "yes"; shape: "circle" | "pill"; color?: string; dismissible: "off" | "on" };
  /** Ventajas o servicios en rejilla, cada uno con su icono */
  features: { title: string; intro: string; columns: "1" | "2" | "3" | "4" | "5" | "6"; items: FeatureItem[]; variant?: "cards" | "rows" | "pills"; pillAlign?: "start" | "center" | "end"; lastRow?: "start" | "center" | "stretch"; linkBottom?: OnOff; iconShape?: "auto" | "circle" | "square" | "none"; iconSize?: "auto" | "s" | "m" | "l"; iconColor?: string; iconBg?: string; iconGap?: "auto" | "s" | "l"; /** H75-05: medidas exactas del icono en px (recuadro, dibujo, esquinas); vacío = las de serie */ iconBoxPx?: string; iconGlyphPx?: string; iconRadiusPx?: string; /** Icono superpuesto sobre el elemento (shared/studio/overlaySpot.ts) */ iconPos?: string; iconX?: string; iconY?: string; /** Lado del icono respecto al texto; sin valor, el del diseño elegido */ iconPlace?: "auto" | "top" | "bottom" | "left" | "right"; /** H75-05: columnas propias en tableta y móvil; «auto» = las de serie */ columnsTablet?: string; columnsMobile?: string };
  /** Opiniones: rejilla o carrusel de siempre, o «editorial» (fondo cálido, comillas grandes, autoría discreta); antetítulo y subtítulo opcionales */
  testimonials: { eyebrow: string; title: string; subtitle: string; layout: "grid" | "carousel" | "editorial"; highlight: OnOff; items: TestimonialItem[] };
  faq: { eyebrow?: string; /** Aspecto propio de la pregunta abierta */ openBg?: string; openBorder?: string; openTitleColor?: string; title: string; items: FaqItem[]; /** H75-06: indicador y marco propios, como en el acordeón */ marker?: "chevron" | "plus" | "none"; markerColor?: string; frame?: "card" | "lines" | "boxes"; lineColor?: string };
  /** Llamada a la acción: título, texto y uno o dos botones */
  cta: { eyebrow?: string; title: string; text: string; buttonLabel: string; buttonUrl: string; secondaryLabel: string; secondaryUrl: string };
  /** Vídeo de YouTube o Vimeo */
  video: { title: string; url: string; caption: string };
  /** Código HTML estático (saneado en servidor): `removed` recoge lo que se retiró al pegarlo */
  html: { html: string; removed: string[] };
  before_after: { title: string; beforeImageUrl: string; beforeAlt: string; beforeLabel: string; afterImageUrl: string; afterAlt: string; afterLabel: string; start: "25" | "50" | "75"; caption: string };
  announcement: { text: string; linkLabel: string; linkUrl: string; tone: "brand" | "dark" | "soft"; dismissible: "on" | "off" };
  /** Cotizador (CAP-09): `defaultPlan` = clave de plan del catálogo; `visibleKeys` = claves visibles (una por línea; vacío = todos) */
  quote: { title: string; intro: string; defaultPlan: string; visibleKeys: string; notice: string; requestLabel: string; contractLabel: string } & QuoteBlockExtra;
  /** Configurador comercial: como el Cotizador, más el texto del botón de prueba gratuita y las rutas de contratación, solicitud y prueba (del propio sitio o https) */
  configurator: { title: string; intro: string; defaultPlan: string; visibleKeys: string; notice: string; requestLabel: string; contractLabel: string; trialLabel: string; contractPath: string; requestPath: string; trialPath: string; /** Apariencia del enlace de prueba gratuita */ trialStyle?: "button" | "link" } & QuoteBlockExtra;
  countdown: { title: string; endsAt: string; timeZone: string; afterEnd: "message" | "hide"; endMessage: string; buttonLabel: string; buttonUrl: string };
  podcast: { title: string; intro: string; coverUrl: string; coverAlt: string; episodes: Array<{ title: string; text: string; audioUrl: string }> };
  tabs: { eyebrow?: string; title: string; items: TabItem[]; /** «arrow»: flecha al final de la pestaña activa */ activeMark?: "none" | "arrow"; imageFrame?: "none" | "browser"; frameDots?: FrameDots; frameBarColor?: string; imageInset?: string; imageRatio?: "auto" | "16-10" | "16-9" | "3-2" | "4-3" | "1-1"; intro?: string; layout?: "top" | "side" | "bottom" | "right"; numbered?: OnOff; numberSize?: string; numberRadius?: string;
    /** ES-039: «hide» oculta el selector propio (otro elemento de la página elige la pestaña); alineación del selector; orden del interior; transición entre contenidos */
    selector?: "show" | "hide"; selectorStyle?: "underline" | "pills" | "segmented"; selectorBarColor?: string; /** 048: en móvil, selector en varias líneas (de serie) o en tira deslizable */ mobileSelector?: "wrap" | "scroll"; /** 052: color de la marca de los puntos */ bulletColor?: string; selectorAlign?: "start" | "center" | "end"; panelOrder?: string; /** BE-03: selector oculto por dispositivo (d, t, m), selector de respaldo y orden propio de tableta y móvil (shared/studio/tabResponsive.ts) */ selectorHidden?: string; selectorFallback?: "auto" | "always" | "never"; panelOrderTablet?: string; panelOrderMobile?: string; transition?: "none" | "fade" | "slide" | "zoom"; transitionMs?: "300" | "150" | "600" | "900"; /** ES-039: colores por estado (shared/studio/tabStates.ts) */ stateColors?: string; /** CAP-11: ancla derivada del nombre para todas las pestañas */ deepLink?: OnOff };
  timeline: { title: string; intro: string; items: Array<{ date: string; title: string; text: string }> };
  /** Comparador (CAP-05): `cols` y `rows` (con grupos, d..h y precio enlazado) son el modelo vigente; `plan1..3` y `a..c` se conservan por compatibilidad (shared/studio/comparison.ts) */
  comparison: { title: string; intro: string; plan1: string; plan2: string; plan3: string; rows: ComparisonRowData[]; cols?: ComparisonColData[]; startOpen?: "open" | "closed"; headerStyle?: "soft" | "accent" | "plain"; groupStyle?: "soft" | "accent" | "line" | "caps"; /** CAP-04: las columnas con precio enlazado siguen el periodo del conmutador de la página (de serie sí) */ followPeriod?: "on" | "off"; /** Por debajo de 900 px: desplazar (de serie) o apilar, con o sin cabecera fija */ narrow?: "scroll" | "stack" | "stackHeader" };
  /** Icono suelto, con texto y enlace opcionales */
  icon: { icon: string; /** ES-013: icono propio (SVG saneado); sustituye al de serie */ svg?: string; label: string; alt: string; linkUrl: string; size: "s" | "m" | "l"; align: "left" | "center"; shape: "none" | "circle"; color: "brand" | "text"; /** 039/046: disposición del texto y colores propios; ausentes = como siempre */ layout?: "stack" | "row"; layoutTablet?: "auto" | "stack" | "row"; layoutMobile?: "auto" | "stack" | "row"; glyphColor?: string; boxColor?: string; boxColor2?: string; /** H75-05: medidas exactas en px (recuadro, dibujo, esquinas); vacío = las de serie */ boxPx?: string; glyphPx?: string; radiusPx?: string; /** Otro icono al pasar el cursor o enfocar; ausente = el mismo */ hoverIcon?: string; /** Dibujo propio (SVG saneado) para ese estado; manda sobre `hoverIcon` */ hoverSvg?: string };
  /** Migas de pan: sin texto propio, salen de los ajustes de la página */
  breadcrumbs: { separator: "chevron" | "slash" };
  /** Hueco vertical con altura a elegir */
  spacer: { size: "s" | "m" | "l" | "xl"; mobileSize: "same" | "half" };
  /** Varios botones en la misma fila (en el móvil, uno debajo de otro) */
  button_group: { align: "left" | "center"; items: Array<{ label: string; url: string; variant: "primary" | "outline" | "link"; /** ES-045: precisión propia de este botón */ bx?: import("./studio/buttonPrecision").ButtonPrecision }>; /** ES-045 */ bx?: import("./studio/buttonPrecision").ButtonPrecision };
  /** Apartados que se despliegan, para cualquier contenido (las preguntas frecuentes tienen el suyo) */
  accordion: { eyebrow?: string; /** Aspecto propio del apartado abierto */ openBg?: string; openBorder?: string; openTitleColor?: string; title: string; items: Array<{ title: string; text: string; /** CAP-21: ancla propia del apartado */ anchor?: string }>; firstOpen: OnOff; exclusive: OnOff; deepLink?: OnOff; toggleAll?: OnOff; showCount?: OnOff; /** H75-06: indicador y marco propios (todo opcional) */ marker?: "chevron" | "plus" | "none"; markerColor?: string; frame?: "card" | "lines" | "boxes"; lineColor?: string };
  /** Productos de la tienda de la empresa (datos reales del catálogo: no se copian en la página) */
  products: {
    title: string; intro: string; categorySlug: string; limit: "4" | "8" | "12" | "all"; buttonLabel: string;
    /** «offer»: las mismas tarjetas que el catálogo de la tienda (con un solo producto, ficha destacada) */
    layout: "grid" | "carousel" | "offer";
    /** Solo con «offer»: texto del botón de las tarjetas que se venden y de las que se piden (vacío: el de la tienda) */
    cardLabel: string; requestLabel: string;
    /** Direcciones de producto (separadas por comas) que se muestran al principio aunque sean de otra categoría */
    firstSlugs: string;
    /** Mensaje opcional para el visitante cuando no hay productos publicados (vacío: el bloque no se muestra, como siempre) */
    emptyText?: string;
  };
  /** Últimas entradas publicadas del blog de la empresa (las del CMS; la web se actualiza sola al publicar) */
  blog_posts: { title: string; intro: string; limit: "3" | "6" | "9"; showExcerpt: OnOff; buttonLabel: string; layout: "grid" | "carousel" };
  /** Presentación a pantalla ancha con varias diapositivas (portada) */
  slideshow: {
    slides: SlideItem[];
    height: "s" | "m" | "l" | "full";
    transition: "slide" | "fade";
    autoplay: OnOff;
    interval: "4" | "6" | "8" | "10";
    arrows: OnOff;
    dots: OnOff;
    overlay: "none" | "light" | "medium" | "strong";
    /** Acercamiento lento de la imagen (opcional; ausente = no) */
    zoom?: OnOff;
    /** Intensidad del acercamiento en % y duración en segundos (ausentes = 7 % y 16 s) */
    zoomAmount?: "5" | "7" | "9" | "12";
    zoomSeconds?: "12" | "16" | "20" | "28";
  };
  /** Carrusel de imágenes: varias a la vista, con visor a pantalla completa opcional */
  filter_list: { title: string; intro: string; typeLabel: string; modeLabel: string; layout: "grid" | "list"; showIndex: OnOff; startOpen: "open" | "closed"; anchorPrefix: string; items: FilterListItem[]; /** Elementos por página («Mostrar más»); sin él, todos a la vez */ pageSize?: number };
  collection_list: { title: string; intro: string; collection: string; typeField: string; modeField: string; groupByCategory: OnOff; sort: string; maxItems: string; pageSize: string; layout: "grid" | "list"; buttonLabel: string; showIndex: OnOff };
  map: { title: string; source: "sede" | "custom"; locationSlug: string; embedUrl: string; address: string; linkUrl: string; linkLabel: string; height: "s" | "m" | "l" | "xl" };
  carousel: { title: string; images: CarouselMedia[]; perView: "2" | "3" | "4"; autoplay: OnOff; lightbox: OnOff; /** CAP-10: segundos por elemento de serie (3-15) */ interval?: string; /** «natural»: cada imagen con su proporción */ fit?: string };
  /** Tarjetas con imagen, título, texto y botón, en rejilla o en carrusel */
  cards: { title: string; intro: string; layout: "grid" | "carousel"; columns: "2" | "3" | "4"; /** «overlay»: foto de fondo con icono, texto y botón encima; «flip»: anverso y reverso */ variant?: "standard" | "overlay" | "flip"; /** «on»: el icono de cada tarjeta también se pinta en «Foto arriba» */ standardIcon?: "auto" | "on"; lastRow?: "start" | "center" | "stretch"; /** Posición superpuesta del icono, la etiqueta y la insignia (shared/studio/overlaySpot.ts) */ iconPos?: string; iconX?: string; iconY?: string; badgePos?: string; badgeX?: string; badgeY?: string; statePos?: string; stateX?: string; stateY?: string; /** ES-012 (solo diseño «Foto arriba»; todo opcional, «auto» = el aspecto de siempre) */ cardRadius?: "auto" | "none" | "s" | "l"; cardShadow?: "auto" | "none" | "s" | "l"; cardBorder?: "auto" | "none" | "strong"; cardRatio?: "auto" | "wide" | "square" | "tall"; cardOrientation?: "auto" | "horizontal"; cardAlign?: "auto" | "center"; cardLinkAll?: "auto" | "on"; /** H75-05: columnas propias en tableta y móvil; «auto» = las de serie */ columnsTablet?: string; columnsMobile?: string; items: CardItem[] };
  /** Formulario a medida: cada envío entra en el CRM de la empresa como oportunidad, con todas las respuestas */
  form: { title: string; intro: string; fields: FormFieldItem[]; submitLabel: string; successMessage: string; redirectUrl: string; consent: OnOff;
    /** E-7: textos propios (cadenas separadas, traducibles); vacío = el texto de siempre */
    errorMessage: string; consentText: string;
    /** CAP-07: consentimiento COMERCIAL opcional, casilla propia y separada de la de privacidad (apagado por defecto); nunca bloquea el envío */
    marketingConsent?: OnOff; marketingConsentText?: string;
    /** CAP-17: documento legal (bloque «Documento legal») al que se refiere la casilla de privacidad; el servidor guarda su versión vigente junto al consentimiento */
    consentDocUrl?: string;
    /** E-7: aviso por correo al propietario con cada envío (apagado por defecto) */
    notifyOwner: OnOff;
    /** E-7: verificación Turnstile de la empresa (apagada por defecto; exige configurarla en Integraciones) */
    captcha: OnOff;
    /** CAP-07 (todo opcional, ver shared/studio/formResult.ts): pantalla de resultado, mensajes por tipo de fallo, enlaces posteriores y antirrobots */
    /** Textos de error de los campos; vacío = el de serie */
    requiredError?: string; checkboxError?: string; emailError?: string; phoneError?: string; consentError?: string; fileRequiredError?: string; fileTypeError?: string; fileSizeError?: string;
    resultTitle?: string; showReference?: OnOff; duplicateMessage?: string; rateLimitMessage?: string; unavailableMessage?: string;
    afterLinks?: Array<{ label: string; url: string }>; captchaTheme?: "auto" | "light" | "dark"; captchaErrorMessage?: string; sourceLabel?: string };
  /**
   * Caja de precio (CAP-22): estado semántico (disponible, bajo solicitud, próximamente…), precio escrito a mano o enlazado al catálogo
   * (`priceRefPlan/Tariff/V`, mismo modelo que los planes de la tabla de precios; la fuente concreta es asunto del catálogo), periodicidad
   * y botón con parámetros dinámicos. Un precio enlazado nunca pinta el manual: su estado lo da el catálogo.
   */
  pricebox: { eyebrow?: string; title: string; description?: string; state: string; stateLabel?: string; price: string; periodicity: string; period?: string; note?: string; features?: string;
    buttonLabel: string; buttonUrl: string; buttonParams?: string; tone: "plain" | "highlight" | "soft"; followPeriod?: "on" | "off";
    priceRefPlan?: string; priceRefTariff?: string; priceRefV?: string; priceRefSource?: string; contractPath?: string; planParam?: string; periodParam?: string; monthlyValue?: string; yearlyValue?: string };
  /** Tabla de precios: planes o tarifas con sus características y botón; uno puede destacarse */
  pricing: { title: string; intro: string; plans: PricingPlan[]; billing?: "off" | "on"; monthlyLabel?: string; annualLabel?: string; annualBadge?: string;
    /** Presentación de la tarjeta destacada y sitio del selector; sin valor, el aspecto de siempre */
    badgePosition?: "top" | "left" | "right" | "inside" | "none"; featuredLift?: "sm" | "none" | "md" | "lg"; featuredBorder?: "accent" | "thick" | "thin" | "none"; billingPosition?: "center" | "left" | "right" | "header";
    /** CAP-04: páginas de contratación (una por línea o separadas por comas), nombres de parámetro y valores del periodo; vacío = /contratacion?plan=…&periodo=mensual|anual */
    contractPath?: string; planParam?: string; periodParam?: string; monthlyValue?: string; yearlyValue?: string };
  /** Cifras destacadas, con recuento animado al aparecer */
  stats: { title: string; items: StatItem[]; animate: OnOff };
  /** Logos de clientes o marcas */
  logos: { title: string; logos: GalleryImage[]; grayscale: OnOff };
  /** Próximas fechas (convocatorias) de los productos reales de la tienda: de uno, de una categoría o de todos */
  upcoming_dates: {
    title: string; intro: string; productSlug: string; categorySlug: string; limit: "3" | "6" | "9" | "12"; emptyText: string;
    /** Presentación: tarjetas sencillas (como hasta ahora) o fichas editoriales con la fotografía del producto y su resumen */
    layout: "classic" | "editorial";
  };
  /** Inscripción a la newsletter: correo + consentimiento explícito; doble confirmación por correo (todos los textos, traducibles) */
  newsletter: {
    eyebrow: string; title: string; intro: string; emailLabel: string; emailPlaceholder: string; buttonLabel: string;
    consentText: string; privacyLabel: string; successMessage: string; invalidEmailMessage: string; noConsentMessage: string; errorMessage: string;
    tone: "soft" | "dark" | "brand";
  };
  /**
   * Alta de la prueba gratuita (15 días, sin tarjeta) con verificación del correo: lo hace el plano de control con sus servicios
   * de siempre (shared/trialSignup.ts). `mode` «signup» pinta el formulario y «verify» la página a la que llega el enlace del correo.
   * Todos los textos son editables y traducibles; las versiones de las condiciones y de la privacidad se registran con cada alta.
   */
  trial_signup: {
    mode: "signup" | "verify";
    eyebrow: string; title: string; intro: string;
    fullNameLabel: string; emailLabel: string; emailHint: string; companyLabel: string; sectorLabel: string; sectorPlaceholder: string; countryLabel: string; phoneLabel: string;
    buttonLabel: string; consentText: string; privacyLabel: string; termsLabel: string; termsUrl: string; marketingText: string; termsVersion: string; privacyVersion: string;
    successTitle: string; successMessage: string; invalidMessage: string; closedMessage: string; rateLimitedMessage: string; errorMessage: string; fallbackLabel: string; fallbackUrl: string;
    /** CAP-08 reutilizable: sectores propios («clave|Etiqueta» por línea; vacío = los de serie), espera entre reenvíos, textos por causa de error y etiqueta de procedencia */
    sectors: string; resendWaitSeconds: string; networkMessage: string; unreadableMessage: string; waitText: string; originTag: string;
    /** Colocación de la pareja sector y país; sin valor, en paralelo desde 640 px */
    pairLayout?: "auto" | "stack" | "always";
    checkingText: string; readyTitle: string; readyText: string; readyLinkLabel: string; readyEndsText: string; pendingTitle: string; pendingText: string; invalidLinkTitle: string; invalidLinkText: string; resendLabel: string; resendDone: string;
    tone: "soft" | "dark" | "brand";
  };
  /**
   * Documento legal administrable (CAP-17): título, versión y fecha de actualización editables, índice lateral automático de los
   * H2/H3 con anclas estables y enlaces a otros documentos. NO trae texto legal: lo escribe quien administra. La página mantiene
   * su historial (con reversión) y se publica con el flujo de siempre. Un formulario puede referirse a este documento para guardar
   * la versión aceptada junto al consentimiento.
   */
  legal_doc: {
    title: string; versionLabel: string; versionCode: string; updatedLabel: string; updatedAt: string; html: string;
    tocTitle: string; tocLevels: "h2" | "h3"; relatedTitle: string; related: Array<{ label: string; url: string }>;
  };
  /** Aportación voluntaria (importe libre, pago único por Stripe Connect). No es una reserva: sin plazas ni accesos. Todos los textos, traducibles. */
  contribution: {
    eyebrow: string; title: string; subtitle: string; body: string; signature: string; imageUrl: string; imageAlt: string;
    /** Punto focal de la fotografía (0–100, como el bloque Imagen); sin valor, el centro */
    focusX?: ImageFocus; focusY?: ImageFocus;
    ctaLabel: string; formTitle: string; amounts: string; otherLabel: string; otherPlaceholder: string; nameLabel: string; emailLabel: string;
    messageLabel: string; messagePlaceholder: string; payLabel: string; payLabelEmpty: string; note: string;
    cancelledMessage: string; invalidAmountMessage: string; invalidDataMessage: string; errorMessage: string; unavailableMessage: string;
    /**
     * Modalidad mensual (suscripción de Stripe). Apagada por defecto: solo aparece con «on» Y con el ajuste de empresa
     * `contributions_monthly_enabled` encendido en el servidor. Los textos son opcionales: sin valor, se usan los de serie de cada idioma.
     */
    monthlyEnabled?: "off" | "on";
    monthlyChoiceLabel?: string; onceLabel?: string; monthlyLabel?: string; monthlyInfo?: string; monthlyConsentLabel?: string; monthlyConsentMessage?: string; monthlyPayLabel?: string;
  };
  /** Opiniones de clientes del sitio, aprobadas y en el idioma de la página, con formulario opcional (todos los textos, traducibles) */
  site_reviews: {
    eyebrow: string; title: string; intro: string; limit: "3" | "6" | "9" | "12"; emptyText: string;
    /** Presentación (rejilla o carrusel), enlaces a «todos los testimonios» y a «dejar una reseña», y textos de lectura (todos opcionales) */
    layout?: "grid" | "carousel"; viewAllLabel?: string; viewAllUrl?: string; writeLabel?: string; writeUrl?: string;
    moreLabel?: string; readMoreLabel?: string; readLessLabel?: string;
    showForm: "on" | "off"; formTitle: string; nameLabel: string; emailLabel: string; ratingLabel: string; bodyLabel: string;
    consentText: string; privacyLabel: string; buttonLabel: string; successMessage: string; noConsentMessage: string; errorMessage: string;
  };
  /** Sección con columnas: cada columna lleva sus propios módulos (shared/studio/tree.ts) */
  section: {
    layout: SectionLayout;
    /** Proporciones propias en escritorio (ES-004); vacío = las del reparto */
    fr?: string;
    /** ES-004: rejilla de 12 con ocupación por columna («8-4», «6-6-12»); filas automáticas. Solo escritorio */
    spans?: string;
    gap: "none" | "s" | "m" | "l";
    /** Solape sobre el bloque anterior, y qué pasa en el móvil */
    overlap?: "none" | "s" | "m" | "l" | "xl";
    overlapMobile?: "same" | "off" | "s";
    /** Fondo, relleno y alineación de cada columna (mismo orden que `columns`) */
    columnStyles?: ColumnStyle[];
    /** Alineación vertical de las columnas; «stretch»: todas de la misma altura y, dentro, el botón de cada columna al pie (tarjetas) */
    valign: "top" | "center" | "bottom" | "stretch";
    mobile: "stack" | "reverse";
    /** Tableta: automático (con 3–4 columnas, dos por fila), una debajo de otra o todas en fila */
    tablet: "auto" | "stack" | "columns";
    width: "normal" | "wide" | "full" | "bleed";
    /** Espacio vertical propio de la sección (arriba y abajo): normal (como siempre), reducido o sin espacio */
    vspace: "normal" | "compact" | "none";
    /**
     * «split»: portada dividida, texto en una banda y la foto de la segunda columna a sangre (48/52); en el móvil la foto va primero.
     * «carousel»: cada columna es una diapositiva. «flip»: dos columnas, anverso y reverso, que se giran con un botón.
     * «disclosure»: cada contenedor de la columna es un apartado desplegable (su primer bloque es el título).
     * «tabs»: cada contenedor de la columna es una pestaña (su primer bloque es la pestaña y el resto, su panel).
     */
    composition: "default" | "split" | "carousel" | "flip" | "disclosure" | "tabs";
    /** Solo con «tabs»: posición, alineación, estilo y fondo del selector, y enlace directo a cada pestaña */
    tabsPosition?: "top" | "left" | "bottom" | "right"; tabsAlign?: "start" | "center" | "end"; tabsStyle?: "underline" | "pills" | "segmented"; tabsBarColor?: string; tabsDeepLink?: OnOff;
    /** Solo con «tabs»: numeración (tamaño y radio propios en px) y señal en la pestaña activa */
    tabsNumbered?: OnOff; tabsNumberSize?: string; tabsNumberRadius?: string; tabsMark?: "none" | "arrow";
    /** Solo con «carousel»: «blocks» = cada módulo de las columnas es una diapositiva (sin ello, cada columna) */
    carSlides?: "columns" | "blocks";
    /** Solo con «disclosure»: comportamiento de los desplegables */
    discFirstOpen?: OnOff; discExclusive?: OnOff; discToggleAll?: OnOff; discCount?: OnOff; discDeepLink?: OnOff; discMarker?: "chevron" | "plus" | "none"; discMarkerColor?: string;
    /**
     * Reparto y orden propios de tableta y móvil. Sin valor propio se hereda lo de siempre (`layout`, `tablet`, `mobile`),
     * así que las secciones guardadas antes de existir este ajuste se ven igual (shared/studio/sectionDevices.ts).
     */
    devices?: SectionDevices;
    columns: SectionColumn[];
  };
  /**
   * Ventana emergente: contenido con módulos anidados (una sola «columna», para reutilizar el árbol de la página), que se
   * abre desde un botón o enlace `#modal-<slug>`, por enlace directo o, si se activa, sola. Reglas en shared/studio/modal.ts.
   */
  modal: {
    /** Identificador estable del enlace: `#modal-<slug>` (minúsculas, números y guiones) */
    slug: string;
    title: string;
    imageUrl: string;
    imageAlt: string;
    size: "s" | "m" | "l";
    align: "left" | "center";
    closeLabel: string;
    showClose: OnOff;
    closeOnOverlay: OnOff;
    closeOnEsc: OnOff;
    /** Apertura automática: nunca (por defecto), al cargar con retardo o al intentar salir (solo con ratón) */
    autoOpen: "off" | "load" | "exit";
    autoDelay: "3" | "5" | "10" | "20" | "30";
    /** Casilla «no volver a mostrar» en la ventana (se recuerda en el navegador solo si la persona la marca) */
    rememberOption: OnOff;
    rememberLabel: string;
    rememberDays: "7" | "30" | "90" | "365";
    /** Siempre una columna */
    columns: SectionColumn[];
  };
  /**
   * Bloque global VINCULADO (CAP-20): solo guarda la clave del global y la variante de acento de este uso; el contenido
   * vive una sola vez en `studio_global_blocks` y se expande al pintar (servidor en la web, lienzo en el editor).
   * `resolved`/`status`/`name` NO se guardan nunca: los rellena la expansión «annotate» del lienzo (solo lectura).
   */
  global_ref: {
    globalKey: string;
    accent: "auto" | "soft" | "brand" | "dark" | "none";
    name?: string;
    status?: "ok" | "missing" | "unpublished";
    resolved?: PageBlock[];
  };
}

/** Reparto de las columnas de una sección: proporción de cada una (1-2 = un tercio y dos tercios). */
export const SECTION_LAYOUTS = ["1", "1-1", "1-2", "2-1", "2-3", "1-1-1", "1-2-1", "1-1-1-1", "1-1-1-1-1", "1-1-1-1-1-1", "1-1-1-1-1-1-1", "1-1-1-1-1-1-1-1"] as const;
export type SectionLayout = (typeof SECTION_LAYOUTS)[number];
/** Ajuste de una sección en un dispositivo: reparto de las columnas y orden en que se leen. */
/** `spans`: rejilla de 12 propia de este dispositivo (ocupación de cada columna; filas automáticas); sustituye al reparto en ese dispositivo. */
export interface SectionDeviceConfig { layout?: SectionLayout; order?: "natural" | "reverse"; spans?: string }
export type SectionDevices = Partial<Record<"tablet" | "mobile", SectionDeviceConfig>>;
export const sectionColumnCount = (layout: string): number => layout.split("-").length;

/** Proporciones propias de las columnas (ES-004): de 1 a 4 pesos de 1 a 9 separados por guiones, p. ej. «3-2-1». */
export const CUSTOM_RATIO = /^[1-9](-[1-9]){0,5}$/;
/** ES-004: ocupación de cada columna en una rejilla de 12 (de 1 a 12); si la suma pasa de 12, las columnas siguientes bajan a otra fila. */
export const SPANS_RE = /^(1[0-2]|[1-9])(-(1[0-2]|[1-9])){0,7}$/;
/** Ocupaciones válidas (una por columna) o null: sin ellas, la sección se reparte como siempre. */
export function effectiveSpans(layout: string, spans: unknown): number[] | null {
  if (typeof spans !== "string" || !SPANS_RE.test(spans) || sectionColumnCount(spans) !== sectionColumnCount(layout)) return null;
  return spans.split("-").map(Number);
}
/** Las proporciones propias solo valen si hay tantos pesos como columnas; si no, se ignoran y manda el reparto elegido. */
export const effectiveRatio = (layout: string, fr: unknown): string => (typeof fr === "string" && CUSTOM_RATIO.test(fr) && sectionColumnCount(fr) === sectionColumnCount(layout) ? fr : layout);
export const COLUMN_PADS = ["0", "16", "32", "48", "64", "80", "112"] as const;
export const COLUMN_VALIGNS = ["top", "center", "bottom"] as const;
export interface ColumnStyle {
  bg?: string;
  padX?: (typeof COLUMN_PADS)[number];
  padY?: (typeof COLUMN_PADS)[number];
  valign?: (typeof COLUMN_VALIGNS)[number];
}
export type HeroGap = "auto" | "0" | "s" | "m" | "l" | "xl";

export interface SectionColumn {
  blocks: PageBlock[];
}
/** Una sección puede llevar otras dentro hasta dos niveles (p. ej. rejilla → tarjeta dentro de una columna): más profundidad no se admite. */
export const SECTION_MAX_DEPTH = 3;
/** Módulos que no caben dentro de una columna (ocupan todo el ancho de la página). */
export const NOT_NESTABLE: readonly BlockType[] = ["hero", "slideshow", "modal"];

export interface PricingPlan {
  /** BE-07: apariencia propia de este elemento (fondo, degradado, imagen, superposición, borde, radio, sombra, texto); ausente = la común del bloque */
  app?: import("./studio/itemAppearance").ItemAppearance;
  name: string;
  /** Parámetros dinámicos del botón principal (shared/studio/linkParams.ts) */
  buttonParams?: string;
  price: string;
  period: string;
  description: string;
  /** Una característica por línea */
  features: string;
  buttonLabel: string;
  buttonUrl: string;
  highlighted: OnOff;
  /** Nota de facturación bajo el precio («279 €/año, un único pago…»); con el selector mensual/anual, precio, periodo y nota anuales */
  note?: string; priceAnnual?: string; periodAnnual?: string; noteAnnual?: string;
  /** Estilo del botón principal y segundo botón (texto, destino y estilo) */
  buttonStyle?: "auto" | ButtonStyle;
  button2Label?: string; button2Url?: string; button2Style?: ButtonStyle;
  /** Texto del distintivo del plan destacado; vacío = «Recomendado» en el idioma de la página */
  badge?: string;
}
/** Pestaña: nombre, título, texto, lista de puntos, imagen asociada, etiqueta y enlace opcionales */
export interface TabItem {
  label: string;
  /** Título de la ventana que enmarca la imagen de esta pestaña */
  frameTitle?: string;
  /** Color del número de la pestaña (con «Numerar las pestañas»); vacío = los del tema */
  numberColor?: string; numberColor2?: string;
  /** ES-039: orden propio del interior de esta pestaña (lista de partes separada por comas; vacío = el de toda la pestañas) */
  order?: string;
  /** BE-03: orden propio de esta pestaña en tableta y móvil (herencia: móvil → tableta → escritorio) */
  orderTablet?: string; orderMobile?: string;
  /** ES-039: la imagen al lado del texto, y el estilo del panel de esta pestaña */
  panelLayout?: "stack" | "side";
  panelStyle?: "default" | "soft" | "brand" | "dark" | "plain";
  /** ES-039: colores por estado de esta pestaña (shared/studio/tabStates.ts) */
  stateColors?: string;
  /** CAP-11: ancla propia de la pestaña (shared/studio/anchors.ts) */
  anchor?: string;
  text: string;
  title?: string;
  bullets?: string;
  imageUrl?: string;
  imageAlt?: string;
  badge?: string;
  /** CAP-22: insignia semántica (shared/studio/status.ts); «none» o vacío = sin ella */
  badgeState?: string;
  linkLabel?: string;
  linkUrl?: string;
}
export interface StatItem {
  /** BE-07: apariencia propia de este elemento (fondo, degradado, imagen, superposición, borde, radio, sombra, texto); ausente = la común del bloque */
  app?: import("./studio/itemAppearance").ItemAppearance;
  value: string;
  suffix: string;
  label: string;
}

export const FORM_FIELD_KINDS = ["text", "email", "phone", "number", "date", "time", "select", "radio", "multi", "checkbox", "textarea", "hidden", "file"] as const;
export type FormFieldKind = (typeof FORM_FIELD_KINDS)[number];
/**
 * Opciones OPCIONALES del cotizador y del configurador (solo se guardan si difieren de lo de serie; ver `shared/studio/quoteBlock.ts`).
 * Todo lo que son claves (`planKeys`, `hiddenMetrics`…) se elige con selectores sobre el catálogo de la fuente elegida, nunca a mano.
 */
export interface QuoteBlockExtra {
  /** Barra de total fija abajo en pantallas estrechas */
  mobileBar?: "off" | "on";
  /** `granted` (de serie, el catálogo concedido) o `own` (el catálogo propio de la empresa de la web). */
  source?: "granted" | "own";
  planKeys?: string;
  defaultInterval?: "month" | "year";
  hiddenMetrics?: string;
  showTax?: "on" | "off";
  urlRead?: "on" | "off";
  requestMode?: "links" | "form";
  reqPhone?: "optional" | "required" | "hidden";
  reqCompany?: "hidden" | "optional" | "required";
  reqMessage?: "optional" | "required" | "hidden";
  reqSubmitLabel?: string;
  reqConsentText?: string;
  reqSuccess?: string;
  reqAfterLabel?: string;
  reqAfterUrl?: string;
  reqRedirect?: string;
  reqNotify?: "on" | "off";
  reqCaptcha?: "on" | "off";
  reqCampaign?: string;
}

export interface FormFieldItem {
  kind: FormFieldKind;
  label: string;
  placeholder: string;
  /** Opciones (selector, botones de opción, selección múltiple): una por línea */
  options: string;
  required: OnOff;
  /** Qué dato del contacto es (para el CRM): nombre, correo o teléfono */
  role: "none" | "name" | "first_name" | "last_name" | "email" | "phone" | "company";
  width: "full" | "half";
  /** Ancho propio en tableta y móvil; vacío o «auto»: el de siempre (shared/studio/formWidths.ts) */
  widthTablet?: "auto" | "full" | "half";
  widthMobile?: "auto" | "full" | "half";
  /** Valor fijo de un campo oculto (por ejemplo, la campaña) */
  value: string;
  /** Condición: solo se muestra si el campo anterior con esta pregunta tiene la respuesta `showValue` (vacío: siempre) */
  showIf: string;
  showValue: string;
  /** CAP-07: clave estable del enlace de precarga (`#ancla?clave=valor`); vacío = la derivada de la pregunta (shared/studio/formPrefill.ts) */
  param?: string;
  /** Solo texto corto y largo: textos iniciales según la dirección, una regla «condición => texto» por línea (shared/studio/formPrefill.ts) */
  autoText?: string;
  /** Solo «file»: texto de ayuda bajo el campo, formatos admitidos («pdf,jpg») y tamaño máximo en MB (shared/formFiles.ts) */
  help?: string;
  accept?: string;
  maxMb?: string;
}

export type OnOff = "on" | "off";

export interface SlideItem {
  imageUrl: string;
  mobileImageUrl: string;
  imageAlt: string;
  eyebrow: string;
  title: string;
  text: string;
  buttonLabel: string;
  buttonUrl: string;
  button2Label: string;
  button2Url: string;
  align: "left" | "center" | "right";
  valign: "top" | "center" | "bottom";
  /** Punto focal de la imagen (encuadre y origen del zoom); ausente = centro */
  focus?: "center" | "top" | "bottom" | "left" | "right";
  /** Punto focal propio por dispositivo (ausente = `focus`) */
  framing?: Framing;
  /** Diapositivas vacías: «on» = se publica aunque no tenga nada (ausente = si está vacía, no se publica) */
  keep?: "on";
}
export interface CardItem {
  /** BE-07: apariencia propia de este elemento (fondo, degradado, imagen, superposición, borde, radio, sombra, texto); ausente = la común del bloque */
  app?: import("./studio/itemAppearance").ItemAppearance;
  imageUrl: string;
  imageAlt: string;
  title: string;
  text: string;
  buttonLabel: string;
  buttonUrl: string;
  /** Tarjeta comercial (todo opcional; vacío = la tarjeta de siempre) */
  /** Encuadre vertical de la foto dentro de la tarjeta (para no cortar caras) */
  imageFocus?: CardImageFocus;
  /** Antetítulo sobre el título, con estilo propio */
  eyebrow?: string;
  /** Etiqueta sobre la foto (modalidad) */
  badge?: string;
  /** CAP-22: insignia semántica junto a la etiqueta */
  badgeState?: string;
  /** Datos clave bajo el título (duración, fechas, disponibilidad), una línea por dato */
  meta?: string;
  /** Precio: rótulo previo («Desde»), importe y aclaración («por persona, 2 o más participantes») */
  priceLabel?: string;
  price?: string;
  priceNote?: string;
  /** Segundo botón (por ejemplo, «Solicitar información»); el primero pasa a ser el principal */
  button2Label?: string;
  button2Url?: string;
  /** Variante con contenido superpuesto: icono propio y capa de color sobre la foto (vacío = negro) */
  iconUrl?: string;
  /** Icono dibujado con el editor vectorial (SVG saneado); sustituye a la imagen del icono */
  iconSvg?: string;
  backIconSvg?: string;
  overlayColor?: string;
  /** Opacidad de la capa, en tanto por ciento */
  overlayOpacity?: string;
  /** Reverso de la tarjeta (diseño «Anverso y reverso»); el anverso usa los campos de arriba */
  backTitle?: string;
  backText?: string;
  backImageUrl?: string;
  backImageAlt?: string;
  backIconUrl?: string;
  backButtonLabel?: string;
  backButtonUrl?: string;
  /** BE-14b: enlace propio de TODA la tarjeta (independiente por tarjeta; ausente = sin enlace de tarjeta) */
  linkUrl?: string;
  linkNew?: string;
  linkLabel?: string;
}
export const CARD_IMAGE_FOCUS = ["top", "upper", "center", "lower", "bottom"] as const;
export type CardImageFocus = (typeof CARD_IMAGE_FOCUS)[number];

export interface FeatureItem {
  /** Otro icono al pasar el cursor o enfocar el elemento; ausente = el mismo */
  hoverIcon?: string;
  /** Dibujo propio (SVG saneado) al pasar el cursor o enfocar; manda sobre `hoverIcon` */
  hoverSvg?: string;
  /** BE-07: apariencia propia de este elemento (fondo, degradado, imagen, superposición, borde, radio, sombra, texto); ausente = la común del bloque */
  app?: import("./studio/itemAppearance").ItemAppearance;
  /** Enlace opcional de la tarjeta (se pinta solo si hay texto y dirección) */
  linkLabel: string;
  linkUrl: string;
  icon: string;
  /** ES-013: icono propio (SVG saneado); sustituye al de serie */
  svg?: string;
  /** Antetítulo sobre el título, con estilo propio */
  eyebrow?: string;
  title: string;
  text: string;
  /** Foto opcional de la tarjeta (sustituye al icono) y su descripción para lectores de pantalla */
  imageUrl?: string;
  imageAlt?: string;
}
export interface TestimonialItem {
  /** BE-07: apariencia propia de este elemento (fondo, degradado, imagen, superposición, borde, radio, sombra, texto); ausente = la común del bloque */
  app?: import("./studio/itemAppearance").ItemAppearance;
  quote: string;
  author: string;
  role: string;
  photoUrl: string;
  /** Valoración de 1 a 5 estrellas; "0" = sin valoración */
  rating: "0" | "1" | "2" | "3" | "4" | "5";
}
export interface FaqItem {
  question: string;
  answer: string;
}

/**
 * Diseño de un bloque (Elephant Studio): fondo (color, degradado o imagen), tipografía, caja (borde, esquinas y sombra),
 * espacios, comportamiento por dispositivo y ancla. Son valores de una lista cerrada (nada de CSS libre), así que el
 * resultado respeta siempre los colores de la marca y se lee bien en cualquier pantalla.
 */
export const BLOCK_BACKGROUNDS = ["none", "soft", "brand", "dark", "gradient", "image", "color"] as const;
/** Color propio de fondo: solo hexadecimal de seis cifras (nunca CSS libre) */
export const BLOCK_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
/** Degradados construidos con el color de la marca */
export const BLOCK_GRADIENTS = ["brand", "soft", "night", "glow"] as const;
/** Capa sobre la imagen de fondo para que el texto se lea */
export const BLOCK_OVERLAYS = ["dark", "light", "brand"] as const;
export const BLOCK_SPACINGS = ["0", "s", "m", "l", "xl"] as const;
export const BLOCK_MARGINS = ["0", "s", "m", "l"] as const;
/** Tipos de letra cargados en todas las webs: los de la marca (auto), moderna, sencilla y clásica */
export const BLOCK_FONTS = ["auto", "display", "sans", "serif"] as const;
export const BLOCK_HEADING_SIZES = ["auto", "s", "m", "l", "xl"] as const;
export const BLOCK_TEXT_SIZES = ["auto", "s", "l"] as const;
export const BLOCK_ALIGNS = ["auto", "left", "center", "right"] as const;
export const BLOCK_HEADING_COLORS = ["auto", "brand", "text"] as const;
export const BLOCK_BORDERS = ["none", "thin", "brand"] as const;
export const BLOCK_RADII = ["0", "s", "m", "l"] as const;
export const BLOCK_SHADOWS = ["none", "s", "m", "l"] as const;
export const BLOCK_MOBILE_ALIGNS = ["auto", "left", "center"] as const;
export const BLOCK_MOBILE_SPACINGS = ["same", "less"] as const;
export const DEVICES = ["desktop", "tablet", "mobile"] as const;
/** Bloque oculto en los tres dispositivos: no se muestra en ninguna parte (un formulario así tampoco admite envíos). */
export function hiddenEverywhere(style: { hideOn?: readonly string[] } | undefined): boolean {
  return !!style?.hideOn && DEVICES.every((d) => style.hideOn!.includes(d));
}
export type Device = (typeof DEVICES)[number];
/** Animación al aparecer en pantalla (se desactiva si la persona prefiere menos movimiento) */
export const BLOCK_ANIMATIONS = ["none", "fade", "up", "zoom"] as const;
/** Altura mínima del bloque: automática, porcentaje de la pantalla, pantalla completa o un valor en píxeles */
export const BLOCK_MIN_HEIGHTS = ["auto", "40", "60", "80", "full", "custom"] as const;
/** Dónde se coloca el contenido dentro de la altura mínima */
export const BLOCK_CONTENT_YS = ["top", "center", "bottom"] as const;
/** Ancho máximo del contenido (texto y módulos) dentro del bloque */
export const BLOCK_CONTENT_WIDTHS = ["auto", "narrow", "medium", "wide"] as const;
/** Dirección de la capa sobre la foto de fondo: plana, degradada desde un lado o viñeta radial */
export const BLOCK_OVERLAY_DIRS = ["flat", "top", "bottom", "left", "right", "radial"] as const;
export const BLOCK_BG_MOBILES = ["same", "own"] as const;
/** Ajuste de la foto en el móvil con encuadre propio: cubrir toda la altura o verla entera, a todo el ancho, arriba */
export const BLOCK_BG_FITS = ["cover", "width"] as const;
/** Movimiento de la foto de fondo: acercamiento lento y continuo (desactivado por defecto) */
export const BLOCK_BG_MOTIONS = ["off", "on"] as const;
/** Tono del contenido sobre el fondo: el que corresponde al fondo elegido, o claro / oscuro a la fuerza */
export const BLOCK_TONES = ["auto", "light", "dark"] as const;
/** Ángulo del degradado de dos colores */
export const BLOCK_GRAD_ANGLES = ["180", "135", "90"] as const;
export interface BlockStyle {
  background: (typeof BLOCK_BACKGROUNDS)[number];
  /** Color del fondo cuando es «color» (`#rrggbb`) */
  bgColor: string;
  gradient: (typeof BLOCK_GRADIENTS)[number];
  /** Imagen de fondo (con fondo «image»): ruta propia o https */
  bgImage: string;
  overlay: (typeof BLOCK_OVERLAYS)[number];
  padTop: (typeof BLOCK_SPACINGS)[number];
  padBottom: (typeof BLOCK_SPACINGS)[number];
  marginTop: (typeof BLOCK_MARGINS)[number];
  marginBottom: (typeof BLOCK_MARGINS)[number];
  headingFont: (typeof BLOCK_FONTS)[number];
  textFont: (typeof BLOCK_FONTS)[number];
  headingSize: (typeof BLOCK_HEADING_SIZES)[number];
  textSize: (typeof BLOCK_TEXT_SIZES)[number];
  align: (typeof BLOCK_ALIGNS)[number];
  headingColor: (typeof BLOCK_HEADING_COLORS)[number];
  border: (typeof BLOCK_BORDERS)[number];
  radius: (typeof BLOCK_RADII)[number];
  shadow: (typeof BLOCK_SHADOWS)[number];
  hideOn: Device[];
  /** Vigencia programada (YYYY-MM-DD, hora de Madrid, ambos días incluidos): fuera de ella el bloque no se publica. "" = sin límite */
  showFrom: string;
  showUntil: string;
  mobileAlign: (typeof BLOCK_MOBILE_ALIGNS)[number];
  mobileSpacing: (typeof BLOCK_MOBILE_SPACINGS)[number];
  anchor: string;
  /** Personalización de la sección: segundo color (degradado propio con el fondo «color»), colores del contenido, tono y espacio lateral */
  bgColor2: string;
  gradAngle: (typeof BLOCK_GRAD_ANGLES)[number];
  textColor: string;
  accentColor: string;
  tone: (typeof BLOCK_TONES)[number];
  padX: (typeof BLOCK_SPACINGS)[number];
  animation: (typeof BLOCK_ANIMATIONS)[number];
  /** Composición: altura mínima (con «custom», `minHeightPx`) y colocación del contenido */
  minHeight: (typeof BLOCK_MIN_HEIGHTS)[number];
  minHeightPx: number;
  /** Altura mínima propia del móvil en píxeles (0 = la misma que en ordenador) */
  minHeightM: number;
  /** Portada y presentación: la foto llena la altura mínima del bloque. Apagado, se ven como siempre (lo ya publicado no cambia). */
  coverFill: "off" | "on";
  /** Contraste (opcional, «keep» = como siempre): texto de los botones, intensidad del texto secundario y variante sobria de los botones */
  btnText: "keep" | "auto" | "light" | "dark";
  textStrength: "keep" | "100" | "90" | "80";
  btnLook: "keep" | "sober";
  contentY: (typeof BLOCK_CONTENT_YS)[number];
  contentWidth: (typeof BLOCK_CONTENT_WIDTHS)[number];
  /** Capa sobre la foto: dirección y fuerza (0 = la de la capa elegida) */
  overlayDir: (typeof BLOCK_OVERLAY_DIRS)[number];
  overlayOpacity: number;
  /** Encuadre de la foto de fondo (posición 0-100 y ampliación 100-250), con ajuste propio para el móvil */
  bgX: number;
  bgY: number;
  bgZoom: number;
  bgMobile: (typeof BLOCK_BG_MOBILES)[number];
  bgXM: number;
  bgYM: number;
  bgZoomM: number;
  bgFitM: (typeof BLOCK_BG_FITS)[number];
  /** Acercamiento lento de la foto de fondo: activado, intensidad (% de ampliación final) y duración (s) */
  bgMotion: (typeof BLOCK_BG_MOTIONS)[number];
  bgMotionAmount: number;
  bgMotionSeconds: number;
  /** Opcional: los botones, pestañas y resúmenes de este bloque parten las palabras largas en vez de salirse (400 % de zoom, alemán). «off» = como siempre. */
  longText: "off" | "wrap";
}
export const DEFAULT_BLOCK_STYLE: BlockStyle = {
  background: "none", bgColor: "", gradient: "brand", bgImage: "", overlay: "dark", padTop: "0", padBottom: "0", marginTop: "0", marginBottom: "0",
  headingFont: "auto", textFont: "auto", headingSize: "auto", textSize: "auto", align: "auto", headingColor: "auto",
  border: "none", radius: "0", shadow: "none", hideOn: [], showFrom: "", showUntil: "", mobileAlign: "auto", mobileSpacing: "same", anchor: "", animation: "none",
  bgColor2: "", gradAngle: "180", textColor: "", accentColor: "", tone: "auto", padX: "0",
  minHeight: "auto", minHeightPx: 600, minHeightM: 0, coverFill: "off", btnText: "keep", textStrength: "keep", btnLook: "keep", contentY: "center", contentWidth: "auto", overlayDir: "flat", overlayOpacity: 0,
  bgX: 50, bgY: 50, bgZoom: 100, bgMobile: "same", bgXM: 50, bgYM: 50, bgZoomM: 100, bgFitM: "cover",
  bgMotion: "off", bgMotionAmount: 9, bgMotionSeconds: 20, longText: "off",
};
/** Campos de composición que solo cuentan con su opción activa (el resto se guarda como el de serie) */
const STYLE_ONLY_WITH_IMAGE: ReadonlyArray<keyof BlockStyle> = ["bgImage", "overlay", "overlayDir", "overlayOpacity", "bgX", "bgY", "bgZoom", "bgMobile", "bgMotion", "bgMotionAmount", "bgMotionSeconds"];
const STYLE_ONLY_WITH_OWN_MOBILE: ReadonlyArray<keyof BlockStyle> = ["bgXM", "bgYM", "bgZoomM", "bgFitM"];
export const ANCHOR_RE = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/;

export const SCHEDULE_DAY_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
/** Día natural de Madrid (YYYY-MM-DD) de un instante. */
export function madridDay(now: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
}
/** ¿Está el bloque fuera de su vigencia programada? (los dos días límite están dentro). */
export function isScheduledOut(style: Partial<BlockStyle> | undefined, now: number): boolean {
  if (!style) return false;
  const today = madridDay(now);
  return (!!style.showFrom && today < style.showFrom) || (!!style.showUntil && today > style.showUntil);
}
/** Quita los bloques fuera de vigencia y los ocultos en los tres dispositivos (no se pintan nunca: así no ocupan DOM, no montan consultas ni reciben foco), también dentro de las columnas de una sección. Pura. */
export function filterScheduledBlocks<B extends { style?: Partial<BlockStyle>; data?: unknown }>(blocks: B[], now: number): B[] {
  return blocks
    .filter((b) => !isScheduledOut(b.style, now) && !hiddenEverywhere(b.style))
    .map((b) => {
      const cols = (b.data as { columns?: unknown } | undefined)?.columns;
      if (!Array.isArray(cols) || !cols.some((c) => c && Array.isArray((c as { blocks?: unknown }).blocks))) return b;
      const columns = cols.map((c) => (c && Array.isArray((c as { blocks?: unknown }).blocks) ? { ...(c as object), blocks: filterScheduledBlocks((c as { blocks: B[] }).blocks, now) } : c));
      return { ...b, data: { ...(b.data as object), columns } } as B;
    });
}

/**
 * Si la página declara su titular principal con un módulo «Título» en nivel H1, esté en el primer nivel o dentro de las
 * columnas de una sección o ventana. Así el primer bloque con título (precios, CTA…) no se pinta también como H1.
 */
export function hasOwnH1(blocks: ReadonlyArray<{ type?: string; data?: unknown }>): boolean {
  return blocks.some((b) => {
    if (b.type === "heading" && (b.data as { level?: string } | undefined)?.level === "h1") return true;
    const cols = (b.data as { columns?: unknown } | undefined)?.columns;
    return Array.isArray(cols) && cols.some((c) => c && Array.isArray((c as { blocks?: unknown }).blocks) && hasOwnH1((c as { blocks: PageBlock[] }).blocks));
  });
}

/** Si el diseño del bloque es el de serie (entonces no se guarda). */
export function isDefaultStyle(s: Partial<BlockStyle> | undefined): boolean {
  if (!s) return true;
  // Degradado, imagen y capa solo cuentan con su fondo elegido
  const relevant = (k: keyof BlockStyle) =>
    (k !== "gradient" || s.background === "gradient") &&
    (k !== "bgColor" || s.background === "color") &&
    ((k !== "bgColor2" && k !== "gradAngle") || s.background === "color") &&
    (!STYLE_ONLY_WITH_IMAGE.includes(k) || s.background === "image") &&
    (!STYLE_ONLY_WITH_OWN_MOBILE.includes(k) || (s.background === "image" && s.bgMobile === "own")) &&
    (k !== "minHeightPx" || s.minHeight === "custom");
  return (Object.keys(DEFAULT_BLOCK_STYLE) as Array<keyof BlockStyle>).every((k) => {
    if (k === "hideOn") return !(s.hideOn ?? []).length;
    return !relevant(k) || (s[k] ?? DEFAULT_BLOCK_STYLE[k]) === DEFAULT_BLOCK_STYLE[k];
  });
}

/** URL de imagen apta para `background-image: url("…")`: sin comillas, paréntesis, barras invertidas ni saltos. */
export function cssUrl(url: string): string {
  return url.replace(/["'()\\\s]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0"));
}

/** Conjunto al que pertenece un bloque de la página (sección prediseñada o diseño de varias piezas). */
export interface BlockGroup {
  id: string;
  name: string;
}
/** Nombre propio de un bloque: texto plano, sin etiquetas, hasta 60 caracteres. Vacío = el del tipo de bloque. */
export const BLOCK_LABEL_MAX = 60;
export function cleanBlockLabel(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, BLOCK_LABEL_MAX);
  return t || undefined;
}

export type PageBlock = { [K in BlockType]: { id: string; type: K; data: BlockDataMap[K]; style?: BlockStyle; responsive?: Responsive; space?: BlockSpace; /** Nombre propio en el árbol de la página (ES-029); solo para el editor */ label?: string; layers?: BgLayer[]; divider?: BlockDivider; group?: BlockGroup; effects?: BlockEffect[]; parts?: PartStyles } & BlockExt }[BlockType];
export type BlockOf<K extends BlockType> = Extract<PageBlock, { type: K }>;

/** Límites del contenido de una página. */
/** `static_pages.content` es TEXT (64 KB): tope en bytes del HTML resumido que se guarda al publicar. */
export const SUMMARY_HTML_MAX_BYTES = 65000;

export const PAGE_LIMITS = { blocks: 300, galleryImages: 24, html: 50_000, title: 200, short: 300, url: 1000, listItems: 30, long: 2000 } as const;

/** Nombre y descripción de cada bloque en el editor (sin términos técnicos). */
export const BLOCK_CATALOG: ReadonlyArray<{ type: BlockType; label: string; description: string }> = [
  { type: "hero", label: "Cabecera con imagen", description: "Imagen grande con título, subtítulo y botón" },
  { type: "text", label: "Texto enriquecido", description: "Título opcional y párrafos con negrita, listas y enlaces" },
  { type: "image", label: "Imagen", description: "Una imagen con su descripción" },
  { type: "gallery", label: "Galería", description: "Varias imágenes en cuadrícula" },
  { type: "button", label: "Botón", description: "Un botón que lleva a otra página" },
  { type: "columns", label: "Texto e imagen", description: "Sección a dos columnas: texto a un lado e imagen al otro" },
  { type: "contact_form", label: "Formulario de contacto", description: "Tus clientes te escriben y el mensaje llega a tu CRM" },
  { type: "separator", label: "Separador", description: "Una línea o un espacio entre secciones" },
  { type: "heading", label: "Título", description: "Un titular con antetítulo y subtítulo" },
  { type: "features", label: "Ventajas o servicios", description: "Rejilla de puntos fuertes, cada uno con su icono" },
  { type: "testimonials", label: "Opiniones", description: "Lo que dicen tus clientes" },
  { type: "faq", label: "Preguntas frecuentes", description: "Preguntas que se despliegan al pulsarlas" },
  { type: "breadcrumbs", label: "Migas de pan", description: "La ruta automática hasta esta página (Inicio, página superior y actual)" },
  { type: "cta", label: "Llamada a la acción", description: "Un mensaje destacado con uno o dos botones" },
  { type: "video", label: "Vídeo", description: "Un vídeo de YouTube o Vimeo" },
  { type: "html", label: "Código HTML", description: "Pega un fragmento HTML estático: títulos, tablas, listas, enlaces e imágenes" },
  { type: "before_after", label: "Comparador antes y después", description: "Dos imágenes superpuestas que se comparan deslizando" },
  { type: "announcement", label: "Barra de anuncio", description: "Una franja con un aviso y, si quieres, un enlace" },
  { type: "countdown", label: "Cuenta atrás", description: "Los días y horas que faltan para una fecha real" },
  { type: "podcast", label: "Audio y podcast", description: "Portada y episodios con reproductor" },
  { type: "tabs", label: "Pestañas", description: "Varios contenidos en el mismo sitio, uno cada vez" },
  { type: "timeline", label: "Línea temporal", description: "Hitos o pasos en orden" },
  { type: "comparison", label: "Comparativa de planes", description: "Tabla que compara varias opciones, con grupos y diferencias clave" },
  { type: "quote", label: "Cotizador", description: "Calcula la cuota con el catálogo: plan, usuarios, sedes y módulos, sin contratar nada" },
  { type: "configurator", label: "Configurador", description: "Elige plan, módulos, sectores y paquetes y calcula el total con el catálogo; lleva a la prueba gratuita, la solicitud o la contratación" },
  { type: "icon", label: "Icono", description: "Un icono suelto, con texto y enlace si quieres" },
  { type: "spacer", label: "Espaciador", description: "Un hueco entre bloques con la altura que elijas" },
  { type: "button_group", label: "Grupo de botones", description: "Varios botones juntos en la misma fila" },
  { type: "accordion", label: "Acordeón", description: "Apartados que se despliegan al pulsarlos" },
  { type: "products", label: "Productos de tu tienda", description: "Tus productos reales, con su foto y su precio" },
  { type: "blog_posts", label: "Entradas del blog", description: "Tus últimas entradas publicadas, con su imagen y su fecha" },
  { type: "slideshow", label: "Presentación de diapositivas", description: "Portada a todo lo ancho con varias diapositivas, botones y transiciones" },
  { type: "carousel", label: "Carrusel de imágenes", description: "Varias imágenes a la vista que se desplazan, con visor a pantalla completa" },
  { type: "cards", label: "Tarjetas", description: "Tarjetas con imagen, título, texto y botón, en rejilla o en carrusel" },
  { type: "form", label: "Formulario a medida", description: "Elige los campos; cada respuesta llega a tu CRM" },
  { type: "floating", label: "Elemento flotante", description: "Un botón fijo en una esquina de la pantalla (contacto, reservar, llamar…), que puede aparecer al desplazarse" },
  { type: "page_accent", label: "Color de acento de la página", description: "Un color de acento para toda la página; no se ve en la web, solo cambia los colores" },
  { type: "pricebox", label: "Caja de precio", description: "Un precio con su estado (disponible, bajo solicitud, próximamente), periodicidad y botón; escrito a mano o del catálogo" },
  { type: "pricing", label: "Tabla de precios", description: "Tus planes o tarifas con sus características y un botón" },
  { type: "stats", label: "Cifras", description: "Números destacados que se cuentan al aparecer" },
  { type: "logos", label: "Logos de clientes", description: "Las marcas que confían en ti" },
  { type: "section", label: "Contenedor con columnas", description: "Agrupa y coloca otros bloques en una a cuatro columnas" },
  { type: "modal", label: "Ventana emergente", description: "Una ventana con módulos dentro que se abre desde un botón, un enlace o sola" },
  { type: "site_reviews", label: "Opiniones de clientes (con formulario)", description: "Las opiniones aprobadas de tus clientes y un formulario para dejar una nueva; nada se publica sin tu aprobación" },
  { type: "contribution", label: "Aportación voluntaria", description: "Landing con importe libre y pago único por Stripe, sin reservas ni plazas (para agradecimientos, apoyo o propinas)" },
  { type: "newsletter", label: "Newsletter", description: "Formulario de inscripción a tu newsletter con consentimiento y doble confirmación por correo" },
  { type: "legal_doc", label: "Documento legal", description: "Aviso legal, privacidad, cookies o condiciones: índice lateral automático, versión, fecha de actualización y enlaces entre documentos (el texto lo escribes tú)" },
  { type: "trial_signup", label: "Prueba gratuita (alta con verificación)", description: "Registro de la empresa y la persona, verificación del correo y alta automática de la prueba de 15 días en la plataforma, sin tarjeta" },
  { type: "filter_list", label: "Lista filtrable", description: "Tarjetas agrupadas con buscador y filtros por tipo y modalidad" },
  { type: "collection_list", label: "Listado de colección", description: "Las fichas publicadas de una de tus colecciones (equipo, casos, cursos…), con buscador, filtros, orden y «Mostrar más»" },
  { type: "map", label: "Mapa", description: "Una sede o tus oficinas en un mapa, con enlace para abrirlo" },
  { type: "upcoming_dates", label: "Próximas fechas", description: "Las próximas convocatorias de tus productos, con sus plazas y un botón para solicitar plaza" },
  { type: "global_ref", label: "Bloque global", description: "Un bloque definido una vez y vinculado: al editarlo se actualizan todas las páginas que lo usan" },
];

export const blockLabel = (t: string): string => BLOCK_CATALOG.find((b) => b.type === t)?.label ?? "Bloque";

let seq = 0;
/** Identificador de un bloque dentro de su página (solo para el editor; no se muestra). */
export function newBlockId(): string {
  seq = (seq + 1) % 1_000_000;
  return `b${Date.now().toString(36)}${seq.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export function defaultBlockData<K extends BlockType>(type: K): BlockDataMap[K] {
  const d: { [T in BlockType]: BlockDataMap[T] } = {
    hero: { title: "Escribe aquí tu titular", subtitle: "Una frase que explique lo que ofreces", imageUrl: "", imageAlt: "", buttonLabel: "Contacta con nosotros", buttonUrl: "/contacto" },
    text: { title: "", html: "<p>Escribe aquí el texto de esta sección.</p>", align: "left" },
    image: { url: "", alt: "", caption: "", size: "medium", ratio: "auto", ratioMobile: "auto", focusX: "50", focusY: "50" },
    gallery: { title: "", images: [], layout: "grid", lightbox: "on" },
    button: { label: "Contacta con nosotros", url: "/contacto", variant: "primary", align: "center" },
    columns: { title: "Título de la sección", html: "<p>Cuenta aquí lo que quieras destacar.</p>", imageUrl: "", imageAlt: "", imagePosition: "right", buttonLabel: "", buttonUrl: "" },
    contact_form: { title: "Escríbenos", intro: "Déjanos tus datos y te responderemos lo antes posible.", buttonLabel: "Enviar mensaje" },
    separator: { kind: "line" },
    heading: { eyebrow: "", title: "Escribe aquí tu titular", subtitle: "", level: "h2", align: "center" },
    features: {
      title: "Por qué elegirnos",
      intro: "",
      columns: "3",
      items: [
        { icon: "sparkles", title: "Primera ventaja", text: "Explica en una frase lo que te hace diferente.", linkLabel: "", linkUrl: "" },
        { icon: "shield", title: "Segunda ventaja", text: "Cuenta qué gana tu cliente al trabajar contigo.", linkLabel: "", linkUrl: "" },
        { icon: "clock", title: "Tercera ventaja", text: "Destaca otro motivo para confiar en ti.", linkLabel: "", linkUrl: "" },
      ],
    },
    testimonials: {
      eyebrow: "",
      title: "Lo que dicen nuestros clientes",
      subtitle: "",
      layout: "grid",
      highlight: "off",
      items: [
        { quote: "Escribe aquí la opinión de un cliente.", author: "Nombre del cliente", role: "", photoUrl: "", rating: "0" },
        { quote: "Escribe aquí la opinión de otro cliente.", author: "Nombre del cliente", role: "", photoUrl: "", rating: "0" },
      ],
    },
    faq: {
      title: "Preguntas frecuentes",
      items: [
        { question: "Escribe aquí una pregunta", answer: "Y aquí su respuesta." },
        { question: "Otra pregunta habitual", answer: "Su respuesta." },
      ],
    },
    cta: { title: "¿Hablamos?", text: "Cuéntanos qué necesitas y te respondemos lo antes posible.", buttonLabel: "Contacta con nosotros", buttonUrl: "/contacto", secondaryLabel: "", secondaryUrl: "" },
    video: { title: "", url: "", caption: "" },
    html: { html: "<p>Pega aquí tu código HTML.</p>", removed: [] },
    before_after: { title: "", beforeImageUrl: "", beforeAlt: "", beforeLabel: "Antes", afterImageUrl: "", afterAlt: "", afterLabel: "Después", start: "50", caption: "" },
    announcement: { text: "Escribe aquí tu aviso", linkLabel: "", linkUrl: "", tone: "brand", dismissible: "off" },
    countdown: { title: "La oferta termina en", endsAt: "", timeZone: "Europe/Madrid", afterEnd: "message", endMessage: "El plazo ha terminado.", buttonLabel: "", buttonUrl: "" },
    podcast: { title: "Escucha nuestro podcast", intro: "", coverUrl: "", coverAlt: "", episodes: [{ title: "Episodio 1", text: "De qué trata este episodio.", audioUrl: "" }] },
    tabs: { title: "", items: [{ label: "Primera pestaña", text: "Escribe aquí su contenido." }, { label: "Segunda pestaña", text: "Y aquí el de la segunda." }] },
    timeline: { title: "Cómo trabajamos", intro: "", items: [{ date: "Paso 1", title: "Hablamos", text: "Nos cuentas lo que necesitas." }, { date: "Paso 2", title: "Propuesta", text: "Te enviamos una propuesta clara." }, { date: "Paso 3", title: "En marcha", text: "Nos ponemos manos a la obra." }] },
    comparison: { title: "Compara las opciones", intro: "", plan1: "Básico", plan2: "Completo", plan3: "", cols: [{ name: "Básico", summary: "" }, { name: "Completo", summary: "" }], startOpen: "open", rows: [{ kind: "text", feature: "Primera característica", a: "sí", b: "sí", c: "" }, { kind: "text", feature: "Segunda característica", a: "no", b: "sí", c: "" }] },
    quote: { title: "Calcula tu cuota", intro: "", defaultPlan: "essential", visibleKeys: "", notice: "Nada se contrata automáticamente: el equipo revisa tu configuración y te confirma por escrito precio y condiciones", requestLabel: "Solicitar presupuesto", contractLabel: "Contratar" },
    configurator: { title: "Configura tu Elephant", intro: "", defaultPlan: "essential", visibleKeys: "", notice: "Nada se contrata automáticamente: el equipo revisa tu configuración y te confirma por escrito precio y condiciones", requestLabel: "Solicitar presupuesto", contractLabel: "Contratar", trialLabel: "Probar gratis 15 días", contractPath: "/contratacion", requestPath: "/contratacion", trialPath: "/prueba-gratuita" },
    icon: { icon: "star", label: "", alt: "", linkUrl: "", size: "m", align: "center", shape: "circle", color: "brand" },
    spacer: { size: "m", mobileSize: "same" },
    breadcrumbs: { separator: "chevron" },
    button_group: { align: "center", items: [{ label: "Contacta con nosotros", url: "/contacto", variant: "primary" }, { label: "Saber más", url: "/contacto", variant: "outline" }] },
    accordion: { title: "", items: [{ title: "Primer apartado", text: "Escribe aquí su contenido." }, { title: "Segundo apartado", text: "Y aquí el del segundo." }], firstOpen: "on", exclusive: "off" },
    products: { title: "Nuestros productos", intro: "", categorySlug: "", limit: "4", buttonLabel: "Ver toda la tienda", layout: "grid", cardLabel: "", requestLabel: "", firstSlugs: "", emptyText: "" },
    blog_posts: { title: "Últimas entradas", intro: "", limit: "3", showExcerpt: "on", buttonLabel: "Ver todas las entradas", layout: "grid" },
    slideshow: {
      slides: [newSlide("Tu titular principal", "Explica en una frase qué ofreces y a quién"), newSlide("Segunda diapositiva", "Destaca un servicio, una promoción o una novedad")],
      height: "l",
      transition: "slide",
      autoplay: "on",
      interval: "6",
      arrows: "on",
      dots: "on",
      overlay: "medium",
      zoom: "off",
      zoomAmount: "9",
      zoomSeconds: "20",
    },
    collection_list: { title: "", intro: "", collection: "", typeField: "", modeField: "", groupByCategory: "off", sort: "", maxItems: "60", pageSize: "12", layout: "grid", buttonLabel: "Ver ficha", showIndex: "off" },
    filter_list: { title: "Todo lo que ofrecemos", intro: "", typeLabel: "Tipo", modeLabel: "Modalidad", layout: "grid", showIndex: "off", startOpen: "open", anchorPrefix: "", items: [{ group: "Primer grupo", title: "Primer elemento", text: "Describe aquí el elemento.", linkUrl: "", linkLabel: "", type: "", mode: "", tags: "" }] },
    map: { title: "Dónde estamos", source: "sede", locationSlug: "", embedUrl: "", address: "", linkUrl: "", linkLabel: "", height: "m" },
    carousel: { title: "", images: [], perView: "3", autoplay: "off", lightbox: "on" },
    cards: {
      title: "Lo que ofrecemos",
      intro: "",
      layout: "grid",
      columns: "3",
      variant: "standard",
      items: [newCard("Primera tarjeta"), newCard("Segunda tarjeta"), newCard("Tercera tarjeta")],
    },
    form: {
      title: "Pide información",
      intro: "Rellena el formulario y te responderemos lo antes posible.",
      fields: [
        newFormField("text", "Nombre", { required: "on", role: "name", width: "half" }),
        newFormField("email", "Correo electrónico", { required: "on", role: "email", width: "half" }),
        newFormField("phone", "Teléfono", { role: "phone" }),
        newFormField("textarea", "Mensaje"),
      ],
      submitLabel: "Enviar",
      successMessage: "¡Gracias! Hemos recibido tu mensaje y te responderemos lo antes posible.",
      redirectUrl: "",
      consent: "on",
      errorMessage: "",
      consentText: "",
      marketingConsent: "off",
      marketingConsentText: "",
      notifyOwner: "off",
      captcha: "off",
    },
    page_accent: { color: "" },
    floating: { label: "Contacto", url: "/contacto", icon: "message", side: "right", offset: "low", showAfter: "300", hideOnMobile: "no", shape: "pill", dismissible: "off" },
    pricebox: { title: "Nombre de la oferta", state: "available", price: "49 €", periodicity: "monthly", buttonLabel: "Lo quiero", buttonUrl: "/contacto", tone: "plain" },
    pricing: {
      title: "Tarifas",
      intro: "",
      plans: [
        { name: "Básico", price: "29 €", period: "al mes", description: "Para empezar", features: "Primera ventaja\nSegunda ventaja", buttonLabel: "Lo quiero", buttonUrl: "/contacto", highlighted: "off" },
        { name: "Completo", price: "49 €", period: "al mes", description: "El más elegido", features: "Todo lo del plan básico\nOtra ventaja\nOtra más", buttonLabel: "Lo quiero", buttonUrl: "/contacto", highlighted: "on" },
        { name: "A medida", price: "Consúltanos", period: "", description: "Para necesidades especiales", features: "Lo que necesites", buttonLabel: "Hablemos", buttonUrl: "/contacto", highlighted: "off" },
      ],
    },
    stats: {
      title: "",
      animate: "on",
      items: [
        { value: "15", suffix: "años", label: "de experiencia" },
        { value: "2500", suffix: "+", label: "clientes atendidos" },
        { value: "98", suffix: "%", label: "repetirían" },
      ],
    },
    logos: { title: "Confían en nosotros", logos: [], grayscale: "on" },
    upcoming_dates: { title: "Próximas fechas", intro: "", productSlug: "", categorySlug: "", limit: "6", emptyText: "", layout: "classic" },
    contribution: {
      eyebrow: "Aportación voluntaria", title: "Gracias por tu apoyo", subtitle: "Si quieres agradecerlo, puedes hacerlo aquí con total libertad.",
            body: "Si has compartido con nosotros un momento valioso y sientes el deseo de agradecerlo con una aportación económica, hemos creado este espacio para ti.\n\nPuedes elegir libremente la cantidad que consideres adecuada, sin ninguna obligación.\n\nCada gesto se recibe con sincero agradecimiento y nos ayuda a seguir adelante con nuestro trabajo.\n\nGracias por tu confianza.",
      signature: "Con gratitud,\nTu nombre", imageUrl: "", imageAlt: "", ctaLabel: "Quiero realizar una aportación", formTitle: "Tu aportación",
      amounts: "20, 50, 100, 150", otherLabel: "Otro importe", otherPlaceholder: "Importe en €", nameLabel: "Tu nombre", emailLabel: "Tu correo electrónico",
      messageLabel: "Mensaje personal (opcional)", messagePlaceholder: "Si quieres, escríbeme unas palabras", payLabel: "Aportar {amount}", payLabelEmpty: "Elige un importe",
      note: "Pago único y seguro con Stripe. No necesitas crear una cuenta. Es una aportación voluntaria: no es una reserva ni una compra.",
      cancelledMessage: "El pago no se ha completado. No se ha cobrado nada; puedes intentarlo de nuevo cuando quieras.",
      invalidAmountMessage: "Introduce un importe válido (a partir de 0,50 €).", invalidDataMessage: "Escribe tu nombre y un correo electrónico válido.",
      errorMessage: "No hemos podido iniciar el pago. Inténtalo de nuevo en unos minutos.", unavailableMessage: "Las aportaciones aún no están disponibles. Vuelve a intentarlo más adelante.",
    },
    newsletter: {
      eyebrow: "Newsletter", title: "Recibe nuestras novedades", intro: "Suscríbete y te contaremos lo más interesante directamente en tu correo.",
      emailLabel: "Tu correo electrónico", emailPlaceholder: "tu@correo.com", buttonLabel: "Quiero recibir la newsletter",
      consentText: "Quiero recibir la newsletter semanal y acepto la política de privacidad. Puedo darme de baja en cualquier momento.", privacyLabel: "Política de privacidad",
      successMessage: "¡Gracias! Te hemos enviado un correo para confirmar tu inscripción.", invalidEmailMessage: "Introduce un correo electrónico válido.",
      noConsentMessage: "Para inscribirte tienes que aceptar el consentimiento.", errorMessage: "No hemos podido completar la inscripción. Inténtalo de nuevo en unos minutos.", tone: "soft",
    },
    legal_doc: {
      title: "[EJEMPLO] Título del documento", versionLabel: "Versión", versionCode: "", updatedLabel: "Última actualización", updatedAt: "",
      html: "<h2>[EJEMPLO] Primer apartado</h2><p>[EJEMPLO: sustituye este texto por el documento revisado por tu asesoría. Este bloque no contiene ningún texto legal.]</p><h2>[EJEMPLO] Segundo apartado</h2><h3>[EJEMPLO] Subapartado</h3><p>[EJEMPLO: texto de relleno.]</p>",
      tocTitle: "Contenido", tocLevels: "h2", relatedTitle: "Otros documentos", related: [],
    },
    trial_signup: {
      mode: "signup",
      eyebrow: "Prueba gratuita", title: "Prueba la plataforma 15 días, sin tarjeta", intro: "Crea tu empresa, verifica tu correo y empieza a usarla. Sin cargos ni compromiso.",
      fullNameLabel: "Nombre y apellidos", emailLabel: "Correo electrónico de trabajo", emailHint: "Te enviaremos un enlace para verificarlo.", companyLabel: "Nombre comercial o empresa",
      sectorLabel: "Sector", sectorPlaceholder: "Elige tu sector", countryLabel: "País", phoneLabel: "Teléfono (opcional)",
      buttonLabel: "Crear mi prueba gratuita", consentText: "Acepto la política de privacidad y las condiciones de la prueba gratuita.", privacyLabel: "Política de privacidad", termsLabel: "Condiciones de la prueba", termsUrl: "",
      marketingText: "Quiero recibir novedades y ofertas (opcional, puedes darte de baja cuando quieras).", termsVersion: "2026-10-21", privacyVersion: "2026-12-11",
      successTitle: "Revisa tu correo", successMessage: "Si los datos son correctos, recibirás un correo con un enlace para verificar la dirección y empezar la prueba. Mira también en la carpeta de correo no deseado.",
      invalidMessage: "Revisa los datos: no los hemos podido aceptar. Usa un correo permanente (no temporal) y escribe tu nombre completo.",
      closedMessage: "El registro automático de la prueba no está disponible ahora mismo. Escríbenos y te abrimos la prueba con alta asistida.",
      rateLimitedMessage: "Has hecho varios intentos seguidos. Vuelve a intentarlo dentro de un rato; tus datos siguen aquí.",
      errorMessage: "No hemos podido registrar la prueba ahora mismo. Tus datos siguen aquí: vuelve a intentarlo en unos segundos.",
      fallbackLabel: "Solicitar la prueba por otra vía", fallbackUrl: "",
      sectors: "", resendWaitSeconds: "60", originTag: "",
      networkMessage: "No hemos podido conectar. Comprueba tu conexión; tus datos siguen aquí y puedes reintentarlo.",
      unreadableMessage: "No hemos podido confirmar el registro. Antes de repetirlo, revisa tu correo (y la carpeta de no deseado): puede que ya esté hecho.",
      waitText: "Podrás reintentarlo en {seconds} s.",
      checkingText: "Comprobando tu enlace…", readyTitle: "¡Tu prueba está lista!", readyText: "Hemos verificado tu correo y preparado tu entorno. Te hemos enviado un correo con el acceso.", readyLinkLabel: "Tu plataforma:", readyEndsText: "La prueba termina el {date}.",
      pendingTitle: "Estamos preparando tu entorno", pendingText: "Tu correo está verificado. Tu plataforma se está creando y te avisaremos por correo en cuanto esté lista.",
      invalidLinkTitle: "Este enlace no es válido o ha caducado", invalidLinkText: "Puedes pedir un enlace nuevo con tu correo.", resendLabel: "Enviarme otro enlace", resendDone: "Si hay una solicitud pendiente con esa dirección, te hemos enviado un enlace nuevo.",
      tone: "soft",
    },
    site_reviews: {
      eyebrow: "", title: "Lo que dicen nuestros clientes", intro: "", limit: "6", emptyText: "",
      showForm: "on", formTitle: "Deja tu opinión", nameLabel: "Tu nombre", emailLabel: "Tu correo (opcional, no se publica)", ratingLabel: "Valoración (opcional)",
      bodyLabel: "Tu opinión", consentText: "Acepto que mi opinión se publique en la web con mi nombre, una vez revisada, y la política de privacidad.", privacyLabel: "Política de privacidad",
      buttonLabel: "Enviar mi opinión", successMessage: "¡Gracias! Hemos recibido tu opinión; se publicará cuando la hayamos revisado.",
      noConsentMessage: "Para enviar tu opinión tienes que aceptar que se publique.", errorMessage: "No hemos podido enviar tu opinión. Revisa los datos e inténtalo de nuevo.",
    },
    // Las columnas nacen vacías aquí; createSection (shared/studio/tree.ts) las llena al insertarla
    section: { layout: "1-1", gap: "m", valign: "top", mobile: "stack", tablet: "auto", width: "normal", vspace: "normal", composition: "default", columns: [{ blocks: [] }, { blocks: [] }] },
    global_ref: { globalKey: "", accent: "auto" },
    modal: {
      slug: "ventana", title: "Título de la ventana", imageUrl: "", imageAlt: "", size: "m", align: "left",
      closeLabel: "Cerrar", showClose: "on", closeOnOverlay: "on", closeOnEsc: "on",
      autoOpen: "off", autoDelay: "5", rememberOption: "on", rememberLabel: "No volver a mostrar", rememberDays: "30",
      columns: [{ blocks: [{ id: newBlockId(), type: "text", data: { title: "", html: "<p>Escribe aquí el contenido de la ventana. Puedes añadir texto, imágenes, botones o un formulario.</p>", align: "left" } }] }],
    },
  };
  return structuredCloneSafe(d[type]) as BlockDataMap[K];
}

/** Diapositiva nueva con textos genéricos para adaptar. */
export function newSlide(title = "Nueva diapositiva", text = "Escribe aquí el texto de la diapositiva"): SlideItem {
  return { imageUrl: "", mobileImageUrl: "", imageAlt: "", eyebrow: "", title, text, buttonLabel: "Más información", buttonUrl: "/contacto", button2Label: "", button2Url: "", align: "left", valign: "center", focus: "center" };
}

/** Campo de formulario nuevo. */
export function newFormField(kind: FormFieldKind = "text", label = "Nuevo campo", extra: Partial<FormFieldItem> = {}): FormFieldItem {
  return { kind, label, placeholder: "", options: "", required: "off", role: "none", width: "full", value: "", showIf: "", showValue: "", help: "", accept: "pdf,jpg", maxMb: "5", widthTablet: "auto", widthMobile: "auto", ...extra };
}

/** Campos de los que puede depender otro: los de opciones y la casilla de sí/no. */
export const CONDITION_KINDS: readonly FormFieldKind[] = ["select", "radio", "multi", "checkbox"];

/** Respuestas posibles de un campo del que depende otro (para elegir la condición). */
export function conditionAnswers(f: Pick<FormFieldItem, "kind" | "options">): string[] {
  if (f.kind === "checkbox") return ["Sí", "No"];
  return Array.from(new Set(f.options.split(/\r?\n/).map((o) => o.trim()).filter(Boolean))).slice(0, 50);
}

/**
 * Qué campos se muestran con las respuestas dadas (claves «f0», «f1»…). La misma regla en la web y en el servidor:
 * un campo oculto no es obligatorio y su respuesta no se envía. Si la condición apunta a un campo que ya no existe
 * (se renombró o se quitó), el campo se muestra.
 */
export function formFieldVisibility(fields: Pick<FormFieldItem, "kind" | "label" | "showIf" | "showValue">[], values: Record<string, unknown>): boolean[] {
  const visible: boolean[] = [];
  fields.forEach((f, i) => {
    const ref = (f.showIf ?? "").trim();
    const j = ref ? fields.findIndex((g, gi) => gi < i && g.label.trim() === ref && CONDITION_KINDS.includes(g.kind)) : -1;
    if (j < 0) return void visible.push(true);
    if (!visible[j]) return void visible.push(false);
    const v = values[`f${j}`];
    const want = (f.showValue ?? "").trim();
    if (fields[j].kind === "checkbox") visible.push((v === true || v === "on" || v === "true") === (want !== "No"));
    else if (fields[j].kind === "multi") visible.push(Array.isArray(v) && v.includes(want));
    else visible.push(typeof v === "string" && v.trim() === want);
  });
  return visible;
}

/** Tarjeta nueva con textos genéricos para adaptar. */
export function newCard(title = "Nueva tarjeta"): CardItem {
  return { imageUrl: "", imageAlt: "", title, text: "Describe en una o dos frases lo que quieres destacar.", buttonLabel: "", buttonUrl: "", imageFocus: "center", badge: "", meta: "", priceLabel: "", price: "", priceNote: "", button2Label: "", button2Url: "", iconUrl: "", overlayColor: "", overlayOpacity: "60", backTitle: "", backText: "", backImageUrl: "", backImageAlt: "", backIconUrl: "", backButtonLabel: "", backButtonUrl: "" };
}

/** Bloques con botones: solo en ellos tiene sentido calcular el color del texto del botón. */
export const BUTTON_BLOCK_TYPES: readonly BlockType[] = ["hero", "button", "button_group", "columns", "cta", "countdown", "products", "blog_posts", "newsletter", "contact_form", "form", "pricing", "cards", "slideshow"];

/**
 * Diseño de un bloque recién añadido (ST-08): el texto del botón sale «Automático» (blanco u oscuro, el de más contraste con el color de marca).
 * Solo vale para altas nuevas: los bloques ya guardados conservan su valor («Sin cambios» si nunca se tocó), y la persona puede cambiarlo en el inspector.
 */
export function newBlockStyle(type: BlockType): BlockStyle | undefined {
  return BUTTON_BLOCK_TYPES.includes(type) ? { ...DEFAULT_BLOCK_STYLE, btnText: "auto" } : undefined;
}

export function createBlock<K extends BlockType>(type: K, data?: Partial<BlockDataMap[K]>): BlockOf<K> {
  const style = newBlockStyle(type);
  return { id: newBlockId(), type, data: { ...defaultBlockData(type), ...(data ?? {}) }, ...(style ? { style } : {}) } as unknown as BlockOf<K>;
}

/** Copia de un bloque con otro identificador (duplicar). */
export function duplicateBlock(b: PageBlock): PageBlock {
  return duplicateBlocks([b])[0];
}

/**
 * Copia de varios bloques a la vez (página entera, diseño guardado): los efectos que apuntan de uno a otro siguen
 * apuntando a la copia; los que apuntan fuera de lo copiado se quedan como estaban.
 */
export function duplicateBlocks(blocks: readonly PageBlock[]): PageBlock[] {
  const ids = new Map<string, string>();
  return remapEffects(blocks.map((b) => copyBlock(b, ids)), ids).map((b) => remapCopiedVec(b, ids));
}

/** Los gráficos de la copia apuntan a los bloques de la copia; lo que quedó fuera de lo copiado no se toca. */
function remapCopiedVec(b: PageBlock, ids: Map<string, string>): PageBlock {
  const next = b.vec ? ({ ...b, vec: remapVecIds(b.vec, (id) => ids.get(id)) } as PageBlock) : b;
  if (next.type !== "section" && next.type !== "modal") return next;
  return { ...next, data: { ...next.data, columns: next.data.columns.map((c) => ({ blocks: c.blocks.map((x) => remapCopiedVec(x, ids)) })) } } as PageBlock;
}

function copyBlock(b: PageBlock, ids: Map<string, string>): PageBlock {
  const id = newBlockId();
  ids.set(b.id, id);
  const inner = (x: PageBlock) => copyBlock(x, ids);
  const data = structuredCloneSafe(b.data) as PageBlock["data"];
  // Los módulos de dentro de una sección también reciben identificadores nuevos
  if (b.type === "section") (data as BlockDataMap["section"]).columns = (data as BlockDataMap["section"]).columns.map((c) => ({ blocks: c.blocks.map(inner) }));
  if (b.type === "modal") {
    const m = data as BlockDataMap["modal"];
    m.columns = m.columns.map((c) => ({ blocks: c.blocks.map(inner) }));
    // El identificador del enlace es único en la página: la copia lleva otro
    m.slug = `${m.slug}-copia`.slice(0, 40).replace(/-+$/, "");
  }
  return { ...b, id, data, ...(b.effects ? { effects: structuredCloneSafe(b.effects) } : {}), ...(b.style ? { style: structuredCloneSafe(b.style) } : {}), ...(b.parts ? { parts: structuredCloneSafe(b.parts) } : {}), ...(b.look ? { look: structuredCloneSafe(b.look) } : {}) } as PageBlock;
}

// ─── Textos editables sobre la página ─────────────────────────────────────────

/**
 * Clave de un texto que se edita sobre la página: un campo del bloque (`title`) o el campo de un elemento de una
 * lista (`items.2.title`). Solo se leen y escriben textos que ya existen; cualquier otra clave se ignora.
 */
const TEXT_PATH_RE = /^([a-zA-Z][a-zA-Z0-9]{0,39})(?:\.(\d{1,2})\.([a-zA-Z][a-zA-Z0-9]{0,39}))?$/;

export function readBlockText(data: unknown, key: string): string | undefined {
  const m = TEXT_PATH_RE.exec(key);
  if (!m || !data || typeof data !== "object") return undefined;
  const top = (data as Record<string, unknown>)[m[1]];
  if (m[2] === undefined) return typeof top === "string" ? top : undefined;
  const item = Array.isArray(top) ? top[Number(m[2])] : undefined;
  const v = item && typeof item === "object" ? (item as Record<string, unknown>)[m[3]] : undefined;
  return typeof v === "string" ? v : undefined;
}

/** Copia de `data` con ese texto cambiado (o `data` tal cual si la clave no apunta a un texto existente). */
export function writeBlockText<T>(data: T, key: string, value: string): T {
  if (readBlockText(data, key) === undefined) return data;
  const m = TEXT_PATH_RE.exec(key)!;
  const d = data as Record<string, unknown>;
  if (m[2] === undefined) return (m[1] === "title" || m[1] === "titleRich" ? setTitleField(d, m[1], value) : { ...d, [m[1]]: value }) as T;
  const list = (d[m[1]] as Record<string, unknown>[]).slice();
  const i = Number(m[2]);
  list[i] = { ...list[i], [m[3]]: value };
  return { ...d, [m[1]]: list } as T;
}

function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

// ─── Dirección de la página ────────────────────────────────────────────────────

import { pathProblem } from "./studio/pagePaths";
import { setTitleField } from "./studio/titleRuns";
export const PAGE_SLUG_RE = /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/;

/** Dirección a partir del título: minúsculas, sin tildes y con guiones. */
export function slugFromTitle(title: string): string {
  return title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
}

/** Portada: la página «inicio» (o la que la empresa elija como portada) se sirve en «/». */
export const HOME_SLUG = "inicio";
/** Ajuste de la empresa con la página elegida como portada (vacío = «inicio»). */
export const HOME_PAGE_SETTING_KEY = "site_home_page";

/**
 * Direcciones que ya usa la web o el panel (tienda, presupuesto, acceso…): una página con esa dirección no se vería.
 * «contacto» sí se permite: si la empresa tiene su página «contacto» publicada, se muestra en lugar del formulario
 * genérico. Los textos legales tienen su propia dirección.
 */
export const RESERVED_PAGE_SLUGS: readonly string[] = [
  "admin", "api", "login", "blog", "tienda", "checkout", "carrito", "presupuesto", "propuesta", "reserva", "canjear-cupon",
  "verificar-bono", "solicitar-anulacion", "establecer-contrasena", "nueva-contrasena", "recuperar-contrasena", "empleado",
  "gestoria", "registrar-gasto", "partner", "supplier", "pagina", "galeria", "ubicaciones", "colegios", "grupos",
  "experiencias", "hotel", "spa", "restaurantes", "lego-packs", "privacidad", "cookies", "404", "vista-previa", "assets",
  "uploads", "sitemap", "robots", "comunidad", "mi-formacion",
];

/** Por qué no vale una dirección (texto para la persona), o null si vale. No comprueba duplicados. */
export function pageSlugProblem(slug: string): string | null {
  if (!slug) return "Indica la dirección de la página";
  // ES-023: direcciones con niveles (`servicios/consultoria`); el primer nivel no puede ser una dirección reservada
  if (slug.includes("/")) return pathProblem(slug, { reserved: RESERVED_PAGE_SLUGS });
  if (!PAGE_SLUG_RE.test(slug)) return "Usa solo minúsculas sin tildes, números y guiones (por ejemplo, quienes-somos)";
  if (RESERVED_PAGE_SLUGS.includes(slug)) return "Esa dirección ya la usa otra parte de tu web. Elige otra";
  return null;
}

/** Recomendaciones de longitud para buscadores. */
export const SEO_LIMITS = { title: 60, description: 160 } as const;

// ─── Plantillas iniciales ─────────────────────────────────────────────────────

export const PAGE_TEMPLATES = [
  { key: "blank", label: "En blanco", description: "Empieza con un título y un texto" },
  { key: "services", label: "Página de servicios", description: "Cabecera, tus servicios en secciones y un botón de contacto" },
  { key: "about", label: "Quiénes somos", description: "Vuestra historia, el equipo y por qué elegiros" },
  { key: "contact", label: "Contacto", description: "Datos de contacto y formulario que llega a tu CRM" },
  // Páginas completas con los módulos y el diseño de Elephant Studio
  { key: "home", label: "Inicio completo", description: "Presentación, ventajas, quiénes sois en columnas, cifras, opiniones, preguntas y contacto" },
  { key: "landing", label: "Página de campaña", description: "Titular con fondo degradado, ventajas, tarifas, opiniones y llamada a la acción" },
  { key: "pricing", label: "Tarifas", description: "Tus planes o precios, preguntas frecuentes y un botón de contacto" },
  { key: "faq", label: "Preguntas frecuentes", description: "Respuestas a las dudas habituales y formulario para lo demás" },
  { key: "modal-cards", label: "Fichas en ventana", description: "Tarjetas cuyo botón abre la ficha completa en una ventana emergente" },
] as const;
export type PageTemplateKey = (typeof PAGE_TEMPLATES)[number]["key"];

/** Bloque con diseño propio (el resto, el de serie). */
const styled = <B extends PageBlock>(b: B, style: Partial<BlockStyle>): B => ({ ...b, style: { ...(b.style ?? DEFAULT_BLOCK_STYLE), ...style } });

/** Sección con columnas ya rellena (las plantillas no dependen del editor). */
function sectionWith(layout: SectionLayout, columns: PageBlock[][], data: Partial<Omit<BlockDataMap["section"], "layout" | "columns">> = {}): BlockOf<"section"> {
  const s = createBlock("section");
  return { ...s, data: { ...s.data, ...data, layout, columns: columns.map((blocks) => ({ blocks })) } };
}

/** Cifras de ejemplo neutras (la empresa pone las suyas). */
const exampleStats = () => [
  { value: "10", suffix: "+", label: "años trabajando" },
  { value: "500", suffix: "+", label: "clientes atendidos" },
  { value: "24", suffix: "h", label: "para responderte" },
];

/** Bloques iniciales de una página nueva. Textos genéricos para que la empresa los adapte; nada inventado. */
export function templateBlocks(key: PageTemplateKey, title: string): PageBlock[] {
  const t = title.trim() || "Nueva página";
  switch (key) {
    case "home":
      return [
        createBlock("slideshow"),
        createBlock("features", { title: "Por qué elegirnos", columns: "3" }),
        sectionWith(
          "1-1",
          [
            [createBlock("text", { title: "Quiénes somos", html: "<p>Cuenta quiénes sois, cómo trabajáis y qué os diferencia. Dos o tres frases bastan.</p>" }), createBlock("button", { label: "Conócenos", url: "/contacto" })],
            [createBlock("image")],
          ],
          { valign: "center" },
        ),
        styled(createBlock("stats", { items: exampleStats() }), { background: "soft" }),
        createBlock("testimonials", { layout: "carousel" }),
        createBlock("faq"),
        styled(createBlock("cta"), { background: "gradient", gradient: "brand" }),
      ];
    case "landing":
      return [
        styled(createBlock("heading", { eyebrow: "Novedad", title: t, subtitle: "Explica en una frase qué ofreces y por qué merece la pena", level: "h1" }), {
          background: "gradient", gradient: "night", padTop: "l", padBottom: "l", headingSize: "xl",
        }),
        createBlock("features", { title: "Lo que incluye", columns: "3" }),
        createBlock("pricing"),
        styled(createBlock("testimonials"), { background: "soft" }),
        styled(createBlock("cta", { title: "¿Hablamos?", text: "Cuéntanos qué necesitas y te respondemos lo antes posible." }), { background: "gradient", gradient: "brand" }),
      ];
    case "pricing":
      return [
        createBlock("heading", { eyebrow: "Tarifas", title: t, subtitle: "Elige la opción que mejor encaja contigo", level: "h1" }),
        createBlock("pricing", { title: "" }),
        createBlock("faq", { title: "Dudas sobre las tarifas" }),
        styled(createBlock("cta", { title: "¿Necesitas algo a medida?", text: "Escríbenos y te preparamos una propuesta." }), { background: "brand" }),
      ];
    case "modal-cards": {
      // Cada tarjeta abre su ficha: el botón apunta a «#modal-<identificador>» de la ventana de esa ficha
      const fichas = [1, 2, 3].map((n) => ({
        slug: `ficha-${n}`,
        card: { ...newCard(`Ficha ${n}`), text: "Un resumen de una o dos frases. El detalle va en la ventana.", buttonLabel: "Ver ficha", buttonUrl: `#modal-ficha-${n}` },
      }));
      return [
        createBlock("heading", { title: t, subtitle: "Pulsa una tarjeta para ver su ficha completa", level: "h1" }),
        createBlock("cards", { title: "", columns: "3", items: fichas.map((f) => f.card) }),
        ...fichas.map((f, i) => ({
          ...createBlock("modal", {
            slug: f.slug,
            title: `Ficha ${i + 1}`,
            columns: [{ blocks: [createBlock("text", { html: "<p>Cuenta aquí el detalle: qué incluye, a quién va dirigido y cómo se pide.</p>" }), createBlock("button", { label: "Pide información", url: "/contacto" })] }],
          }),
        })),
      ];
    }
    case "faq":
      return [
        createBlock("heading", { title: t, subtitle: "Las respuestas a las preguntas que más nos hacen", level: "h1" }),
        createBlock("faq", { title: "" }),
        sectionWith(
          "1-2",
          [
            [createBlock("text", { title: "¿No encuentras tu respuesta?", html: "<p>Escríbenos y te contestamos lo antes posible.</p><ul><li>Teléfono: {{telefono}}</li><li>Correo electrónico: {{email}}</li></ul>" })],
            [createBlock("contact_form", { title: "" })],
          ],
          { valign: "top" },
        ),
      ];
    case "services":
      return [
        createBlock("hero", { title: t, subtitle: "Explica en una frase qué ofreces y a quién", buttonLabel: "Pide información", buttonUrl: "/contacto" }),
        createBlock("text", { title: "Lo que hacemos", html: "<p>Presenta tus servicios: qué problema resuelves y cómo trabajas con tus clientes.</p>" }),
        createBlock("columns", { title: "Primer servicio", html: "<p>Describe este servicio: en qué consiste y qué incluye.</p><ul><li>Ventaja principal</li><li>Otra ventaja</li></ul>", imagePosition: "right" }),
        createBlock("columns", { title: "Segundo servicio", html: "<p>Describe este servicio: en qué consiste y qué incluye.</p>", imagePosition: "left" }),
        createBlock("button", { label: "Pide información", url: "/contacto" }),
      ];
    case "about":
      return [
        createBlock("text", { title: t, html: "<p>Cuenta quiénes sois, desde cuándo trabajáis y qué os diferencia.</p>" }),
        createBlock("columns", { title: "Nuestra historia", html: "<p>Explica cómo empezó tu empresa y hacia dónde va.</p>", imagePosition: "right" }),
        createBlock("text", { title: "Por qué elegirnos", html: "<ul><li>Primer motivo</li><li>Segundo motivo</li><li>Tercer motivo</li></ul>" }),
        createBlock("button", { label: "Contacta con nosotros", url: "/contacto" }),
      ];
    case "contact":
      return [
        createBlock("text", { title: t, html: "<p>¿Tienes alguna pregunta? Escríbenos y te responderemos lo antes posible.</p><ul><li>Teléfono: {{telefono}}</li><li>Correo electrónico: {{email}}</li><li>Dirección: {{direccion}}</li></ul>" }),
        createBlock("contact_form", {}),
      ];
    default:
      return [createBlock("text", { title: t, html: "<p>Escribe aquí el contenido de tu página.</p>" })];
  }
}

/** Texto de la casilla de privacidad de los formularios si la empresa no escribe uno propio (E-7). */
export const DEFAULT_FORM_CONSENT_TEXT = "He leído y acepto la política de privacidad.";
/** Casilla comercial opcional de un formulario (CAP-07): texto de serie si la empresa no escribe el suyo. */
export const DEFAULT_FORM_MARKETING_TEXT = "Quiero recibir novedades comerciales por correo (opcional; puedes darte de baja cuando quieras).";
/** Mensajes por defecto de los formularios (la empresa puede sustituirlos; cadenas separadas para traducirlas). */
export const DEFAULT_FORM_ERROR_MESSAGE = "No hemos podido enviar el formulario. Inténtalo de nuevo en unos minutos.";
