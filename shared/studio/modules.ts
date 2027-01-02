/**
 * Elephant Studio: registro de módulos del constructor visual.
 *
 * Cada módulo declara aquí su nombre, su familia, su icono, la capacidad de la licencia que necesita y el ESQUEMA de
 * sus campos. Con ese esquema:
 *   - el inspector del editor pinta sus formularios sin código propio por módulo;
 *   - el servidor valida y sanea lo que se guarda (server/_core/pageBlocks.ts, `normalizeBySchema`);
 *   - el lienzo sabe qué textos se pueden editar directamente sobre la página (`inline`).
 * El aspecto de cada módulo está en client/src/components/site/PageBlocksView.tsx, el mismo componente para el
 * editor, la vista previa y la web publicada.
 *
 * Añadir un módulo: su tipo y sus datos en shared/pageBlocks.ts (BLOCK_TYPES, BlockDataMap, defaultBlockData), su
 * entrada aquí y su componente en PageBlocksView. Nada más: ni el editor ni el servidor cambian.
 */
import { FORM_FILE_FORMATS, FORM_FILE_SIZES } from "../formFiles";
import { BLOCK_CATALOG, DEFAULT_BLOCK_STYLE, createBlock, type BlockType, type PageBlock } from "../pageBlocks";
import { COUNTDOWN_ZONES } from "./countdown";
import { TAB_PARTS } from "./tabParts";
import { overlaySpotOptions } from "./overlaySpot";
import { TAB_FALLBACK_MODES, TAB_SELECTOR_HIDDEN } from "./tabResponsive";
export { TAB_PARTS, TAB_PARTS_DEFAULT } from "./tabParts";

export type FieldDef = FieldDefBase & {
  /** Dentro de una lista: solo se muestra en los elementos cuyo `kind` es este */
  onlyKind?: string;
  /** Igual que `onlyKind`, para varios tipos: solo se muestra en los elementos cuyo `kind` es uno de estos */
  onlyKinds?: readonly string[];
  /** Solo se muestra cuando otra opción del bloque tiene este valor (no cambia lo que se guarda) */
  onlyWhen?: { key: string; value: string };
  /** Dentro de una lista: valor de la columna N (desde 0) de la lista `cols` del bloque; solo se muestra si esa columna existe y se titula con su nombre */
  colCell?: number;
};
type FieldDefBase =
  | { key: string; label: string; kind: "text"; optional?: boolean; sparse?: boolean; max: number; multiline?: boolean; inline?: boolean; hint?: string; placeholder?: string; advanced?: boolean; /** ES-013: código SVG; se sanea por lista blanca al guardar (vacío si no es seguro) */ svg?: boolean }
  | { key: string; label: string; kind: "rich"; inline?: boolean; advanced?: boolean; optional?: boolean; /** BE-05: titular con fragmentos (HTML en línea, siempre dentro de un único H1-H6) */ headline?: boolean }
  | { key: string; label: string; kind: "image"; altKey?: string; sparse?: boolean; optional?: boolean; advanced?: boolean }
  | { key: string; label: string; kind: "link"; hint?: string; optional?: boolean; sparse?: boolean; advanced?: boolean }
  | { key: string; label: string; kind: "select"; optional?: boolean; sparse?: boolean; options: ReadonlyArray<{ value: string; label: string }>; hint?: string; advanced?: boolean }
  | { key: string; label: string; kind: "icon"; advanced?: boolean }
  /** Color #rrggbb; vacío = el de serie */
  | { key: string; label: string; kind: "color"; optional?: boolean; hint?: string; advanced?: boolean }
  /** Fecha y hora sin zona (la zona va en otro campo) */
  | { key: string; label: string; kind: "datetime"; hint?: string; advanced?: boolean }
  | { key: string; label: string; kind: "category"; advanced?: boolean }
  /** Origen del precio de un plan: escrito a mano o enlazado al catálogo publicado (`priceRefPlan`, `priceRefTariff`, `priceRefV`) */
  | { key: string; label: string; kind: "priceRef"; optional?: boolean; sparse?: boolean; advanced?: boolean }
  /** Elección sobre el catálogo de la fuente elegida en el bloque (cotizador y configurador): un plan, varios planes, productos o métricas. Se guardan las claves. */
  | { key: string; label: string; kind: "quoteCatalog"; pick: "plan" | "plans" | "items" | "metrics"; optional?: boolean; max: number; hint?: string; advanced?: boolean }
  /** Un producto de la tienda (se guarda su dirección, «slug»; vacío = todos) */
  | { key: string; label: string; kind: "product"; advanced?: boolean }
  | { key: string; label: string; kind: "images"; max: number; advanced?: boolean }
  /** Fotos y vídeos mezclados (carrusel) */
  | { key: string; label: string; kind: "media"; max: number; advanced?: boolean }
  /** Una sede de la empresa (se guarda su dirección, «slug»; vacío = la primera con mapa) */
  | { key: string; label: string; kind: "location"; advanced?: boolean }
  /** Una colección de Studio (se guarda su nombre interno, «slug») */
  | { key: string; label: string; kind: "collection"; advanced?: boolean }
  /** Un campo de selección de la colección elegida en `collectionKey` (se guarda su clave; vacío = ninguno) */
  | { key: string; label: string; kind: "collectionField"; collectionKey: string; hint?: string; advanced?: boolean }
  | { key: string; label: string; kind: "list"; optional?: boolean; /** BE-07: cada elemento admite apariencia propia (`app`: fondo, degradado, imagen, superposición, borde, radio, sombra, texto) */ appearance?: boolean; /** La apariencia de cada elemento admite relleno, alto mínimo y ancho propios */ measures?: boolean; max: number; itemLabel: string; fields: FieldDef[]; newItem: Record<string, string>; advanced?: boolean; big?: boolean; addKinds?: ReadonlyArray<{ label: string; item: Record<string, string> }> }
  /** Dentro de una lista: otro elemento anterior de la misma lista (por su pregunta), del que depende este */
  | { key: string; label: string; kind: "fieldRef"; advanced?: boolean }
  /** Dentro de una lista: una de las respuestas del elemento elegido en `refKey` */
  | { key: string; label: string; kind: "fieldValue"; refKey: string; advanced?: boolean }
  /** Varias casillas; se guarda como valores separados por comas */
  /** ES-039: colores por estado (normal, ratón, activo, foco) y dispositivo; una sola cadena compacta (shared/studio/tabStates.ts) */
  | { key: string; label: string; kind: "stateColors"; optional?: boolean; sparse?: boolean; hint?: string; advanced?: boolean }
  | { key: string; label: string; kind: "order"; options: ReadonlyArray<{ value: string; label: string }>; optional?: boolean; sparse?: boolean; hint?: string; advanced?: boolean }
  | { key: string; label: string; kind: "checks"; options: ReadonlyArray<{ value: string; label: string }>; hint?: string; advanced?: boolean };

export const MODULE_FAMILIES = [
  { key: "estructura", label: "Estructura" },
  { key: "basicos", label: "Básicos" },
  { key: "secciones", label: "Secciones" },
  { key: "contenido", label: "Contenido" },
  { key: "marketing", label: "Marketing" },
  { key: "comercio", label: "Comercio" },
] as const;
export type ModuleFamily = (typeof MODULE_FAMILIES)[number]["key"];

export interface ModuleDef {
  type: BlockType;
  label: string;
  description: string;
  family: ModuleFamily;
  /** Nombre del icono (client/src/components/admin/studio/icons.ts) */
  icon: string;
  /** Capacidad de la licencia que necesita (shared/adminNav.ts); sin ella el módulo no se ofrece */
  capability?: string;
  /** Palabras para el buscador de la biblioteca */
  keywords: string;
  fields: FieldDef[];
  /** Explicación que el inspector muestra bajo los campos */
  note?: string;
}

/** Iconos que puede llevar cada ventaja o servicio. */
export const FEATURE_ICONS = [
  { value: "sparkles", label: "Destello" },
  { value: "check", label: "Visto bueno" },
  { value: "star", label: "Estrella" },
  { value: "heart", label: "Corazón" },
  { value: "shield", label: "Escudo" },
  { value: "clock", label: "Reloj" },
  { value: "truck", label: "Envío" },
  { value: "users", label: "Personas" },
  { value: "phone", label: "Teléfono" },
  { value: "map", label: "Ubicación" },
  { value: "leaf", label: "Hoja" },
  { value: "award", label: "Premio" },
  { value: "zap", label: "Rayo" },
  { value: "smile", label: "Sonrisa" },
  { value: "calendar", label: "Calendario" },
  { value: "wallet", label: "Precio" },
  { value: "tag", label: "Etiqueta" },
  { value: "crown", label: "Corona" },
  { value: "usercog", label: "Asesor" },
  { value: "mail", label: "Correo" },
  { value: "globe", label: "Mundo" },
  { value: "home", label: "Casa" },
  { value: "briefcase", label: "Maletín" },
  { value: "graduation", label: "Formación" },
  { value: "book", label: "Libro" },
  { value: "camera", label: "Cámara" },
  { value: "music", label: "Música" },
  { value: "coffee", label: "Café" },
  { value: "utensils", label: "Cubiertos" },
  { value: "car", label: "Coche" },
  { value: "plane", label: "Avión" },
  { value: "bike", label: "Bicicleta" },
  { value: "mountain", label: "Montaña" },
  { value: "waves", label: "Olas" },
  { value: "sun", label: "Sol" },
  { value: "moon", label: "Luna" },
  { value: "flame", label: "Llama" },
  { value: "gift", label: "Regalo" },
  { value: "key", label: "Llave" },
  { value: "lock", label: "Candado" },
  { value: "search", label: "Lupa" },
  { value: "settings", label: "Ajustes" },
  { value: "target", label: "Diana" },
  { value: "trophy", label: "Trofeo" },
  { value: "thumbsup", label: "Me gusta" },
  { value: "lightbulb", label: "Idea" },
  { value: "rocket", label: "Cohete" },
  { value: "handshake", label: "Acuerdo" },
  { value: "message", label: "Mensaje" },
  { value: "video", label: "Vídeo" },
  { value: "playcircle", label: "Reproducir" },
  { value: "download", label: "Descarga" },
  { value: "compass", label: "Brújula" },
  { value: "building", label: "Edificio" },
  { value: "palette", label: "Paleta" },
  { value: "dumbbell", label: "Pesas" },
  { value: "health", label: "Salud" },
  { value: "baby", label: "Bebé" },
  { value: "paw", label: "Huella" },
  { value: "tree", label: "Árbol" },
] as const;
export const FEATURE_ICON_KEYS: readonly string[] = FEATURE_ICONS.map((i) => i.value);

const ALIGN = [
  { value: "left", label: "Izquierda" },
  { value: "center", label: "Centrado" },
] as const;
const ALT = "Descripción de la imagen";
/**
 * ES-046: opciones profesionales de carrusel como campos opcionales. Sin prefijo son las del bloque «Carrusel de imágenes»; con prefijo («car»)
 * las de la presentación de diapositivas y las de la sección en modo carrusel (cada columna es una diapositiva con contenido libre).
 * Ausentes = como siempre: ningún dato nuevo se guarda hasta que se usa.
 */
const carKey = (p: string, name: string): string => (p ? p + name[0].toUpperCase() + name.slice(1) : name);
const VIEW_OPTS = [{ value: "auto", label: "Automático" }, ...["1", "1.25", "1.5", "2", "2.5", "3", "3.5", "4", "5", "6"].map((v) => ({ value: v, label: v }))];
const INHERIT_ON_OFF = [{ value: "inherit", label: "Como en ordenador" }, { value: "on", label: "Mostrar" }, { value: "off", label: "Ocultar" }];
const INHERIT = { value: "inherit", label: "Como en la pantalla mayor" };
const ARROW_POS_DEVICE = [INHERIT, { value: "inside", label: "Sobre las diapositivas" }, { value: "outside", label: "A los lados, fuera" }, { value: "below", label: "Debajo, junto a los puntos" }];
const CONTROLS_ALIGN_DEVICE = [INHERIT, { value: "center", label: "Centrado" }, { value: "start", label: "Al principio" }, { value: "end", label: "Al final" }];
const CONTROLS_PLACE_DEVICE = [INHERIT, { value: "below", label: "Debajo" }, { value: "above", label: "Encima" }];
const STACK = [{ value: "normal", label: "Como está" }, { value: "reverse", label: "Invertido (lo último, arriba)" }];
const STACK_DEVICE = [INHERIT, ...STACK];
/** 034: cortes propios del carrusel y orden dentro de la diapositiva (solo donde la diapositiva tiene varias piezas). */
function carouselOwnLayoutFields(p: string, when: { key: string; value: string }): FieldDef[] {
  const k = (n: string) => carKey(p, n);
  const o = { optional: true as const, onlyWhen: when };
  return [
    { key: k("bpTablet"), label: "Este carrusel usa tableta desde (px)", kind: "text", ...o, max: 4, placeholder: "768", hint: "De 200 a 4000. Vacío = el corte del sitio. El lienzo enseña el tamaño que estás diseñando; el corte propio se comprueba en la vista previa." },
    { key: k("bpDesktop"), label: "Este carrusel usa ordenador desde (px)", kind: "text", ...o, max: 4, placeholder: "1024", hint: "De 200 a 4000. Vacío = el corte del sitio." },
    { key: k("stack"), label: "Orden dentro de la diapositiva en ordenador", kind: "select", ...o, options: STACK, hint: "Cambia lo que se ve, no el orden de lectura con teclado o lector de pantalla." },
    { key: k("stackTablet"), label: "Orden dentro de la diapositiva en tableta", kind: "select", ...o, options: STACK_DEVICE },
    { key: k("stackMobile"), label: "Orden dentro de la diapositiva en móvil", kind: "select", ...o, options: STACK_DEVICE },
  ];
}

function carouselExtraFields(p: string, when: { key: string; value: string }, full: boolean): FieldDef[] {
  const k = (n: string) => carKey(p, n);
  const o = { optional: true as const, onlyWhen: when };
  const f: FieldDef[] = [];
  if (full) {
    f.push(
      { key: k("viewDesktop"), label: "Elementos a la vista en ordenador", kind: "select", ...o, options: VIEW_OPTS },
      { key: k("viewTablet"), label: "Elementos a la vista en tableta", kind: "select", ...o, options: VIEW_OPTS },
      { key: k("viewMobile"), label: "Elementos a la vista en móvil", kind: "select", ...o, options: VIEW_OPTS },
      { key: k("gap"), label: "Separación entre diapositivas (px)", kind: "select", ...o, options: [{ value: "auto", label: "Automática" }, ...["0", "4", "8", "12", "24", "32", "48"].map((v) => ({ value: v, label: v }))] },
      { key: k("align"), label: "Posición de la diapositiva activa", kind: "select", ...o, options: [{ value: "start", label: "Al inicio" }, { value: "center", label: "Centrada" }] },
      { key: k("loop"), label: "Recorrido", kind: "select", ...o, options: [{ value: "off", label: "Con extremos (se detiene al final)" }, { value: "on", label: "Bucle infinito" }] },
      { key: k("transition"), label: "Transición", kind: "select", ...o, options: [{ value: "slide", label: "Deslizar" }, { value: "fade", label: "Fundido (una diapositiva a la vez)" }, { value: "scale", label: "Escala (una a la vez, con zoom)" }] },
      { key: k("speed"), label: "Duración de la transición", kind: "select", ...o, options: [{ value: "500", label: "Normal (0,5 s)" }, { value: "200", label: "Muy rápida (0,2 s)" }, { value: "300", label: "Rápida (0,3 s)" }, { value: "800", label: "Lenta (0,8 s)" }, { value: "1200", label: "Muy lenta (1,2 s)" }] },
      { key: k("easing"), label: "Curva de la transición", kind: "select", ...o, options: [{ value: "ease-out", label: "Suave al final" }, { value: "ease", label: "Estándar" }, { value: "ease-in-out", label: "Suave al inicio y al final" }, { value: "linear", label: "Constante" }, { value: "spring", label: "Con rebote" }] },
      { key: k("pauseHover"), label: "Pausar el avance al pasar el ratón", kind: "select", ...o, options: [{ value: "on", label: "Sí" }, { value: "off", label: "No" }] },
      { key: k("pauseFocus"), label: "Pausar el avance al enfocar con el teclado", kind: "select", ...o, options: [{ value: "on", label: "Sí" }, { value: "off", label: "No" }] },
      { key: k("arrows"), label: "Flechas", kind: "select", ...o, options: [{ value: "on", label: "Mostrar" }, { value: "off", label: "Ocultar" }] },
      { key: k("arrowPos"), label: "Posición de las flechas", kind: "select", ...o, options: [{ value: "inside", label: "Sobre las diapositivas" }, { value: "outside", label: "A los lados, fuera" }, { value: "below", label: "Debajo, junto a los puntos" }] },
      { key: k("arrowSize"), label: "Tamaño de las flechas", kind: "select", ...o, options: [{ value: "m", label: "Mediano" }, { value: "s", label: "Pequeño" }, { value: "l", label: "Grande" }] },
      { key: k("arrowStyle"), label: "Estilo de las flechas", kind: "select", ...o, options: [{ value: "round", label: "Redondas" }, { value: "square", label: "Cuadradas" }, { value: "plain", label: "Sin fondo" }] },
      { key: k("dots"), label: "Puntos de navegación", kind: "select", ...o, options: [{ value: "on", label: "Mostrar" }, { value: "off", label: "Ocultar" }] },
      { key: k("dotsPos"), label: "Posición de los puntos", kind: "select", ...o, options: [{ value: "below", label: "Debajo" }, { value: "inside", label: "Sobre las diapositivas" }] },
      { key: k("dotsStyle"), label: "Estilo de los puntos", kind: "select", ...o, options: [{ value: "dots", label: "Puntos" }, { value: "bars", label: "Barras" }, { value: "numbers", label: "Números" }] },
      { key: k("dotsSize"), label: "Tamaño de los puntos", kind: "select", ...o, options: [{ value: "m", label: "Mediano" }, { value: "s", label: "Pequeño" }, { value: "l", label: "Grande" }] },
      { key: k("progress"), label: "Indicador de progreso", kind: "select", ...o, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí (barra bajo el carrusel)" }] },
    );
  }
  f.push(
    { key: k("viewDesktopX"), label: "A la vista en ordenador, valor exacto", kind: "text", ...o, max: 6, placeholder: "1,35", hint: "Cualquier número de 1 a 12, con decimales. Vacío = el de la lista." },
    { key: k("viewTabletX"), label: "A la vista en tableta, valor exacto", kind: "text", ...o, max: 6, placeholder: "1,2" },
    { key: k("viewMobileX"), label: "A la vista en móvil, valor exacto", kind: "text", ...o, max: 6, placeholder: "1,1" },
    { key: k("gapExact"), label: "Separación exacta en ordenador (px)", kind: "text", ...o, max: 7, placeholder: "17,5", hint: "Cualquier valor de 0 a 400 px, con decimales. Vacío = el de la lista." },
    { key: k("gapTablet"), label: "Separación exacta en tableta (px)", kind: "text", ...o, max: 7 },
    { key: k("gapMobile"), label: "Separación exacta en móvil (px)", kind: "text", ...o, max: 7 },
    { key: k("start"), label: "Diapositiva inicial", kind: "text", ...o, max: 2, placeholder: "1", hint: "Número de la diapositiva con la que empieza (1 = la primera)." },
    { key: k("slideH"), label: "Altura de la diapositiva en ordenador", kind: "text", ...o, max: 6, placeholder: "420", hint: "Vacío = la altura del contenido." },
    { key: k("slideHTablet"), label: "Altura de la diapositiva en tableta", kind: "text", ...o, max: 6 },
    { key: k("slideHMobile"), label: "Altura de la diapositiva en móvil", kind: "text", ...o, max: 6 },
    { key: k("slideHU"), label: "Unidad de la altura", kind: "select", ...o, options: [{ value: "px", label: "Píxeles" }, { value: "vh", label: "% de la altura de pantalla" }, { value: "rem", label: "rem" }] },
    { key: k("widths"), label: "Anchura propia de cada diapositiva (px)", kind: "text", ...o, max: 200, placeholder: "320-480-320", hint: "Una por diapositiva, separadas por guiones; 0 o vacío = la que reparte «a la vista»." },
    { key: k("arrowIcon"), label: "Icono de las flechas", kind: "select", ...o, options: [{ value: "chevron", label: "Punta" }, { value: "arrow", label: "Flecha" }, { value: "caret", label: "Saltar" }] },
    { key: k("arrowImage"), label: "Imagen propia para las flechas", kind: "image", optional: true, onlyWhen: when },
    { key: k("arrowColor"), label: "Color de las flechas", kind: "color", ...o },
    { key: k("arrowBg"), label: "Fondo de las flechas", kind: "color", ...o },
    { key: k("dotPx"), label: "Tamaño exacto del punto (px)", kind: "text", ...o, max: 4, placeholder: "11", hint: "Diámetro del punto o alto de la barra. Vacío = el de la lista." },
    { key: k("dotActivePx"), label: "Anchura del punto activo (px)", kind: "text", ...o, max: 4, hint: "Igual que el tamaño: activo redondo. Mayor: alargado. Vacío = el de serie." },
    { key: k("dotColor"), label: "Color de los indicadores", kind: "color", ...o },
    { key: k("dotActiveColor"), label: "Color del indicador activo", kind: "color", ...o },
    { key: k("pauseColor"), label: "Color del botón de pausa", kind: "color", ...o },
    { key: k("pauseBg"), label: "Fondo del botón de pausa", kind: "color", ...o },
    { key: k("arrowsTablet"), label: "Flechas en tableta", kind: "select", ...o, options: INHERIT_ON_OFF },
    { key: k("arrowsMobile"), label: "Flechas en móvil", kind: "select", ...o, options: INHERIT_ON_OFF },
    { key: k("dotsTablet"), label: "Indicadores en tableta", kind: "select", ...o, options: INHERIT_ON_OFF },
    { key: k("dotsMobile"), label: "Indicadores en móvil", kind: "select", ...o, options: INHERIT_ON_OFF },
    // 032-034: posición y acabado de flechas, puntos, pausa y fila de controles
    { key: k("arrowTop"), label: "Altura de las flechas en ordenador (% desde arriba)", kind: "text", ...o, max: 5, placeholder: "50", hint: "Solo con las flechas sobre las diapositivas o a los lados. Vacío = centradas." },
    { key: k("arrowPrevX"), label: "Flecha anterior en ordenador: distancia al borde (px)", kind: "text", ...o, max: 5, hint: "De -200 a 600. Negativo = sobresale. Vacío = la de siempre." },
    { key: k("arrowNextX"), label: "Flecha siguiente en ordenador: distancia al borde (px)", kind: "text", ...o, max: 5 },
    { key: k("arrowPosTablet"), label: "Posición de las flechas en tableta", kind: "select", ...o, options: ARROW_POS_DEVICE },
    { key: k("arrowTopTablet"), label: "Altura de las flechas en tableta (% desde arriba)", kind: "text", ...o, max: 5 },
    { key: k("arrowPrevXTablet"), label: "Flecha anterior en tableta: distancia al borde (px)", kind: "text", ...o, max: 5 },
    { key: k("arrowNextXTablet"), label: "Flecha siguiente en tableta: distancia al borde (px)", kind: "text", ...o, max: 5 },
    { key: k("arrowPosMobile"), label: "Posición de las flechas en móvil", kind: "select", ...o, options: ARROW_POS_DEVICE },
    { key: k("arrowTopMobile"), label: "Altura de las flechas en móvil (% desde arriba)", kind: "text", ...o, max: 5 },
    { key: k("arrowPrevXMobile"), label: "Flecha anterior en móvil: distancia al borde (px)", kind: "text", ...o, max: 5 },
    { key: k("arrowNextXMobile"), label: "Flecha siguiente en móvil: distancia al borde (px)", kind: "text", ...o, max: 5 },
    { key: k("arrowBgAlpha"), label: "Opacidad del fondo de las flechas (%)", kind: "text", ...o, max: 3, placeholder: "100" },
    { key: k("arrowBorderColor"), label: "Color del borde de las flechas", kind: "color", ...o },
    { key: k("arrowBorderAlpha"), label: "Opacidad del borde de las flechas (%)", kind: "text", ...o, max: 3, placeholder: "100" },
    { key: k("arrowBlur"), label: "Desenfoque detrás de las flechas (px)", kind: "text", ...o, max: 3 },
    { key: k("arrowHoverColor"), label: "Color de las flechas al pasar el ratón", kind: "color", ...o },
    { key: k("arrowHoverBg"), label: "Fondo de las flechas al pasar el ratón", kind: "color", ...o },
    { key: k("dotGapPx"), label: "Separación entre puntos (px)", kind: "text", ...o, max: 3 },
    { key: k("dotActiveColor2"), label: "Segundo color del indicador activo (degradado)", kind: "color", ...o },
    { key: k("dotHalo"), label: "Halo del indicador activo (px)", kind: "text", ...o, max: 3, hint: "De 0 a 24. Toma el color del indicador activo." },
    { key: k("pausePx"), label: "Tamaño del botón de pausa (px)", kind: "text", ...o, max: 3, placeholder: "32", hint: "De 24 a 72." },
    { key: k("controlsAlign"), label: "Alineación de los controles en ordenador", kind: "select", ...o, options: [{ value: "center", label: "Centrado" }, { value: "start", label: "Al principio" }, { value: "end", label: "Al final" }] },
    { key: k("controlsAlignTablet"), label: "Alineación de los controles en tableta", kind: "select", ...o, options: CONTROLS_ALIGN_DEVICE },
    { key: k("controlsAlignMobile"), label: "Alineación de los controles en móvil", kind: "select", ...o, options: CONTROLS_ALIGN_DEVICE },
    { key: k("controlsInset"), label: "Sangría de los controles en ordenador (%)", kind: "text", ...o, max: 4, hint: "Deja ese espacio en el lado hacia el que se alinean. De 0 a 60." },
    { key: k("controlsInsetTablet"), label: "Sangría de los controles en tableta (%)", kind: "text", ...o, max: 4 },
    { key: k("controlsInsetMobile"), label: "Sangría de los controles en móvil (%)", kind: "text", ...o, max: 4 },
    { key: k("controlsPlace"), label: "Sitio de los controles en ordenador", kind: "select", ...o, options: [{ value: "below", label: "Debajo" }, { value: "above", label: "Encima" }] },
    { key: k("controlsPlaceTablet"), label: "Sitio de los controles en tableta", kind: "select", ...o, options: CONTROLS_PLACE_DEVICE },
    { key: k("controlsPlaceMobile"), label: "Sitio de los controles en móvil", kind: "select", ...o, options: CONTROLS_PLACE_DEVICE },
  );
  return f;
}

const ON_OFF = [
  { value: "on", label: "Sí" },
  { value: "off", label: "No" },
] as const;
const LAYOUT_GRID_CAROUSEL = [
  { value: "grid", label: "Rejilla" },
  { value: "carousel", label: "Carrusel" },
] as const;
const COLUMNS_2_4 = [
  { value: "2", label: "2" },
  { value: "3", label: "3" },
  { value: "4", label: "4" },
] as const;

const info = (type: BlockType) => BLOCK_CATALOG.find((b) => b.type === type)!;
/** ES-013: icono propio en código SVG (sustituye al icono de serie). */
const SVG_LABEL = "Icono propio (código SVG)";
/** Posición de un elemento superpuesto y su desplazamiento; sin elegir posición no se guarda ni cambia nada. */
const spotFields = (key: string, label: string, first: string, hint: string, extra: { advanced?: boolean; onlyWhen?: { key: string; value: string } } = {}): FieldDef[] => [
  { key: `${key}Pos`, label, kind: "select", optional: true, options: overlaySpotOptions(first), hint, ...extra },
  { key: `${key}X`, label: `${label}: desplazamiento horizontal (px)`, kind: "text", optional: true, max: 4, placeholder: "0", ...extra, advanced: true },
  { key: `${key}Y`, label: `${label}: desplazamiento vertical (px)`, kind: "text", optional: true, max: 4, placeholder: "0", ...extra, advanced: true },
];
const LAST_ROW: FieldDef = { key: "lastRow", label: "Última fila incompleta", kind: "select", optional: true, options: [{ value: "start", label: "A la izquierda" }, { value: "center", label: "Centrada" }, { value: "stretch", label: "Estirada" }] };
const SVG_HINT = "Pega el código <svg …>…</svg> de tu icono (viewBox obligatorio). Se limpia al guardar: sin scripts, estilos, imágenes ni enlaces. Con «currentColor» toma el color del tema.";

const ICON_LAYOUT_DEVICE = [{ value: "auto", label: "Como en la pantalla mayor" }, { value: "stack", label: "Icono arriba" }, { value: "row", label: "Icono al lado" }];
const mod = (type: BlockType, family: ModuleFamily, icon: string, keywords: string, fields: FieldDef[], extra: { capability?: string; note?: string } = {}): ModuleDef => ({
  type, label: info(type).label, description: info(type).description, family, icon, keywords, fields, ...extra,
});

/** Origen, selección y presentación del catálogo del cotizador y del configurador: todo con selectores sobre el catálogo, sin escribir claves. */
const QUOTE_MOBILE_BAR: FieldDef = { key: "mobileBar", label: "Barra de total en móvil", kind: "select", optional: true, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí: total fijo abajo con acceso al resumen" }], hint: "Por debajo de 1024 px de ancho, mientras se eligen las opciones." };
const QUOTE_CATALOG_FIELDS: FieldDef[] = [
  { key: "source", label: "Catálogo", kind: "select", optional: true, options: [{ value: "granted", label: "Catálogo concedido a mi empresa" }, { value: "own", label: "Catálogo propio de mi empresa" }] },
  { key: "planKeys", label: "Planes que se ofrecen", kind: "quoteCatalog", pick: "plans", optional: true, max: 6500, hint: "Si no marcas ninguno, se ofrecen todos los planes publicados." },
  { key: "visibleKeys", label: "Productos que se pueden elegir", kind: "quoteCatalog", pick: "items", max: 6500, hint: "Si no marcas ninguno, se ofrecen todos los publicados." },
  { key: "defaultInterval", label: "Periodicidad que aparece elegida", kind: "select", optional: true, options: [{ value: "month", label: "Mensual" }, { value: "year", label: "Anual" }] },
  { key: "hiddenMetrics", label: "Datos que se piden al cliente", kind: "quoteCatalog", pick: "metrics", optional: true, max: 400, hint: "Desmarca lo que no quieras preguntar (por ejemplo, usuarios o almacenamiento)." },
  { key: "showTax", label: "Detalle del IVA en el resumen", kind: "select", optional: true, options: [{ value: "on", label: "Mostrarlo" }, { value: "off", label: "Ocultarlo" }] },
  { key: "urlRead", label: "Leer la selección de la dirección (?plan=…)", kind: "select", optional: true, options: [{ value: "on", label: "Sí" }, { value: "off", label: "No" }] },
];
/** Solicitud de presupuesto con formulario: el servidor recalcula el presupuesto y registra la oportunidad en el CRM de la empresa. */
const QUOTE_REQUEST_FIELDS: FieldDef[] = [
  { key: "requestMode", label: "Al pedir presupuesto", kind: "select", optional: true, options: [{ value: "links", label: "Llevar a una página (enlace)" }, { value: "form", label: "Mostrar un formulario y guardar la solicitud" }] },
  { key: "reqPhone", label: "Teléfono", kind: "select", optional: true, onlyWhen: { key: "requestMode", value: "form" }, options: [{ value: "optional", label: "Opcional" }, { value: "required", label: "Obligatorio" }, { value: "hidden", label: "No pedirlo" }] },
  { key: "reqCompany", label: "Empresa", kind: "select", optional: true, onlyWhen: { key: "requestMode", value: "form" }, options: [{ value: "hidden", label: "No pedirla" }, { value: "optional", label: "Opcional" }, { value: "required", label: "Obligatoria" }] },
  { key: "reqMessage", label: "Mensaje", kind: "select", optional: true, onlyWhen: { key: "requestMode", value: "form" }, options: [{ value: "optional", label: "Opcional" }, { value: "required", label: "Obligatorio" }, { value: "hidden", label: "No pedirlo" }] },
  { key: "reqSubmitLabel", label: "Texto del botón de envío", kind: "text", optional: true, max: 60, onlyWhen: { key: "requestMode", value: "form" } },
  { key: "reqConsentText", label: "Texto de la casilla de privacidad", kind: "text", optional: true, max: 400, multiline: true, onlyWhen: { key: "requestMode", value: "form" }, hint: "Vacío = el texto de serie de los formularios." },
  { key: "reqSuccess", label: "Mensaje de confirmación", kind: "text", optional: true, max: 400, multiline: true, onlyWhen: { key: "requestMode", value: "form" } },
  { key: "reqAfterLabel", label: "Texto del enlace posterior", kind: "text", optional: true, max: 60, onlyWhen: { key: "requestMode", value: "form" } },
  { key: "reqAfterUrl", label: "Página del enlace posterior", kind: "link", optional: true, onlyWhen: { key: "requestMode", value: "form" } },
  { key: "reqRedirect", label: "Ir a otra página tras enviar", kind: "link", optional: true, onlyWhen: { key: "requestMode", value: "form" }, hint: "Vacío = se queda en la página con el mensaje de confirmación." },
  { key: "reqNotify", label: "Avisarme por correo de cada solicitud", kind: "select", optional: true, onlyWhen: { key: "requestMode", value: "form" }, options: [{ value: "on", label: "Sí" }, { value: "off", label: "No" }] },
  { key: "reqCaptcha", label: "Verificación antirrobots", kind: "select", optional: true, onlyWhen: { key: "requestMode", value: "form" }, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí (necesita Turnstile en Integraciones)" }] },
  { key: "reqCampaign", label: "Etiqueta de campaña u origen", kind: "text", optional: true, max: 80, onlyWhen: { key: "requestMode", value: "form" }, hint: "Se anota en cada solicitud, junto con la página y las UTM de la visita." },
];

const RATIO_OPTIONS = [
  { value: "auto", label: "La de la imagen" }, { value: "1-1", label: "Cuadrada (1:1)" }, { value: "5-4", label: "5:4" },
  { value: "4-3", label: "4:3" }, { value: "3-2", label: "3:2" }, { value: "2-1", label: "Apaisada (2:1)" },
] as const;
const FOCUS_X_OPTIONS = [
  { value: "50", label: "Centro" }, { value: "0", label: "Borde izquierdo" }, { value: "20", label: "20 %" }, { value: "35", label: "35 %" },
  { value: "65", label: "65 %" }, { value: "80", label: "80 %" }, { value: "100", label: "Borde derecho" },
] as const;
const FOCUS_Y_OPTIONS = [
  { value: "50", label: "Centro" }, { value: "0", label: "Arriba" }, { value: "20", label: "20 %" }, { value: "35", label: "35 %" },
  { value: "65", label: "65 %" }, { value: "80", label: "80 %" }, { value: "100", label: "Abajo" },
] as const;

/*
 * «optional»: el campo no se guarda mientras tenga su primer valor (o esté vacío), así las páginas publicadas no cambian.
 */
const GAPS = [{ value: "auto", label: "De serie" }, { value: "0", label: "Ninguna" }, { value: "s", label: "Poca" }, { value: "m", label: "Media" }, { value: "l", label: "Mucha" }, { value: "xl", label: "Muy amplia" }];
/** Estilos de botón; el primero es el de serie del campo. */
const BTN = (first: string): ReadonlyArray<{ value: string; label: string }> => {
  const all = [{ value: "primary", label: "Principal (color de la marca)" }, { value: "outline", label: "Con borde" }, { value: "light", label: "Claro (sobre fondos oscuros)" }, { value: "link", label: "Solo texto" }];
  return [...all.filter((o) => o.value === first), ...all.filter((o) => o.value !== first)];
};
/** Icono alternativo de un módulo al pasar el cursor; «same» = no cambia (no se guarda) */
const HOVER_ICONS = [{ value: "same", label: "El mismo" }, ...FEATURE_ICONS.map((i) => ({ value: i.value, label: i.label }))];
const HERO_LINK_ICONS = [{ value: "none", label: "Sin icono" }, ...FEATURE_ICONS.map((i) => ({ value: i.value, label: i.label }))];
const CRUMB_SEPARATORS = [{ value: "chevron", label: "Flecha" }, { value: "slash", label: "Barra" }];
const COLUMNS_RATIOS = [{ value: "4-3", label: "4:3 (de serie)" }, { value: "16-10", label: "16:10" }, { value: "16-9", label: "16:9" }, { value: "3-2", label: "3:2" }, { value: "1-1", label: "Cuadrada" }, { value: "4-5", label: "Vertical 4:5" }, { value: "natural", label: "La de la imagen" }];
const gap = (key: string, label: string): FieldDef => ({ key, label, kind: "select", optional: true, options: GAPS });

export const MODULES: readonly ModuleDef[] = [
  mod("section", "estructura", "section", "contenedor composicion seccion columnas rejilla grid estructura dos tres cuatro maquetacion agrupar", [
    {
      key: "layout", label: "Columnas", kind: "select",
      options: [
        { value: "1", label: "Una" }, { value: "1-1", label: "Dos iguales" }, { value: "1-2", label: "Estrecha y ancha" }, { value: "2-1", label: "Ancha y estrecha" }, { value: "2-3", label: "Dos y tres quintos" },
        { value: "1-1-1", label: "Tres iguales" }, { value: "1-2-1", label: "Tres, la central ancha" }, { value: "1-1-1-1", label: "Cuatro iguales" },
        { value: "1-1-1-1-1", label: "Cinco iguales" }, { value: "1-1-1-1-1-1", label: "Seis iguales" },
        { value: "1-1-1-1-1-1-1", label: "Siete iguales" }, { value: "1-1-1-1-1-1-1-1", label: "Ocho iguales" },
      ],
    },
    { key: "fr", label: "Proporciones propias (opcional)", kind: "text", optional: true, sparse: true, max: 11, hint: "Pesos de 1 a 9 separados por guiones, uno por columna: «3-2-1». Vacío = el reparto elegido arriba. Solo escritorio.", placeholder: "3-2" },
    { key: "spans", label: "Rejilla de 12 con filas (opcional)", kind: "text", optional: true, sparse: true, max: 23, hint: "Cuántos doceavos ocupa cada columna, de 1 a 12, separados por guiones: «8-4» (dos columnas), «6-6-12» (dos arriba y una fila entera debajo). Si la suma pasa de 12, las siguientes bajan a otra fila. Vacío = el reparto de arriba. Solo escritorio.", placeholder: "6-6-12" },
    { key: "gap", label: "Separación entre columnas", kind: "select", options: [{ value: "none", label: "Sin separación" }, { value: "s", label: "Poca" }, { value: "m", label: "Media" }, { value: "l", label: "Mucha" }] },
    { key: "valign", label: "Alinear el contenido", kind: "select", options: [{ value: "top", label: "Arriba" }, { value: "center", label: "Centro" }, { value: "bottom", label: "Abajo" }, { value: "stretch", label: "Misma altura, botón al pie (tarjetas)" }], advanced: true },
    { key: "mobile", label: "En el móvil", kind: "select", options: [{ value: "stack", label: "Una debajo de otra" }, { value: "reverse", label: "Una debajo de otra, al revés" }], advanced: true },
    { key: "tablet", label: "En la tableta", kind: "select", options: [{ value: "auto", label: "Automático" }, { value: "stack", label: "Una debajo de otra" }, { value: "columns", label: "Todas en fila" }], advanced: true },
    { key: "width", label: "Ancho", kind: "select", options: [{ value: "normal", label: "Normal" }, { value: "wide", label: "Amplio" }, { value: "full", label: "Toda la pantalla" }, { value: "bleed", label: "De borde a borde" }], advanced: true },
    { key: "overlap", label: "Montar sobre el bloque anterior", kind: "select", optional: true, options: [{ value: "none", label: "No" }, { value: "s", label: "Poco" }, { value: "m", label: "Medio" }, { value: "l", label: "Bastante" }, { value: "xl", label: "Mucho" }] },
    { key: "overlapMobile", label: "Solape en el móvil", kind: "select", optional: true, options: [{ value: "same", label: "Como en ordenador" }, { value: "off", label: "Sin solape" }, { value: "s", label: "Poco" }] },
    { key: "vspace", label: "Espacio vertical de la sección", kind: "select", options: [{ value: "normal", label: "Normal" }, { value: "compact", label: "Reducido" }, { value: "none", label: "Sin espacio" }] },
    { key: "composition", label: "Composición", kind: "select", options: [{ value: "default", label: "Columnas normales" }, { value: "split", label: "Portada dividida (foto a sangre)" }, { value: "carousel", label: "Carrusel (cada columna es una diapositiva de contenido libre)" }, { value: "flip", label: "Anverso y reverso (dos columnas: la primera es el anverso)" }, { value: "disclosure", label: "Desplegables (cada contenedor de la columna es un apartado)" }, { value: "tabs", label: "Pestañas (cada contenedor de la columna es una pestaña)" }] },
    { key: "tabsPosition", label: "Posición del selector", kind: "select", optional: true, onlyWhen: { key: "composition", value: "tabs" }, options: [{ value: "top", label: "Pestañas arriba" }, { value: "left", label: "Lista a la izquierda y panel a la derecha" }, { value: "bottom", label: "Pestañas debajo del contenido" }, { value: "right", label: "Lista a la derecha y panel a la izquierda" }], hint: "Cada contenedor de la columna es una pestaña: su primer bloque es lo que se pulsa y el resto, su panel. En el lienzo se ven todas." },
    { key: "tabsAlign", label: "Alineación del selector", kind: "select", optional: true, onlyWhen: { key: "composition", value: "tabs" }, options: [{ value: "start", label: "Al principio" }, { value: "center", label: "Centrado" }, { value: "end", label: "Al final" }] },
    { key: "tabsStyle", label: "Estilo del selector", kind: "select", optional: true, onlyWhen: { key: "composition", value: "tabs" }, options: [{ value: "underline", label: "Subrayado" }, { value: "pills", label: "Píldoras" }, { value: "segmented", label: "Segmentado" }], hint: "Solo con las pestañas arriba o debajo del contenido." },
    { key: "tabsBarColor", label: "Fondo de la barra del selector", kind: "color", optional: true, onlyWhen: { key: "composition", value: "tabs" } },
    { key: "tabsDeepLink", label: "Enlace directo a cada pestaña", kind: "select", optional: true, onlyWhen: { key: "composition", value: "tabs" }, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí" }] },
    { key: "tabsNumbered", label: "Numerar las pestañas", kind: "select", optional: true, onlyWhen: { key: "composition", value: "tabs" }, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí (01, 02…)" }] },
    { key: "tabsNumberSize", label: "Tamaño del número (px)", kind: "text", optional: true, sparse: true, max: 3, hint: "De 20 a 96. Vacío: 36.", onlyWhen: { key: "composition", value: "tabs" } },
    { key: "tabsNumberRadius", label: "Radio del número (px)", kind: "text", optional: true, sparse: true, max: 3, hint: "De 0 a 48.", onlyWhen: { key: "composition", value: "tabs" } },
    { key: "tabsMark", label: "Señal en la pestaña activa", kind: "select", optional: true, onlyWhen: { key: "composition", value: "tabs" }, options: [{ value: "none", label: "Ninguna" }, { value: "arrow", label: "Flecha al final" }] },
    { key: "carSlides", label: "Diapositivas", kind: "select", optional: true, onlyWhen: { key: "composition", value: "carousel" }, options: [{ value: "columns", label: "Cada columna" }, { value: "blocks", label: "Cada módulo de las columnas" }], hint: "Con «Cada módulo», el carrusel no tiene el límite de ocho columnas; en el lienzo los módulos se ven apilados." },
    { key: "discFirstOpen", label: "Primer apartado abierto", kind: "select", optional: true, onlyWhen: { key: "composition", value: "disclosure" }, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí" }], hint: "Cada contenedor de la columna es un apartado: su primer bloque es el título que se pulsa y el resto, el contenido. En el lienzo se ven todos abiertos." },
    { key: "discExclusive", label: "Solo uno abierto a la vez", kind: "select", optional: true, onlyWhen: { key: "composition", value: "disclosure" }, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí" }] },
    { key: "discToggleAll", label: "Botones Abrir todo y Cerrar todo", kind: "select", optional: true, onlyWhen: { key: "composition", value: "disclosure" }, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí" }] },
    { key: "discCount", label: "Contador de apartados abiertos", kind: "select", optional: true, onlyWhen: { key: "composition", value: "disclosure" }, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí" }] },
    { key: "discDeepLink", label: "Enlace directo a cada apartado", kind: "select", optional: true, onlyWhen: { key: "composition", value: "disclosure" }, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí" }] },
    { key: "discMarker", label: "Indicador de cada apartado", kind: "select", optional: true, onlyWhen: { key: "composition", value: "disclosure" }, options: [{ value: "chevron", label: "Flecha" }, { value: "plus", label: "Signo más" }, { value: "none", label: "Sin indicador" }] },
    { key: "discMarkerColor", label: "Color del indicador", kind: "color", optional: true, onlyWhen: { key: "composition", value: "disclosure" } },
    { key: "carAutoplay", label: "Avance automático del carrusel", kind: "select", optional: true, onlyWhen: { key: "composition", value: "carousel" }, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí" }] },
    { key: "carInterval", label: "Segundos por diapositiva", kind: "text", optional: true, max: 3, placeholder: "5", onlyWhen: { key: "composition", value: "carousel" } },
    { key: "carOverflow", label: "Recorte de la diapositiva", kind: "select", optional: true, onlyWhen: { key: "composition", value: "carousel" }, options: [{ value: "clip", label: "Recortar lo que sobresale" }, { value: "visible", label: "Dejar sobresalir (giro, placa, sombra, pie flotante)" }] },
    ...carouselExtraFields("car", { key: "composition", value: "carousel" }, true),
    ...carouselOwnLayoutFields("car", { key: "composition", value: "carousel" }),
  ], { note: "Arrastra módulos de la biblioteca a cualquier columna, o usa «Añadir a la columna». Si quitas columnas, su contenido pasa a la última que queda. Las secciones se pueden anidar hasta dos niveles." }),
  mod("modal", "estructura", "modal", "ventana emergente modal popup pop-up dialogo aviso ficha detalle", [
    { key: "title", label: "Título de la ventana", kind: "text", max: 200, inline: true },
    { key: "imageUrl", label: "Imagen (opcional)", kind: "image", altKey: "imageAlt" },
    { key: "imageAlt", label: ALT, kind: "text", max: 300 },
    { key: "size", label: "Tamaño", kind: "select", options: [{ value: "s", label: "Pequeño" }, { value: "m", label: "Medio" }, { value: "l", label: "Grande" }] },
    { key: "align", label: "Alineación del contenido", kind: "select", options: ALIGN },
    { key: "closeLabel", label: "Texto del botón de cerrar", kind: "text", max: 40, hint: "Lo leen los lectores de pantalla aunque el botón sea solo una cruz." },
    { key: "showClose", label: "Botón de cerrar", kind: "select", options: ON_OFF },
    { key: "closeOnOverlay", label: "Cerrar al pulsar fuera", kind: "select", options: ON_OFF },
    { key: "closeOnEsc", label: "Cerrar con la tecla Esc", kind: "select", options: ON_OFF },
    {
      key: "autoOpen", label: "Abrir sola", kind: "select",
      options: [{ value: "off", label: "No (solo desde un botón o enlace)" }, { value: "load", label: "Al cargar la página" }, { value: "exit", label: "Al intentar salir (solo con ratón)" }],
    },
    { key: "autoDelay", label: "Segundos hasta abrirse", kind: "select", options: [{ value: "3", label: "3" }, { value: "5", label: "5" }, { value: "10", label: "10" }, { value: "20", label: "20" }, { value: "30", label: "30" }] },
    { key: "rememberOption", label: "Ofrecer «no volver a mostrar»", kind: "select", options: ON_OFF },
    { key: "rememberLabel", label: "Texto de «no volver a mostrar»", kind: "text", max: 80 },
    { key: "rememberDays", label: "Días sin volver a mostrarla", kind: "select", options: [{ value: "7", label: "7" }, { value: "30", label: "30" }, { value: "90", label: "90" }, { value: "365", label: "365" }] },
    { key: "slug", label: "Identificador del enlace", kind: "text", max: 40, advanced: true, hint: "Se usa en la dirección #modal-identificador. Solo minúsculas, números y guiones; no lo cambies si ya la enlazaste." },
  ], {
    note: "Añade a cualquier botón, tarjeta o enlace la acción «Abrir la ventana…» eligiéndola por su nombre en «A dónde lleva». También se abre con la dirección de la página seguida de #modal-identificador. La apertura automática está desactivada por defecto: se muestra una sola vez por visita, solo cuando la persona ya ha decidido sobre las cookies, y no vuelve si marca «no volver a mostrar». Una ventana solo puede ir a nivel de página, no dentro de columnas ni de otra ventana.",
  }),
  mod("heading", "basicos", "heading", "titulo titular encabezado h1 h2", [
    { key: "eyebrow", label: "Antetítulo (opcional)", kind: "text", max: 80, inline: true },
    { key: "title", label: "Titular", kind: "text", max: 200, inline: true },
    { key: "titleHighlight", label: "Palabra o frase resaltada del titular (otro color)", kind: "text", optional: true, max: 200, inline: true, hint: "Se añade tras el titular, con el color de acento o el que elijas." },
    { key: "titleBreak", label: "La parte resaltada va", kind: "select", optional: true, options: [{ value: "inline", label: "Seguida" }, { value: "line", label: "En otra línea" }] },
    { key: "highlightColor", label: "Color de la parte resaltada", kind: "color", optional: true },
    { key: "titleRich", label: "Titular con formato por fragmentos (cualquier parte del texto)", kind: "rich", headline: true, optional: true },
    { key: "subtitle", label: "Subtítulo (opcional)", kind: "text", max: 300, multiline: true, inline: true },
    { key: "align", label: "Alineación", kind: "select", options: ALIGN },
    { key: "level", label: "Importancia para buscadores", kind: "select", options: [{ value: "h1", label: "Principal (H1)" }, { value: "h2", label: "Sección (H2)" }, { value: "h3", label: "Apartado (H3)" }], advanced: true },
  ]),
  mod("text", "basicos", "text", "texto enriquecido titulo y texto parrafo contenido negrita cursiva lista enlace editor", [
    { key: "eyebrow", label: "Antetítulo (opcional)", kind: "text", optional: true, max: 80, inline: true, hint: "Una línea corta sobre el título." },
    { key: "title", label: "Título de la sección (opcional)", kind: "text", max: 200, inline: true },
    { key: "html", label: "Texto", kind: "rich", inline: true },
    { key: "align", label: "Alineación", kind: "select", options: ALIGN },
  ]),
  mod("image", "basicos", "image", "imagen foto", [
    { key: "url", label: "Imagen", kind: "image", altKey: "alt" },
    { key: "alt", label: ALT, kind: "text", max: 300, hint: "La leen los buscadores y los lectores de pantalla." },
    { key: "decorative", label: "¿Es solo decorativa?", kind: "select", optional: true, options: [{ value: "off", label: "No, describe lo que muestra" }, { value: "on", label: "Sí, es decorativa (sin descripción)" }] },
    { key: "caption", label: "Pie de foto (opcional)", kind: "text", max: 300, inline: true },
    { key: "size", label: "Tamaño", kind: "select", options: [{ value: "medium", label: "Normal" }, { value: "wide", label: "Ancho" }] },
    { key: "shape", label: "Forma", kind: "select", optional: true, options: [{ value: "default", label: "Rectangular" }, { value: "circle", label: "Círculo" }] },
    { key: "emptySlot", label: "Si no hay imagen", kind: "select", optional: true, options: [{ value: "off", label: "No mostrar nada" }, { value: "on", label: "Reservar el hueco" }], hint: "Con «Reservar el hueco», la web pinta un recuadro con la proporción elegida hasta que subas la imagen." },
    { key: "ratio", label: "Proporción en ordenador", kind: "select", options: RATIO_OPTIONS },
    { key: "ratioMobile", label: "Proporción en móvil", kind: "select", options: RATIO_OPTIONS },
    { key: "focusX", label: "Punto focal horizontal", kind: "select", options: FOCUS_X_OPTIONS },
    { key: "focusY", label: "Punto focal vertical", kind: "select", options: FOCUS_Y_OPTIONS },
    { key: "frame", label: "Marco de captura", kind: "select", optional: true, options: [{ value: "none", label: "Sin marco" }, { value: "browser", label: "Ventana de navegador" }, { value: "phone", label: "Móvil" }, { value: "tablet", label: "Tableta" }] },
    { key: "frameUrl", label: "Dirección que se ve en la barra del navegador (ficticia)", kind: "text", optional: true, max: 80, placeholder: "tu-empresa.example/panel", hint: "Solo con marco de navegador. Es un texto de adorno: no es un enlace.", onlyWhen: { key: "frame", value: "browser" } },
    { key: "frameTitle", label: "Título en la barra de la ventana", kind: "text", optional: true, max: 80, onlyWhen: { key: "frame", value: "browser" } },
    { key: "frameDots", label: "Puntos de la ventana", kind: "select", optional: true, options: [{ value: "color", label: "De colores" }, { value: "first", label: "Solo el primero en color" }, { value: "muted", label: "Grises" }, { value: "none", label: "Sin puntos" }], onlyWhen: { key: "frame", value: "browser" } },
    { key: "frameBarColor", label: "Color de la barra de la ventana", kind: "color", optional: true, onlyWhen: { key: "frame", value: "browser" } },
    { key: "frameShadow", label: "Sombra del marco", kind: "select", optional: true, options: [{ value: "m", label: "Media" }, { value: "none", label: "Sin sombra" }, { value: "s", label: "Suave" }, { value: "l", label: "Marcada" }] },
    { key: "frameTilt", label: "Inclinación del marco (solo en ordenador)", kind: "select", optional: true, options: [{ value: "none", label: "Sin inclinar" }, { value: "left", label: "Hacia la izquierda" }, { value: "right", label: "Hacia la derecha" }] },
  ]),
  mod("button", "basicos", "button", "boton enlace", [
    { key: "label", label: "Texto del botón", kind: "text", max: 80, inline: true },
    { key: "url", label: "A dónde lleva", kind: "link" },
    { key: "params", label: "Parámetros que se añaden al enlace (opcional)", kind: "text", optional: true, max: 400, multiline: true, advanced: true, hint: "Uno por línea, clave=valor. Valores del momento: {pagina}, {idioma}. Ejemplo: origen=boton-{pagina}" },
    { key: "variant", label: "Estilo", kind: "select", options: [{ value: "primary", label: "Relleno" }, { value: "outline", label: "Solo borde" }, { value: "link", label: "Enlace de texto" }] },
    { key: "align", label: "Posición", kind: "select", options: ALIGN },
  ]),
  mod("icon", "basicos", "icon", "icono simbolo pictograma dibujo estrella corazon telefono", [
    { key: "icon", label: "Icono", kind: "icon" },
    { key: "svg", label: SVG_LABEL, kind: "text", max: 20000, multiline: true, optional: true, sparse: true, svg: true, advanced: true, hint: SVG_HINT },
    { key: "label", label: "Texto bajo el icono (opcional)", kind: "text", max: 80, inline: true },
    { key: "linkUrl", label: "A dónde lleva (opcional)", kind: "link" },
    { key: "alt", label: "Descripción para lectores de pantalla", kind: "text", max: 120, hint: "Solo hace falta si el icono no lleva texto y significa algo o enlaza a algún sitio." },
    { key: "size", label: "Tamaño", kind: "select", options: [{ value: "s", label: "Pequeño" }, { value: "m", label: "Medio" }, { value: "l", label: "Grande" }] },
    { key: "align", label: "Posición", kind: "select", options: ALIGN },
    { key: "shape", label: "Fondo del icono", kind: "select", options: [{ value: "none", label: "Sin fondo" }, { value: "circle", label: "Círculo" }] },
    { key: "color", label: "Color", kind: "select", options: [{ value: "brand", label: "Marca" }, { value: "text", label: "Texto" }] },
    { key: "layout", label: "Disposición del texto", kind: "select", optional: true, options: [{ value: "stack", label: "Icono arriba" }, { value: "row", label: "Icono al lado" }] },
    { key: "layoutTablet", label: "Disposición en tableta", kind: "select", optional: true, options: ICON_LAYOUT_DEVICE },
    { key: "layoutMobile", label: "Disposición en móvil", kind: "select", optional: true, options: ICON_LAYOUT_DEVICE },
    { key: "hoverIcon", label: "Otro icono al pasar el cursor", kind: "select", optional: true, options: HOVER_ICONS, hint: "Se ve al pasar el cursor o al enfocar con el teclado. No se aplica con un dibujo propio." },
    { key: "hoverSvg", label: "Dibujo propio al pasar el cursor (código SVG)", kind: "text", max: 20000, multiline: true, optional: true, sparse: true, svg: true, advanced: true, hint: "Sustituye al icono al pasar el cursor o al enfocar, también si el de reposo es un dibujo propio. Vacío: sin cambio de dibujo." },
    { key: "glyphColor", label: "Color propio del dibujo", kind: "color", optional: true },
    { key: "boxColor", label: "Color propio del recuadro", kind: "color", optional: true },
    { key: "boxColor2", label: "Segundo color del recuadro (degradado)", kind: "color", optional: true },
    { key: "boxPx", label: "Tamaño del recuadro (px)", kind: "text", optional: true, sparse: true, max: 4, advanced: true },
    { key: "glyphPx", label: "Tamaño del dibujo (px)", kind: "text", optional: true, sparse: true, max: 4, advanced: true },
    { key: "radiusPx", label: "Radio de las esquinas (px)", kind: "text", optional: true, sparse: true, max: 4, advanced: true },
  ]),
  mod("breadcrumbs", "basicos", "breadcrumbs", "migas de pan breadcrumbs ruta navegacion donde estoy cabecera", [
    { key: "separator", label: "Separador de las migas", kind: "select", options: CRUMB_SEPARATORS },
  ], { note: "Son automáticas: se activan y se nombran en Ajustes de la página. La portada no lleva migas. Con este bloque no se pinta además la franja superior." }),
  mod("spacer", "basicos", "spacer", "espaciador espacio hueco separacion margen aire altura", [
    { key: "size", label: "Altura", kind: "select", options: [{ value: "s", label: "Pequeña" }, { value: "m", label: "Media" }, { value: "l", label: "Grande" }, { value: "xl", label: "Muy grande" }] },
    { key: "mobileSize", label: "En el móvil", kind: "select", options: [{ value: "same", label: "Igual" }, { value: "half", label: "La mitad" }] },
  ]),
  mod("button_group", "basicos", "button-group", "grupo de botones boton varios enlaces fila llamada accion", [
    {
      key: "items", label: "Botones", kind: "list", max: 4, itemLabel: "Botón", newItem: { label: "Nuevo botón", url: "/contacto", variant: "outline" },
      fields: [
        { key: "label", label: "Texto del botón", kind: "text", max: 80 },
        { key: "url", label: "A dónde lleva", kind: "link" },
        { key: "variant", label: "Estilo", kind: "select", options: [{ value: "primary", label: "Relleno" }, { value: "outline", label: "Solo borde" }, { value: "link", label: "Enlace de texto" }] },
      ],
    },
    { key: "align", label: "Posición", kind: "select", options: ALIGN },
  ]),
  mod("accordion", "estructura", "accordion", "acordeon desplegable plegable apartados secciones contenido ocultar mostrar", [
    { key: "eyebrow", label: "Antetítulo (opcional)", kind: "text", optional: true, max: 80, inline: true, hint: "Una línea corta sobre el título." },
    { key: "title", label: "Título (opcional)", kind: "text", max: 200, inline: true },
    { key: "deepLink", label: "Enlace directo a cada apartado", kind: "select", optional: true, options: [{ value: "off", label: "Solo los que tengan ancla propia" }, { value: "on", label: "Todos (ancla derivada del nombre)" }], hint: "Abre el apartado al entrar con #ancla y actualiza la dirección al abrirlo." },
    { key: "toggleAll", label: "Botones «Abrir todo» y «Cerrar todo»", kind: "select", optional: true, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí" }] },
    { key: "showCount", label: "Contador de apartados abiertos", kind: "select", optional: true, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí" }] },
    { key: "marker", label: "Indicador de cada apartado", kind: "select", optional: true, options: [{ value: "chevron", label: "Flecha" }, { value: "plus", label: "Signo más" }, { value: "none", label: "Sin indicador" }] },
    { key: "markerColor", label: "Color del indicador", kind: "color", optional: true },
    { key: "frame", label: "Marco de la lista", kind: "select", optional: true, options: [{ value: "card", label: "Una tarjeta con separadores" }, { value: "lines", label: "Solo separadores" }, { value: "boxes", label: "Una caja por apartado" }] },
    { key: "openBg", label: "Apartado abierto: color de fondo", kind: "color", optional: true },
    { key: "openBorder", label: "Apartado abierto: color del borde", kind: "color", optional: true },
    { key: "openTitleColor", label: "Apartado abierto: color del título", kind: "color", optional: true },
    { key: "lineColor", label: "Color de separadores y bordes", kind: "color", optional: true },
    {
      key: "items", label: "Apartados", kind: "list", max: 30, itemLabel: "Apartado", newItem: { title: "Nuevo apartado", text: "" },
      fields: [
        { key: "title", label: "Nombre del apartado", kind: "text", max: 200 },
        { key: "anchor", label: "Ancla del apartado (opcional)", kind: "text", sparse: true, max: 40, placeholder: "modalidad", hint: "Minúsculas, números y guiones. El enlace será la página seguida de #ancla. Vacío: se deriva del nombre si activas «Enlace directo a cada apartado»." },
        { key: "text", label: "Contenido", kind: "text", max: 2000, multiline: true },
      ],
    },
    { key: "firstOpen", label: "El primero empieza abierto", kind: "select", options: ON_OFF },
    { key: "exclusive", label: "Solo uno abierto a la vez", kind: "select", options: ON_OFF },
  ]),
  mod("video", "basicos", "video", "video youtube vimeo", [
    { key: "title", label: "Título (opcional)", kind: "text", max: 200, inline: true },
    { key: "url", label: "Dirección del vídeo", kind: "text", max: 500, placeholder: "https://www.youtube.com/watch?v=…", hint: "Pega el enlace de YouTube o Vimeo." },
    { key: "caption", label: "Texto bajo el vídeo (opcional)", kind: "text", max: 300, inline: true },
  ]),
  mod("html", "basicos", "html", "html codigo codigo-html embed tabla pegar fragmento", [
    { key: "html", label: "Código HTML", kind: "text", max: 100000, multiline: true, placeholder: "<h3>Título</h3><p>…</p>", hint: "Contenido estático: títulos, párrafos, listas, tablas, enlaces e imágenes. Puedes incluir un <style> o atributos style: se aplican solo dentro de este bloque. Se retiran el JavaScript, los recursos externos (url, @import), los iframes y los formularios." },
  ]),
  mod("separator", "basicos", "separator", "separador linea espacio", [
    { key: "kind", label: "Tipo", kind: "select", options: [{ value: "line", label: "Línea" }, { value: "space", label: "Solo espacio" }] },
  ]),
  mod("slideshow", "secciones", "slideshow", "slideshow slider diapositivas presentacion portada hero carrusel", [
    {
      key: "slides", label: "Diapositivas", kind: "list", max: 10, itemLabel: "Diapositiva",
      newItem: { imageUrl: "", mobileImageUrl: "", imageAlt: "", eyebrow: "", title: "Nueva diapositiva", text: "Escribe aquí el texto de la diapositiva", buttonLabel: "Más información", buttonUrl: "/contacto", button2Label: "", button2Url: "", align: "left", valign: "center", focus: "center" },
      fields: [
        { key: "imageUrl", label: "Imagen de fondo", kind: "image", altKey: "imageAlt" },
        { key: "imageAlt", label: ALT, kind: "text", max: 300 },
        { key: "mobileImageUrl", label: "Imagen para móvil (opcional)", kind: "image", advanced: true },
        { key: "eyebrow", label: "Antetítulo (opcional)", kind: "text", max: 80 },
        { key: "title", label: "Titular", kind: "text", max: 200 },
        { key: "text", label: "Texto", kind: "text", max: 400, multiline: true },
        { key: "buttonLabel", label: "Texto del botón (opcional)", kind: "text", max: 80 },
        { key: "buttonUrl", label: "A dónde lleva el botón", kind: "link" },
        { key: "button2Label", label: "Segundo botón (opcional)", kind: "text", max: 80 },
        { key: "button2Url", label: "A dónde lleva el segundo botón", kind: "link" },
        { key: "align", label: "Texto a la", kind: "select", options: [{ value: "left", label: "Izquierda" }, { value: "center", label: "Centro" }, { value: "right", label: "Derecha" }] },
        { key: "valign", label: "Altura del texto", kind: "select", options: [{ value: "top", label: "Arriba" }, { value: "center", label: "Centro" }, { value: "bottom", label: "Abajo" }], advanced: true },
        { key: "focus", label: "Punto focal de la imagen", kind: "select", options: [{ value: "center", label: "Centro" }, { value: "top", label: "Arriba" }, { value: "bottom", label: "Abajo" }, { value: "left", label: "Izquierda" }, { value: "right", label: "Derecha" }], advanced: true },
        { key: "keep", label: "Si la diapositiva está vacía", kind: "select", sparse: true, advanced: true, options: [{ value: "auto", label: "No publicarla" }, { value: "on", label: "Publicarla aunque esté vacía" }], hint: "Una diapositiva sin imagen, texto ni botones no se muestra en la web. Aquí puedes conservarla a propósito." },
      ],
    },
    { key: "height", label: "Altura", kind: "select", options: [{ value: "s", label: "Baja" }, { value: "m", label: "Media" }, { value: "l", label: "Alta" }, { value: "full", label: "Pantalla" }] },
    { key: "overlay", label: "Oscurecer la imagen", kind: "select", options: [{ value: "none", label: "No" }, { value: "light", label: "Poco" }, { value: "medium", label: "Medio" }, { value: "strong", label: "Mucho" }] },
    { key: "overlayPct", label: "Oscurecer la imagen, valor exacto (0 a 100 %)", kind: "text", optional: true, max: 6, placeholder: "37,5", hint: "Vacío = el nivel de arriba. Con valor, manda este: el porcentaje que escribes es el que se publica (1 % = 1 %)." },
    { key: "autoplay", label: "Avance automático", kind: "select", options: ON_OFF },
    { key: "interval", label: "Segundos por diapositiva", kind: "select", options: [{ value: "4", label: "4" }, { value: "6", label: "6" }, { value: "8", label: "8" }, { value: "10", label: "10" }] },
    { key: "transition", label: "Transición", kind: "select", options: [{ value: "slide", label: "Deslizar" }, { value: "fade", label: "Fundido" }], advanced: true },
    { key: "arrows", label: "Flechas", kind: "select", options: ON_OFF, advanced: true },
    { key: "dots", label: "Indicadores", kind: "select", options: ON_OFF, advanced: true },
    { key: "zoom", label: "Acercamiento lento de la imagen", kind: "select", options: ON_OFF, advanced: true },
    { key: "zoomAmount", label: "Intensidad del acercamiento", kind: "select", options: [{ value: "5", label: "Muy suave (5 %)" }, { value: "7", label: "Suave (7 %)" }, { value: "9", label: "Cinematográfico (9 %)" }, { value: "12", label: "Marcado (12 %)" }], advanced: true },
    { key: "zoomSeconds", label: "Duración del acercamiento", kind: "select", options: [{ value: "12", label: "12 segundos" }, { value: "16", label: "16 segundos" }, { value: "20", label: "20 segundos" }, { value: "28", label: "28 segundos" }], advanced: true },
    { key: "carPro", label: "Opciones profesionales de carrusel", kind: "select", optional: true, options: [{ value: "off", label: "No (presentación de siempre)" }, { value: "on", label: "Sí (varias a la vista, bucle, medidas exactas…)" }], hint: "Activa el motor de carrusel profesional: una o varias diapositivas a la vez, anchuras y alturas propias, posición inicial, escala, flechas e indicadores a tu medida y control desde otros componentes. Sin activarlo, la presentación no cambia." },
    ...carouselExtraFields("car", { key: "carPro", value: "on" }, true),
  ], { note: "Se pasa de diapositiva con las flechas, los indicadores, el dedo o el teclado. El avance automático se detiene al pasar el ratón o al tocar, y no se activa si la persona prefiere menos movimiento. Mientras editas, la presentación no avanza sola." }),
  mod("hero", "secciones", "hero", "cabecera portada banner imagen grande antetitulo boton secundario enlaces", [
    { key: "crumbs", label: "Migas de pan", kind: "select", optional: true, options: [{ value: "off", label: "No" }, { value: "on", label: "Automáticas" }], hint: "Salen encima del antetítulo. Se activan y se nombran en Ajustes de la página." },
    { key: "crumbsSeparator", label: "Separador de las migas", kind: "select", optional: true, options: CRUMB_SEPARATORS, onlyWhen: { key: "crumbs", value: "on" } },
    { key: "eyebrow", label: "Antetítulo (opcional)", kind: "text", optional: true, max: 80, inline: true, hint: "Una línea corta sobre el titular, por ejemplo «Plataforma de gestión»." },
    { key: "title", label: "Titular", kind: "text", max: 200, inline: true },
    { key: "titleHighlight", label: "Segunda parte del titular (otro color)", kind: "text", optional: true, max: 200, inline: true },
    { key: "titleBreak", label: "La segunda parte va", kind: "select", optional: true, options: [{ value: "line", label: "En otra línea" }, { value: "inline", label: "Seguida" }] },
    { key: "titleColor", label: "Color del titular", kind: "color", optional: true },
    { key: "highlightColor", label: "Color de la segunda parte", kind: "color", optional: true },
    { key: "titleRich", label: "Titular con formato por fragmentos (cualquier parte del texto)", kind: "rich", headline: true, optional: true },
    { key: "subtitle", label: "Subtítulo", kind: "text", max: 300, multiline: true, inline: true },
    { key: "imageUrl", label: "Imagen de fondo", kind: "image", altKey: "imageAlt" },
    { key: "videoUrl", label: "Vídeo de fondo (opcional)", kind: "text", optional: true, max: 500, hint: "Dirección de un archivo .mp4 o .webm, o de YouTube o Vimeo. La imagen de fondo queda de respaldo. YouTube y Vimeo solo se reproducen si el visitante acepta las cookies de publicidad." },
    { key: "textWidth", label: "Ancho del texto", kind: "select", optional: true, options: [{ value: "auto", label: "De serie" }, { value: "narrow", label: "Estrecho" }, { value: "medium", label: "Medio" }, { value: "wide", label: "Amplio" }, { value: "full", label: "Todo" }] },
    { key: "textY", label: "Altura del texto", kind: "select", optional: true, options: [{ value: "center", label: "Centro" }, { value: "top", label: "Arriba" }, { value: "bottom", label: "Abajo" }] },
    { key: "textPad", label: "Margen lateral del texto", kind: "select", optional: true, options: [{ value: "auto", label: "De serie" }, { value: "none", label: "Sin margen" }, { value: "s", label: "Poco" }, { value: "l", label: "Amplio" }] },
    gap("gapSubtitle", "Separación del subtítulo (ordenador)"),
    gap("gapSubtitleTablet", "Separación del subtítulo (tableta)"),
    gap("gapSubtitleMobile", "Separación del subtítulo (móvil)"),
    gap("gapButton", "Separación del botón (ordenador)"),
    gap("gapButtonTablet", "Separación del botón (tableta)"),
    gap("gapButtonMobile", "Separación del botón (móvil)"),
    { key: "imageAlt", label: ALT, kind: "text", max: 300 },
    { key: "buttonLabel", label: "Texto del botón", kind: "text", max: 80, inline: true, hint: "Déjalo vacío si no quieres botón." },
    { key: "buttonUrl", label: "A dónde lleva el botón", kind: "link" },
    { key: "buttonStyle", label: "Estilo del botón principal", kind: "select", optional: true, options: BTN("primary") },
    { key: "secondaryLabel", label: "Botón secundario (opcional)", kind: "text", optional: true, max: 80, inline: true },
    { key: "secondaryUrl", label: "A dónde lleva el botón secundario", kind: "link", optional: true },
    { key: "secondaryStyle", label: "Estilo del botón secundario", kind: "select", optional: true, options: BTN("outline") },
    {
      key: "links", label: "Enlaces complementarios", kind: "list", optional: true, max: 6, itemLabel: "Enlace", newItem: { label: "Nuevo enlace", url: "", icon: "none" },
      fields: [
        { key: "label", label: "Texto del enlace", kind: "text", max: 80 },
        { key: "url", label: "A dónde lleva", kind: "link" },
        { key: "icon", label: "Icono", kind: "select", options: HERO_LINK_ICONS },
      ],
    },
    { key: "layout", label: "Disposición de la imagen", kind: "select", optional: true, options: [{ value: "background", label: "Imagen de fondo" }, { value: "split", label: "Imagen enmarcada a un lado (el fondo es el del bloque)" }, { value: "fade", label: "Foto lateral fundida con el fondo" }], advanced: true },
    { key: "imagePriority", label: "Prioridad de carga de la foto lateral", kind: "select", optional: true, options: [{ value: "auto", label: "De serie" }, { value: "high", label: "Alta (se descarga antes)" }], hint: "Solo con la imagen a un lado o fundida. Actívala si la cabecera es lo primero que se ve en la página.", advanced: true },
  ]),
  mod("columns", "secciones", "columns", "columnas texto imagen dos", [
    { key: "eyebrow", label: "Antetítulo (opcional)", kind: "text", optional: true, max: 80, inline: true, hint: "Una línea corta sobre el titular, independiente de él." },
    { key: "title", label: "Título de la sección", kind: "text", max: 200, inline: true },
    { key: "html", label: "Texto", kind: "rich", inline: true },
    { key: "imageUrl", label: "Imagen", kind: "image", altKey: "imageAlt" },
    { key: "imageAlt", label: ALT, kind: "text", max: 300 },
    { key: "imagePosition", label: "Imagen a la", kind: "select", options: [{ value: "left", label: "Izquierda" }, { value: "right", label: "Derecha" }] },
    { key: "ratio", label: "Proporción de la foto en ordenador", kind: "select", optional: true, options: COLUMNS_RATIOS },
    { key: "ratioMobile", label: "Proporción de la foto en móvil", kind: "select", optional: true, options: [{ value: "same", label: "Igual que en ordenador" }, { value: "4-3", label: "4:3" }, ...COLUMNS_RATIOS.slice(1)] },
    { key: "buttonLabel", label: "Texto del botón (opcional)", kind: "text", max: 80, inline: true },
    { key: "buttonUrl", label: "A dónde lleva el botón", kind: "link" },
  ]),
  mod("cta", "marketing", "cta", "llamada accion cta contacto destacado", [
    { key: "eyebrow", label: "Antetítulo (opcional)", kind: "text", optional: true, max: 80, inline: true, hint: "Una línea corta sobre el título." },
    { key: "title", label: "Título", kind: "text", max: 200, inline: true },
    { key: "text", label: "Texto", kind: "text", max: 500, multiline: true, inline: true },
    { key: "buttonLabel", label: "Texto del botón", kind: "text", max: 80, inline: true },
    { key: "buttonUrl", label: "A dónde lleva el botón", kind: "link" },
    { key: "secondaryLabel", label: "Segundo botón (opcional)", kind: "text", max: 80, inline: true },
    { key: "secondaryUrl", label: "A dónde lleva el segundo botón", kind: "link" },
  ]),
  mod("floating", "estructura", "spacer", "flotante fijo boton esquina contacto llamar reservar whatsapp siempre visible desplazamiento", [
    { key: "label", label: "Texto del botón", kind: "text", max: 40, inline: true },
    { key: "url", label: "A dónde lleva", kind: "link" },
    { key: "icon", label: "Icono", kind: "icon" },
    { key: "shape", label: "Forma", kind: "select", options: [{ value: "pill", label: "Con texto (píldora)" }, { value: "circle", label: "Solo icono (círculo)" }] },
    { key: "side", label: "Esquina", kind: "select", options: [{ value: "right", label: "Abajo a la derecha" }, { value: "left", label: "Abajo a la izquierda" }] },
    { key: "offset", label: "Altura", kind: "select", options: [{ value: "low", label: "Abajo del todo" }, { value: "high", label: "Más arriba (para no tapar otros botones flotantes)" }] },
    { key: "showAfter", label: "Cuándo aparece", kind: "select", options: [{ value: "0", label: "Siempre" }, { value: "300", label: "Tras desplazarse un poco" }, { value: "800", label: "Tras desplazarse bastante" }] },
    { key: "hideOnMobile", label: "En el móvil", kind: "select", options: [{ value: "no", label: "Se ve" }, { value: "yes", label: "Se oculta" }] },
    { key: "color", label: "Color (opcional)", kind: "color", optional: true, hint: "Vacío: el color de acento de la web." },
    { key: "dismissible", label: "Se puede cerrar", kind: "select", options: [{ value: "off", label: "No" }, { value: "on", label: "Sí (recuerda que se cerró en esa visita)" }] },
  ], { note: "No ocupa sitio en la página: se queda fijo en una esquina. En el editor se ve como un recuadro; la web lo muestra flotando." }),
  mod("page_accent", "estructura", "spacer", "color acento pagina tema marca familia botones enlaces", [
    { key: "color", label: "Color de acento de la página", kind: "color", hint: "Se aplica a los botones, enlaces y detalles de TODAS las secciones de la página. Una sección puede tener su propio acento (pestaña Diseño). Vacío: el de la marca. Coloca este módulo una sola vez, donde quieras." },
  ], { note: "No se ve en la web: solo cambia el color de acento de la página. Si lo pones dos veces, vale el primero." }),
  mod("pricebox", "marketing", "pricing", "precio caja oferta estado disponible solicitud proximamente insignia periodicidad catalogo plan boton", [
    { key: "eyebrow", label: "Antetítulo (opcional)", kind: "text", optional: true, max: 80, inline: true },
    { key: "title", label: "Nombre de la oferta", kind: "text", max: 120, inline: true },
    { key: "description", label: "Descripción (opcional)", kind: "text", optional: true, max: 300, multiline: true, inline: true },
    { key: "priceRefPlan", label: "Origen del precio", kind: "priceRef", optional: true },
    { key: "priceRefTariff", label: "Periodo del precio", kind: "text", optional: true, max: 10, advanced: true },
    { key: "priceRefV", label: "Versión de la referencia de precio", kind: "text", optional: true, max: 2, advanced: true },
    { key: "priceRefSource", label: "Origen del catálogo del precio", kind: "text", optional: true, max: 10, advanced: true },
    { key: "state", label: "Estado de la oferta", kind: "select", options: [{ value: "available", label: "Disponible" }, { value: "on_request", label: "Bajo solicitud" }, { value: "coming_soon", label: "Próximamente" }, { value: "in_preparation", label: "En preparación" }, { value: "limited", label: "Plazas limitadas" }, { value: "new", label: "Novedad" }, { value: "popular", label: "Más elegido" }, { value: "retired", label: "No disponible" }], hint: "Con un plan del catálogo manda el estado del catálogo. «Próximamente», «En preparación» y «No disponible» ocultan el botón." },
    { key: "stateLabel", label: "Texto de la insignia (opcional)", kind: "text", optional: true, max: 40, hint: "Vacío: el nombre del estado en el idioma de la página." },
    { key: "price", label: "Precio escrito a mano", kind: "text", max: 40, hint: "Tal como quieres que se vea: «49 €», «Desde 20 €», «Consúltanos»…" },
    { key: "periodicity", label: "Periodicidad", kind: "select", options: [{ value: "monthly", label: "Al mes" }, { value: "yearly", label: "Al año" }, { value: "once", label: "Pago único" }, { value: "none", label: "Ninguna" }] },
    { key: "period", label: "Texto de periodicidad propio (opcional)", kind: "text", optional: true, max: 40, advanced: true },
    { key: "note", label: "Nota bajo el precio (opcional)", kind: "text", optional: true, max: 200, multiline: true },
    { key: "features", label: "Características (una por línea)", kind: "text", optional: true, max: 1500, multiline: true },
    { key: "buttonLabel", label: "Texto del botón", kind: "text", max: 60 },
    { key: "buttonUrl", label: "A dónde lleva el botón", kind: "link" },
    { key: "buttonParams", label: "Parámetros que se añaden al enlace (opcional)", kind: "text", optional: true, max: 400, multiline: true, advanced: true, hint: "Uno por línea, clave=valor. Valores del momento: {plan}, {periodo}, {pagina}, {idioma}. Ejemplo: origen=caja-{pagina}" },
    { key: "tone", label: "Aspecto de la caja", kind: "select", options: [{ value: "plain", label: "Normal" }, { value: "highlight", label: "Destacada" }, { value: "soft", label: "Suave" }] },
    { key: "followPeriod", label: "Con un plan del catálogo: seguir el selector mensual/anual de la página", kind: "select", optional: true, options: [{ value: "on", label: "Sí (si la página tiene el selector)" }, { value: "off", label: "No: usa su propia tarifa" }], advanced: true },
    { key: "contractPath", label: "Páginas de contratación a las que se añade el plan y el periodo", kind: "text", optional: true, max: 200, advanced: true, placeholder: "/contratacion" },
    { key: "planParam", label: "Nombre del parámetro del plan", kind: "text", optional: true, max: 30, advanced: true, placeholder: "plan" },
    { key: "periodParam", label: "Nombre del parámetro del periodo", kind: "text", optional: true, max: 30, advanced: true, placeholder: "periodo" },
    { key: "monthlyValue", label: "Valor del periodo mensual", kind: "text", optional: true, max: 30, advanced: true, placeholder: "mensual" },
    { key: "yearlyValue", label: "Valor del periodo anual", kind: "text", optional: true, max: 30, advanced: true, placeholder: "anual" },
  ], { note: "Los importes escritos a mano son texto: no se cobran desde aquí. Con un plan del catálogo, el precio, el periodo, el IVA y el estado salen del catálogo y no se pueden escribir; si el catálogo no responde se muestra «No disponible», nunca el precio manual." }),
  mod("pricing", "marketing", "pricing", "precios tarifas planes tabla comparador", [
    { key: "title", label: "Título", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Introducción (opcional)", kind: "text", max: 500, multiline: true, inline: true },
    {
      key: "plans", label: "Planes", kind: "list", appearance: true, max: 6, itemLabel: "Plan",
      newItem: { name: "Nuevo plan", price: "0 €", period: "al mes", description: "", features: "Una ventaja", buttonLabel: "Lo quiero", buttonUrl: "/contacto", highlighted: "off" },
      fields: [
        { key: "name", label: "Nombre del plan", kind: "text", max: 80 },
        { key: "priceRefPlan", label: "Origen del precio", kind: "priceRef", sparse: true },
        // Parte de la misma referencia (la edita «Origen del precio»; el inspector no las muestra aparte)
        { key: "priceRefTariff", label: "Periodo del precio", kind: "text", sparse: true, max: 10, advanced: true },
        { key: "priceRefV", label: "Versión de la referencia de precio", kind: "text", sparse: true, max: 2, advanced: true },
        { key: "priceRefSource", label: "Origen del catálogo del precio", kind: "text", sparse: true, max: 10, advanced: true },
        { key: "price", label: "Precio", kind: "text", max: 40, hint: "Tal como quieres que se vea: «49 €», «Desde 20 €», «Consúltanos»…" },
        { key: "period", label: "Periodo (opcional)", kind: "text", max: 40 },
        { key: "description", label: "Descripción breve (opcional)", kind: "text", max: 200 },
        { key: "features", label: "Características (una por línea)", kind: "text", max: 1500, multiline: true },
        { key: "buttonLabel", label: "Texto del botón", kind: "text", max: 60 },
        { key: "buttonUrl", label: "A dónde lleva el botón", kind: "link" },
        { key: "buttonStyle", label: "Estilo del botón", kind: "select", sparse: true, options: [{ value: "auto", label: "De serie (principal si el plan está destacado)" }, ...BTN("primary")] },
        { key: "buttonParams", label: "Parámetros del botón (opcional)", kind: "text", sparse: true, max: 400, multiline: true, advanced: true, hint: "Uno por línea, clave=valor. Valores del momento: {plan}, {periodo}, {pagina}, {idioma}." },
        { key: "button2Label", label: "Segundo botón (opcional)", kind: "text", sparse: true, max: 60 },
        { key: "button2Url", label: "A dónde lleva el segundo botón", kind: "link", sparse: true },
        { key: "button2Style", label: "Estilo del segundo botón", kind: "select", sparse: true, options: BTN("outline") },
        { key: "note", label: "Nota de facturación (opcional)", kind: "text", sparse: true, max: 200, hint: "Texto pequeño bajo el precio: tarifa anual, IVA, pago único…" },
        { key: "priceAnnual", label: "Precio anual (con el selector mensual/anual)", kind: "text", sparse: true, max: 40 },
        { key: "periodAnnual", label: "Periodo anual", kind: "text", sparse: true, max: 40 },
        { key: "noteAnnual", label: "Nota de facturación anual", kind: "text", sparse: true, max: 200 },
        { key: "highlighted", label: "Destacar este plan", kind: "select", options: ON_OFF },
        { key: "badge", label: "Texto del distintivo (opcional)", kind: "text", sparse: true, max: 40, hint: "Solo en el plan destacado. Vacío: «Recomendado» en el idioma de la página." },
      ],
    },
    { key: "badgePosition", label: "Posición del distintivo", kind: "select", optional: true, options: [{ value: "top", label: "Arriba, en el centro" }, { value: "left", label: "Arriba, a la izquierda" }, { value: "right", label: "Arriba, a la derecha" }, { value: "inside", label: "Dentro de la tarjeta, sobre el nombre" }, { value: "none", label: "Sin distintivo" }] },
    { key: "featuredLift", label: "Desplazamiento de la tarjeta destacada", kind: "select", optional: true, options: [{ value: "sm", label: "Elevada 8 px (de serie)" }, { value: "none", label: "A la misma altura" }, { value: "md", label: "Elevada 16 px" }, { value: "lg", label: "Elevada 24 px" }], hint: "Solo desde 768 px de ancho; en el móvil las tarjetas van una debajo de otra." },
    { key: "featuredBorder", label: "Borde de la tarjeta destacada", kind: "select", optional: true, options: [{ value: "accent", label: "Acento con anillo (de serie)" }, { value: "thick", label: "Acento grueso" }, { value: "thin", label: "Acento fino" }, { value: "none", label: "Como las demás tarjetas" }] },
    { key: "billing", label: "Selector mensual / anual", kind: "select", optional: true, options: [{ value: "off", label: "No mostrar" }, { value: "on", label: "Mostrar (precio anual de cada plan; los enlazados al catálogo usan su tarifa anual)" }] },
    { key: "billingPosition", label: "Posición del selector mensual / anual", kind: "select", optional: true, onlyWhen: { key: "billing", value: "on" }, options: [{ value: "center", label: "En el centro, sobre los planes" }, { value: "left", label: "A la izquierda, sobre los planes" }, { value: "right", label: "A la derecha, sobre los planes" }, { value: "header", label: "A la derecha del título" }] },
    { key: "monthlyLabel", label: "Rótulo «mensual»", kind: "text", optional: true, max: 30 },
    { key: "annualLabel", label: "Rótulo «anual»", kind: "text", optional: true, max: 30 },
    { key: "annualBadge", label: "Etiqueta junto a «anual» (opcional)", kind: "text", optional: true, max: 30 },
    { key: "contractPath", label: "Páginas de contratación a las que se añade el plan y el periodo", kind: "text", optional: true, max: 200, advanced: true, placeholder: "/contratacion", hint: "Rutas de tu sitio separadas por comas. Los botones que lleven a ellas reciben el plan y el periodo elegidos. Vacío: /contratacion." },
    { key: "planParam", label: "Nombre del parámetro del plan", kind: "text", optional: true, max: 30, advanced: true, placeholder: "plan" },
    { key: "periodParam", label: "Nombre del parámetro del periodo", kind: "text", optional: true, max: 30, advanced: true, placeholder: "periodo", hint: "También se lee de la dirección de la página (por ejemplo ?periodo=anual) para entrar con el periodo ya elegido." },
    { key: "monthlyValue", label: "Valor del periodo mensual", kind: "text", optional: true, max: 30, advanced: true, placeholder: "mensual" },
    { key: "yearlyValue", label: "Valor del periodo anual", kind: "text", optional: true, max: 30, advanced: true, placeholder: "anual" },
  ], { note: "Los precios son textos que escribes tú: no se cobran desde aquí. Para vender, usa los productos de tu tienda." }),
  mod("stats", "marketing", "stats", "cifras numeros contador estadisticas datos", [
    { key: "title", label: "Título (opcional)", kind: "text", max: 200, inline: true },
    {
      key: "items", label: "Cifras", kind: "list", appearance: true, max: 6, itemLabel: "Cifra", newItem: { value: "100", suffix: "", label: "Lo que cuenta esta cifra" },
      fields: [
        { key: "value", label: "Número", kind: "text", max: 15, hint: "Solo cifras (por ejemplo 2500)." },
        { key: "suffix", label: "Detrás del número (opcional)", kind: "text", max: 20, hint: "Por ejemplo «+», «%» o «años»." },
        { key: "label", label: "Qué significa", kind: "text", max: 120 },
      ],
    },
    { key: "animate", label: "Contar al aparecer", kind: "select", options: ON_OFF },
  ]),
  mod("before_after", "contenido", "before-after", "antes despues comparar comparador reforma resultado transformacion deslizar foto imagen", [
    { key: "title", label: "Título (opcional)", kind: "text", max: 200, inline: true },
    { key: "beforeImageUrl", label: "Imagen de antes", kind: "image", altKey: "beforeAlt" },
    { key: "beforeAlt", label: ALT, kind: "text", max: 300 },
    { key: "beforeLabel", label: "Rótulo de antes", kind: "text", max: 40 },
    { key: "afterImageUrl", label: "Imagen de después", kind: "image", altKey: "afterAlt" },
    { key: "afterAlt", label: ALT, kind: "text", max: 300 },
    { key: "afterLabel", label: "Rótulo de después", kind: "text", max: 40 },
    { key: "start", label: "Posición inicial", kind: "select", options: [{ value: "25", label: "25 %" }, { value: "50", label: "Mitad" }, { value: "75", label: "75 %" }] },
    { key: "caption", label: "Pie de foto (opcional)", kind: "text", max: 300 },
  ]),
  mod("announcement", "marketing", "announcement", "aviso anuncio barra franja promocion oferta novedad banner cabecera", [
    { key: "text", label: "Texto del aviso", kind: "text", max: 200, inline: true },
    { key: "linkLabel", label: "Texto del enlace (opcional)", kind: "text", max: 60 },
    { key: "linkUrl", label: "A dónde lleva el enlace", kind: "link" },
    { key: "tone", label: "Color", kind: "select", options: [{ value: "brand", label: "Marca" }, { value: "dark", label: "Oscuro" }, { value: "soft", label: "Suave" }] },
    { key: "dismissible", label: "El visitante puede cerrarlo", kind: "select", options: ON_OFF },
  ], { note: "Para que se muestre solo entre dos fechas, usa «Avanzado › Vigencia programada» (modo profesional)." }),
  mod("countdown", "marketing", "countdown", "cuenta atras contador plazo oferta lanzamiento evento fecha limite reloj", [
    { key: "title", label: "Título", kind: "text", max: 200, inline: true },
    { key: "endsAt", label: "Fecha y hora en que termina", kind: "datetime" },
    { key: "timeZone", label: "Zona horaria", kind: "select", options: COUNTDOWN_ZONES },
    { key: "afterEnd", label: "Al terminar", kind: "select", options: [{ value: "message", label: "Mostrar un mensaje" }, { value: "hide", label: "Ocultar el bloque" }] },
    { key: "endMessage", label: "Mensaje al terminar", kind: "text", max: 200 },
    { key: "buttonLabel", label: "Texto del botón (opcional)", kind: "text", max: 60 },
    { key: "buttonUrl", label: "A dónde lleva el botón", kind: "link" },
  ]),
  mod("podcast", "contenido", "podcast", "audio podcast episodio escuchar reproductor mp3 sonido musica entrevista radio", [
    { key: "title", label: "Título", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Introducción (opcional)", kind: "text", max: 500, multiline: true, inline: true },
    { key: "coverUrl", label: "Portada (opcional)", kind: "image", altKey: "coverAlt" },
    { key: "coverAlt", label: ALT, kind: "text", max: 300 },
    {
      key: "episodes", label: "Episodios", kind: "list", max: 20, itemLabel: "Episodio", newItem: { title: "Nuevo episodio", text: "", audioUrl: "" },
      fields: [
        { key: "title", label: "Título del episodio", kind: "text", max: 200 },
        { key: "text", label: "Descripción (opcional)", kind: "text", max: 500, multiline: true },
        { key: "audioUrl", label: "Dirección del audio", kind: "text", max: 1000, placeholder: "https://…/episodio.mp3", hint: "Dirección https de un archivo MP3, M4A u OGG alojado por ti o por tu plataforma de podcast." },
      ],
    },
  ]),
  mod("tabs", "contenido", "tabs", "pestanas tabs apartados secciones plegar contenido imagen paso como funciona", [
    { key: "eyebrow", label: "Antetítulo (opcional)", kind: "text", optional: true, max: 80, inline: true, hint: "Una línea corta sobre el título." },
    { key: "title", label: "Título (opcional)", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Introducción (opcional)", kind: "text", optional: true, max: 500, multiline: true, inline: true },
    { key: "layout", label: "Posición del selector", kind: "select", optional: true, options: [{ value: "top", label: "Pestañas arriba" }, { value: "side", label: "Lista a la izquierda y panel a la derecha" }, { value: "bottom", label: "Pestañas debajo del contenido" }, { value: "right", label: "Lista a la derecha y panel a la izquierda" }] },
    { key: "selector", label: "Selector de pestañas", kind: "select", optional: true, options: [{ value: "show", label: "Mostrar el de este bloque" }, { value: "hide", label: "Ocultarlo (las elige otro elemento de la página)" }], hint: "Con el selector oculto, las pestañas se cambian desde botones o iconos de la página con la acción «Elegir pestaña» (Interacciones)." },
    { key: "selectorHidden", label: "Ocultar el selector según el dispositivo", kind: "select", optional: true, options: TAB_SELECTOR_HIDDEN, hint: "Por ejemplo, oculto en escritorio si los elige un diagrama de iconos. Escritorio: 1024 px o más; tableta: 768–1023 px; móvil: hasta 767 px." },
    { key: "selectorFallback", label: "Selector de respaldo", kind: "select", optional: true, options: TAB_FALLBACK_MODES, hint: "Un desplegable compacto que aparece solo donde has ocultado el selector, para no dejar las fichas inaccesibles. En «Automático» no aparece si una regla de Interacciones elige estas pestañas (acción «Elegir pestaña» o su estado); si el elemento que las dispara está oculto en ese dispositivo, elige «Siempre»." },
    { key: "selectorAlign", label: "Alineación del selector", kind: "select", optional: true, options: [{ value: "start", label: "Al principio" }, { value: "center", label: "Centrado" }, { value: "end", label: "Al final" }] },
    { key: "selectorStyle", label: "Estilo del selector", kind: "select", optional: true, options: [{ value: "underline", label: "Subrayado" }, { value: "pills", label: "Píldoras" }, { value: "segmented", label: "Segmentado" }], hint: "Solo con las pestañas arriba o debajo del contenido." },
    { key: "selectorBarColor", label: "Fondo de la barra del selector", kind: "color", optional: true },
    { key: "mobileSelector", label: "Selector en móvil", kind: "select", optional: true, options: [{ value: "wrap", label: "Varias líneas" }, { value: "scroll", label: "Tira horizontal deslizable" }], hint: "Solo en pantallas de móvil. La tira se desliza con el dedo o se recorre con las flechas del teclado." },
    { key: "bulletColor", label: "Color de la marca de los puntos", kind: "color", optional: true },
    { key: "panelOrder", label: "Orden del interior de cada pestaña", kind: "order", optional: true, options: TAB_PARTS, hint: "Sube o baja cada parte: por ejemplo, el texto antes que la imagen. Cada pestaña puede tener su propio orden." },
    { key: "panelOrderTablet", label: "Orden del interior en tableta y móvil", kind: "order", optional: true, options: TAB_PARTS, hint: "Solo si debe ser distinto del general en pantallas de hasta 1023 px. No cambia las pestañas con orden propio." },
    { key: "panelOrderMobile", label: "Orden del interior en móvil", kind: "order", optional: true, options: TAB_PARTS, hint: "Solo si debe ser distinto en pantallas de hasta 767 px. Vacío: el de tableta." },
    { key: "transition", label: "Transición entre contenidos", kind: "select", optional: true, options: [{ value: "none", label: "Ninguna" }, { value: "fade", label: "Fundido" }, { value: "slide", label: "Deslizar" }, { value: "zoom", label: "Zoom suave" }], hint: "Con «reducir movimiento» activado en el dispositivo no se anima." },
    { key: "transitionMs", label: "Duración de la transición", kind: "select", optional: true, options: [{ value: "300", label: "Normal (0,3 s)" }, { value: "150", label: "Rápida (0,15 s)" }, { value: "600", label: "Lenta (0,6 s)" }, { value: "900", label: "Muy lenta (0,9 s)" }] },
    { key: "imageFrame", label: "Marco de las imágenes", kind: "select", optional: true, options: [{ value: "none", label: "Sin marco" }, { value: "browser", label: "Ventana de navegador" }] },
    { key: "frameDots", label: "Puntos de la ventana", kind: "select", optional: true, options: [{ value: "color", label: "De colores" }, { value: "first", label: "Solo el primero en color" }, { value: "muted", label: "Grises" }, { value: "none", label: "Sin puntos" }], onlyWhen: { key: "imageFrame", value: "browser" } },
    { key: "frameBarColor", label: "Color de la barra de la ventana", kind: "color", optional: true, onlyWhen: { key: "imageFrame", value: "browser" } },
    { key: "imageRatio", label: "Proporción de las imágenes", kind: "select", optional: true, options: [{ value: "auto", label: "La de cada imagen" }, { value: "16-10", label: "16:10" }, { value: "16-9", label: "16:9" }, { value: "3-2", label: "3:2" }, { value: "4-3", label: "4:3" }, { value: "1-1", label: "Cuadrada" }], hint: "Con una proporción, el hueco se reserva antes de cargar y el panel no salta al cambiar de pestaña." },
    { key: "imageInset", label: "Margen alrededor de la imagen (px)", kind: "text", optional: true, sparse: true, max: 3, hint: "Separa la imagen del borde del panel sin mover el texto. De 0 a 80." },
    { key: "numbered", label: "Numerar las pestañas", kind: "select", optional: true, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí (01, 02…)" }] },
    { key: "numberSize", label: "Tamaño del número (px)", kind: "text", optional: true, sparse: true, max: 3, hint: "De 20 a 96. Vacío: 36.", onlyWhen: { key: "numbered", value: "on" } },
    { key: "numberRadius", label: "Radio del número (px)", kind: "text", optional: true, sparse: true, max: 3, hint: "De 0 a 48.", onlyWhen: { key: "numbered", value: "on" } },
    { key: "activeMark", label: "Señal en la pestaña activa", kind: "select", optional: true, options: [{ value: "none", label: "Ninguna" }, { value: "arrow", label: "Flecha al final" }] },
    { key: "stateColors", label: "Colores por estado (todas las pestañas)", kind: "stateColors", optional: true, hint: "Fondo, texto y borde de la pestaña y del panel en cada estado, por dispositivo. Vacío: los colores del tema." },
    { key: "deepLink", label: "Enlace directo a cada pestaña", kind: "select", optional: true, options: [{ value: "off", label: "Solo las que tengan ancla propia" }, { value: "on", label: "Todas (ancla derivada del nombre)" }], hint: "Abre la pestaña al entrar con #ancla y actualiza la dirección al elegirla, para compartirla." },
    {
      key: "items", label: "Pestañas", kind: "list", max: 8, itemLabel: "Pestaña", newItem: { label: "Nueva pestaña", text: "", title: "", bullets: "", imageUrl: "", imageAlt: "", badge: "", linkLabel: "", linkUrl: "" },
      fields: [
        { key: "label", label: "Nombre de la pestaña", kind: "text", max: 80 },
        { key: "anchor", label: "Ancla de la pestaña (opcional)", kind: "text", sparse: true, max: 40, placeholder: "como-funciona", hint: "Minúsculas, números y guiones. El enlace será la página seguida de #ancla. Vacío: se deriva del nombre si activas «Enlace directo a cada pestaña»." },
        { key: "title", label: "Título del panel (opcional)", kind: "text", sparse: true, max: 120 },
        { key: "panelStyle", label: "Estilo del panel de esta pestaña", kind: "select", sparse: true, options: [{ value: "default", label: "Como las demás" }, { value: "soft", label: "Fondo suave" }, { value: "brand", label: "Color de marca" }, { value: "dark", label: "Fondo oscuro" }, { value: "plain", label: "Sin marco" }] },
        { key: "panelLayout", label: "Imagen y texto de esta pestaña", kind: "select", sparse: true, options: [{ value: "stack", label: "Uno debajo del otro" }, { value: "side", label: "La imagen al lado del texto" }] },
        { key: "order", label: "Orden propio de esta pestaña", kind: "order", sparse: true, options: TAB_PARTS, hint: "Vacío: el orden general de las pestañas." },
        { key: "orderTablet", label: "Orden propio en tableta y móvil", kind: "order", sparse: true, options: TAB_PARTS, hint: "Vacío: el orden propio de la pestaña o, si no lo tiene, el general para tableta." },
        { key: "orderMobile", label: "Orden propio en móvil", kind: "order", sparse: true, options: TAB_PARTS, hint: "Vacío: el de tableta." },
        { key: "stateColors", label: "Colores por estado de esta pestaña", kind: "stateColors", sparse: true, hint: "Sustituyen a los generales solo en esta pestaña." },
        { key: "text", label: "Descripción", kind: "text", max: 2000, multiline: true },
        { key: "bullets", label: "Puntos destacados (uno por línea)", kind: "text", sparse: true, max: 600, multiline: true },
        { key: "imageUrl", label: "Imagen asociada", kind: "image", sparse: true, altKey: "imageAlt" },
        { key: "imageAlt", label: ALT, kind: "text", sparse: true, max: 300 },
        { key: "frameTitle", label: "Título en la barra de la ventana", kind: "text", sparse: true, max: 80 },
        { key: "numberColor", label: "Color del número de esta pestaña", kind: "color", sparse: true },
        { key: "numberColor2", label: "Segundo color del número (degradado en la activa)", kind: "color", sparse: true },
        { key: "badge", label: "Etiqueta (opcional)", kind: "text", sparse: true, max: 40 },
        { key: "badgeState", label: "Insignia de estado (opcional)", kind: "select", sparse: true, options: [{ value: "none", label: "Sin estado" }, { value: "available", label: "Disponible" }, { value: "on_request", label: "Bajo solicitud" }, { value: "coming_soon", label: "Próximamente" }, { value: "in_preparation", label: "En preparación" }, { value: "limited", label: "Plazas limitadas" }, { value: "new", label: "Novedad" }, { value: "popular", label: "Más elegido" }, { value: "retired", label: "No disponible" }] },
        { key: "linkLabel", label: "Texto del enlace (opcional)", kind: "text", sparse: true, max: 60 },
        { key: "linkUrl", label: "A dónde lleva el enlace", kind: "link", sparse: true },
      ],
    },
  ], { note: "Las pestañas se añaden, quitan y reordenan desde la lista. En el móvil se convierten en una lista con el panel debajo de la pestaña elegida." }),
  mod("timeline", "contenido", "timeline", "linea temporal cronologia historia hitos pasos proceso como trabajamos", [
    { key: "title", label: "Título (opcional)", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Introducción (opcional)", kind: "text", max: 500, multiline: true, inline: true },
    {
      key: "items", label: "Hitos", kind: "list", max: 20, itemLabel: "Hito", newItem: { date: "", title: "Nuevo hito", text: "" },
      fields: [
        { key: "date", label: "Fecha o paso (opcional)", kind: "text", max: 60 },
        { key: "title", label: "Título", kind: "text", max: 200 },
        { key: "text", label: "Texto (opcional)", kind: "text", max: 1000, multiline: true },
      ],
    },
  ]),
  mod("comparison", "marketing", "comparison", "comparativa comparar planes tabla tarifas precios diferencias caracteristicas opciones grupos columnas", [
    { key: "title", label: "Título (opcional)", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Introducción (opcional)", kind: "text", max: 500, multiline: true, inline: true },
    {
      key: "cols", label: "Columnas (opciones que se comparan)", kind: "list", max: 8, itemLabel: "Columna", newItem: { name: "Nueva opción", summary: "" },
      fields: [
        { key: "name", label: "Nombre de la opción", kind: "text", max: 40 },
        { key: "summary", label: "Resumen breve (opcional)", kind: "text", max: 200, multiline: true },
        { key: "highlighted", label: "Columna destacada", kind: "select", sparse: true, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí, la recomendada" }] },
        { key: "ctaLabel", label: "Texto del botón al pie (opcional)", kind: "text", sparse: true, max: 60 },
        { key: "ctaUrl", label: "A dónde lleva el botón al pie", kind: "link", sparse: true },
        { key: "ctaStyle", label: "Estilo del botón al pie", kind: "select", sparse: true, options: [{ value: "outline", label: "Contorno" }, { value: "primary", label: "Relleno" }, { value: "link", label: "Solo texto" }] },
        // El precio de la columna sale del catálogo publicado: con referencia no se pinta nunca un precio escrito a mano
        { key: "priceRefPlan", label: "Precio de esta opción", kind: "priceRef", sparse: true },
        { key: "priceRefTariff", label: "Periodo del precio", kind: "text", sparse: true, max: 10, advanced: true },
        { key: "priceRefV", label: "Versión de la referencia de precio", kind: "text", sparse: true, max: 2, advanced: true },
        { key: "priceRefSource", label: "Origen del catálogo del precio", kind: "text", sparse: true, max: 10, advanced: true },
      ],
    },
    {
      key: "rows", label: "Filas y grupos", kind: "list", max: 120, big: true, itemLabel: "Fila", newItem: { kind: "text", feature: "Nueva característica", a: "sí", b: "sí", c: "" },
      addKinds: [{ label: "Añadir grupo", item: { kind: "group", feature: "Nuevo grupo" } }, { label: "Añadir fila de precio del catálogo", item: { kind: "price", feature: "Precio" } }],
      fields: [
        { key: "kind", label: "Tipo de fila", kind: "select", options: [{ value: "text", label: "Fila de texto" }, { value: "price", label: "Precio del catálogo" }, { value: "group", label: "Grupo (título que agrupa las filas siguientes)" }] },
        { key: "feature", label: "Nombre de la fila o del grupo", kind: "text", max: 120 },
        { key: "fold", label: "Grupo plegable", kind: "select", sparse: true, onlyKinds: ["group"], options: [{ value: "on", label: "Sí, se puede plegar" }, { value: "off", label: "No: siempre abierto" }] },
        { key: "note", label: "Nota del grupo (opcional)", kind: "text", sparse: true, max: 80, onlyKinds: ["group"] },
        { key: "key", label: "Diferencia clave (se destaca arriba, hasta 8)", kind: "select", sparse: true, onlyKinds: ["text", "price"], options: [{ value: "off", label: "No" }, { value: "on", label: "Sí" }] },
        { key: "pin", label: "Al plegar su grupo", kind: "select", sparse: true, onlyKinds: ["text", "price"], options: [{ value: "off", label: "La fila se oculta" }, { value: "on", label: "La fila sigue a la vista" }] },
        { key: "anchor", label: "Ancla de la fila (opcional)", kind: "text", sparse: true, max: 40, onlyKinds: ["text", "price"], placeholder: "hotel-net-pms", hint: "Enlace estable a esta fila: la página seguida de #ancla abre su grupo y la lleva a la vista. Minúsculas, números y guiones. Vacío: una ancla automática que cambia si reordenas las filas." },
        { key: "a", label: "Valor de la opción 1", kind: "text", max: 200, onlyKinds: ["text"], colCell: 0, hint: "Escribe «sí» (marca), «no» (ausente), «parcial» o un valor corto como «5 usuarios»." },
        { key: "b", label: "Valor de la opción 2", kind: "text", max: 200, onlyKinds: ["text"], colCell: 1 },
        { key: "c", label: "Valor de la opción 3", kind: "text", max: 200, onlyKinds: ["text"], colCell: 2 },
        { key: "d", label: "Valor de la opción 4", kind: "text", sparse: true, max: 200, onlyKinds: ["text"], colCell: 3 },
        { key: "e", label: "Valor de la opción 5", kind: "text", sparse: true, max: 200, onlyKinds: ["text"], colCell: 4 },
        { key: "f", label: "Valor de la opción 6", kind: "text", sparse: true, max: 200, onlyKinds: ["text"], colCell: 5 },
        { key: "g", label: "Valor de la opción 7", kind: "text", sparse: true, max: 200, onlyKinds: ["text"], colCell: 6 },
        { key: "h", label: "Valor de la opción 8", kind: "text", sparse: true, max: 200, onlyKinds: ["text"], colCell: 7 },
      ],
    },
    { key: "startOpen", label: "Grupos al abrir la página", kind: "select", options: [{ value: "open", label: "Abiertos" }, { value: "closed", label: "Cerrados" }] },
    { key: "narrow", label: "En pantallas estrechas", kind: "select", optional: true, options: [{ value: "scroll", label: "La tabla se desplaza a los lados (de serie)" }, { value: "stack", label: "Apilar: el nombre de la fila encima de los valores" }, { value: "stackHeader", label: "Apilar y dejar fijos arriba los nombres de las columnas" }], hint: "Por debajo de 900 px de ancho." },
    { key: "headerStyle", label: "Estilo de la cabecera de la tabla", kind: "select", optional: true, options: [{ value: "soft", label: "Fondo suave" }, { value: "accent", label: "Color de acento" }, { value: "plain", label: "Sin fondo" }] },
    { key: "groupStyle", label: "Estilo de las filas de grupo", kind: "select", optional: true, options: [{ value: "soft", label: "Fondo suave" }, { value: "accent", label: "Tinte de acento" }, { value: "line", label: "Línea de acento" }, { value: "caps", label: "Mayúsculas" }] },
    { key: "followPeriod", label: "Precios enlazados: seguir el selector mensual/anual de la página", kind: "select", optional: true, options: [{ value: "on", label: "Sí (si la página tiene el selector)" }, { value: "off", label: "No: cada columna usa su tarifa" }] },
  ], { note: "Los grupos plegables, «solo diferencias» y los avisos para lectores de pantalla funcionan solos. El precio de una columna se enlaza al catálogo; los límites y demás valores se escriben a mano." }),
  mod("quote", "marketing", "quote", "cotizador calculadora presupuesto cuota precio plan usuarios sedes modulos configurar contratar", [
    { key: "title", label: "Título (opcional)", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Introducción (opcional)", kind: "text", max: 500, multiline: true, inline: true },
    { key: "defaultPlan", label: "Plan que aparece elegido", kind: "quoteCatalog", pick: "plan", max: 64, hint: "Si el plan elegido ya no existe, se muestra el primero." },
    ...QUOTE_CATALOG_FIELDS,
    { key: "notice", label: "Mensaje bajo el resultado", kind: "text", max: 400, multiline: true, inline: true },
    { key: "requestLabel", label: "Texto del botón «Solicitar presupuesto»", kind: "text", max: 60 },
    { key: "contractLabel", label: "Texto del botón «Contratar»", kind: "text", max: 60 },
    QUOTE_MOBILE_BAR,
    ...QUOTE_REQUEST_FIELDS,
  ], { note: "Los importes, el IVA, las cuotas incluidas, las dependencias y los paquetes salen siempre del catálogo publicado: aquí no se escriben. Sin catálogo disponible se muestra «Consultar precio». El botón solo lleva a la página de contratación; no se crea ningún pedido ni se envía nada. Si hay varios cotizadores en una página, solo el primero guarda su configuración en la dirección." }),
  mod("configurator", "marketing", "quote", "configurador configurar elephant plan modulos sectores paquetes items precio total prueba gratuita contratacion solicitud presupuesto", [
    { key: "title", label: "Título (opcional)", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Introducción (opcional)", kind: "text", max: 500, multiline: true, inline: true },
    { key: "defaultPlan", label: "Plan que aparece elegido", kind: "quoteCatalog", pick: "plan", max: 64, hint: "La dirección puede traer otro (?plan=…). Si el plan elegido ya no existe, se muestra el primero." },
    ...QUOTE_CATALOG_FIELDS,
    { key: "notice", label: "Mensaje bajo el resultado", kind: "text", max: 400, multiline: true, inline: true },
    { key: "trialLabel", label: "Texto del botón de prueba gratuita", kind: "text", max: 60 },
    { key: "trialStyle", label: "Aspecto del enlace de prueba gratuita", kind: "select", optional: true, options: [{ value: "button", label: "Botón con borde (de serie)" }, { value: "link", label: "Enlace de texto" }], hint: "En el texto puedes escribir {plan} y se cambia por el plan elegido." },
    QUOTE_MOBILE_BAR,
    { key: "requestLabel", label: "Texto del botón «Solicitar presupuesto»", kind: "text", max: 60 },
    { key: "contractLabel", label: "Texto del botón «Contratar»", kind: "text", max: 60 },
    { key: "trialPath", label: "Página de la prueba gratuita", kind: "text", max: 200, hint: "Ruta de tu sitio, por ejemplo /prueba-gratuita. Recibe el plan elegido." },
    { key: "contractPath", label: "Página de contratación", kind: "text", max: 200, hint: "Ruta de tu sitio, por ejemplo /contratacion. Recibe la configuración completa." },
    { key: "requestPath", label: "Página de solicitud de presupuesto", kind: "text", max: 200, hint: "Ruta de tu sitio, por ejemplo /contratacion. Recibe la configuración completa y la marca de solicitud." },
    ...QUOTE_REQUEST_FIELDS,
  ], { note: "Los importes, el IVA, las cuotas incluidas, las dependencias y los paquetes salen siempre del catálogo publicado: aquí no se escriben. Acepta en la dirección los parámetros del configurador original (plan, periodo, items, usuarios, sedes, almacenamiento) y los conserva, con la procedencia comercial (utm…), al pasar a la prueba gratuita, la solicitud o la contratación. Sin catálogo disponible se muestra «Consultar precio». No se crea ningún pedido ni se envía nada desde este bloque." }),
  mod("logos", "marketing", "logos", "logos clientes marcas partners confian", [
    { key: "title", label: "Título (opcional)", kind: "text", max: 200, inline: true },
    { key: "logos", label: "Logos", kind: "images", max: 24 },
    { key: "grayscale", label: "En gris (color al pasar el ratón)", kind: "select", options: ON_OFF },
  ]),
  mod("form", "marketing", "form-builder", "formulario a medida campos encuesta inscripcion solicitud presupuesto", [
    { key: "title", label: "Título", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Texto de introducción", kind: "text", max: 500, multiline: true, inline: true },
    {
      key: "fields", label: "Campos", kind: "list", max: 20, itemLabel: "Campo",
      newItem: { kind: "text", label: "Nuevo campo", placeholder: "", options: "", required: "off", role: "none", width: "full", value: "", showIf: "", showValue: "", help: "", accept: "pdf,jpg", maxMb: "5", widthTablet: "auto", widthMobile: "auto" },
      fields: [
        {
          key: "kind", label: "Tipo de campo", kind: "select",
          options: [
            { value: "text", label: "Texto corto" }, { value: "textarea", label: "Texto largo" }, { value: "email", label: "Correo electrónico" },
            { value: "phone", label: "Teléfono" }, { value: "number", label: "Número" }, { value: "date", label: "Fecha" }, { value: "time", label: "Hora" },
            { value: "select", label: "Desplegable" }, { value: "radio", label: "Una opción (botones)" }, { value: "multi", label: "Varias opciones" },
            { value: "checkbox", label: "Casilla de sí/no" }, { value: "hidden", label: "Oculto (dato fijo)" },
            { value: "file", label: "Archivo adjunto" },
          ],
        },
        { key: "label", label: "Pregunta o etiqueta", kind: "text", max: 200 },
        { key: "required", label: "Obligatorio", kind: "select", options: ON_OFF },
        { key: "options", label: "Opciones (una por línea)", kind: "text", max: 1500, multiline: true, hint: "Para desplegables, botones de opción y varias opciones.", onlyKinds: ["select", "radio", "multi"] },
        { key: "help", label: "Texto de ayuda bajo el campo (opcional)", kind: "text", max: 200, onlyKind: "file" },
        { key: "accept", label: "Formatos permitidos", kind: "checks", options: FORM_FILE_FORMATS.map((f) => ({ value: f.value, label: f.label })), onlyKind: "file" },
        { key: "maxMb", label: "Tamaño máximo por archivo", kind: "select", options: FORM_FILE_SIZES.map((v) => ({ value: v, label: `${v} MB` })), onlyKind: "file" },
        { key: "placeholder", label: "Texto de ayuda dentro del campo (opcional)", kind: "text", max: 150, advanced: true },
        { key: "param", label: "Parámetro del enlace de precarga", kind: "text", sparse: true, max: 40, onlyKinds: ["select", "radio"], placeholder: "experiencia", hint: "Nombre estable para rellenar este campo desde un enlace: #formulario?nombre=Opción. Si lo escribes, cambiar la pregunta no rompe los enlaces ya repartidos. Vacío: se deriva de la pregunta." },
        { key: "autoText", label: "Texto inicial según el enlace", kind: "text", sparse: true, max: 1500, multiline: true, onlyKinds: ["text", "textarea"], placeholder: "modulo=life-net&aviso=1 => Quiero que me aviséis cuando esté disponible: Life Net", hint: "Una regla por línea: condición => texto. Solo se rellena si la dirección de la página cumple la condición y el visitante aún no ha escrito nada. Al traducir, deja igual lo que va antes de =>." },
        {
          key: "role", label: "Dato del contacto para el CRM", kind: "select",
          options: [{ value: "none", label: "Ninguno" }, { value: "name", label: "Nombre completo" }, { value: "first_name", label: "Nombre (solo el nombre)" }, { value: "last_name", label: "Apellidos" }, { value: "email", label: "Correo" }, { value: "phone", label: "Teléfono" }, { value: "company", label: "Empresa" }],
        },
        { key: "width", label: "Ancho", kind: "select", options: [{ value: "full", label: "Completo" }, { value: "half", label: "Mitad" }], advanced: true },
        { key: "widthTablet", label: "Ancho en tableta", kind: "select", options: [{ value: "auto", label: "Heredado" }, { value: "full", label: "Completo" }, { value: "half", label: "Mitad" }], advanced: true },
        { key: "widthMobile", label: "Ancho en móvil", kind: "select", options: [{ value: "auto", label: "Heredado" }, { value: "full", label: "Completo" }, { value: "half", label: "Mitad" }], advanced: true },
        { key: "value", label: "Valor fijo (solo campos ocultos)", kind: "text", max: 200, onlyKinds: ["hidden"] },
        { key: "showIf", label: "Mostrar solo si la pregunta…", kind: "fieldRef", advanced: true },
        { key: "showValue", label: "…tiene la respuesta", kind: "fieldValue", refKey: "showIf", advanced: true },
      ],
    },
    { key: "submitLabel", label: "Texto del botón de envío", kind: "text", max: 60 },
    { key: "successMessage", label: "Mensaje tras enviar", kind: "text", max: 500, multiline: true },
    { key: "redirectUrl", label: "Después de enviar, llevar a (opcional)", kind: "link", advanced: true },
    { key: "consent", label: "Pedir aceptar la política de privacidad", kind: "select", options: ON_OFF },
    { key: "consentText", label: "Texto de la casilla de privacidad (opcional)", kind: "text", max: 300, multiline: true, advanced: true, hint: "Vacío: «He leído y acepto la política de privacidad». Se guarda con cada envío tal como lo vio la persona." },
    { key: "marketingConsent", label: "Casilla opcional de novedades comerciales (separada de la privacidad)", kind: "select", options: ON_OFF, advanced: true },
    { key: "marketingConsentText", label: "Texto de la casilla comercial (opcional)", kind: "text", max: 300, multiline: true, advanced: true, hint: "Vacío: «Quiero recibir novedades comerciales por correo (opcional; puedes darte de baja cuando quieras)». Se guarda con cada envío tal como lo vio la persona, con su fecha." },
    { key: "consentDocUrl", label: "Documento legal que se acepta (opcional)", kind: "link", optional: true, advanced: true, hint: "Dirección de tu página de privacidad o condiciones hecha con el bloque «Documento legal». Con cada envío se guarda la versión PUBLICADA en ese momento, junto al consentimiento." },
    { key: "errorMessage", label: "Mensaje si el envío falla (opcional)", kind: "text", max: 300, multiline: true, advanced: true, hint: "Texto sin formato. Vacío: el mensaje habitual." },
    { key: "resultTitle", label: "Título de la pantalla de resultado (opcional)", kind: "text", optional: true, max: 120, advanced: true },
    { key: "showReference", label: "Mostrar la referencia de la solicitud al enviar", kind: "select", optional: true, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí" }], advanced: true, },
    { key: "duplicateMessage", label: "Mensaje si la solicitud ya estaba recibida (opcional)", kind: "text", optional: true, max: 300, multiline: true, advanced: true, hint: "Se muestra cuando el servidor ya tenía este mismo envío. Vacío: el mensaje habitual." },
    { key: "rateLimitMessage", label: "Mensaje si se envía demasiadas veces (opcional)", kind: "text", optional: true, max: 300, multiline: true, advanced: true },
    { key: "unavailableMessage", label: "Mensaje si el servicio no está disponible (opcional)", kind: "text", optional: true, max: 300, multiline: true, advanced: true, hint: "Sin conexión o error del servidor. Vacío: el mensaje de error general." },
    { key: "requiredError", label: "Error: falta un dato obligatorio (opcional)", kind: "text", optional: true, max: 200, advanced: true, hint: "Los textos de error vacíos usan los de serie, en el idioma de la página." },
    { key: "checkboxError", label: "Error: casilla obligatoria sin marcar (opcional)", kind: "text", optional: true, max: 200, advanced: true },
    { key: "emailError", label: "Error: correo no válido (opcional)", kind: "text", optional: true, max: 200, advanced: true },
    { key: "phoneError", label: "Error: teléfono no válido (opcional)", kind: "text", optional: true, max: 200, advanced: true },
    { key: "consentError", label: "Error: privacidad sin aceptar (opcional)", kind: "text", optional: true, max: 200, advanced: true },
    { key: "fileRequiredError", label: "Error: falta el archivo obligatorio (opcional)", kind: "text", optional: true, max: 200, advanced: true },
    { key: "fileTypeError", label: "Error: formato de archivo no admitido (opcional)", kind: "text", optional: true, max: 200, advanced: true, hint: "Puedes incluir {formats}: los formatos admitidos." },
    { key: "fileSizeError", label: "Error: archivo demasiado grande (opcional)", kind: "text", optional: true, max: 200, advanced: true, hint: "Puedes incluir {mb}: el máximo en MB." },
    {
      key: "afterLinks", label: "Enlaces tras enviar (qué hacer ahora)", kind: "list", optional: true, max: 3, itemLabel: "Enlace", advanced: true, newItem: { label: "Ver más", url: "" },
      fields: [
        { key: "label", label: "Texto del enlace", kind: "text", max: 80 },
        { key: "url", label: "A dónde lleva", kind: "link" },
      ],
    },
    { key: "sourceLabel", label: "Etiqueta de procedencia para el CRM (opcional)", kind: "text", optional: true, max: 60, advanced: true, hint: "Se anota en cada solicitud junto a la página de origen, la campaña (UTM) y la web de la que venía la persona." },
    { key: "captchaTheme", label: "Aspecto de la verificación antirrobots", kind: "select", optional: true, options: [{ value: "auto", label: "Automático" }, { value: "light", label: "Claro" }, { value: "dark", label: "Oscuro" }], advanced: true },
    { key: "captchaErrorMessage", label: "Mensaje si falla la verificación antirrobots (opcional)", kind: "text", optional: true, max: 300, multiline: true, advanced: true },
    { key: "notifyOwner", label: "Avisarme por correo de cada envío (al correo de reservas de la empresa)", kind: "select", options: ON_OFF, advanced: true },
    { key: "captcha", label: "Verificación antirrobots Turnstile (necesita sus claves en Integraciones; solo con cookies aceptadas)", kind: "select", options: ON_OFF, advanced: true },
  ], {
    note: "Cada envío entra en tu CRM como oportunidad nueva, con su cliente y todas las respuestas. Necesita un campo marcado como «Correo» para poder responder. Está protegido contra envíos automáticos. Los archivos adjuntos se guardan en privado y tu equipo los abre desde la ficha de la oportunidad (hasta 5 archivos y 20 MB por envío).",
  }),
  mod("contact_form", "marketing", "form", "formulario contacto crm", [
    { key: "title", label: "Título", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Texto de introducción", kind: "text", max: 500, multiline: true, inline: true },
    { key: "buttonLabel", label: "Texto del botón de envío", kind: "text", max: 60 },
  ], { note: "El formulario pide nombre, correo electrónico, teléfono (opcional), mensaje y la aceptación de tu política de privacidad. Cada mensaje entra en tu CRM como oportunidad nueva, con su cliente." }),
  mod("gallery", "contenido", "gallery", "galeria fotos imagenes", [
    { key: "title", label: "Título (opcional)", kind: "text", max: 200, inline: true },
    { key: "images", label: "Imágenes", kind: "images", max: 24 },
    { key: "layout", label: "Presentación", kind: "select", options: [{ value: "grid", label: "Rejilla" }, { value: "masonry", label: "Mosaico" }, { value: "carousel", label: "Carrusel" }] },
    { key: "lightbox", label: "Ampliar al pulsar", kind: "select", options: ON_OFF },
  ]),
  mod("carousel", "contenido", "carousel", "carrusel slider imagenes fotos videos youtube vimeo deslizar", [
    { key: "title", label: "Título (opcional)", kind: "text", max: 200, inline: true },
    { key: "images", label: "Fotos y vídeos", kind: "media", max: 24 },
    { key: "perView", label: "Elementos a la vista en ordenador", kind: "select", options: COLUMNS_2_4 },
    { key: "autoplay", label: "Avance automático", kind: "select", options: ON_OFF },
    { key: "interval", label: "Segundos por elemento (con avance automático)", kind: "select", optional: true, options: ["5", "3", "4", "6", "8", "10", "15"].map((v) => ({ value: v, label: v })), hint: "Cada foto o vídeo puede tener sus propios segundos: se ponen en el elemento." },
    { key: "lightbox", label: "Ampliar al pulsar", kind: "select", options: ON_OFF },
    { key: "pro", label: "Opciones profesionales", kind: "select", optional: true, options: [{ value: "off", label: "No (carrusel sencillo)" }, { value: "on", label: "Sí (más ajustes)" }], hint: "Con las opciones profesionales se activan arrastre con el dedo, bucle, fundido, flechas y puntos a tu medida, miniaturas y control desde otros componentes. Los carruseles de siempre no cambian." },
    { key: "viewDesktop", label: "Elementos a la vista en ordenador", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "auto", label: "Automático" }, { value: "1", label: "1" }, { value: "1.25", label: "1,25 (se asoma la siguiente)" }, { value: "1.5", label: "1,5" }, { value: "2", label: "2" }, { value: "2.5", label: "2,5" }, { value: "3", label: "3" }, { value: "3.5", label: "3,5" }, { value: "4", label: "4" }, { value: "5", label: "5" }, { value: "6", label: "6" }] },
    { key: "viewTablet", label: "Elementos a la vista en tableta", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "auto", label: "Automático" }, { value: "1", label: "1" }, { value: "1.25", label: "1,25 (se asoma la siguiente)" }, { value: "1.5", label: "1,5" }, { value: "2", label: "2" }, { value: "2.5", label: "2,5" }, { value: "3", label: "3" }, { value: "3.5", label: "3,5" }, { value: "4", label: "4" }, { value: "5", label: "5" }, { value: "6", label: "6" }] },
    { key: "viewMobile", label: "Elementos a la vista en móvil", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "auto", label: "Automático" }, { value: "1", label: "1" }, { value: "1.25", label: "1,25 (se asoma la siguiente)" }, { value: "1.5", label: "1,5" }, { value: "2", label: "2" }, { value: "2.5", label: "2,5" }, { value: "3", label: "3" }, { value: "3.5", label: "3,5" }, { value: "4", label: "4" }, { value: "5", label: "5" }, { value: "6", label: "6" }] },
    { key: "gap", label: "Separación entre diapositivas (px)", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "auto", label: "Automática" }, { value: "0", label: "0" }, { value: "4", label: "4" }, { value: "8", label: "8" }, { value: "12", label: "12" }, { value: "24", label: "24" }, { value: "32", label: "32" }, { value: "48", label: "48" }] },
    { key: "align", label: "Posición de la diapositiva activa", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "start", label: "Al inicio" }, { value: "center", label: "Centrada" }] },
    { key: "loop", label: "Recorrido", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "off", label: "Con extremos (se detiene al final)" }, { value: "on", label: "Bucle infinito" }] },
    { key: "transition", label: "Transición", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "slide", label: "Deslizar" }, { value: "fade", label: "Fundido (una diapositiva a la vez)" }, { value: "scale", label: "Escala (una a la vez, con zoom)" }] },
    { key: "speed", label: "Duración de la transición", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "500", label: "Normal (0,5 s)" }, { value: "200", label: "Muy rápida (0,2 s)" }, { value: "300", label: "Rápida (0,3 s)" }, { value: "800", label: "Lenta (0,8 s)" }, { value: "1200", label: "Muy lenta (1,2 s)" }] },
    { key: "easing", label: "Curva de la transición", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "ease-out", label: "Suave al final" }, { value: "ease", label: "Estándar" }, { value: "ease-in-out", label: "Suave al inicio y al final" }, { value: "linear", label: "Constante" }, { value: "spring", label: "Con rebote" }] },
    { key: "pauseHover", label: "Pausar el avance al pasar el ratón", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "on", label: "Sí" }, { value: "off", label: "No" }] },
    { key: "pauseFocus", label: "Pausar el avance al enfocar con el teclado", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "on", label: "Sí" }, { value: "off", label: "No" }] },
    { key: "arrows", label: "Flechas", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "on", label: "Mostrar" }, { value: "off", label: "Ocultar" }] },
    { key: "arrowPos", label: "Posición de las flechas", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "inside", label: "Sobre las diapositivas" }, { value: "outside", label: "A los lados, fuera" }, { value: "below", label: "Debajo, junto a los puntos" }] },
    { key: "arrowSize", label: "Tamaño de las flechas", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "m", label: "Mediano" }, { value: "s", label: "Pequeño" }, { value: "l", label: "Grande" }] },
    { key: "arrowStyle", label: "Estilo de las flechas", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "round", label: "Redondas" }, { value: "square", label: "Cuadradas" }, { value: "plain", label: "Sin fondo" }] },
    { key: "dots", label: "Puntos de navegación", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "on", label: "Mostrar" }, { value: "off", label: "Ocultar" }] },
    { key: "dotsPos", label: "Posición de los puntos", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "below", label: "Debajo" }, { value: "inside", label: "Sobre las diapositivas" }] },
    { key: "dotsStyle", label: "Estilo de los puntos", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "dots", label: "Puntos" }, { value: "bars", label: "Barras" }, { value: "numbers", label: "Números" }] },
    { key: "dotsSize", label: "Tamaño de los puntos", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "m", label: "Mediano" }, { value: "s", label: "Pequeño" }, { value: "l", label: "Grande" }] },
    { key: "progress", label: "Indicador de progreso", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí (barra bajo el carrusel)" }] },
    { key: "thumbs", label: "Miniaturas", kind: "select", optional: true, onlyWhen: { key: "pro", value: "on" }, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí (fila de miniaturas)" }] },
    ...carouselExtraFields("", { key: "pro", value: "on" }, false),
    ...carouselOwnLayoutFields("", { key: "pro", value: "on" }),
    { key: "fit", label: "Proporción de las imágenes", kind: "select", optional: true, options: [{ value: "crop", label: "Recortar a 4:3" }, { value: "natural", label: "Cada imagen con su proporción (sin recortar)" }] },
  ], { note: "En móvil se ve un elemento y en tableta dos; se desplazan con el dedo, con las flechas o con el teclado. Los vídeos se reproducen al pulsarlos." }),
  mod("map", "contenido", "map", "mapa ubicacion sede oficinas donde estamos google maps openstreetmap contacto", [
    { key: "title", label: "Título (opcional)", kind: "text", max: 200, inline: true },
    { key: "source", label: "Qué mapa", kind: "select", options: [{ value: "sede", label: "Una sede" }, { value: "custom", label: "Mi mapa" }] },
    { key: "locationSlug", label: "Sede", kind: "location", onlyWhen: { key: "source", value: "sede" } },
    { key: "embedUrl", label: "Mapa que usas en tu web", kind: "text", max: 2000, multiline: true, onlyWhen: { key: "source", value: "custom" }, hint: "Pega el enlace o el código de inserción de Google Maps, Google My Maps u OpenStreetMap." },
    { key: "address", label: "O escribe la dirección", kind: "text", max: 300, onlyWhen: { key: "source", value: "custom" } },
    { key: "height", label: "Altura", kind: "select", options: [{ value: "s", label: "Pequeña" }, { value: "m", label: "Media" }, { value: "l", label: "Grande" }, { value: "xl", label: "Muy grande" }] },
    { key: "linkUrl", label: "Enlace de «Abrir mapa» (opcional)", kind: "text", max: 1000, hint: "Solo Google Maps u OpenStreetMap. Vacío: se crea a partir del mapa." },
    { key: "linkLabel", label: "Texto del enlace (opcional)", kind: "text", max: 60 },
  ], { note: "El mapa es de un proveedor externo: quien visita la web lo carga al pulsar (o directamente si ya aceptó las cookies de publicidad). Las sedes se editan en Lugares de servicio." }),
  mod("filter_list", "contenido", "cards", "lista filtrable buscador filtros grupos catalogo modulos tipo modalidad tarjetas indice contadores", [
    { key: "title", label: "Título (opcional)", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Introducción (opcional)", kind: "text", max: 500, multiline: true, inline: true },
    { key: "typeLabel", label: "Nombre del filtro por tipo", kind: "text", max: 40, hint: "Se muestra sobre el desplegable. El filtro solo aparece si algún elemento tiene tipo." },
    { key: "modeLabel", label: "Nombre del filtro por modalidad o estado", kind: "text", max: 40, hint: "El filtro solo aparece si algún elemento tiene modalidad." },
    { key: "layout", label: "Presentación", kind: "select", options: [{ value: "grid", label: "Tarjetas en cuadrícula" }, { value: "list", label: "Lista en una columna" }] },
    { key: "showIndex", label: "Índice lateral de grupos", kind: "select", options: ON_OFF },
    { key: "startOpen", label: "Grupos al abrir la página", kind: "select", options: [{ value: "open", label: "Abiertos" }, { value: "closed", label: "Cerrados" }] },
    { key: "anchorPrefix", label: "Prefijo de las anclas de grupo (opcional)", kind: "text", max: 30, hint: "Letras minúsculas, números y guiones; por ejemplo «productos-». Cada grupo tendrá la ancla «prefijo + nombre del grupo»." },
    {
      key: "items", label: "Elementos", kind: "list", max: 120, big: true, itemLabel: "Elemento", newItem: { group: "", title: "Nuevo elemento", text: "", linkUrl: "", linkLabel: "", type: "", mode: "", tags: "" },
      fields: [
        { key: "title", label: "Título", kind: "text", max: 160 },
        { key: "group", label: "Grupo", kind: "text", max: 80, hint: "Los elementos con el mismo grupo van juntos, en el orden en que aparecen." },
        { key: "text", label: "Descripción (opcional)", kind: "text", max: 500, multiline: true },
        { key: "type", label: "Tipo (opcional)", kind: "text", max: 40 },
        { key: "mode", label: "Modalidad o estado (opcional)", kind: "text", max: 40 },
        { key: "tags", label: "Etiquetas, separadas por comas (opcional)", kind: "text", max: 160 },
        { key: "linkUrl", label: "A dónde lleva el enlace (opcional)", kind: "link" },
        { key: "linkLabel", label: "Texto del enlace (opcional)", kind: "text", max: 60 },
      ],
    },
  ], { note: "El buscador, los filtros, los contadores, el índice y el estado en la dirección de la página funcionan solos a partir de lo que escribas en los elementos. La búsqueda no distingue tildes ni mayúsculas." }),
  mod("collection_list", "contenido", "cards", "colecciones listado fichas equipo casos cursos propiedades catalogo filtros buscador orden paginacion", [
    { key: "title", label: "Título (opcional)", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Introducción (opcional)", kind: "text", max: 500, multiline: true, inline: true },
    { key: "collection", label: "Colección", kind: "collection" },
    { key: "typeField", label: "Filtro por tipo", kind: "collectionField", collectionKey: "collection", hint: "Un campo de selección de la colección. Sin elegir, se filtra por categoría." },
    { key: "modeField", label: "Segundo filtro", kind: "collectionField", collectionKey: "collection", hint: "Otro campo de selección para filtrar (opcional)." },
    { key: "groupByCategory", label: "Agrupar por categoría", kind: "select", options: ON_OFF },
    { key: "sort", label: "Orden", kind: "select", options: [{ value: "", label: "El de la colección" }, { value: "manual", label: "Manual" }, { value: "title", label: "Título (A-Z)" }, { value: "title_desc", label: "Título (Z-A)" }, { value: "newest", label: "Más recientes primero" }, { value: "oldest", label: "Más antiguas primero" }, { value: "date_asc", label: "Por fecha (próximas primero)" }, { value: "date_desc", label: "Por fecha (recientes primero)" }] },
    { key: "pageSize", label: "Fichas por página", kind: "select", options: [{ value: "0", label: "Todas a la vez" }, { value: "6", label: "6" }, { value: "12", label: "12" }, { value: "24", label: "24" }, { value: "48", label: "48" }] },
    { key: "maxItems", label: "Máximo de fichas", kind: "select", options: [{ value: "12", label: "12" }, { value: "24", label: "24" }, { value: "60", label: "60" }, { value: "120", label: "120" }] },
    { key: "layout", label: "Presentación", kind: "select", options: [{ value: "grid", label: "Tarjetas en cuadrícula" }, { value: "list", label: "Lista en una columna" }] },
    { key: "showIndex", label: "Índice lateral de grupos", kind: "select", options: ON_OFF },
    { key: "buttonLabel", label: "Texto del enlace a la ficha", kind: "text", max: 60 },
  ], { note: "Solo aparecen las fichas publicadas. El buscador, los filtros y los contadores funcionan solos. Cada ficha enlaza a su página, que se diseña una sola vez en la plantilla de la colección." }),
  mod("cards", "contenido", "cards", "tarjetas cards servicios destacados carrusel", [
    { key: "title", label: "Título", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Introducción (opcional)", kind: "text", max: 500, multiline: true, inline: true },
    { key: "layout", label: "Presentación", kind: "select", options: LAYOUT_GRID_CAROUSEL },
    { key: "columns", label: "Tarjetas por fila en ordenador", kind: "select", options: COLUMNS_2_4 },
    { key: "columnsTablet", label: "Columnas en tableta", kind: "select", optional: true, options: [{ value: "auto", label: "De serie" }, { value: "1", label: "1" }, { value: "2", label: "2" }, { value: "3", label: "3" }, { value: "4", label: "4" }, { value: "5", label: "5" }, { value: "6", label: "6" }] },
    { key: "columnsMobile", label: "Columnas en móvil", kind: "select", optional: true, options: [{ value: "auto", label: "De serie" }, { value: "1", label: "1" }, { value: "2", label: "2" }, { value: "3", label: "3" }, { value: "4", label: "4" }, { value: "5", label: "5" }, { value: "6", label: "6" }] },
    LAST_ROW,
    { key: "variant", label: "Diseño de la tarjeta", kind: "select", options: [{ value: "standard", label: "Foto arriba" }, { value: "overlay", label: "Texto sobre la foto" }, { value: "flip", label: "Anverso y reverso" }] },
    { key: "standardIcon", label: "Icono en «Foto arriba»", kind: "select", optional: true, options: [{ value: "auto", label: "No mostrarlo" }, { value: "on", label: "Encima del texto" }], hint: "Muestra el icono de cada tarjeta también en el diseño «Foto arriba»." },
    ...spotFields("icon", "Posición del icono", "En el texto", "Superpone el icono de cada tarjeta sobre la foto, sin ocupar sitio en el texto.", { advanced: true }),
    ...spotFields("badge", "Posición de la etiqueta", "De serie", "Solo en el diseño «Foto arriba».", { advanced: true }),
    ...spotFields("state", "Posición de la insignia de estado", "De serie", "Solo en el diseño «Foto arriba».", { advanced: true }),
    { key: "cardRadius", label: "Esquinas de la tarjeta", kind: "select", optional: true, options: [{ value: "auto", label: "De serie" }, { value: "none", label: "Rectas" }, { value: "s", label: "Suaves" }, { value: "l", label: "Muy redondeadas" }], hint: "Solo en el diseño «Foto arriba».", advanced: true },
    { key: "cardShadow", label: "Sombra de la tarjeta", kind: "select", optional: true, options: [{ value: "auto", label: "De serie" }, { value: "none", label: "Sin sombra" }, { value: "s", label: "Ligera" }, { value: "l", label: "Marcada" }], advanced: true },
    { key: "cardBorder", label: "Borde de la tarjeta", kind: "select", optional: true, options: [{ value: "auto", label: "De serie" }, { value: "none", label: "Sin borde" }, { value: "strong", label: "Marcado" }], advanced: true },
    { key: "cardRatio", label: "Proporción de la foto", kind: "select", optional: true, options: [{ value: "auto", label: "De serie (4:3)" }, { value: "wide", label: "Panorámica (16:9)" }, { value: "square", label: "Cuadrada (1:1)" }, { value: "tall", label: "Vertical (3:4)" }], advanced: true },
    { key: "cardOrientation", label: "Orientación de la tarjeta", kind: "select", optional: true, options: [{ value: "auto", label: "Foto arriba" }, { value: "horizontal", label: "Foto a la izquierda (en ordenador y tableta)" }], advanced: true },
    { key: "cardAlign", label: "Alineación del texto", kind: "select", optional: true, options: [{ value: "auto", label: "De serie" }, { value: "center", label: "Centrado" }], advanced: true },
    { key: "cardLinkAll", label: "Toda la tarjeta es un enlace", kind: "select", optional: true, options: [{ value: "auto", label: "Solo los botones" }, { value: "on", label: "Toda la tarjeta (usa el primer botón)" }], advanced: true },
    {
      key: "items", label: "Tarjetas", kind: "list", appearance: true, measures: true, max: 12, itemLabel: "Tarjeta", newItem: { imageUrl: "", imageAlt: "", title: "Nueva tarjeta", text: "Describe en una o dos frases lo que quieres destacar.", imageFocus: "center", badge: "", meta: "", priceLabel: "", price: "", priceNote: "", button2Label: "", button2Url: "", buttonLabel: "", buttonUrl: "", iconUrl: "", overlayColor: "", overlayOpacity: "60", backTitle: "", backText: "", backImageUrl: "", backImageAlt: "", backIconUrl: "", backButtonLabel: "", backButtonUrl: "" },
      fields: [
        { key: "imageUrl", label: "Imagen", kind: "image", altKey: "imageAlt" },
        { key: "imageAlt", label: ALT, kind: "text", max: 300 },
        { key: "imageFocus", label: "Encuadre de la foto", kind: "select", options: [{ value: "top", label: "Arriba" }, { value: "upper", label: "Parte alta" }, { value: "center", label: "Centro" }, { value: "lower", label: "Parte baja" }, { value: "bottom", label: "Abajo" }] },
        { key: "iconUrl", label: "Icono", kind: "image" },
        { key: "iconSvg", label: SVG_LABEL, kind: "text", max: 20000, multiline: true, optional: true, sparse: true, svg: true, advanced: true, hint: SVG_HINT },
        { key: "overlayColor", label: "Color de la capa sobre la foto", kind: "color", hint: "Solo en el diseño «Texto sobre la foto». Sin elegir, negro." },
        { key: "overlayOpacity", label: "Intensidad de la capa (0 a 100 %, exacta)", kind: "text", max: 6, placeholder: "60", hint: "Cualquier valor de 0 a 100, con decimales: lo que escribes es lo que se publica." },
        { key: "eyebrow", label: "Antetítulo de la tarjeta (opcional)", kind: "text", sparse: true, max: 80 },
        { key: "badge", label: "Etiqueta sobre la foto (opcional)", kind: "text", max: 60 },
        { key: "badgeState", label: "Insignia de estado (opcional)", kind: "select", sparse: true, options: [{ value: "none", label: "Sin estado" }, { value: "available", label: "Disponible" }, { value: "on_request", label: "Bajo solicitud" }, { value: "coming_soon", label: "Próximamente" }, { value: "in_preparation", label: "En preparación" }, { value: "limited", label: "Plazas limitadas" }, { value: "new", label: "Novedad" }, { value: "popular", label: "Más elegido" }, { value: "retired", label: "No disponible" }] },
        { key: "title", label: "Título", kind: "text", max: 120 },
        { key: "meta", label: "Datos clave: duración, fechas… (una línea por dato, opcional)", kind: "text", max: 200, multiline: true },
        { key: "text", label: "Texto", kind: "text", max: 500, multiline: true },
        { key: "priceLabel", label: "Antes del precio (por ejemplo, «Desde», opcional)", kind: "text", max: 40 },
        { key: "price", label: "Precio (opcional)", kind: "text", max: 40 },
        { key: "priceNote", label: "Aclaración del precio (opcional)", kind: "text", max: 140 },
        { key: "buttonLabel", label: "Texto del botón (opcional)", kind: "text", max: 80 },
        { key: "buttonUrl", label: "A dónde lleva el botón", kind: "link" },
        { key: "button2Label", label: "Segundo botón (opcional)", kind: "text", max: 80 },
        { key: "button2Url", label: "A dónde lleva el segundo botón", kind: "link", hint: "Para abrir un formulario de la página ya rellenado: #solicitud?experiencia=Nombre%20de%20la%20opción" },
        { key: "linkUrl", label: "Enlace de toda la tarjeta (opcional)", kind: "link", sparse: true, advanced: true, hint: "Esta tarjeta entera lleva a una página, una sección, otra web, un correo o un teléfono. Los botones de dentro siguen funcionando. En el editor no navega." },
        { key: "linkNew", label: "Abrir el enlace de la tarjeta", kind: "select", sparse: true, advanced: true, options: [{ value: "same", label: "En la misma pestaña" }, { value: "new", label: "En una pestaña nueva" }] },
        { key: "linkLabel", label: "Nombre accesible del enlace de la tarjeta (opcional)", kind: "text", sparse: true, advanced: true, max: 120, hint: "Vacío = el título de la tarjeta." },
        { key: "backTitle", label: "Reverso: título", kind: "text", max: 120, onlyWhen: { key: "variant", value: "flip" } },
        { key: "backText", label: "Reverso: texto", kind: "text", max: 500, multiline: true, onlyWhen: { key: "variant", value: "flip" } },
        { key: "backImageUrl", label: "Reverso: imagen", kind: "image", altKey: "backImageAlt", onlyWhen: { key: "variant", value: "flip" } },
        { key: "backImageAlt", label: "Reverso: descripción de la imagen", kind: "text", max: 300, onlyWhen: { key: "variant", value: "flip" } },
        { key: "backIconUrl", label: "Reverso: icono", kind: "image", onlyWhen: { key: "variant", value: "flip" } },
        { key: "backIconSvg", label: "Reverso: icono vectorial propio (código SVG)", kind: "text", max: 20000, multiline: true, optional: true, sparse: true, svg: true, advanced: true, hint: SVG_HINT, onlyWhen: { key: "variant", value: "flip" } },
        { key: "backButtonLabel", label: "Reverso: texto del botón (opcional)", kind: "text", max: 80, onlyWhen: { key: "variant", value: "flip" } },
        { key: "backButtonUrl", label: "Reverso: a dónde lleva el botón", kind: "link", onlyWhen: { key: "variant", value: "flip" } },
      ],
    },
  ]),
  mod("features", "contenido", "features", "ventajas servicios iconos rejilla caracteristicas lista con iconos beneficios", [
    { key: "title", label: "Título", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Introducción (opcional)", kind: "text", max: 500, multiline: true, inline: true },
    { key: "columns", label: "Columnas", kind: "select", options: [{ value: "1", label: "1 (lista con iconos)" }, { value: "2", label: "2" }, { value: "3", label: "3" }, { value: "4", label: "4" }, { value: "5", label: "5" }, { value: "6", label: "6" }] },
    { key: "columnsTablet", label: "Columnas en tableta", kind: "select", optional: true, options: [{ value: "auto", label: "De serie" }, { value: "1", label: "1" }, { value: "2", label: "2" }, { value: "3", label: "3" }, { value: "4", label: "4" }, { value: "5", label: "5" }, { value: "6", label: "6" }] },
    { key: "columnsMobile", label: "Columnas en móvil", kind: "select", optional: true, options: [{ value: "auto", label: "De serie" }, { value: "1", label: "1" }, { value: "2", label: "2" }, { value: "3", label: "3" }, { value: "4", label: "4" }, { value: "5", label: "5" }, { value: "6", label: "6" }] },
    { key: "variant", label: "Diseño", kind: "select", optional: true, options: [{ value: "cards", label: "Tarjetas" }, { value: "rows", label: "Filas con icono al lado" }, { value: "pills", label: "Píldoras (icono y texto)" }] },
    LAST_ROW,
    { key: "linkBottom", label: "Alinear enlace abajo", kind: "select", optional: true, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí" }], hint: "Solo en el diseño «Tarjetas»: los enlaces quedan a la misma altura." },
    { key: "pillAlign", label: "Alineación de las píldoras", kind: "select", optional: true, onlyWhen: { key: "variant", value: "pills" }, options: [{ value: "start", label: "Al principio" }, { value: "center", label: "Centrado" }, { value: "end", label: "Al final" }] },
    { key: "iconShape", label: "Forma del fondo del icono", kind: "select", optional: true, options: [{ value: "auto", label: "De serie" }, { value: "circle", label: "Círculo" }, { value: "square", label: "Cuadrado" }, { value: "none", label: "Sin fondo" }] },
    { key: "iconSize", label: "Tamaño del icono", kind: "select", optional: true, options: [{ value: "auto", label: "De serie" }, { value: "s", label: "Pequeño" }, { value: "m", label: "Medio" }, { value: "l", label: "Grande" }] },
    { key: "iconColor", label: "Color del icono", kind: "color", optional: true },
    { key: "iconBg", label: "Fondo del icono", kind: "color", optional: true },
    { key: "iconBoxPx", label: "Tamaño del recuadro (px)", kind: "text", optional: true, sparse: true, max: 4, advanced: true },
    { key: "iconGlyphPx", label: "Tamaño del dibujo (px)", kind: "text", optional: true, sparse: true, max: 4, advanced: true },
    { key: "iconRadiusPx", label: "Radio de las esquinas (px)", kind: "text", optional: true, sparse: true, max: 4, advanced: true },
    ...spotFields("icon", "Posición del icono", "En el texto", "Superpone el icono sobre su elemento. Con foto, se ven las dos cosas.", { advanced: true }),
    { key: "iconPlace", label: "Icono respecto al texto", kind: "select", optional: true, options: [{ value: "auto", label: "De serie" }, { value: "top", label: "Encima del texto" }, { value: "bottom", label: "Debajo del texto" }, { value: "left", label: "A la izquierda del texto" }, { value: "right", label: "A la derecha del texto" }] },
    { key: "iconGap", label: "Separación entre icono y texto", kind: "select", optional: true, options: [{ value: "auto", label: "De serie" }, { value: "s", label: "Poca" }, { value: "l", label: "Amplia" }] },
    {
      key: "items", label: "Elementos", kind: "list", appearance: true, measures: true, max: 12, itemLabel: "Elemento", newItem: { icon: "check", title: "Nueva ventaja", text: "Descríbela en una frase.", linkLabel: "", linkUrl: "" },
      fields: [
        { key: "icon", label: "Icono", kind: "icon" },
        { key: "svg", label: SVG_LABEL, kind: "text", max: 20000, multiline: true, optional: true, sparse: true, svg: true, advanced: true, hint: SVG_HINT },
        { key: "hoverIcon", label: "Otro icono al pasar el cursor", kind: "select", sparse: true, options: HOVER_ICONS, hint: "Se ve al pasar el cursor o al enfocar dentro del elemento. No se aplica con un dibujo propio ni con foto." },
        { key: "hoverSvg", label: "Dibujo propio al pasar el cursor (código SVG)", kind: "text", max: 20000, multiline: true, optional: true, sparse: true, svg: true, advanced: true, hint: "Sustituye al icono al pasar el cursor o al enfocar, también si el de reposo es un dibujo propio. No se aplica con foto." },
        { key: "imageUrl", label: "Foto (opcional; sustituye al icono)", kind: "image", sparse: true, altKey: "imageAlt" },
        { key: "imageAlt", label: ALT, kind: "text", sparse: true, max: 300 },
        { key: "eyebrow", label: "Antetítulo de la tarjeta (opcional)", kind: "text", sparse: true, max: 80 },
        { key: "title", label: "Título", kind: "text", max: 120 },
        { key: "text", label: "Texto", kind: "text", max: 400, multiline: true },
        { key: "linkLabel", label: "Texto del enlace (opcional)", kind: "text", max: 60 },
        { key: "linkUrl", label: "A dónde lleva el enlace", kind: "link" },
      ],
    },
  ]),
  mod("testimonials", "contenido", "testimonials", "opiniones testimonios reseñas clientes", [
    { key: "eyebrow", label: "Antetítulo (opcional)", kind: "text", max: 80, inline: true },
    { key: "title", label: "Título", kind: "text", max: 200, inline: true },
    { key: "subtitle", label: "Subtítulo (opcional)", kind: "text", max: 300, multiline: true, inline: true },
    { key: "layout", label: "Presentación", kind: "select", options: [...LAYOUT_GRID_CAROUSEL, { value: "editorial", label: "Editorial (comillas y autoría)" }] },
    { key: "highlight", label: "Destacar la tarjeta central (editorial)", kind: "select", options: ON_OFF },
    {
      key: "items", label: "Opiniones", kind: "list", appearance: true, max: 12, itemLabel: "Opinión", newItem: { quote: "Escribe aquí la opinión.", author: "Nombre del cliente", role: "", photoUrl: "", rating: "0" },
      fields: [
        { key: "quote", label: "Opinión", kind: "text", max: 600, multiline: true },
        { key: "author", label: "Nombre", kind: "text", max: 120 },
        { key: "role", label: "Empresa o cargo (opcional)", kind: "text", max: 120 },
        { key: "photoUrl", label: "Foto (opcional)", kind: "image" },
        {
          key: "rating", label: "Valoración", kind: "select",
          options: [{ value: "0", label: "Sin" }, { value: "3", label: "3★" }, { value: "4", label: "4★" }, { value: "5", label: "5★" }],
        },
      ],
    },
  ]),
  mod("faq", "contenido", "faq", "preguntas frecuentes faq acordeon dudas", [
    { key: "eyebrow", label: "Antetítulo (opcional)", kind: "text", optional: true, max: 80, inline: true, hint: "Una línea corta sobre el título." },
    { key: "title", label: "Título", kind: "text", max: 200, inline: true },
    { key: "marker", label: "Indicador de cada pregunta", kind: "select", optional: true, options: [{ value: "chevron", label: "Flecha" }, { value: "plus", label: "Signo más" }, { value: "none", label: "Sin indicador" }] },
    { key: "markerColor", label: "Color del indicador", kind: "color", optional: true },
    { key: "frame", label: "Marco de la lista", kind: "select", optional: true, options: [{ value: "card", label: "Una tarjeta con separadores" }, { value: "lines", label: "Solo separadores" }, { value: "boxes", label: "Una caja por pregunta" }] },
    { key: "openBg", label: "Apartado abierto: color de fondo", kind: "color", optional: true },
    { key: "openBorder", label: "Apartado abierto: color del borde", kind: "color", optional: true },
    { key: "openTitleColor", label: "Apartado abierto: color del título", kind: "color", optional: true },
    { key: "lineColor", label: "Color de separadores y bordes", kind: "color", optional: true },
    {
      key: "items", label: "Preguntas", kind: "list", max: 30, itemLabel: "Pregunta", newItem: { question: "Nueva pregunta", answer: "Su respuesta." },
      fields: [
        { key: "question", label: "Pregunta", kind: "text", max: 300 },
        { key: "answer", label: "Respuesta", kind: "text", max: 2000, multiline: true },
      ],
    },
  ]),
  mod("products", "comercio", "products", "productos tienda catalogo precios comprar", [
    { key: "title", label: "Título", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Introducción (opcional)", kind: "text", max: 500, multiline: true, inline: true },
    { key: "categorySlug", label: "Qué productos", kind: "category" },
    { key: "limit", label: "Cuántos", kind: "select", options: [{ value: "4", label: "4" }, { value: "8", label: "8" }, { value: "12", label: "12" }, { value: "all", label: "Todos" }] },
    { key: "buttonLabel", label: "Botón a la tienda (opcional)", kind: "text", max: 80, inline: true },
    { key: "layout", label: "Presentación", kind: "select", options: [...LAYOUT_GRID_CAROUSEL, { value: "offer", label: "Tarjetas de la tienda" }] },
    { key: "cardLabel", label: "Botón de cada tarjeta (opcional)", kind: "text", max: 40 },
    { key: "requestLabel", label: "Botón de las que se piden (opcional)", kind: "text", max: 40 },
    { key: "firstSlugs", label: "Mostrar primero estos productos (direcciones separadas por comas, opcional)", kind: "text", max: 200, advanced: true },
    { key: "emptyText", label: "Texto si no hay productos (opcional)", kind: "text", max: 300, multiline: true, hint: "Si lo dejas vacío, el bloque no se muestra mientras no haya productos publicados. Si lo escribes, tus visitantes verán este mensaje." },
  ], { capability: "shop-catalog", note: "Muestra los productos publicados en tu tienda, con su foto y su precio reales. Cuando cambias un producto en el catálogo, la web lo refleja sola." }),
  mod("upcoming_dates", "comercio", "calendar", "fechas convocatorias ediciones calendario plazas inscripcion cursos formacion retiros talleres proximas", [
    { key: "title", label: "Título", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Introducción (opcional)", kind: "text", max: 500, multiline: true, inline: true },
    { key: "productSlug", label: "De qué producto", kind: "product" },
    { key: "categorySlug", label: "O de qué categoría", kind: "category", advanced: true },
    { key: "limit", label: "Cuántas fechas", kind: "select", options: [{ value: "3", label: "3" }, { value: "6", label: "6" }, { value: "9", label: "9" }, { value: "12", label: "12" }] },
    { key: "layout", label: "Presentación", kind: "select", options: [{ value: "classic", label: "Tarjetas sencillas" }, { value: "editorial", label: "Fichas con fotografía y resumen" }] },
    { key: "emptyText", label: "Texto si no hay fechas (opcional)", kind: "text", max: 300, multiline: true, hint: "Si lo dejas vacío, el bloque no se muestra mientras no haya fechas próximas." },
  ], { capability: "shop-catalog", note: "Muestra las próximas convocatorias reales de tus productos (las que creas en Productos › Convocatorias). Cada fecha lleva su botón para solicitar plaza; la solicitud llega a tu CRM y tú la confirmas." }),
  mod("contribution", "marketing", "form", "aportacion voluntaria donacion importe libre pago stripe agradecimiento corazon", [
    { key: "eyebrow", label: "Antetítulo (opcional)", kind: "text", max: 80, inline: true },
    { key: "title", label: "Título", kind: "text", max: 120, inline: true },
    { key: "subtitle", label: "Subtítulo", kind: "text", max: 300, multiline: true, inline: true },
    { key: "body", label: "Texto (párrafos separados por una línea en blanco)", kind: "text", max: 3000, multiline: true, inline: true },
    { key: "signature", label: "Firma", kind: "text", max: 120, multiline: true, inline: true },
    { key: "imageUrl", label: "Fotografía", kind: "image", altKey: "imageAlt" },
    { key: "imageAlt", label: ALT, kind: "text", max: 300 },
    { key: "focusX", label: "Punto focal horizontal de la fotografía", kind: "select", optional: true, options: FOCUS_X_OPTIONS },
    { key: "focusY", label: "Punto focal vertical de la fotografía", kind: "select", optional: true, options: FOCUS_Y_OPTIONS },
    { key: "ctaLabel", label: "Texto del botón principal", kind: "text", max: 80 },
    { key: "formTitle", label: "Título del módulo de pago", kind: "text", max: 80 },
    { key: "amounts", label: "Importes sugeridos (en €, separados por comas)", kind: "text", max: 60, hint: "Ejemplo: 20, 50, 100, 150. Ninguno queda seleccionado de entrada; además siempre hay un campo de otro importe." },
    { key: "otherLabel", label: "Texto de «otro importe»", kind: "text", max: 40 },
    { key: "otherPlaceholder", label: "Ayuda del campo de otro importe", kind: "text", max: 40, advanced: true },
    { key: "nameLabel", label: "Etiqueta del nombre", kind: "text", max: 60 },
    { key: "emailLabel", label: "Etiqueta del correo", kind: "text", max: 60 },
    { key: "messageLabel", label: "Etiqueta del mensaje opcional", kind: "text", max: 80 },
    { key: "messagePlaceholder", label: "Ayuda del mensaje", kind: "text", max: 120, advanced: true },
    { key: "payLabel", label: "Texto del botón de pago", kind: "text", max: 60, hint: "Usa {amount} donde deba ir el importe elegido. Ejemplo: Aportar {amount}." },
    { key: "payLabelEmpty", label: "Texto del botón sin importe elegido", kind: "text", max: 60, advanced: true },
    { key: "monthlyEnabled", label: "Ofrecer también la aportación mensual", kind: "select", optional: true, options: [{ value: "off", label: "No" }, { value: "on", label: "Sí" }] },
    { key: "monthlyChoiceLabel", label: "Mensual: título de la elección (opcional)", kind: "text", optional: true, max: 80, advanced: true, hint: "Si lo dejas vacío se usa un texto de serie en cada idioma." },
    { key: "onceLabel", label: "Mensual: texto de «una sola vez» (opcional)", kind: "text", optional: true, max: 60, advanced: true },
    { key: "monthlyLabel", label: "Mensual: texto de «cada mes» (opcional)", kind: "text", optional: true, max: 60, advanced: true },
    { key: "monthlyInfo", label: "Mensual: información sobre el cobro recurrente (opcional)", kind: "text", optional: true, max: 500, multiline: true, advanced: true, hint: "Explica el importe mensual, la renovación automática y cómo cancelar. Usa {amount} donde deba ir el importe elegido." },
    { key: "monthlyConsentLabel", label: "Mensual: texto de la casilla de confirmación (opcional)", kind: "text", optional: true, max: 300, multiline: true, advanced: true, hint: "La casilla es obligatoria para pagar cada mes. Usa {amount} para el importe." },
    { key: "monthlyConsentMessage", label: "Mensual: mensaje si falta marcar la casilla (opcional)", kind: "text", optional: true, max: 200, advanced: true },
    { key: "monthlyPayLabel", label: "Mensual: texto del botón de pago (opcional)", kind: "text", optional: true, max: 60, advanced: true, hint: "Usa {amount} donde deba ir el importe elegido. Ejemplo: Aportar {amount} al mes." },
    { key: "note", label: "Nota bajo el botón", kind: "text", max: 300, multiline: true },
    { key: "cancelledMessage", label: "Mensaje si se cancela el pago", kind: "text", max: 300, multiline: true, advanced: true },
    { key: "invalidAmountMessage", label: "Mensaje si el importe no es válido", kind: "text", max: 200, advanced: true },
    { key: "invalidDataMessage", label: "Mensaje si faltan nombre o correo", kind: "text", max: 200, advanced: true },
    { key: "errorMessage", label: "Mensaje si falla el inicio del pago", kind: "text", max: 300, multiline: true, advanced: true },
    { key: "unavailableMessage", label: "Mensaje si los cobros no están activos", kind: "text", max: 300, multiline: true, advanced: true },
  ], { note: "Importe libre y pago único por Stripe, en la cuenta de cobro de la empresa. NO es una reserva: no crea plazas, citas ni accesos, y no genera factura automática. El pago solo se da por recibido cuando Stripe lo confirma. Las aportaciones se ven en Tienda › Aportaciones voluntarias. Los textos se traducen como el resto de la página." }),
  mod("newsletter", "marketing", "form", "newsletter boletin suscripcion suscribirse correo email inscripcion semanal", [
    { key: "eyebrow", label: "Antetítulo (opcional)", kind: "text", max: 80, inline: true },
    { key: "title", label: "Título", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Descripción", kind: "text", max: 500, multiline: true, inline: true },
    { key: "emailLabel", label: "Etiqueta del campo de correo", kind: "text", max: 80 },
    { key: "emailPlaceholder", label: "Texto de ayuda del correo", kind: "text", max: 80 },
    { key: "buttonLabel", label: "Texto del botón", kind: "text", max: 80 },
    { key: "consentText", label: "Texto del consentimiento (casilla)", kind: "text", max: 400, multiline: true, hint: "Se guarda con cada inscripción tal como lo vio la persona, con su versión y fecha. La casilla nace desmarcada y es obligatoria." },
    { key: "privacyLabel", label: "Texto del enlace a la política de privacidad", kind: "text", max: 80 },
    { key: "successMessage", label: "Mensaje tras inscribirse", kind: "text", max: 300, multiline: true },
    { key: "invalidEmailMessage", label: "Mensaje si el correo no es válido", kind: "text", max: 200, advanced: true },
    { key: "noConsentMessage", label: "Mensaje si falta el consentimiento", kind: "text", max: 200, advanced: true },
    { key: "errorMessage", label: "Mensaje si falla el envío", kind: "text", max: 300, multiline: true, advanced: true },
    { key: "tone", label: "Aspecto", kind: "select", options: [{ value: "soft", label: "Suave (fondo claro)" }, { value: "dark", label: "Oscuro" }, { value: "brand", label: "Color de la marca" }] },
  ], { note: "La persona escribe su correo y acepta el consentimiento; recibe un correo de confirmación y, al confirmar, otro de bienvenida. Solo funciona si la newsletter está activada en Newsletter › Suscriptores. Los textos se traducen como el resto de la página." }),
  mod("legal_doc", "contenido", "text", "documento legal aviso legal privacidad cookies condiciones terminos politica indice version fecha actualizacion rgpd", [
    { key: "title", label: "Título del documento", kind: "text", max: 200, inline: true },
    { key: "versionLabel", label: "Etiqueta de la versión", kind: "text", max: 40 },
    { key: "versionCode", label: "Versión", kind: "text", max: 40, placeholder: "2026-12", hint: "Código que se muestra y que un formulario guarda como «versión aceptada» (por ejemplo 2026-12 o v2). Cámbialo cada vez que cambie el texto." },
    { key: "updatedLabel", label: "Etiqueta de la fecha", kind: "text", max: 40 },
    { key: "updatedAt", label: "Fecha de última actualización", kind: "text", max: 10, placeholder: "AAAA-MM-DD", hint: "Formato AAAA-MM-DD; se muestra en el idioma de la página. Vacío: no se muestra." },
    { key: "html", label: "Texto del documento", kind: "rich" },
    { key: "tocTitle", label: "Título del índice", kind: "text", max: 60 },
    { key: "tocLevels", label: "Qué entra en el índice", kind: "select", options: [{ value: "h2", label: "Solo apartados (Título 2)" }, { value: "h3", label: "Apartados y subapartados (Título 2 y 3)" }] },
    { key: "relatedTitle", label: "Título de los enlaces a otros documentos", kind: "text", max: 60 },
    {
      key: "related", label: "Otros documentos", kind: "list", max: 12, itemLabel: "Documento", newItem: { label: "Política de cookies", url: "" },
      fields: [
        { key: "label", label: "Texto del enlace", kind: "text", max: 80 },
        { key: "url", label: "Documento al que lleva", kind: "link" },
      ],
    },
  ], { note: "Documento legal administrable: tú escribes el texto (revisado por tu asesoría); el bloque añade el índice lateral con anclas estables, la versión, la fecha de actualización y los enlaces a otros documentos. Cada cambio queda en el historial de la página (con reversión) y se publica con el flujo de siempre. Usa «Título 2» y «Título 3» para los apartados: el índice lateral se genera solo; para fijar el ancla de un apartado, termina su título con {#mi-ancla}. Mientras quede algún «[EJEMPLO…]», la revisión previa a publicar lo impide. Para registrar la versión aceptada en un formulario, indica en él la dirección de este documento." }),
  mod("trial_signup", "marketing", "form", "prueba gratuita alta registro trial verificacion correo empresa 15 dias sin tarjeta demo", [
    { key: "mode", label: "Qué muestra", kind: "select", options: [{ value: "signup", label: "Formulario de alta de la prueba" }, { value: "verify", label: "Página del enlace del correo (verificación)" }] },
    { key: "eyebrow", label: "Antetítulo (opcional)", kind: "text", max: 80, inline: true },
    { key: "title", label: "Título", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Descripción", kind: "text", max: 500, multiline: true, inline: true },
    { key: "fullNameLabel", label: "Etiqueta: nombre y apellidos", kind: "text", max: 80, onlyWhen: { key: "mode", value: "signup" } },
    { key: "emailLabel", label: "Etiqueta: correo de trabajo", kind: "text", max: 80, onlyWhen: { key: "mode", value: "signup" } },
    { key: "emailHint", label: "Ayuda bajo el correo", kind: "text", max: 200, onlyWhen: { key: "mode", value: "signup" } },
    { key: "companyLabel", label: "Etiqueta: empresa", kind: "text", max: 80, onlyWhen: { key: "mode", value: "signup" } },
    { key: "sectorLabel", label: "Etiqueta: sector", kind: "text", max: 80, onlyWhen: { key: "mode", value: "signup" } },
    { key: "sectorPlaceholder", label: "Texto del sector sin elegir", kind: "text", max: 80, onlyWhen: { key: "mode", value: "signup" } },
    { key: "countryLabel", label: "Etiqueta: país", kind: "text", max: 80, onlyWhen: { key: "mode", value: "signup" } },
    { key: "phoneLabel", label: "Etiqueta: teléfono", kind: "text", max: 80, onlyWhen: { key: "mode", value: "signup" } },
    { key: "pairLayout", label: "Colocación de sector y país", kind: "select", optional: true, onlyWhen: { key: "mode", value: "signup" }, options: [{ value: "auto", label: "En paralelo desde 640 px (de serie)" }, { value: "stack", label: "Uno debajo de otro" }, { value: "always", label: "En paralelo también en el móvil" }] },
    { key: "buttonLabel", label: "Texto del botón", kind: "text", max: 80, onlyWhen: { key: "mode", value: "signup" } },
    { key: "consentText", label: "Texto de la casilla de aceptación", kind: "text", max: 400, multiline: true, onlyWhen: { key: "mode", value: "signup" }, hint: "Casilla obligatoria y desmarcada. Se registra con la versión indicada abajo, la fecha y la procedencia." },
    { key: "privacyLabel", label: "Texto del enlace a la privacidad", kind: "text", max: 80, onlyWhen: { key: "mode", value: "signup" } },
    { key: "termsLabel", label: "Texto del enlace a las condiciones de la prueba", kind: "text", max: 80, onlyWhen: { key: "mode", value: "signup" } },
    { key: "termsUrl", label: "Dirección de las condiciones de la prueba", kind: "link", hint: "Vacío: no se muestra el enlace. La privacidad usa la de tu pie de página.", onlyWhen: { key: "mode", value: "signup" } },
    { key: "marketingText", label: "Texto de la casilla comercial (opcional)", kind: "text", max: 400, multiline: true, onlyWhen: { key: "mode", value: "signup" }, hint: "Casilla separada, opcional y nunca premarcada. Vacío: no se ofrece." },
    { key: "termsVersion", label: "Versión de las condiciones que se aceptan", kind: "text", max: 40, advanced: true, onlyWhen: { key: "mode", value: "signup" }, hint: "Se guarda con cada alta. Debe coincidir con el texto que publicas." },
    { key: "privacyVersion", label: "Versión de la política de privacidad", kind: "text", max: 40, advanced: true, onlyWhen: { key: "mode", value: "signup" }, hint: "El plano de control solo admite las versiones vigentes." },
    { key: "successTitle", label: "Título tras registrarse", kind: "text", max: 120, onlyWhen: { key: "mode", value: "signup" } },
    { key: "successMessage", label: "Mensaje tras registrarse", kind: "text", max: 400, multiline: true, onlyWhen: { key: "mode", value: "signup" } },
    { key: "invalidMessage", label: "Mensaje si los datos no se aceptan", kind: "text", max: 300, multiline: true, advanced: true, onlyWhen: { key: "mode", value: "signup" } },
    { key: "closedMessage", label: "Mensaje si el registro no está abierto", kind: "text", max: 300, multiline: true, advanced: true, onlyWhen: { key: "mode", value: "signup" } },
    { key: "rateLimitedMessage", label: "Mensaje si hay demasiados intentos", kind: "text", max: 300, multiline: true, advanced: true, onlyWhen: { key: "mode", value: "signup" } },
    { key: "errorMessage", label: "Mensaje si falla el registro", kind: "text", max: 300, multiline: true, advanced: true, onlyWhen: { key: "mode", value: "signup" } },
    { key: "sectors", label: "Sectores que se ofrecen (opcional)", kind: "text", max: 1500, multiline: true, advanced: true, onlyWhen: { key: "mode", value: "signup" }, hint: "Una línea por sector, «clave|Etiqueta» (por ejemplo «hosteleria|Hostelería»). Vacío: los sectores de serie. La clave debe existir en tu plano de control." },
    { key: "originTag", label: "Etiqueta de procedencia (opcional)", kind: "text", max: 60, advanced: true, onlyWhen: { key: "mode", value: "signup" }, hint: "Se envía como procedencia cuando la visita no trae UTM (por ejemplo «landing-primavera»)." },
    { key: "networkMessage", label: "Mensaje si no hay conexión o tarda demasiado", kind: "text", max: 300, multiline: true, advanced: true },
    { key: "unreadableMessage", label: "Mensaje si la respuesta no se puede confirmar", kind: "text", max: 300, multiline: true, advanced: true, onlyWhen: { key: "mode", value: "signup" } },
    { key: "waitText", label: "Texto de la espera (usa {seconds})", kind: "text", max: 120, advanced: true },
    { key: "resendWaitSeconds", label: "Espera entre reenvíos del enlace", kind: "select", advanced: true, onlyWhen: { key: "mode", value: "verify" }, options: [{ value: "60", label: "60 segundos" }, { value: "30", label: "30 segundos" }, { value: "120", label: "2 minutos" }, { value: "300", label: "5 minutos" }] },
    { key: "fallbackLabel", label: "Texto del enlace alternativo", kind: "text", max: 80, advanced: true, onlyWhen: { key: "mode", value: "signup" } },
    { key: "fallbackUrl", label: "Dirección alternativa (demostración, contacto…)", kind: "link", advanced: true, hint: "Se ofrece si el registro automático no está abierto o falla.", onlyWhen: { key: "mode", value: "signup" } },
    { key: "checkingText", label: "Texto mientras se comprueba", kind: "text", max: 120, onlyWhen: { key: "mode", value: "verify" } },
    { key: "readyTitle", label: "Título: prueba lista", kind: "text", max: 120, onlyWhen: { key: "mode", value: "verify" } },
    { key: "readyText", label: "Texto: prueba lista", kind: "text", max: 400, multiline: true, onlyWhen: { key: "mode", value: "verify" } },
    { key: "readyLinkLabel", label: "Texto antes del enlace a la plataforma", kind: "text", max: 80, onlyWhen: { key: "mode", value: "verify" } },
    { key: "readyEndsText", label: "Texto del fin de la prueba", kind: "text", max: 120, onlyWhen: { key: "mode", value: "verify" }, hint: "Usa {date} para la fecha." },
    { key: "pendingTitle", label: "Título: preparando el entorno", kind: "text", max: 120, onlyWhen: { key: "mode", value: "verify" } },
    { key: "pendingText", label: "Texto: preparando el entorno", kind: "text", max: 400, multiline: true, onlyWhen: { key: "mode", value: "verify" } },
    { key: "invalidLinkTitle", label: "Título: enlace no válido o caducado", kind: "text", max: 120, onlyWhen: { key: "mode", value: "verify" } },
    { key: "invalidLinkText", label: "Texto: enlace no válido o caducado", kind: "text", max: 400, multiline: true, onlyWhen: { key: "mode", value: "verify" } },
    { key: "resendLabel", label: "Texto del botón para pedir otro enlace", kind: "text", max: 80, onlyWhen: { key: "mode", value: "verify" } },
    { key: "resendDone", label: "Mensaje al pedir otro enlace", kind: "text", max: 300, multiline: true, onlyWhen: { key: "mode", value: "verify" } },
    { key: "tone", label: "Aspecto", kind: "select", options: [{ value: "soft", label: "Suave (fondo claro)" }, { value: "dark", label: "Oscuro" }, { value: "brand", label: "Color de la marca" }] },
  ], { note: "Alta de la prueba de 15 días sin tarjeta: la persona rellena sus datos, verifica su correo con el enlace que recibe y se le crea la empresa y su plataforma con acceso inicial. Todo lo hace el plano de control configurado para tu empresa (en Big Elephant, el suyo); este bloque solo muestra el formulario, valida, muestra el estado y la cuenta atrás de reenvío. Para la página del enlace del correo, añade otro bloque en modo «verificación». Solo funciona si tu empresa tiene configurado su plano de control; si no, se muestra el mensaje de registro no disponible (y la vía alternativa que indiques). Con el modo laboratorio activado por la plataforma, recorre todo el flujo simulado sin crear nada. La procedencia (UTM, plan e items de la dirección) viaja con el alta. Los textos se traducen como el resto de la página." }),
  mod("site_reviews", "marketing", "testimonials", "opiniones clientes reseñas valoraciones testimonios formulario enviar opinion", [
    { key: "eyebrow", label: "Antetítulo (opcional)", kind: "text", max: 80, inline: true },
    { key: "title", label: "Título", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Introducción (opcional)", kind: "text", max: 500, multiline: true, inline: true },
    { key: "limit", label: "Cuántas opiniones", kind: "select", options: [{ value: "3", label: "3" }, { value: "6", label: "6" }, { value: "9", label: "9" }, { value: "12", label: "12" }] },
    { key: "layout", label: "Presentación", kind: "select", optional: true, options: LAYOUT_GRID_CAROUSEL },
    { key: "viewAllLabel", label: "Texto del enlace «ver todos» (opcional)", kind: "text", optional: true, max: 80 },
    { key: "viewAllUrl", label: "Dirección de «ver todos» (opcional)", kind: "text", optional: true, max: 300 },
    { key: "writeLabel", label: "Texto del enlace «dejar una reseña» (opcional)", kind: "text", optional: true, max: 80 },
    { key: "writeUrl", label: "Dirección de «dejar una reseña» (opcional)", kind: "text", optional: true, max: 300 },
    { key: "moreLabel", label: "Texto de «Mostrar más»", kind: "text", optional: true, max: 60, advanced: true },
    { key: "readMoreLabel", label: "Texto de «Leer más»", kind: "text", optional: true, max: 60, advanced: true },
    { key: "readLessLabel", label: "Texto de «Leer menos»", kind: "text", optional: true, max: 60, advanced: true },
    { key: "emptyText", label: "Texto si todavía no hay opiniones (opcional)", kind: "text", max: 300, multiline: true, hint: "Si lo dejas vacío y el formulario está apagado, el módulo no se muestra mientras no haya opiniones." },
    { key: "showForm", label: "Mostrar el formulario para dejar una opinión", kind: "select", options: ON_OFF },
    { key: "formTitle", label: "Título del formulario", kind: "text", max: 120 },
    { key: "nameLabel", label: "Etiqueta del nombre", kind: "text", max: 80, advanced: true },
    { key: "emailLabel", label: "Etiqueta del correo", kind: "text", max: 120, advanced: true },
    { key: "ratingLabel", label: "Etiqueta de la valoración", kind: "text", max: 80, advanced: true },
    { key: "bodyLabel", label: "Etiqueta de la opinión", kind: "text", max: 80, advanced: true },
    { key: "consentText", label: "Texto del consentimiento (casilla)", kind: "text", max: 400, multiline: true, hint: "La casilla nace desmarcada y es obligatoria: sin ella no se envía la opinión." },
    { key: "privacyLabel", label: "Texto del enlace a la política de privacidad", kind: "text", max: 80, advanced: true },
    { key: "buttonLabel", label: "Texto del botón", kind: "text", max: 80 },
    { key: "successMessage", label: "Mensaje tras enviar", kind: "text", max: 300, multiline: true },
    { key: "noConsentMessage", label: "Mensaje si falta el consentimiento", kind: "text", max: 200, advanced: true },
    { key: "errorMessage", label: "Mensaje si falla el envío", kind: "text", max: 300, multiline: true, advanced: true },
  ], { note: "Muestra las opiniones aprobadas, en el idioma de la página. Cada opinión nueva llega a Reseñas como pendiente y solo se publica cuando tú la apruebas; no se muestra el correo. Las valoraciones sin estrellas no se inventan." }),
  mod("blog_posts", "contenido", "blog", "blog entradas noticias articulos novedades", [
    { key: "title", label: "Título", kind: "text", max: 200, inline: true },
    { key: "intro", label: "Introducción (opcional)", kind: "text", max: 500, multiline: true, inline: true },
    { key: "limit", label: "Cuántas", kind: "select", options: [{ value: "3", label: "3" }, { value: "6", label: "6" }, { value: "9", label: "9" }] },
    { key: "showExcerpt", label: "Resumen de cada entrada", kind: "select", options: [{ value: "on", label: "Sí" }, { value: "off", label: "No" }] },
    { key: "buttonLabel", label: "Botón al blog (opcional)", kind: "text", max: 80, inline: true },
    { key: "layout", label: "Presentación", kind: "select", options: LAYOUT_GRID_CAROUSEL },
  ], { capability: "cms-blog", note: "Muestra tus últimas entradas publicadas en el blog. Las entradas se escriben en Web › Blog; al publicar una, la web la muestra sola." }),
  // Bloque global vinculado (CAP-20): no se inserta desde «Elementos» (LIBRARY_HIDDEN_TYPES) sino desde la pestaña «Globales» de la biblioteca;
  // su inspector es propio (cuántas páginas lo usan, editar el global, desvincular). El contenido vive en studio_global_blocks.
  mod("global_ref", "estructura", "global", "global vinculado referencia reutilizable compartido cta banner faq otras soluciones", [
    { key: "globalKey", label: "Bloque global", kind: "text", max: 64, advanced: true },
    { key: "accent", label: "Variante de acento en esta página", kind: "select", options: [{ value: "auto", label: "Como el original" }, { value: "soft", label: "Fondo suave" }, { value: "brand", label: "Color de marca" }, { value: "dark", label: "Fondo oscuro" }, { value: "none", label: "Sin fondo" }] },
  ], { note: "Este bloque está vinculado a un bloque global: su contenido se edita una sola vez, en Bloques globales, y se actualiza en todas las páginas que lo usan. Para cambiarlo solo aquí, desvincúlalo." }),
];

/** Módulos que existen pero no se ofrecen en «Elementos»: se insertan desde otro sitio de la biblioteca (pestaña «Globales»). */
export const LIBRARY_HIDDEN_TYPES: readonly BlockType[] = ["global_ref"];

export const moduleDef = (type: string): ModuleDef | undefined => MODULES.find((m) => m.type === type);

/** Textos que se editan directamente sobre el lienzo (el resto, en el inspector). */
export function inlineFields(type: string): string[] {
  return (moduleDef(type)?.fields ?? []).filter((f) => "inline" in f && f.inline).map((f) => f.key);
}

/** Módulos que puede usar la empresa: los que no piden capacidad y los de las capacidades de su licencia. */
export function availableModules(can: (capability: string) => boolean): ModuleDef[] {
  return MODULES.filter((m) => !m.capability || can(m.capability));
}

/** Búsqueda en la biblioteca: nombre, descripción y palabras clave, sin tildes. */
export function searchModules(list: readonly ModuleDef[], q: string): ModuleDef[] {
  const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const needle = fold(q.trim());
  if (!needle) return [...list];
  return list.filter((m) => fold(`${m.label} ${m.description} ${m.keywords}`).includes(needle));
}

// ─── Secciones prediseñadas ───────────────────────────────────────────────────

export interface SectionPreset {
  key: string;
  label: string;
  description: string;
  capability?: string;
  build: () => PageBlock[];
}

/** Combinaciones de módulos listas para insertar de una vez. Textos genéricos para adaptar; nada inventado. */
export const SECTION_PRESETS: readonly SectionPreset[] = [
  {
    key: "portada-presentacion",
    label: "Portada con presentación",
    description: "Diapositivas a todo lo ancho, tarjetas destacadas y llamada a la acción",
    build: () => [
      createBlock("slideshow"),
      createBlock("cards", { title: "Lo que hacemos" }),
      { ...createBlock("cta"), style: { ...DEFAULT_BLOCK_STYLE, background: "brand" } },
    ],
  },
  {
    key: "opiniones-carrusel",
    label: "Opiniones en carrusel",
    description: "Opiniones de clientes que se desplazan, con foto y valoración",
    build: () => [{ ...createBlock("testimonials", { layout: "carousel" }), style: { ...DEFAULT_BLOCK_STYLE, background: "soft" } }],
  },
  {
    key: "portada",
    label: "Portada completa",
    description: "Cabecera, ventajas, texto e imagen y llamada a la acción",
    build: () => [
      createBlock("hero", { title: "Tu titular principal", subtitle: "Explica en una frase qué ofreces y a quién", buttonLabel: "Contacta con nosotros", buttonUrl: "/contacto" }),
      createBlock("features"),
      createBlock("columns", { title: "Cómo trabajamos", html: "<p>Cuenta cómo es trabajar contigo, paso a paso.</p>" }),
      { ...createBlock("cta"), style: { ...DEFAULT_BLOCK_STYLE, background: "brand" } },
    ],
  },
  {
    key: "servicios",
    label: "Servicios",
    description: "Título y tus servicios en rejilla con iconos",
    build: () => [
      createBlock("heading", { eyebrow: "Servicios", title: "Lo que hacemos", subtitle: "Una frase que resuma tu oferta" }),
      createBlock("features", { title: "", columns: "3" }),
    ],
  },
  {
    key: "confianza",
    label: "Confianza",
    description: "Opiniones de clientes y preguntas frecuentes",
    build: () => [{ ...createBlock("testimonials"), style: { ...DEFAULT_BLOCK_STYLE, background: "soft" } }, createBlock("faq")],
  },
  {
    key: "contacto",
    label: "Contacto",
    description: "Llamada a la acción y formulario que llega a tu CRM",
    build: () => [createBlock("heading", { title: "Hablemos", subtitle: "Cuéntanos qué necesitas" }), createBlock("contact_form")],
  },
  {
    key: "tienda",
    label: "Escaparate",
    description: "Tus productos con un botón a la tienda",
    capability: "shop-catalog",
    build: () => [createBlock("products", { limit: "8" }), createBlock("cta", { title: "¿Buscas algo concreto?", buttonLabel: "Ver toda la tienda", buttonUrl: "/tienda" })],
  },
  {
    key: "equipo",
    label: "Equipo",
    description: "Las personas de tu equipo, con foto, nombre y puesto",
    build: () => {
      const block = createBlock("cards", { title: "Nuestro equipo", intro: "Las personas que te van a atender." });
      if (block.type === "cards") block.data.items = block.data.items.map((it, i) => ({ ...it, title: `Persona ${i + 1}`, text: "Puesto y una frase sobre su experiencia." }));
      return [block];
    },
  },
  {
    key: "servicios-profesionales",
    label: "Servicios profesionales",
    description: "Presentación, servicios, forma de trabajar, preguntas y contacto",
    build: () => [
      createBlock("hero", { title: "Asesoramiento para decidir con tranquilidad", subtitle: "Cuenta en una frase a quién ayudas y con qué", buttonLabel: "Pide una primera reunión", buttonUrl: "/contacto" }),
      createBlock("features", { title: "En qué te ayudamos" }),
      createBlock("timeline"),
      createBlock("faq"),
      createBlock("contact_form"),
    ],
  },
  {
    key: "reservas",
    label: "Captar reservas",
    description: "Qué incluye la cita, opiniones y formulario que llega a tu CRM",
    build: () => [
      createBlock("heading", { eyebrow: "Reservas", title: "Reserva tu cita", subtitle: "Elige el día que te venga bien y te lo confirmamos" }),
      createBlock("features", { title: "Qué incluye", columns: "3" }),
      createBlock("testimonials"),
      createBlock("contact_form", { title: "Pide tu cita", intro: "Dinos qué día y a qué hora te viene bien.", buttonLabel: "Solicitar cita" }),
    ],
  },
  {
    key: "podcast-inicio",
    label: "Página de podcast",
    description: "Presentación del programa, episodios y suscripción",
    build: () => [
      createBlock("heading", { eyebrow: "Podcast", title: "El nombre de tu programa", subtitle: "De qué hablas y cada cuánto publicas" }),
      createBlock("podcast", { title: "Últimos episodios" }),
      createBlock("newsletter"),
    ],
  },
];

// ─── Biblioteca: cómo se agrupa para el cliente ───────────────────────────────

export interface LibraryElementGroup {
  key: string;
  label: string;
  types: readonly BlockType[];
}

/**
 * «Elementos»: todo bloque que se inserta por sí solo, por categorías y en el orden en que se ofrecen. Cada módulo está
 * en una y solo una.
 */
export const LIBRARY_ELEMENTS: readonly LibraryElementGroup[] = [
  { key: "basicos", label: "Básicos", types: ["heading", "text", "image", "button", "button_group", "icon", "separator", "spacer", "breadcrumbs", "html", "page_accent"] },
  { key: "estructura", label: "Estructura", types: ["section", "columns", "accordion", "tabs", "modal", "floating"] },
  { key: "medios", label: "Medios", types: ["video", "gallery", "carousel", "before_after", "podcast", "map"] },
  { key: "portadas", label: "Portadas", types: ["hero", "slideshow"] },
  { key: "contenido", label: "Contenido", types: ["features", "cards", "filter_list", "collection_list", "timeline", "faq", "blog_posts", "legal_doc"] },
  { key: "confianza", label: "Confianza", types: ["testimonials", "site_reviews", "logos", "stats"] },
  { key: "conversion", label: "Formularios y captación", types: ["contact_form", "form", "newsletter", "trial_signup", "contribution", "cta", "announcement", "countdown"] },
  { key: "comercio", label: "Tienda y precios", types: ["products", "upcoming_dates", "pricing", "pricebox", "comparison", "quote", "configurator"] },
];

export interface LibraryCategory {
  key: string;
  label: string;
  /** Claves de SECTION_PRESETS */
  presets: readonly string[];
}

/** «Secciones prediseñadas»: solo composiciones listas para usar (los bloques sueltos están en «Elementos»). */
export const LIBRARY_SECTIONS: readonly LibraryCategory[] = [
  { key: "portadas", label: "Portadas", presets: ["portada", "portada-presentacion"] },
  { key: "contenido", label: "Contenido", presets: ["servicios", "equipo", "servicios-profesionales", "podcast-inicio"] },
  { key: "confianza", label: "Confianza", presets: ["opiniones-carrusel", "confianza"] },
  { key: "conversion", label: "Formularios y captación", presets: ["contacto", "reservas"] },
  { key: "comercio", label: "Tienda y precios", presets: ["tienda"] },
];

/** Buscador común de la biblioteca (sin tildes ni mayúsculas). */
export function libraryMatch(q: string, ...texts: string[]): boolean {
  const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const needle = fold(q.trim());
  return !needle || fold(texts.join(" ")).includes(needle);
}

// ─── Inspector: en qué pestaña va cada opción ─────────────────────────────────

/** Pestañas del inspector. «Avanzado» solo existe en el modo profesional. */
export type InspectorTab = "content" | "design" | "behavior" | "advanced";

/** Opciones de aspecto y distribución (pestaña Diseño). */
const DESIGN_KEYS = new Set(["selector", "selectorAlign", "selectorHidden", "selectorFallback", "align", "size", "variant", "kind", "height", "overlay", "imagePosition", "layout", "columns", "perView", "grayscale", "gap", "valign", "width", "vspace", "highlight", "composition", "ratio", "ratioMobile", "focusX", "focusY", "color", "shape", "mobileSize"]);
/** Lo que pasa al usarlo: avance, intervalos, interacciones y opciones funcionales (pestaña Comportamiento). */
const BEHAVIOR_KEYS = new Set(["autoplay", "interval", "transition", "arrows", "dots", "zoom", "zoomAmount", "zoomSeconds", "animate", "lightbox", "redirectUrl", "consent", "showClose", "closeOnOverlay", "closeOnEsc", "autoOpen", "autoDelay", "rememberOption", "rememberDays", "firstOpen", "exclusive"]);
/** Ajustes técnicos, solo en el modo profesional (pestaña Avanzado). */
const ADVANCED_KEYS = new Set(["mobile", "tablet", "level"]);

/**
 * Pestaña de una opción de primer nivel del módulo, o null si no se ofrece en ese modo (las marcadas como avanzadas
 * solo aparecen en el profesional). Los textos, imágenes, enlaces y listas son Contenido. No cambia ningún dato:
 * solo dónde se muestra la opción.
 */
export function fieldTab(f: FieldDef, pro: boolean): InspectorTab | null {
  if (f.advanced && !pro) return null;
  if (ADVANCED_KEYS.has(f.key)) return pro ? "advanced" : null;
  // BE-03: el orden del interior de la ficha es de aspecto (Diseño), junto a la posición del selector
  if (f.kind === "order" && f.key.startsWith("panelOrder")) return "design";
  if (f.kind === "select" || f.kind === "link") {
    if (DESIGN_KEYS.has(f.key)) return "design";
    if (BEHAVIOR_KEYS.has(f.key)) return "behavior";
  }
  return f.advanced ? "advanced" : "content";
}
