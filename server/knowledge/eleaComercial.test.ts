/**
 * Fallos de la auditoría comercial de Elea (01/01): la herramienta de voz dejaba sin sitio o cortaba la ficha que respondía, las
 * tarifas decían que un producto de implantación asistida no se podía contratar y una pregunta hablada no encontraba su ficha.
 */
import { describe, expect, it } from "vitest";
import { retrieveKnowledge, type KnowledgeEntry } from "../../shared/knowledge";
import { runVoiceKnowledgeTool } from "./adapters/voiceTool";
import { tariffAnswer, type Tariff } from "./commercial";

const t = (o: Partial<Tariff> & { key: string; name: string }): Tariff => ({
  isPlan: false, status: "available", monthlyCents: null, yearlyCents: null, onceCents: null, currency: "EUR", taxIncluded: false, unit: null, from: false, quotas: [], ...o,
});
const CAT = [
  t({ key: "grande", name: "Grande", isPlan: true, status: "in_preparation", monthlyCents: 19900 }),
  t({ key: "vida", name: "Vida", isPlan: true, status: "coming_soon", monthlyCents: 744 }),
  t({ key: "nieve", name: "Nieve Net", status: "on_request", monthlyCents: 9900, perSite: true }),
];
const entry = (id: string, title: string, answer: string): KnowledgeEntry => ({
  id, kind: "note", title, question: null, answer, content: null, category: null, lang: null, tags: [], level: "commercial", channels: ["voice"], status: "published",
  origin: "manual", source: "manual", sourceRef: null, url: null, priority: 0, validFrom: null, validUntil: null, updatedAt: 1, hash: id, version: 1, conflictKey: null, manualOverride: true, dynamic: false,
});
const voice = { channel: "voice", assistant: "voice-tool" } as const;
const flags = { whatsapp: false, reception: false, elea: false, copilot: false, voice_tool: true };
const ask = (texts: string[]) => runVoiceKnowledgeTool({ assistantId: "asistente-1234", args: { pregunta: "precio" } }, {
  flags,
  resolveTenant: async () => ({ forConsumer: async () => ({ state: "ok", block: "", notes: [], sources: [], retrieval: { hits: texts.map((x, i) => ({ entry: entry(`e${i}`, "x", x), score: 1, reasons: [] })) } as any }) }),
});

describe("Elea comercial: respuesta de la herramienta de voz", () => {
  it("las tarifas no dejan sin sitio a la ficha que responde", async () => {
    const tarifas = "Tarifas. ".repeat(77).trim();
    const ficha = "La ficha cuenta qué incluye la solución de la escuela. ".repeat(7).trim();
    expect(await ask([tarifas, ficha])).toBe(`${tarifas} ${ficha}`);
  });

  it("si no cabe todo, corta por frases completas y nunca deja un importe a medias", async () => {
    const r = await ask(["Cuesta 99 € al mes, sin IVA. ".repeat(80).trim()]);
    expect(r.endsWith("sin IVA.")).toBe(true);
    expect(r).not.toContain("…");
  });
});

describe("Elea comercial: tarifas", () => {
  it("lo de implantación asistida se ofrece con propuesta, no como imposible de contratar", () => {
    const r = tariffAnswer(CAT, "¿qué planes hay?");
    expect(r).toContain("implantación asistida");
    expect(r).not.toContain("no se puede contratar");
  });

  it("la lista general no enumera lo que aún no se vende, pero responde si lo nombran", () => {
    expect(tariffAnswer(CAT, "precios de los planes")).not.toContain("Vida: 7,44");
    expect(tariffAnswer(CAT, "precio de Vida")).toContain("próximamente");
  });

  it("al preguntar por el año dice que no hay tarifa anual", () => {
    expect(tariffAnswer(CAT, "¿cuánto cuesta anualmente Nieve Net?")).toContain("No tiene tarifa anual");
    expect(tariffAnswer(CAT, "¿cuánto cuesta Nieve Net?")).not.toContain("tarifa anual");
  });
});

describe("Elea comercial: preguntas habladas", () => {
  it("«¿puedo utilizar mi centralita actual?» encuentra la ficha de la centralita", () => {
    const r = retrieveKnowledge([entry("c", "Llamadas perdidas · centralita o recepcionista virtual", "Hay que revisar tu proveedor.")], "¿Puedo utilizar mi centralita actual?", voice);
    expect(r.hits.map((h) => h.entry.id)).toEqual(["c"]);
  });
});
