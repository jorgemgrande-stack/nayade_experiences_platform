import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "../shared/i18n/core";
import { FLAT, isLocaleReady, loadLocale } from "../client/src/i18n/catalog";
import { preloadable } from "../client/src/lib/preloadable";

describe("primera carga: lo que no necesita el panel va aparte", () => {
  it("el alemán se pide aparte y rellena el mismo diccionario que ya leen los traductores", async () => {
    expect(isLocaleReady("es")).toBe(true);
    expect(isLocaleReady("de")).toBe(false);
    const de = createTranslator("de", FLAT);
    const es = createTranslator("es", FLAT);
    const key = Object.keys(FLAT.es).find((k) => k.startsWith("common."))!;
    expect(de.has(key)).toBe(false);
    await loadLocale("de");
    expect(isLocaleReady("de")).toBe(true);
    expect(de.has(key)).toBe(true);
    expect(es.t(key)).toBe(createTranslator("es", FLAT).t(key));
  });

  it("un componente ya pedido se pinta de forma síncrona; sin pedir, muestra el respaldo", async () => {
    const make = () => preloadable(async () => ({ name }: { name: string }) => React.createElement("b", null, name), "espera");
    const cold = make();
    expect(renderToStaticMarkup(React.createElement(cold, { name: "x" }))).toContain("espera");
    const warm = make();
    await warm.preload();
    expect(renderToStaticMarkup(React.createElement(warm, { name: "x" }))).toContain("<b>x</b>");
  });
});
