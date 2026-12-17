/**
 * D2/Web — Estado de un bloque dinámico para la primera visita, según el contrato de Studio (Core #1429,
 * docs/studio/contrato-estado-vacio-primera-visita.md). Función pura, sin acceso a datos: recibe las filas que la consulta pública
 * real ya obtuvo (o un fallo) y devuelve SOLO `blockId`, `state` y `count` recortado al límite del bloque.
 *  - `ready`: hay al menos un elemento visible para el visitante; `empty`: ninguno; `unavailable`: no se pudo calcular
 *    (nunca se convierte en `empty` por defecto: el cliente se comporta como hoy).
 *  - Mismo filtro público que la consulta real: `isVisibleTo(…, "public")` + misma empresa + el IDIOMA EFECTIVO de la consulta que
 *    renderiza el bloque, con su mismo fallback (`resolveBlockLocale`): el listado de productos (`localizeProducts`) NO descarta
 *    las fichas sin traducción, las muestra con el contenido del principal; solo los bloques cuya consulta exige traducción
 *    (`translationRule: "translated_only"`) las excluyen. El idioma decide el texto, no (en general) si hay elementos.
 */
import { isMultilingual, normalizeLocale, type I18nConfig } from "../../shared/i18n";
import { isVisibleTo } from "./catalogContract";

export type BlockStateName = "ready" | "empty" | "unavailable";
export interface BlockState {
  blockId: string;
  state: BlockStateName;
  count?: number;
}
export interface CatalogRowLike {
  isPublished: boolean;
  isActive: boolean;
  tenantId?: string | null;
  /** Idiomas con traducción VALIDADA de la ficha (el principal siempre la tiene). */
  translations?: readonly string[];
}

/**
 * Idioma efectivo de la consulta que renderiza el bloque. Mismas reglas que `publicExtraLocale` (server/i18nProducts.ts): empresa de
 * un solo idioma, idioma desconocido, no validado o igual al principal → el principal; solo un adicional VALIDADO cuenta.
 */
export function resolveBlockLocale(cfg: Pick<I18nConfig, "defaultLocale" | "locales">, raw: string | null | undefined): string {
  const locale = normalizeLocale(raw);
  if (!locale || locale === cfg.defaultLocale) return cfg.defaultLocale;
  if (!isMultilingual(cfg as I18nConfig)) return cfg.defaultLocale;
  return cfg.locales.some((l) => l.locale === locale && l.status === "validated") ? locale : cfg.defaultLocale;
}
export interface BlockContext {
  tenantId: string;
  /** Idioma efectivo ya resuelto con `resolveBlockLocale` (el mismo que usa la consulta del bloque). */
  locale: string;
  /** Idioma principal de la empresa. */
  defaultLocale: string;
  /** `all` (por defecto, listado de productos): las fichas sin traducción se muestran con el principal. `translated_only`: se excluyen. */
  translationRule?: "all" | "translated_only";
  /** Límite del bloque (p. ej. 3/6/9/12). */
  limit: number;
}

function inLocale(r: CatalogRowLike, ctx: BlockContext): boolean {
  if ((ctx.translationRule ?? "all") === "all" || ctx.locale === ctx.defaultLocale) return true;
  return (r.translations ?? []).includes(ctx.locale);
}

export function blockStateOf(blockId: string, rows: readonly CatalogRowLike[], ctx: BlockContext): BlockState {
  if (!Number.isInteger(ctx.limit) || ctx.limit < 1) return { blockId, state: "unavailable" };
  const visible = rows.filter((r) => isVisibleTo(r, "public").visible && (r.tenantId == null || r.tenantId === ctx.tenantId) && inLocale(r, ctx)).length;
  if (visible === 0) return { blockId, state: "empty" };
  return { blockId, state: "ready", count: Math.min(visible, ctx.limit) };
}

/** Variante con carga: cualquier fallo o resultado no válido es `unavailable` (jamás `empty`). */
export async function safeBlockState(blockId: string, load: () => Promise<readonly CatalogRowLike[] | null | undefined>, ctx: BlockContext): Promise<BlockState> {
  try {
    const rows = await load();
    if (!Array.isArray(rows)) return { blockId, state: "unavailable" };
    return blockStateOf(blockId, rows, ctx);
  } catch {
    return { blockId, state: "unavailable" };
  }
}
