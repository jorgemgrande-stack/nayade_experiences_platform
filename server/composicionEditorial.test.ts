/**
 * Composición editorial de páginas: portada dividida, proporción y punto focal de imagen, enlace de texto, fondo de
 * color propio, y cabecera y pie del acabado «Editorial». Todo son variantes opcionales: lo guardado antes no cambia.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { normalizeBlocks, normalizeStyle } from "./_core/pageBlocks";
import { createBlock } from "../shared/pageBlocks";

const read = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

describe("bloques: variantes opcionales y valores seguros", () => {
  it("una imagen y una sección guardadas sin las opciones nuevas quedan en su comportamiento de siempre", () => {
    const [img, sec] = normalizeBlocks([
      { id: "i1", type: "image", data: { url: "/files/abc/foto.jpg", alt: "a", caption: "", size: "medium" } },
      { id: "s1", type: "section", data: { layout: "1-1", columns: [{ blocks: [] }, { blocks: [] }] } },
    ]);
    expect(img.data).toMatchObject({ ratio: "auto", ratioMobile: "auto", focusX: "50", focusY: "50" });
    expect(sec.data).toMatchObject({ composition: "default" });
  });

  it("guarda la composición, el reparto 2-3, la proporción, el punto focal y el enlace de texto; rechaza valores inventados", () => {
    const [sec] = normalizeBlocks([
      {
        id: "s1", type: "section",
        data: {
          layout: "2-3", composition: "split",
          columns: [
            { blocks: [{ id: "b1", type: "button", data: { label: "Ver", url: "#reconnect", variant: "link" } }] },
            { blocks: [{ id: "i1", type: "image", data: { url: "/files/abc/foto.jpg", ratio: "5-4", ratioMobile: "2-1", focusX: "35", focusY: "65" } }] },
          ],
        },
      },
    ]);
    const data = sec.data as { layout: string; composition: string; columns: Array<{ blocks: Array<{ data: Record<string, unknown> }> }> };
    expect(data.layout).toBe("2-3");
    expect(data.composition).toBe("split");
    expect(data.columns[0].blocks[0].data).toMatchObject({ variant: "link", url: "#reconnect" });
    expect(data.columns[1].blocks[0].data).toMatchObject({ ratio: "5-4", ratioMobile: "2-1", focusX: "35", focusY: "65" });
    const [bad] = normalizeBlocks([{ id: "i2", type: "image", data: { url: "/files/abc/foto.jpg", ratio: "9-1", focusX: "url(x)" } }]);
    expect(bad.data).toMatchObject({ ratio: "auto", focusX: "50" });
  });

  it("fondo de color propio: solo hexadecimal, y solo se guarda con su tipo de fondo", () => {
    expect(normalizeStyle({ background: "color", bgColor: "#F6F0E3" })).toMatchObject({ background: "color", bgColor: "#f6f0e3" });
    for (const evil of ["red; background:url(x)", "#fff", "var(--x)", 12]) expect(normalizeStyle({ background: "color", bgColor: evil })?.bgColor ?? "").toBe("");
    expect(normalizeStyle({ background: "soft", bgColor: "#f6f0e3" })?.bgColor).toBe("");
    expect(createBlock("section").data).toMatchObject({ composition: "default" });
  });
});

describe("web pública: portada dividida, cabecera y pie editoriales", () => {
  it("la portada dividida no cuenta como portada a todo el ancho (cabecera sólida) y pone la foto primero en el móvil", () => {
    expect(read("client/src/components/PublicLayout.tsx")).toContain('if (el.closest("[data-solid-header]")) return false;');
    const view = read("client/src/components/site/PageBlocksView.tsx");
    expect(view).toContain('data-solid-header="" data-composition="split"');
    expect(view).toContain("relative order-1 h-[216px] overflow-hidden md:order-2 md:h-auto");
  });

  it("cabecera y pie nuevos solo con el acabado «Editorial»: el resto de webs no cambia", () => {
    expect(read("client/src/components/PublicNav.tsx")).toContain('const editorial = centered && tenantTheme?.finish === "editorial";');
    const footer = read("client/src/components/TenantTheme.tsx");
    expect(footer).toContain('const editorial = theme.finish === "editorial" && f.style === "dark";');
    expect(footer).toContain('data-footer="editorial"');
  });

  it("el pie en cuatro columnas exige acabado «Editorial» y tres columnas en el menú; logo a la portada del idioma", () => {
    const footer = read("client/src/components/TenantTheme.tsx");
    expect(footer).toContain("if (editorial && columns.length === 3) {");
    expect(footer).toContain('homeHref={footerLocale ? `/${footerLocale}` : "/"}');
    const view = read("client/src/components/site/EditorialColumnsFooter.tsx");
    expect(view).toContain('data-footer="editorial"');
    // En el móvil el botón flotante de WhatsApp no tapa los enlaces del pie
    expect(view).toContain('data-whatsapp-avoid=""');
  });
});
