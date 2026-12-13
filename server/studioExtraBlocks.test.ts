import { describe, it, expect } from "vitest";
import { BLOCK_TYPES, createBlock } from "../shared/pageBlocks";
import { SECTION_PRESETS, searchModules, MODULES } from "../shared/studio/modules";
import { normalizeLocalDateTime, remaining, zonedTime } from "../shared/studio/countdown";
import { blocksToHtml, normalizeBlocks } from "./_core/pageBlocks";

const NEW = ["before_after", "announcement", "countdown", "podcast", "tabs", "timeline", "comparison", "icon", "spacer", "button_group", "accordion"] as const;
const one = (type: string, data: Record<string, unknown>) => normalizeBlocks([{ id: "b1", type, data }])[0] as any;

describe("cuenta atrás: fecha real y zona horaria", () => {
  it("el mismo reloj de pared es un instante distinto en cada zona, con horario de verano e invierno", () => {
    expect(zonedTime("2026-07-01T12:00", "Europe/Madrid")).toBe(Date.parse("2026-07-01T10:00:00Z"));
    expect(zonedTime("2026-01-01T12:00", "Europe/Madrid")).toBe(Date.parse("2026-01-01T11:00:00Z"));
    expect(zonedTime("2026-07-01T12:00", "Atlantic/Canary")).toBe(Date.parse("2026-07-01T11:00:00Z"));
    // El día del cambio de hora (29/03/2026 a las 02:00 en la península)
    expect(zonedTime("2026-03-29T12:00", "Europe/Berlin")).toBe(Date.parse("2026-03-29T10:00:00Z"));
    expect(zonedTime("2026-01-01T00:00", "Marte/Olimpo")).toBe(Date.parse("2025-12-31T23:00:00Z"));
  });
  it("rechaza fechas imposibles y no baja de cero", () => {
    for (const bad of ["2026-02-31T10:00", "2026-01-01T25:00", "mañana", 5, ""]) expect(normalizeLocalDateTime(bad)).toBe("");
    expect(remaining(1000, 5000)).toEqual({ done: true, days: 0, hours: 0, minutes: 0, seconds: 0 });
    expect(remaining(90_061_000, 0)).toEqual({ done: false, days: 1, hours: 1, minutes: 1, seconds: 1 });
    expect(one("countdown", { endsAt: "2026-02-31T10:00", afterEnd: "explotar", timeZone: "x" }).data).toMatchObject({ endsAt: "", afterEnd: "message", timeZone: "Europe/Madrid" });
  });
});

describe("bloques nuevos: el servidor no se fía de lo que llega", () => {
  it("cada uno sobrevive a guardar y volver a guardar sin cambiar, y aporta texto al HTML de la página", () => {
    for (const type of NEW) {
      expect(BLOCK_TYPES).toContain(type);
      const saved = one(type, createBlock(type).data as Record<string, unknown>);
      expect(one(type, saved.data).data, type).toEqual(saved.data);
      expect(() => blocksToHtml([saved])).not.toThrow();
    }
  });
  it("audio: solo https o de la propia web", () => {
    const urls = ["https://cdn.example.com/a.mp3", "/files/media/a.mp3", "http://inseguro.example.com/a.mp3", "javascript:alert(1)", "//otro.example.com/a.mp3", "data:audio/mp3;base64,AAAA"];
    const saved = one("podcast", { episodes: urls.map((audioUrl) => ({ title: "x", audioUrl })) });
    expect(saved.data.episodes.map((e: { audioUrl: string }) => e.audioUrl)).toEqual([urls[0], urls[1], "", "", "", ""]);
  });
  it("elementos básicos: valores de lista cerrada, enlaces peligrosos fuera y límite de botones", () => {
    expect(one("icon", { icon: "<svg>", size: "xxl", shape: "x", linkUrl: "javascript:alert(1)" }).data).toMatchObject({ icon: "check", size: "m", shape: "circle", linkUrl: "" });
    expect(one("button_group", { items: [{ label: "Ir", url: "javascript:alert(1)", variant: "x" }] }).data.items).toEqual([{ label: "Ir", url: "", variant: "outline" }]);
    expect(() => one("button_group", { items: Array.from({ length: 5 }, () => ({ label: "a" })) })).toThrow();
  });
  it("enlaces peligrosos fuera y texto sin HTML ejecutable", () => {
    const saved = one("announcement", { text: "<img src=x onerror=alert(1)>", linkUrl: "javascript:alert(1)", linkLabel: "Ir" });
    expect(saved.data.linkUrl).toBe("");
    expect(blocksToHtml([saved])).not.toContain("<img src=x");
  });
});

describe("«Añadir»: se encuentran por las palabras que usa la gente", () => {
  it.each([
    ["antes", "before_after"], ["reforma", "before_after"], ["franja", "announcement"], ["oferta", "announcement"],
    ["reloj", "countdown"], ["mp3", "podcast"], ["entrevista", "podcast"], ["pestañas", "tabs"], ["cronologia", "timeline"],
    ["tarifas", "comparison"], ["lista con iconos", "features"],
    ["texto enriquecido", "text"], ["contenedor", "section"], ["espaciador", "spacer"], ["grupo de botones", "button_group"], ["acordeon", "accordion"], ["icono", "icon"],
  ])("«%s» encuentra %s", (q, type) => {
    expect(searchModules(MODULES, q).map((m) => m.type)).toContain(type);
  });
  it("las secciones prediseñadas crean bloques que el servidor acepta", () => {
    for (const p of SECTION_PRESETS) {
      const blocks = p.build();
      expect(normalizeBlocks(blocks).length, p.key).toBe(blocks.length);
    }
  });
});
