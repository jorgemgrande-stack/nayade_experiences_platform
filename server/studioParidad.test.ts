import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeBlocks, normalizeBySchema, normalizeStyle } from "./_core/pageBlocks";
import { LINK_OTHER, isInternalPath, linkMode, otherStartValue } from "../shared/studio/linkMode";
import { contrastRatio, isReadable } from "../shared/studio/contrast";
import { DEFAULT_BLOCK_STYLE, isDefaultStyle } from "../shared/pageBlocks";

const norm = (type: string, data: Record<string, unknown>, style?: unknown) => normalizeBlocks([{ id: "b1", type, data, ...(style ? { style } : {}) }])[0] as { data: Record<string, unknown>; style?: Record<string, unknown> };

describe("Enlaces: selector «A dónde lleva» (regresión de la ruta que empieza por «/»)", () => {
  const targets = [{ url: "/" }, { url: "/contacto" }, { url: "#modulo-abc", section: true }];
  const base = { targets, blockHash: "#modulo-" };

  it("sin modo propio, «/» coincide con Inicio (comportamiento de siempre para páginas conocidas)", () => {
    expect(linkMode({ ...base, value: "/", custom: false })).toBe("/");
    expect(linkMode({ ...base, value: "/contacto", custom: false })).toBe("/contacto");
  });
  it("escribiendo una dirección, «/» NO salta a Inicio y el resto de la ruta se conserva", () => {
    let value = "https://";
    value = otherStartValue("/contacto", targets) === "https://" ? "" : value; // al elegir «Otra dirección» desde una página conocida
    for (const ch of "/prueba-gratuita?plan=business") {
      value += ch;
      expect(linkMode({ ...base, value, custom: true })).toBe(LINK_OTHER);
    }
    expect(value).toBe("/prueba-gratuita?plan=business");
  });
  it("una ruta interna no conocida se muestra como dirección escrita sin cambiar su tipo", () => {
    expect(linkMode({ ...base, value: "/precios", custom: false })).toBe(LINK_OTHER);
    expect(isInternalPath("/precios")).toBe(true);
    expect(isInternalPath("//evil.test")).toBe(false);
    expect(isInternalPath("https://x.es")).toBe(false);
  });
  it("URL externa, mailto y tel siguen siendo «otra dirección»", () => {
    for (const v of ["https://otra.web/x", "mailto:hola@x.es", "tel:910000000", "www.otra.es"]) expect(linkMode({ ...base, value: v, custom: false })).toBe(LINK_OTHER);
  });
  it("sección desaparecida y vacío: sin selección; con modo propio se mantiene la dirección", () => {
    expect(linkMode({ ...base, value: "#modulo-borrado", custom: false })).toBe("");
    expect(linkMode({ ...base, value: "", custom: false })).toBe("");
    expect(linkMode({ ...base, value: "", custom: true })).toBe(LINK_OTHER);
  });
  it("otherStartValue: arranca vacío («https://») desde una página conocida y conserva lo escrito", () => {
    expect(otherStartValue("/contacto", targets)).toBe("https://");
    expect(otherStartValue("/precios", targets)).toBe("/precios");
    expect(otherStartValue("", targets)).toBe("https://");
  });
  it("el selector usa la función compartida y un modo explícito (no deriva el modo del valor al escribir)", () => {
    const src = readFileSync("client/src/components/admin/pageBuilder/BlockEditors.tsx", "utf8");
    expect(src).toContain("linkMode(");
    expect(src).toContain("setCustom(true)");
    expect(src).toContain("onFocus={() => setCustom(true)}");
  });
  it("las rutas internas y URL externas sobreviven al guardado (sin reescribirse a «/»)", () => {
    const b = norm("hero", { title: "t", subtitle: "s", buttonLabel: "Ir", buttonUrl: "/prueba-gratuita?plan=business", secondaryLabel: "Web", secondaryUrl: "https://otra.web/x?a=1" });
    expect(b.data.buttonUrl).toBe("/prueba-gratuita?plan=business");
    expect(b.data.secondaryUrl).toBe("https://otra.web/x?a=1");
    const bad = norm("hero", { title: "t", subtitle: "s", buttonLabel: "Ir", buttonUrl: "javascript:alert(1)", secondaryLabel: "x", secondaryUrl: "//evil.test" });
    expect(String(bad.data.buttonUrl)).not.toMatch(/javascript/i);
    expect(bad.data.secondaryUrl ?? "").not.toBe("//evil.test");
  });
});

describe("Cabecera (hero): antetítulo, botón secundario y enlaces complementarios", () => {
  it("una cabecera anterior no gana campos nuevos al volver a guardarse", () => {
    const b = norm("hero", { title: "T", subtitle: "S", imageUrl: "", imageAlt: "", buttonLabel: "B", buttonUrl: "/contacto" });
    for (const k of ["eyebrow", "buttonStyle", "secondaryLabel", "secondaryUrl", "secondaryStyle", "links", "layout"]) expect(b.data).not.toHaveProperty(k);
  });
  it("guarda antetítulo, estilos, botón secundario, enlaces con icono y disposición", () => {
    const b = norm("hero", {
      title: "T", subtitle: "S", buttonLabel: "B", buttonUrl: "/a", eyebrow: "Plataforma", buttonStyle: "light",
      secondaryLabel: "Más", secondaryUrl: "#como-funciona", secondaryStyle: "outline",
      links: [{ label: "15 días gratis", url: "/terminos", icon: "calendar" }, { label: "Soporte", url: "/soporte", icon: "no-existe" }],
      layout: "split",
    });
    expect(b.data).toMatchObject({ eyebrow: "Plataforma", buttonStyle: "light", secondaryLabel: "Más", secondaryUrl: "#como-funciona", layout: "split" });
    expect(b.data.secondaryStyle).toBeUndefined(); // «outline» es el valor de serie del segundo botón: no se guarda
    const links = b.data.links as Array<{ label: string; url: string; icon: string }>;
    expect(links).toHaveLength(2);
    expect(links[0]).toEqual({ label: "15 días gratis", url: "/terminos", icon: "calendar" });
    expect(links[1].icon).toBe("none"); // icono desconocido → sin icono
  });
  it("estilo desconocido vuelve al de serie y no se guarda", () => {
    const b = norm("hero", { title: "T", subtitle: "S", buttonStyle: "neon", layout: "otro" });
    expect(b.data).not.toHaveProperty("buttonStyle");
    expect(b.data).not.toHaveProperty("layout");
  });
  it("hasta 6 enlaces complementarios", () => {
    const links = Array.from({ length: 7 }, (_, i) => ({ label: "L" + i, url: "/x", icon: "none" }));
    expect(() => norm("hero", { title: "T", subtitle: "S", links })).toThrow();
  });
});

describe("Tarjetas de precios: varios botones, estilos, notas y selector mensual/anual", () => {
  const plan = { name: "Essential", price: "29 €", period: "/mes", description: "", features: "A\nB", buttonLabel: "Probar", buttonUrl: "/prueba", highlighted: "off" };
  it("un plan anterior sigue siendo válido (campos nuevos vacíos o de serie)", () => {
    const b = norm("pricing", { title: "", intro: "", plans: [plan] });
    const p = (b.data.plans as Array<Record<string, string>>)[0];
    expect(p).toMatchObject({ name: "Essential", price: "29 €", buttonUrl: "/prueba" });
    expect(p.buttonStyle).toBeUndefined();
    expect(p.button2Label).toBeUndefined();
    expect(b.data).not.toHaveProperty("billing");
  });
  it("guarda segundo botón con su estilo y destino, notas y precio anual", () => {
    const b = norm("pricing", {
      title: "", intro: "", billing: "on", monthlyLabel: "Mensual", annualLabel: "Anual", annualBadge: "-20 %",
      plans: [{ ...plan, buttonStyle: "outline", button2Label: "Demo", button2Url: "/solicitar-demostracion", button2Style: "link", note: "IVA no incluido", priceAnnual: "279 €", periodAnnual: "/año", noteAnnual: "Un único pago al año" }],
    });
    const p = (b.data.plans as Array<Record<string, string>>)[0];
    expect(p).toMatchObject({ buttonStyle: "outline", button2Label: "Demo", button2Url: "/solicitar-demostracion", button2Style: "link", note: "IVA no incluido", priceAnnual: "279 €", periodAnnual: "/año", noteAnnual: "Un único pago al año" });
    expect(b.data).toMatchObject({ billing: "on", annualLabel: "Anual", annualBadge: "-20 %" });
  });
  it("el periodo largo se conserva entero (el recorte era de presentación)", () => {
    const long = "/mes · 279 €/año (tarifa anual propia, en un único pago al año) · IVA no incluido";
    const b = norm("pricing", { title: "", intro: "", plans: [{ ...plan, period: long.slice(0, 40) }] });
    expect((b.data.plans as Array<Record<string, string>>)[0].period).toBe(long.slice(0, 40));
    const src = readFileSync("client/src/components/site/PageBlocksView.tsx", "utf8");
    expect(src).toContain("break-words text-sm text-muted-foreground"); // el periodo pasa de línea en lugar de recortarse
    expect(src).toContain("flex flex-wrap items-baseline");
  });
});

describe("Pestañas: título, descripción, puntos, imagen asociada, etiqueta y enlace", () => {
  it("las pestañas anteriores (nombre y texto) siguen siendo válidas", () => {
    const b = norm("tabs", { title: "", items: [{ label: "Una", text: "Texto" }, { label: "Dos", text: "Otro" }] });
    expect((b.data.items as unknown[]).length).toBe(2);
    expect(b.data).not.toHaveProperty("layout");
    expect(b.data).not.toHaveProperty("numbered");
  });
  it("guarda disposición, numeración y el contenido completo de cada pestaña, en su orden", () => {
    const items = [
      { label: "Clientes", title: "Organiza tus clientes", text: "Cada cliente…", bullets: "Fichas\nTareas", imageUrl: "/files/abc/a.webp", imageAlt: "Clientes", badge: "Incluido en Essential", linkLabel: "Ver", linkUrl: "/elephant-core" },
      { label: "Presupuestos", text: "Prepara presupuestos" },
    ];
    const b = norm("tabs", { title: "Así de fácil", intro: "Elige un paso", layout: "side", numbered: "on", items });
    expect(b.data).toMatchObject({ layout: "side", numbered: "on", intro: "Elige un paso" });
    const out = b.data.items as Array<Record<string, string>>;
    expect(out.map((i) => i.label)).toEqual(["Clientes", "Presupuestos"]);
    expect(out[0]).toMatchObject({ title: "Organiza tus clientes", bullets: "Fichas\nTareas", imageUrl: "/files/abc/a.webp", badge: "Incluido en Essential", linkUrl: "/elephant-core" });
    // reordenar (lo que hace el inspector) conserva todo
    const reordered = norm("tabs", { title: "", layout: "side", items: [items[1], items[0]] }).data.items as Array<Record<string, string>>;
    expect(reordered.map((i) => i.label)).toEqual(["Presupuestos", "Clientes"]);
    expect(reordered[1].imageUrl).toBe("/files/abc/a.webp");
  });
  it("añadir y quitar pestañas; máximo 8", () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ label: "P" + i, text: "t" }));
    expect((norm("tabs", { title: "", items: mk(8) }).data.items as unknown[]).length).toBe(8);
    expect(() => norm("tabs", { title: "", items: mk(9) })).toThrow();
    expect((norm("tabs", { title: "", items: mk(1) }).data.items as unknown[]).length).toBe(1);
  });
  it("una imagen peligrosa se descarta", () => {
    const b = norm("tabs", { title: "", items: [{ label: "x", text: "y", imageUrl: "javascript:alert(1)", linkLabel: "a", linkUrl: "javascript:alert(1)" }] });
    const i = (b.data.items as Array<Record<string, string>>)[0];
    expect(i.imageUrl).toBeUndefined();
    expect(i.linkUrl ?? "").not.toMatch(/javascript/i);
  });
});

describe("Personalización de secciones: fondos, colores de texto y acento, tono y espacio", () => {
  it("el diseño de serie no se guarda y las secciones anteriores no cambian", () => {
    expect(normalizeStyle({})).toBeUndefined();
    expect(isDefaultStyle(DEFAULT_BLOCK_STYLE)).toBe(true);
    const b = norm("heading", { eyebrow: "", title: "T", subtitle: "", level: "h2", align: "center" }, { background: "dark", padTop: "l" });
    expect(b.style).toBeDefined();
    for (const k of ["bgColor2", "textColor", "accentColor"]) expect((b.style as Record<string, unknown>)[k]).toBe("");
  });
  it("guarda degradado de dos colores, colores de texto/acento, tono y espacio lateral", () => {
    const s = normalizeStyle({ background: "color", bgColor: "#0B1020", bgColor2: "#3A1C71", gradAngle: "135", textColor: "#FFFFFF", accentColor: "#E11D48", tone: "dark", padX: "m" })!;
    expect(s).toMatchObject({ bgColor: "#0b1020", bgColor2: "#3a1c71", gradAngle: "135", textColor: "#ffffff", accentColor: "#e11d48", tone: "dark", padX: "m" });
  });
  it("colores no válidos se descartan; el segundo color y el ángulo solo valen con fondo «color»", () => {
    const s = normalizeStyle({ background: "color", bgColor: "#000000", bgColor2: "rojo", textColor: "url(x)", accentColor: "#12345", tone: "neon", gradAngle: "45", padX: "huge" })!;
    expect(s).toMatchObject({ bgColor2: "", textColor: "", accentColor: "", tone: "auto", gradAngle: "180", padX: "0" });
    const t = normalizeStyle({ background: "dark", bgColor: "#000000", bgColor2: "#ffffff", gradAngle: "90", textColor: "#ffffff" })!;
    expect(t.bgColor2).toBe("");
    expect(t.gradAngle).toBe("180");
    expect(t.textColor).toBe("#ffffff");
  });
  it("un diseño con solo tono o color de texto cuenta como personalizado", () => {
    expect(isDefaultStyle({ tone: "dark" })).toBe(false);
    expect(isDefaultStyle({ textColor: "#ffffff" })).toBe(false);
    expect(isDefaultStyle({ padX: "l" })).toBe(false);
  });
  it("contraste: blanco sobre negro es legible; gris claro sobre blanco, no", () => {
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 0);
    expect(isReadable("#f8fafc", "#0f172a")).toBe(true);
    expect(isReadable("#cccccc", "#ffffff")).toBe(false);
    expect(contrastRatio("rojo", "#ffffff")).toBeNull();
  });
  it("el esquema de módulos no se rompe: normalizeBySchema acepta los datos de serie de cada módulo tocado", () => {
    for (const t of ["hero", "pricing", "tabs"] as const) expect(() => normalizeBySchema(t, {})).not.toThrow();
  });
});
