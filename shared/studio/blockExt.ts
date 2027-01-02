/**
 * Propiedades OPCIONALES de bloque añadidas por la orden ES-035..049, en un registro único: añadir una propiedad nueva es declarar
 * aquí su clave y su tipo (la persistencia al publicar y el saneado la recorren). Así una propiedad no se puede quedar fuera de la
 * fila publicada, que es el fallo que tuvieron `layers`, `divider` y `space` en ES-009/010/014.
 *
 *  interact  ES-038 interacciones      typo  ES-043 tipografía     look  ES-041 estilos y efectos universales
 *  pos       ES-035 posicionamiento    box   ES-036 dimensiones    vec   ES-040 vectorial y conectores
 *  anim      ES-042 animaciones   comp  ES-039 componentes personalizados y variantes
 */
import type { BlockInteract } from "./interactions";
import type { BlockTypo } from "./typo";
import type { BlockLook } from "./look";
import type { PartLooks } from "./partLooks";
import type { BlockPosition } from "./position";
import type { BlockBoxModel } from "./boxModel";
import type { BlockVector } from "./vector";
import type { BlockAnim } from "./anim";
import type { BlockComp } from "./components";
import type { ButtonPrecision } from "./buttonPrecision";
import type { BlockVis } from "./widthVisibility";
import type { BlockLink } from "./blockLink";
import type { BlockFit } from "./fit";

export interface BlockExt {
  interact?: BlockInteract;
  typo?: BlockTypo;
  look?: BlockLook;
  /** Estilos y efectos de partes (imagen, marco, panel, pestaña, icono). Ausente = sin cambios. */
  partLooks?: PartLooks;
  pos?: BlockPosition;
  box?: BlockBoxModel;
  vec?: BlockVector;
  anim?: BlockAnim;
  /** ES-037 gestor de capas: bloqueado (no se mueve ni se edita desde el lienzo ni desde Estructura). Solo `true`; ausente = libre. */
  locked?: true;
  comp?: BlockComp;
  /** ES-045: botón de precisión aplicado a TODOS los botones del bloque, sea cual sea el componente. */
  bx?: ButtonPrecision;
  /** BE-13: visibilidad por intervalos de anchura (px exactos), ademas de los tres dispositivos. Ausente = sin reglas. */
  vis?: BlockVis;
  /** BE-14: enlace de componente completo (toda la superficie del bloque lleva a un destino). */
  link?: BlockLink;
  /** BE-09: escalado proporcional responsive de una composición (contenedor con coordenadas relativas). Ausente = sin escalado. */
  fit?: BlockFit;
  /** No recortar lo que sobresale del bloque cuando lleva capas o foto de fondo (las capas se siguen recortando). Solo `true`. */
  unclip?: true;
  /** El relleno exacto (`space`) de un bloque con borde, esquinas o sombra se aplica dentro de la caja. Solo `true`. */
  padInBox?: true;
}

/** Claves de `BlockExt` (la fila publicada las guarda como `_clave`). */
export const BLOCK_EXT_KEYS = ["interact", "typo", "look", "partLooks", "pos", "box", "vec", "anim", "comp", "locked", "bx", "link", "fit", "vis", "unclip", "padInBox"] as const satisfies ReadonlyArray<keyof BlockExt>;
export type BlockExtKey = (typeof BLOCK_EXT_KEYS)[number];
