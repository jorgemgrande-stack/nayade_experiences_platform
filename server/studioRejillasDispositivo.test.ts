import { describe, expect, it } from "vitest";
import { normalizeSectionDevices, parseDeviceSpans, resolveSectionDevice, setSectionDevice } from "../shared/studio/sectionDevices";
import { normalizeBlocks } from "./_core/pageBlocks";

const base = (extra: Record<string, unknown> = {}) => ({ layout: "1-1-1", columns: [{ blocks: [] }, { blocks: [] }, { blocks: [] }], ...extra }) as never;

describe("Rejilla de 12 por dispositivo (BE-22/BE-29)", () => {
  it("parseDeviceSpans exige un peso por columna", () => {
    expect(parseDeviceSpans("4-4-4", 3)).toEqual([4, 4, 4]);
    expect(parseDeviceSpans("4-4", 3)).toBeNull();
    expect(parseDeviceSpans("13-1-1", 3)).toBeNull();
    expect(parseDeviceSpans(undefined, 3)).toBeNull();
  });
  it("admite hasta 8 columnas", () => {
    expect(parseDeviceSpans("2-2-2-2-1-1-1-1", 8)).toHaveLength(8);
  });
  it("resolve devuelve spans propios sin tocar el reparto heredado", () => {
    const data = setSectionDevice(base(), "tablet", { spans: "6-6-12" });
    const r = resolveSectionDevice(data, "tablet");
    expect(r.spans).toEqual([6, 6, 12]);
    expect(r.ownSpans).toBe(true);
    expect(resolveSectionDevice(data, "mobile").spans).toBeNull();
    expect(resolveSectionDevice(data, "desktop").spans).toBeNull();
  });
  it("quitar el valor lo restablece y elimina devices", () => {
    const data = setSectionDevice(setSectionDevice(base(), "tablet", { spans: "6-6-12" }), "tablet", { spans: undefined });
    expect((data as { devices?: unknown }).devices).toBeUndefined();
  });
  it("normalize descarta spans de otro número de columnas", () => {
    expect(normalizeSectionDevices({ tablet: { spans: "4-4-4" } }, 3)).toEqual({ tablet: { spans: "4-4-4" } });
    expect(normalizeSectionDevices({ tablet: { spans: "4-4" } }, 3)).toBeUndefined();
    expect(normalizeSectionDevices({ mobile: { spans: "x" } }, 3)).toBeUndefined();
  });
  it("el servidor conserva spans por dispositivo y columns 5/6 de Ventajas", () => {
    const out = normalizeBlocks([
      { id: "s1", type: "section", data: { layout: "1-1-1", columns: [{ blocks: [] }, { blocks: [] }, { blocks: [] }], devices: { tablet: { spans: "6-6-12" } } } },
      { id: "f1", type: "features", data: { title: "", intro: "", columns: "5", items: [] } },
    ] as never);
    expect((out[0] as never as { data: { devices: unknown } }).data.devices).toEqual({ tablet: { spans: "6-6-12" } });
    expect((out[1] as never as { data: { columns: string } }).data.columns).toBe("5");
  });
});

import { readFileSync } from "node:fs";
describe("Rejilla por dispositivo: contrato del inspector y del lienzo", () => {
  it("una errata no borra la rejilla guardada", () => {
    const src = readFileSync("client/src/components/admin/studio/DeviceDesign.tsx", "utf8");
    expect(src).toContain("setBadSpans(true)");
    expect(src).not.toMatch(/patch\(\{ spans: v && SPANS_RE/);
  });
  it("con rejilla propia el hueco entre columnas se reduce (sin desbordar a 360 px)", () => {
    const src = readFileSync("client/src/components/site/PageBlocksView.tsx", "utf8");
    expect(src).toContain('mobileCfg.spans && "max-md:gap-x-1"');
    expect(src).toContain('tabletCfg.spans && "md:max-lg:gap-x-2"');
  });
});

describe("SectionDeviceLayout: orden de los hooks", () => {
  it("ningún hook va después de un return anticipado (cambiar de dispositivo no cambia su número)", () => {
    const src = readFileSync("client/src/components/admin/studio/DeviceDesign.tsx", "utf8").replace(/\r\n/g, "\n");
    const start = src.indexOf("function SectionDeviceLayout(");
    const end = src.indexOf("\nexport function DeviceDesign", start);
    const body = src.slice(start, end);
    const firstReturn = body.indexOf("  return ");
    expect(firstReturn).toBeGreaterThan(0);
    const hooks = Array.from(body.matchAll(/\buse[A-Z]\w*\(/g)).map((m) => m.index ?? 0);
    expect(hooks.length).toBeGreaterThan(1);
    for (const at of hooks) expect(at).toBeLessThan(firstReturn);
  });
});
