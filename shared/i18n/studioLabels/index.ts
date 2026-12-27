/**
 * Textos de interfaz de Elephant Studio y del CMS por idioma. El español es el texto de origen (clave) y aquí solo está lo que
 * se traduce, como en `navLabels.ts`. Sin traducción se muestra el español. La prueba `server/studioLabels.test.ts` exige que
 * cada texto usado con `tx("…")` y cada etiqueta del catálogo de bloques tenga su traducción y conserve los mismos parámetros.
 * Idioma de interfaz ≠ idioma de contenido: aquí nunca hay contenido de la empresa.
 */
import type { Locale } from "../core";
import { STUDIO_DE_CATALOG } from "./catalog";
import { STUDIO_DE_STUDIO } from "./studio";
import { STUDIO_DE_CMS } from "./cms";
import { STUDIO_DE_ESTADOS } from "./estados";
import { STUDIO_DE_IMPORTAR } from "./importar";
import { STUDIO_DE_PARIDAD } from "./paridad";
import { STUDIO_DE_COTIZADOR } from "./cotizador";
import { STUDIO_DE_COMPARADOR } from "./comparador";
import { STUDIO_DE_LISTA_FILTRABLE } from "./listaFiltrable";
import { STUDIO_DE_CATALOGO_PROPIO } from "./catalogoPropio";
import { STUDIO_DE_CONFIGURADOR_PROPIO } from "./configuradorPropio";
import { STUDIO_DE_COLECCIONES } from "./colecciones";
import { STUDIO_DE_GLOBALES } from "./globales";
import { STUDIO_DE_CONVERSION } from "./conversion";
import { STUDIO_DE_SEO } from "./seo";
import { STUDIO_DE_LEGALES } from "./legales";

export const STUDIO_DE: Record<string, string> = { ...STUDIO_DE_LEGALES, ...STUDIO_DE_SEO, ...STUDIO_DE_CONVERSION, ...STUDIO_DE_COLECCIONES, ...STUDIO_DE_CATALOG, ...STUDIO_DE_STUDIO, ...STUDIO_DE_CMS, ...STUDIO_DE_ESTADOS, ...STUDIO_DE_IMPORTAR, ...STUDIO_DE_PARIDAD, ...STUDIO_DE_COMPARADOR, ...STUDIO_DE_LISTA_FILTRABLE, ...STUDIO_DE_COTIZADOR, ...STUDIO_DE_CATALOGO_PROPIO, ...STUDIO_DE_CONFIGURADOR_PROPIO, ...STUDIO_DE_GLOBALES };

/** Texto de interfaz en el idioma pedido; si no hay traducción, el español. */
export const studioText = (es: string, locale: Locale): string => (locale === "de" ? STUDIO_DE[es] ?? es : es);
