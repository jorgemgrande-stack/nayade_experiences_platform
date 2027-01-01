/**
 * Fallos de la auditoría comercial de Elea (01/01): la herramienta de voz dejaba sin sitio o cortaba la ficha que respondía, las
 * tarifas decían que un producto de implantación asistida no se podía contratar.
 */
import { describe, expect, it } from "vitest";
import type { KnowledgeEntry } from "../../shared/knowledge";
import { runVoiceKnowledgeTool } from "./adapters/voiceTool";
import { tariffAnswer, type Tariff } from "./commercial";

const t = (o: Partial<Tariff> & { key: string; name: string }): Tariff => ({
  isPlan: false, status: "available", monthlyCents: null, yearlyCents: null, onceCents: null, currency: "EUR", taxIncluded: false, unit: null, from: false, quotas: [], ...o,
});
const CAT = [
  t({ key: "grande", name: "Grande", isPlan: true, status: "in_preparation", monthlyCents: 19900 }),
  t({ key: "vida", name: "Vida", isPlan: true, status: "coming_soon", monthlyCents: 744 }),
  t({ key: "espera", name: "Espera", status: "waitlist" }),
  t({ key: "base", name: "Base", isPlan: true, monthlyCents: 1100 }),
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

  it("una abreviatura no cierra la frase: no se pierde el «sin IVA»", async () => {
    const r = await ask([`Primera frase. ${"La cuota es de 99 € aprox. sin IVA y con condiciones ".repeat(40)}`.trim()]);
    expect(r).toBe("Primera frase.");
  });

  it("una lista larga sin puntos se corta entre elementos en vez de perderse", async () => {
    const r = await ask([Array.from({ length: 120 }, (_, i) => `Servicio número ${i}: 10 € al mes`).join("\n")]);
    expect(r.startsWith("Servicio número 0")).toBe(true);
    expect(r.endsWith("10 € al mes;")).toBe(true);
  });
});

describe("Elea comercial: tarifas", () => {
  const plan = t({ key: "empresa", name: "Empresa", isPlan: true, status: "in_preparation", monthlyCents: 19900, proposal: true });

  it("el plan en preparación de la plataforma se ofrece con propuesta, sin darlo por disponible", () => {
    const r = tariffAnswer([plan], "¿qué planes hay?");
    expect(r).toContain("propuesta personalizada e implantación asistida; la disponibilidad está pendiente de confirmar");
    expect(r).not.toContain("no se puede contratar");
  });

  it("cualquier otro producto en preparación sigue sin poder contratarse", () => {
    expect(tariffAnswer(CAT, "precio de Grande")).toContain("en preparación, todavía no se puede contratar");
  });

  it("lo que aún no se vende no se enumera sin su estado, pero responde si lo nombran", () => {
    const general = tariffAnswer([...CAT, t({ key: "taller", name: "Taller", status: "in_preparation" })], "precios de los planes");
    for (const name of ["Vida", "Espera", "Taller"]) expect(general).not.toContain(name);
    expect(general).toContain("Grande: 199 € al mes, más IVA (en preparación");
    expect(tariffAnswer(CAT, "precio de Vida")).toContain("próximamente");
  });

  it("al preguntar por el año dice que no hay tarifa anual, solo de lo que se puede contratar", () => {
    expect(tariffAnswer(CAT, "¿cuánto cuesta anualmente Nieve Net?")).toContain("No tiene tarifa anual");
    expect(tariffAnswer(CAT, "¿cuánto cuesta Nieve Net?")).not.toContain("tarifa anual");
    expect(tariffAnswer(CAT, "¿cuánto cuesta anualmente Vida?")).not.toContain("tarifa anual");
  });
});

describe("cupo de webs", () => {
  const plan = (key: string, included: number | null): Tariff => ({ key, name: key, isPlan: true, status: "on_request", monthlyCents: 100, yearlyCents: null, onceCents: null, currency: "EUR", taxIncluded: false, unit: null, from: false, quotas: [{ metric: "websites", included }] });
  it("no anuncia varias webs como disponibles, sea cual sea el cupo contractual", () => {
    const text = tariffAnswer([plan("Essential", 1), plan("Business", 5), plan("Enterprise", null)], "precios");
    expect(text).toContain("Essential incluye 1 web.");
    expect(text).toContain("Business incluye 1 web (varias: próximamente).");
    expect(text).toContain("Enterprise incluye 1 web (varias: próximamente).");
    expect(text).not.toMatch(/5 webs/);
  });
});
