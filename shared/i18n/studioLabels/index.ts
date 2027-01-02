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

import { STUDIO_DE_INTERACCIONES } from "./interacciones";
import { STUDIO_DE_TIPOGRAFIA } from "./tipografia";
import { STUDIO_DE_ESTILOS_UNIV } from "./estilosUniv";
import { STUDIO_DE_POSICION } from "./posicion";
import { STUDIO_DE_DIMENSIONES } from "./dimensiones";
import { STUDIO_DE_COMPONENTES_PERS } from "./componentesPers";
import { STUDIO_DE_VECTORIAL } from "./vectorial";
import { STUDIO_DE_ANIMACIONES } from "./animaciones";
import { STUDIO_DE_CAPAS_PANEL } from "./capasPanel";
import { STUDIO_DE_CABECERAS } from "./cabeceras";
import { STUDIO_DE_PARTES_INTERIORES } from "./partesInteriores";
import { STUDIO_DE_ANTETITULO_TEXTO_IMAGEN } from "./antetituloTextoImagen";
import { STUDIO_DE_CAPAS_DEGRADADO } from "./capasDegradadoEliptico";
import { STUDIO_DE_REJILLAS_DISPOSITIVO } from "./rejillasDispositivo";
import { STUDIO_DE_DESBORDE_EDITOR } from "./desbordeEditor";
import { STUDIO_DE_BOTONES_PRECISION } from "./botonesPrecision";
import { STUDIO_DE_CIERRE_CAPAS_ESTILOS_BOTONES_CARRUSELES } from "./cierreCapasEstilosBotonesCarruseles";
import { STUDIO_DE_CARRUSELES } from "./carruseles";
import { STUDIO_DE_RESPONSIVE_AV } from "./responsiveAv";
import { STUDIO_DE_RESPONSIVE_CIERRE } from "./responsiveCierre";
import { STUDIO_DE_COMPARADOR_REF } from "./comparadorRef";
import { STUDIO_DE_COMPARADOR_CIERRE } from "./comparadorCierre";
import { STUDIO_DE_AGENTES } from "./agentes";
import { STUDIO_DE_CIERRE_039_044 } from "./cierre039044";
import { STUDIO_DE_ENLACE_COMPONENTE } from "./enlaceComponente";
import { STUDIO_DE_TARJETAS_ICONOS } from "./tarjetasIconos";
import { STUDIO_DE_CONVERSION_COMPOSICION } from "./conversionComposicion";
import { STUDIO_DE_COMPOSICION_LIENZO } from "./composicionLienzo";
import { STUDIO_DE_ESCALADO_COMPOSICION } from "./escaladoComposicion";
import { STUDIO_DE_FORMATO_PARCIAL } from "./formatoParcial";
import { STUDIO_DE_CONEXIONES_IA } from "./conexionesIA";
import { STUDIO_DE_TARJETAS_APARIENCIA } from "./tarjetasApariencia";
import { STUDIO_DE_VISIBILIDAD_ANCHURA } from "./visibilidadAnchura";
import { STUDIO_DE_GEOMETRIA_INTERIOR } from "./geometriaInterior";
import { STUDIO_DE_BORRADOR_CABECERA } from "./borradorCabecera";
import { STUDIO_DE_MIGAS_CABECERA } from "./migasCabecera";
import { STUDIO_DE_CAPAS_GEOMETRIA } from "./capasGeometria";
import { STUDIO_DE_ESTABILIDAD_TIPOGRAFIA } from "./estabilidadTipografia";
import { STUDIO_DE_CONVERSION_MODULOS } from "./conversionModulos";
import { STUDIO_DE_CONVERSION_PARCIALES } from "./conversionParciales";
import { STUDIO_DE_RESTOS_FINALES } from "./restosFinales";
import { STUDIO_DE_PRECIOS_PRESENTACION } from "./preciosPresentacion";
import { STUDIO_DE_CARRUSEL_PESTANAS } from "./carruselPestanas";
import { STUDIO_DE_HUECOS_INVENTARIO } from "./huecosInventario";

export const STUDIO_DE: Record<string, string> = { ...STUDIO_DE_LEGALES, ...STUDIO_DE_SEO, ...STUDIO_DE_CONVERSION, ...STUDIO_DE_COLECCIONES, ...STUDIO_DE_CATALOG, ...STUDIO_DE_STUDIO, ...STUDIO_DE_CMS, ...STUDIO_DE_ESTADOS, ...STUDIO_DE_IMPORTAR, ...STUDIO_DE_PARIDAD, ...STUDIO_DE_COMPARADOR, ...STUDIO_DE_LISTA_FILTRABLE, ...STUDIO_DE_COTIZADOR, ...STUDIO_DE_CATALOGO_PROPIO, ...STUDIO_DE_CONFIGURADOR_PROPIO, ...STUDIO_DE_GLOBALES,
  ...STUDIO_DE_INTERACCIONES,
  ...STUDIO_DE_TIPOGRAFIA,
  ...STUDIO_DE_ESTILOS_UNIV,
  ...STUDIO_DE_POSICION,
  ...STUDIO_DE_DIMENSIONES,
  ...STUDIO_DE_COMPONENTES_PERS,
  ...STUDIO_DE_VECTORIAL,
  ...STUDIO_DE_ANIMACIONES,
  ...STUDIO_DE_CAPAS_PANEL,
  ...STUDIO_DE_CABECERAS,
  ...STUDIO_DE_PARTES_INTERIORES,
  ...STUDIO_DE_ANTETITULO_TEXTO_IMAGEN,
  ...STUDIO_DE_MIGAS_CABECERA,
  ...STUDIO_DE_CAPAS_DEGRADADO,
  ...STUDIO_DE_REJILLAS_DISPOSITIVO,
  ...STUDIO_DE_DESBORDE_EDITOR,
  ...STUDIO_DE_BOTONES_PRECISION,
  ...STUDIO_DE_CIERRE_CAPAS_ESTILOS_BOTONES_CARRUSELES,
  ...STUDIO_DE_CARRUSELES,
  ...STUDIO_DE_RESPONSIVE_AV,
  ...STUDIO_DE_RESPONSIVE_CIERRE,
  ...STUDIO_DE_COMPARADOR_REF,
  ...STUDIO_DE_COMPARADOR_CIERRE,
  ...STUDIO_DE_PRECIOS_PRESENTACION,
  ...STUDIO_DE_AGENTES,
  ...STUDIO_DE_CIERRE_039_044,
  ...STUDIO_DE_ENLACE_COMPONENTE,
  ...STUDIO_DE_TARJETAS_ICONOS,
  ...STUDIO_DE_CONVERSION_COMPOSICION,
  ...STUDIO_DE_COMPOSICION_LIENZO,
  ...STUDIO_DE_ESCALADO_COMPOSICION,
  ...STUDIO_DE_FORMATO_PARCIAL,
  ...STUDIO_DE_CONEXIONES_IA,
  ...STUDIO_DE_TARJETAS_APARIENCIA,
  ...STUDIO_DE_VISIBILIDAD_ANCHURA,
  ...STUDIO_DE_GEOMETRIA_INTERIOR,
  ...STUDIO_DE_BORRADOR_CABECERA,
  ...STUDIO_DE_CAPAS_GEOMETRIA,
  ...STUDIO_DE_ESTABILIDAD_TIPOGRAFIA,
  ...STUDIO_DE_CONVERSION_MODULOS,
  ...STUDIO_DE_CONVERSION_PARCIALES,
  ...STUDIO_DE_CARRUSEL_PESTANAS,
  ...STUDIO_DE_HUECOS_INVENTARIO,
  ...STUDIO_DE_RESTOS_FINALES,
};

/** Texto de interfaz en el idioma pedido; si no hay traducción, el español. */
export const studioText = (es: string, locale: Locale): string => (locale === "de" ? STUDIO_DE[es] ?? es : es);
