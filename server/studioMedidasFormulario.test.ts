// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createBlock, type BlockType, type PageBlock } from "../shared/pageBlocks";
import { STUDIO_DE } from "../shared/i18n/studioLabels";
import { scaleGroup } from "../shared/studio/groupScale";
import { normalizeInnerGeometry } from "../shared/studio/innerGeometry";
import { layoutCss } from "../shared/studio/layoutCss";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";

/** Medidas de los campos de formulario, por dispositivo, sobre el mismo sistema de medidas interiores. */
const px = (v: number) => ({ v, u: "px" });
const make = (type: BlockType, box: object): PageBlock => normalizeBlocks([{ ...createBlock(type), id: "b1", box }])[0];
const media = (css: string, q: string) => css.split("@media ").filter((x) => x.startsWith(q)).join("");
const GEO = { fields: { h: px(50), font: px(16), radius: px(10), border: px(2) }, areas: { h: px(120) }, labels: { font: px(16) }, checks: { size: px(20) } };
const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "..", p), "utf8");

describe("medidas de formulario: modelo", () => {
  it("cada medida vale solo en su parte, con topes y en px o rem", () => {
    expect(normalizeInnerGeometry({ fields: { h: px(900), font: { v: 2, u: "vw" }, size: px(20) }, page: { h: px(40) }, checks: { size: px(999) } })).toEqual({ fields: { h: px(96) }, checks: { size: px(48) } });
    // El suelo no se aplica al guardar (se está tecleando), sino al pintar
    expect(normalizeInnerGeometry({ fields: { h: px(4) } })).toEqual({ fields: { h: px(4) } });
    expect(layoutCss(make("form", { desktop: { geo: { fields: { h: px(4) } } } }))).toContain("height:24px!important");
  });

  it("vale para el formulario a medida y los comerciales, y sobrevive a guardar y reabrir", () => {
    for (const type of ["form", "contact_form", "quote", "configurator"] as const) {
      const b = make(type, { desktop: { geo: GEO }, mobile: { geo: { fields: { h: px(44) } } } });
      const back = rowToBlock({ ...blockToRowData(b), type: b.type }) as PageBlock;
      expect(normalizeBlocks([back])[0].box, type).toEqual(b.box);
      const css = layoutCss(b);
      const desktop = media(css, "(min-width:1024px)");
      expect(desktop, type).toContain("height:50px!important;min-height:50px!important");
      expect(desktop, type).toContain("font-size:16px!important;border-radius:10px!important;border-width:2px!important");
      expect(desktop, type).toContain('[data-lay="b1"] textarea{height:120px!important;min-height:120px!important}');
      expect(desktop, type).toContain('[data-lay="b1"] label{font-size:16px!important}');
      expect(desktop, type).toContain('[data-lay="b1"] [data-slot="checkbox"]{width:20px!important;height:20px!important;min-width:20px!important}');
      expect(media(css, "(max-width:767.98px)"), type).toContain("height:44px!important");
      expect(media(css, "(max-width:767.98px)"), type).not.toContain("50px");
    }
    // Sin texto largo en el alta ni en el boletín: no se ofrece ni se pinta
    for (const type of ["trial_signup", "newsletter"] as const) {
      expect(layoutCss(make(type, { desktop: { geo: { areas: { h: px(120) } } } })), type).toBe("");
      expect(layoutCss(make(type, { desktop: { geo: { fields: { h: px(50) } } } })), type).toContain("height:50px");
    }
  });

  it("sin configurar no hay hoja; en otros bloques no se ofrece", () => {
    expect(layoutCss(make("form", {}))).toBe("");
    expect(layoutCss(make("text", { desktop: { geo: { fields: { h: px(50) } } } }))).toBe("");
  });

  it("el escalado de un conjunto también escala los campos", () => {
    const b = { ...make("form", { desktop: { geo: { fields: { h: px(40), font: px(14) } } } }), group: { id: "g", name: "g" } } as PageBlock;
    expect(scaleGroup([b], "g", "desktop", 150).blocks[0].box?.desktop?.geo).toEqual({ fields: { h: px(60), font: px(21) } });
  });

  it("el panel ofrece los controles con sus traducciones", () => {
    const src = read("client/src/components/admin/studio/BoxEditor.tsx");
    for (const l of ["Alto", "Letra", "Lado", "Radio", "Borde"]) expect(src).toContain(`tx("${l}")`);
    for (const l of ["Campos y desplegables del formulario", "Área de texto del formulario", "Etiquetas del formulario", "Casillas y opciones del formulario"]) {
      expect(src).toContain(`"${l}"`);
      expect(STUDIO_DE[l], l).toBeTruthy();
    }
  });
});

describe("defectos pequeños de formularios", () => {
  it("la casilla de sí/no ocupa toda la fila también en móvil", () => {
    const src = read("client/src/components/site/StudioForm.tsx");
    expect(src).toContain('cn("col-span-2", cond &&');
    expect(src).not.toContain('cn("sm:col-span-2", cond &&');
  });
  it("«Solicitar presupuesto» en modo formulario recibe la precisión de botón solo si el bloque la tiene", () => {
    expect(read("client/src/components/site/QuoteCalculator.tsx")).toContain('data-testid="cotizador-solicitud-abrir" data-bx-btn={bxButtons ? "" : undefined}');
    expect(read("client/src/components/site/PageBlocksView.tsx").match(/bxButtons=\{!!b\.bx\}/g)).toHaveLength(2);
  });
});
