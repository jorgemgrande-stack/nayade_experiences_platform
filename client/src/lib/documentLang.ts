/**
 * Idioma del documento (`<html lang>`) en la web pública de la empresa: una sola fuente de verdad.
 *
 * - `base`: el idioma de la URL (prefijo público o principal de la empresa), lo fija `SiteDocumentLang` en cada
 *   navegación. Coincide con lo que el servidor ya declaró en el HTML inicial.
 * - `override`: el idioma real del contenido mostrado cuando una pantalla lo conoce mejor (una página servida con el
 *   principal como respaldo bajo una URL de otro idioma). Lo fija la pantalla mientras está montada.
 *
 * Nunca «restaura el anterior»: el valor vigente se recalcula, así la navegación entre pantallas no deja el idioma de
 * la pantalla previa ni el «es» de la plantilla.
 */
import { useEffect } from "react";

let base: string | null = null;
let override: string | null = null;

function apply() {
  const lang = override ?? base;
  if (lang && typeof document !== "undefined" && document.documentElement.lang !== lang) document.documentElement.lang = lang;
}

export function setBaseDocumentLang(lang: string | null | undefined) {
  base = lang || null;
  apply();
}

/** Para la pantalla que conoce el idioma real de su contenido; sin valor, no cambia nada. */
export function useContentDocumentLang(lang: string | null | undefined) {
  useEffect(() => {
    if (!lang) return;
    override = lang;
    apply();
    return () => {
      if (override === lang) override = null;
      apply();
    };
  }, [lang]);
}

/** Solo para pruebas. */
export function resetDocumentLangForTests() {
  base = null;
  override = null;
}
