/**
 * «Contenedor con columnas» por dispositivo: reparto y orden propios de tableta y móvil con herencia de la base.
 * Una sección guardada antes de existir el ajuste se ve exactamente igual.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { columnSequence, fractions, inheritedTabletLayout, normalizeSectionDevices, resolveSectionDevice, setSectionDevice } from "../shared/studio/sectionDevices";
import type { BlockOf } from "../shared/pageBlocks";

const read = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const section = (data: Record<string, unknown>) =>
  normalizeBlocks([{ id: "s1", type: "section", data: { layout: "1-1", columns: [{ blocks: [] }, { blocks: [] }], ...data } }])[0] as BlockOf<"section">;

describe("sección guardada sin ajuste por dispositivo (regresión)", () => {
  it("no gana ningún campo nuevo al normalizarla y hereda el comportamiento de siempre", () => {
    const s = section({});
    expect(s.data.devices).toBeUndefined();
    expect(resolveSectionDevice(s.data, "desktop")).toMatchObject({ layout: "1-1", order: "natural" });
    expect(resolveSectionDevice(s.data, "tablet")).toMatchObject({ layout: "1-1", order: "natural", ownLayout: false, ownOrder: false });
    expect(resolveSectionDevice(s.data, "mobile")).toMatchObject({ layout: "1", order: "natural" });
  });

  it("«En la tableta» y «En el móvil» antiguos se heredan tal cual", () => {
    expect(inheritedTabletLayout({ layout: "1-1", tablet: "stack" })).toBe("1");
    expect(inheritedTabletLayout({ layout: "1-1-1", tablet: "auto" })).toBe("1-1");
    expect(inheritedTabletLayout({ layout: "1-1-1", tablet: "columns" })).toBe("1-1-1");
    expect(inheritedTabletLayout({ layout: "1-2", tablet: "auto" })).toBe("1-2");
    const reverse = section({ mobile: "reverse", tablet: "stack" });
    expect(resolveSectionDevice(reverse.data, "mobile").order).toBe("reverse");
    expect(resolveSectionDevice(reverse.data, "tablet").order).toBe("reverse"); // antes «al revés» valía hasta el escritorio
    expect(resolveSectionDevice(section({ mobile: "reverse" }).data, "tablet").order).toBe("natural");
    expect(resolveSectionDevice(reverse.data, "desktop").order).toBe("natural");
  });
});

describe("ajuste propio por dispositivo", () => {
  it("cambiar la tableta no altera escritorio ni móvil, y restablecer devuelve la herencia", () => {
    const base = section({});
    const own = setSectionDevice(base.data, "tablet", { layout: "1" });
    expect(own.devices).toEqual({ tablet: { layout: "1" } });
    expect(resolveSectionDevice(own, "tablet")).toMatchObject({ layout: "1", ownLayout: true });
    expect(resolveSectionDevice(own, "desktop").layout).toBe("1-1");
    expect(resolveSectionDevice(own, "mobile")).toMatchObject({ layout: "1", order: "natural", ownLayout: false });
    expect(own.layout).toBe(base.data.layout);
    const back = setSectionDevice(own, "tablet", { layout: undefined });
    expect(back.devices).toBeUndefined();
    expect("devices" in back).toBe(false);
  });

  it("el móvil puede pasar el segundo bloque primero sin tocar la tableta", () => {
    const d = setSectionDevice(section({}).data, "mobile", { order: "reverse" });
    expect(resolveSectionDevice(d, "mobile").order).toBe("reverse");
    expect(resolveSectionDevice(d, "tablet").order).toBe("natural");
    expect(columnSequence(2, "reverse")).toEqual([1, 0]);
    expect(columnSequence(3, "natural")).toEqual([0, 1, 2]);
  });

  it("se guarda y se conserva al normalizar; lo inventado o que no cabe se descarta", () => {
    const s = section({ devices: { tablet: { layout: "1", order: "natural" }, mobile: { order: "reverse", layout: "1-1-1" }, desktop: { layout: "1" } } });
    expect(s.data.devices).toEqual({ tablet: { layout: "1", order: "natural" }, mobile: { order: "reverse" } }); // «1-1-1» no cabe en 2 columnas
    expect(normalizeSectionDevices({ tablet: { layout: "url(x)", order: "sideways" } }, 2)).toBeUndefined();
    expect(normalizeSectionDevices("x", 2)).toBeUndefined();
    const again = normalizeBlocks(JSON.parse(JSON.stringify([s])))[0] as BlockOf<"section">;
    expect(again.data.devices).toEqual(s.data.devices);
  });

  it("el reparto se traduce a fracciones de rejilla", () => {
    expect(fractions("1-2")).toBe("minmax(0, 1fr) minmax(0, 2fr)");
    expect(fractions("1")).toBe("minmax(0, 1fr)");
  });
});

describe("pintado y editor", () => {
  const view = read("client/src/components/site/PageBlocksView.tsx");
  it("la web pinta las columnas en el orden de lectura (no con «order» de CSS) y con un reparto por dispositivo", () => {
    expect(view).toContain("columnSequence(b.data.columns.length, order)");
    expect(view).toContain("--cols-t");
    expect(view).toContain("--cols-m");
    expect(view).not.toContain("flex-col-reverse\", tablet");
  });
  it("el inspector ofrece reparto y orden con «Restablecer» y no dedica un control específico a ningún cliente", () => {
    const ui = read("client/src/components/admin/studio/DeviceDesign.tsx");
    expect(ui).toContain("SectionDeviceLayout");
    expect(ui).toContain("Restablecer");
    expect(`${view}${ui}`.toLowerCase()).not.toContain("several");
  });
});
