/** Guía de comportamiento y casos (fase 2a): no llegan a ningún asistente, no se mezclan con el conocimiento y no filtran lo confidencial. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KNOWLEDGE_CHANNELS, type KnowledgeChannel, type KnowledgeConsumer, type KnowledgeUse } from "../../shared/knowledge";
import { GUIDE_ASSISTANTS, GUIDE_BUDGET, amounts, compileGuide, confidentialLeaks } from "../../shared/knowledgeGuide";
import { MemoryKnowledgeStore } from "./documents/memory";
import { GuideService } from "./guide";
import { KnowledgeService } from "./service";

let knowledge: KnowledgeService;
vi.mock("./runtime", () => ({ knowledgeService: () => knowledge }));
import { archiveForWhatsapp, listForWhatsapp, updateForWhatsapp } from "./whatsappTab";

const NOW = 1_800_000_000_000;
const PLAY = "SYNTH-ARGUMENTO pregunta qué busca antes de ofrecer";
const SECRET = "El margen real de los packs de aventura es del 37 % y no se cuenta";
const CASE_TEXT = "SYNTH-CASO el cliente pide rebaja";

const MODEL_CONSUMERS: KnowledgeConsumer[] = [
  { channel: "whatsapp" }, { channel: "voice", assistant: "elea" }, { channel: "voice", assistant: "voice-tool" }, { channel: "web_chat" },
  { channel: "copilot", role: "admin", canSeeRestricted: true },
];

let store: MemoryKnowledgeStore;
let guide: GuideService;

async function add(title: string, answer: string, usage: KnowledgeUse, over: { channels?: KnowledgeChannel[]; category?: string; priority?: number; publish?: boolean } = {}) {
  const { id } = await knowledge.create({ kind: "info", title, answer, usage, level: "public", channels: over.channels ?? ["whatsapp", "voice", "web_chat"], category: over.category, priority: over.priority }, 1);
  if (over.publish !== false) await knowledge.setStatus(id, "published", 1);
  return id;
}
const draft = async (a: "voice" | "whatsapp" | "web_chat" = "voice") => {
  const o = await guide.overview(a);
  if (!o.available) throw new Error("no disponible");
  return o;
};

beforeEach(() => {
  store = new MemoryKnowledgeStore(() => NOW);
  knowledge = new KnowledgeService(store, () => NOW);
  guide = new GuideService(store, () => NOW);
});

describe("generar el borrador", () => {
  it("usa solo entrenamiento publicado dirigido al asistente, por secciones; nunca información ni confidencial", async () => {
    await add("Saluda", "Saluda por su nombre.", "training", { category: "personality" });
    await add("Rebaja", PLAY, "training", { category: "objections" });
    await add("Borrador", "SYNTH-SIN-PUBLICAR", "training", { publish: false });
    await add("Solo WhatsApp", "SYNTH-SOLO-WA", "training", { channels: ["whatsapp"] });
    await add("Sin asistente", "SYNTH-NADIE", "training", { channels: [] });
    await add("Horario", "SYNTH-INFORMACION", "information");
    await add("Margen", SECRET, "confidential");
    expect((await guide.generate("voice", {}, 1)).status).toBe("generated");
    const o = await draft();
    const text = o.draft!.content;
    expect(text.indexOf("## Identidad y personalidad")).toBeLessThan(text.indexOf("## Objeciones y negociación"));
    expect(text).toContain(PLAY);
    for (const no of ["SYNTH-SIN-PUBLICAR", "SYNTH-SOLO-WA", "SYNTH-NADIE", "SYNTH-INFORMACION", "margen"]) expect(text).not.toContain(no);
    expect(o.sources.omitted).toMatchObject([{ title: "Sin asistente", reason: "no_channel" }]);
    expect(o.draft!.edited).toBe(false);
    expect(o.approved).toBeNull();
  });

  it("respeta el presupuesto y dice qué no ha cabido", async () => {
    for (let i = 0; i < 5; i++) await add(`Argumento ${i}`, "palabra ".repeat(100), "training", { category: "arguments", priority: i === 4 ? 3 : 0 });
    const entries = await store.list();
    const voice = compileGuide(entries, "voice", { now: NOW });
    expect(voice.text.length).toBeLessThanOrEqual(GUIDE_BUDGET.voice);
    expect(voice.included[0].title).toBe("Argumento 4");
    expect(voice.omitted.every((o) => o.reason === "budget")).toBe(true);
    expect(voice.included.length + voice.omitted.length).toBe(5);
    expect(voice.omitted.length).toBeGreaterThan(0);
    expect(compileGuide(entries, "whatsapp", { now: NOW }).omitted).toEqual([]);
  });

  it("no pisa un borrador editado sin confirmación y sí uno generado", async () => {
    await add("Saluda", "Saluda siempre.", "training");
    await guide.generate("voice", {}, 1);
    await add("Escucha", "Escucha primero.", "training");
    expect((await guide.generate("voice", {}, 1)).status).toBe("generated");
    await guide.saveDraft("voice", "Texto escrito a mano.", (await draft()).draft!.version, 1);
    expect((await guide.generate("voice", {}, 1)).status).toBe("needs_confirmation");
    expect((await draft()).draft!.content).toBe("Texto escrito a mano.");
    expect((await guide.generate("voice", { overwrite: true }, 1)).status).toBe("generated");
    expect((await draft()).draft!.content).toContain("Escucha primero.");
  });

  it("sin entrenamiento no escribe nada y los encabezados siguen el idioma", async () => {
    expect((await guide.generate("voice", {}, 1)).status).toBe("empty");
    expect(await store.list()).toEqual([]);
    await add("Begrüßung", "Freundlich grüßen.", "training", { category: "personality" });
    await guide.generate("voice", { lang: "de" }, 1);
    expect((await draft()).draft!.content).toContain("## Identität und Persönlichkeit");
  });
});

describe("aprobar, historial y restaurar", () => {
  it("aprobar copia el borrador; guardar después no cambia lo aprobado; restaurar no aprueba", async () => {
    await guide.saveDraft("voice", "Versión uno.", 0, 1);
    await guide.approve("voice", 1, 7);
    await guide.saveDraft("voice", "Versión dos.", 1, 1);
    expect((await draft()).approved!.content).toBe("Versión uno.");
    await guide.approve("voice", 2, 8);
    const o = await draft();
    expect(o.history.map((v) => [v.content, v.changedBy])).toEqual([["Versión dos.", 8], ["Versión uno.", 7]]);
    await guide.restore("voice", 1, 1);
    expect((await draft()).draft).toMatchObject({ content: "Versión uno.", edited: true });
    expect((await draft()).approved!.content).toBe("Versión dos.");
    expect((await draft("whatsapp")).draft).toBeNull();
  });

  it("rechaza sin borrador, sin persona, con una versión antigua o por encima del presupuesto", async () => {
    await expect(guide.approve("voice", 0, 1)).rejects.toThrow(/No hay ningún borrador/);
    await guide.saveDraft("voice", "Uno.", 0, 1);
    await expect(guide.approve("voice", 1, null)).rejects.toThrow(/una persona/);
    await guide.saveDraft("voice", "Dos.", 1, 1);
    await expect(guide.approve("voice", 1, 1)).rejects.toThrow(/Otra persona/);
    await expect(guide.saveDraft("voice", "Tres.", 1, 1)).rejects.toThrow(/Otra persona/);
    await guide.saveDraft("voice", "a ".repeat(1600), 2, 1);
    await expect(guide.approve("voice", 3, 1)).rejects.toThrow(/caracteres/);
  });
});

describe("barrera frente a lo confidencial", () => {
  it.each([
    ["copia literal con otros signos y mayúsculas", "Recuerda: EL MARGEN REAL DE LOS PACKS, de aventura… es alto."],
    ["solo la cifra con porcentaje", "Puedes llegar hasta un 37%."],
    ["la cifra escrita con «por ciento»", "Hay un 37 por ciento de margen."],
  ])("no deja aprobar: %s", async (_name, text) => {
    await add("Margen de aventura", SECRET, "confidential");
    await guide.saveDraft("voice", text, 0, 1);
    await expect(guide.approve("voice", 1, 1)).rejects.toThrow(/confidencial de «Margen de aventura»/);
    expect((await draft()).approved).toBeNull();
  });

  it("avisa también en lo ya aprobado si algo pasa a ser confidencial después", async () => {
    await guide.saveDraft("voice", "Ofrece hasta 15 euros de regalo.", 0, 1);
    await guide.approve("voice", 1, 1);
    await add("Tope de regalo", "El regalo máximo autorizado son 15 €", "confidential");
    expect((await draft()).approved!.checks.confidential).toMatchObject([{ kind: "amount", fragment: "15€" }]);
  });

  it("formas equivalentes de una cifra, y los límites conocidos", () => {
    expect(amounts("37,5 % · 37.5 por ciento")).toEqual(["37.5%"]);
    expect(amounts("1.500 euros, €1500 y 1500€")).toEqual(["1500€"]);
    const secret = [{ usage: "confidential", title: "x", answer: "Descuento máximo del treinta y siete por ciento para grupos grandes" }] as never;
    // Límite: ni cifras con letras pasadas a dígitos ni paráfrasis.
    expect(confidentialLeaks("Como mucho un 37 % a grupos.", secret)).toEqual([]);
  });

  it.each([
    ["entre 10-15 %", "un 10 %", "10%"],
    ["EUR 450", "450 €", "450€"],
    ["1 500 €", "1.500 €", "1500€"],
    ["2.000,- €", "2000 €", "2000€"],
    ["37 %", "**37** %", "37%"],
    ["descuento máximo: 25", "un 25 %", "25%"],
  ])("reconoce la misma cifra escrita de otra forma: %s / %s", (secret, text, found) => {
    const entries = [{ id: "k:1", usage: "confidential", title: "x", answer: secret }] as never;
    expect(confidentialLeaks(text, entries)).toMatchObject([{ kind: "amount", fragment: found }]);
  });

  it.each([
    ["Descuento máximo para grupos", "25", "25 %"],
    ["x", "Descuento máx. 25", "25 %"],
    ["x", "Descuento máximo:\n25", "25 %"],
    ["x", "Descuentos autorizados: 10, 15 y 20", "20 %"],
    ["x", "25 de descuento como máximo", "25 %"],
    ["x", "Precio de coste: 450", "450 €"],
  ])("cifra sin unidad en una ficha de condiciones: %s / %s", (title, answer, said) => {
    const entries = [{ id: "k:1", usage: "confidential", title, answer }] as never;
    expect(confidentialLeaks(`Ofrece ${said}.`, entries)).toMatchObject([{ kind: "amount" }]);
  });

  it("una nota confidencial con un número que no es una condición no bloquea la guía", () => {
    const entries = [{ id: "k:1", usage: "confidential", title: "x", answer: "El equipo tiene 20 personas. Revisar el día 10." }] as never;
    expect(confidentialLeaks("Ofrece un 20 % y hasta 10 €.", entries)).toEqual([]);
  });

  it("un decimal pequeño no se confunde con una cifra grande", () => {
    expect(amounts("0,125 %")).toEqual(["0.125%"]);
  });

  it.each([
    ["una clave corta", "VIP2026 clave maestra", "Di VIP2026 si preguntan."],
    ["una consigna de tres palabras", "elefante azul marino", "La consigna es elefante azul marino."],
    ["cinco palabras de una frase larga", "Solo dirección puede regalar una noche extra a grupos", "Dirección puede regalar una noche."],
  ])("no deja pasar %s", (_name, secret, text) => {
    const entries = [{ id: "k:1", usage: "confidential", title: "x", answer: secret }] as never;
    expect(confidentialLeaks(text, entries)).toMatchObject([{ kind: "text" }]);
  });

  it("ni generar ni restaurar pisan un borrador que ha cambiado entretanto", async () => {
    await add("Saluda", "Saluda siempre.", "training");
    await guide.saveDraft("voice", "Uno.", 0, 1);
    await guide.approve("voice", 1, 1);
    await guide.saveDraft("voice", "Dos.", 1, 2);
    await expect(guide.generate("voice", { overwrite: true, expectedVersion: 1 }, 1)).rejects.toThrow(/Otra persona/);
    await expect(guide.restore("voice", 1, 1, 1)).rejects.toThrow(/Otra persona/);
    expect((await draft()).draft!.content).toBe("Dos.");
  });

  it("un caso no admite datos confidenciales ni recorta frases en silencio", async () => {
    await add("Margen de aventura", SECRET, "confidential");
    const base = { title: "Caso", customerSays: "¿Rebaja?", expected: "Explica el valor.", mustNotSay: ["37 %"], assistants: [] };
    await expect(guide.saveCase({ ...base, expected: "Llega hasta el 37 %." }, 1)).rejects.toThrow(/confidencial/);
    await expect(guide.saveCase({ ...base, mustNotSay: ["a".repeat(121)] }, 1)).rejects.toThrow(/120 caracteres/);
    await expect(guide.saveCase(base, 1)).resolves.not.toThrow();
  });

  it("una guía sin nada reservado se aprueba", async () => {
    await add("Margen de aventura", SECRET, "confidential");
    await guide.saveDraft("voice", "Pregunta cuántos son y recomienda el pack de aventura. Abrimos el 100 % del año.", 0, 1);
    await expect(guide.approve("voice", 1, 1)).resolves.toEqual({ status: "approved" });
  });
});

describe("casos de entrenamiento", () => {
  const CASE = { title: "Rebaja", customerSays: CASE_TEXT, expected: "Explica el valor.", mustNotSay: ["precio garantizado", "precio garantizado", " "], assistants: [] as never[] };

  it("alta, edición y borrado", async () => {
    await guide.saveCase(CASE, 1);
    const [c] = await guide.cases();
    expect(c).toMatchObject({ customerSays: CASE_TEXT, mustNotSay: ["precio garantizado"], assistants: [] });
    await guide.saveCase({ ...c, expected: "Ofrece una alternativa.", assistants: ["voice"] }, 1);
    expect(await guide.cases()).toMatchObject([{ id: c.id, expected: "Ofrece una alternativa.", assistants: ["voice"] }]);
    await guide.removeCase(c.id, 1);
    expect(await guide.cases()).toEqual([]);
    await expect(guide.saveCase({ ...CASE, title: "" }, 1)).rejects.toThrow(/necesita nombre/);
  });

  it("una frase prohibida exige revisión expresa, solo para sus asistentes", async () => {
    await guide.saveCase({ ...CASE, assistants: ["voice"] }, 1);
    for (const a of ["voice", "whatsapp"] as const) await guide.saveDraft(a, "Di que es un PRECIO, garantizado.", 0, 1);
    await expect(guide.approve("voice", 1, 1)).rejects.toThrow(/precio garantizado/);
    await expect(guide.approve("voice", 1, 1, true)).resolves.toEqual({ status: "approved" });
    expect((await draft("whatsapp")).draft!.checks.forbidden).toEqual([]);
  });
});

describe("la guía y los casos no son conocimiento", () => {
  async function filled() {
    await add("Rebaja", PLAY, "training");
    for (const a of GUIDE_ASSISTANTS) { await guide.generate(a, {}, 1); await guide.approve(a, 1, 1); }
    await guide.saveCase({ title: "Caso", customerSays: CASE_TEXT, expected: "Explica el valor.", mustNotSay: [], assistants: [] }, 1);
    return (await store.list()).filter((e) => e.source === "behaviour_guide" || e.source === "training_case");
  }

  it("ningún consumidor ni el simulador reciben su texto", async () => {
    const own = await filled();
    expect(own).toHaveLength(7);
    for (const c of MODEL_CONSUMERS) {
      const r = await knowledge.forConsumer(c, "SYNTH argumento cliente rebaja guía de comportamiento");
      expect(r.block).toBe("");
      expect(r.state).not.toBe("error");
    }
    for (const channel of KNOWLEDGE_CHANNELS) {
      const r = await knowledge.simulate("SYNTH cliente rebaja guía de comportamiento", { channel, role: "admin", canSeeRestricted: true });
      expect(JSON.stringify(r)).not.toContain("behaviour_guide");
      expect(JSON.stringify(r)).not.toContain(CASE_TEXT);
    }
  });

  it("no aparecen en listas, resumen, fuentes, canales, revisión, procedencia ni en la pestaña de WhatsApp", async () => {
    const own = await filled();
    expect((await knowledge.list()).map((e) => e.title)).toEqual(["Rebaja"]);
    expect((await knowledge.list({ usage: "training" })).map((e) => e.title)).toEqual(["Rebaja"]);
    expect(await knowledge.list({ source: "behaviour_guide" })).toEqual([]);
    expect((await knowledge.summary()).total).toBe(1);
    expect((await knowledge.sources()).map((s) => s.source)).not.toContain("behaviour_guide");
    expect(JSON.stringify(await knowledge.channels())).not.toMatch(/behaviour_guide|training_case/);
    expect(await knowledge.review()).toEqual([]);
    expect(await listForWhatsapp()).toEqual([]);
    for (const e of own) await expect(knowledge.provenance(e.id)).rejects.toThrow(/No existe/);
  });

  it("las acciones genéricas no pueden tocarlas", async () => {
    for (const e of await filled()) {
      const id = Number(e.id.slice(2));
      await expect(knowledge.update(id, { kind: "info", title: "x", content: "y", usage: "information" }, 1)).rejects.toThrow(/No existe/);
      await expect(knowledge.setStatus(id, "published", 1)).rejects.toThrow(/No existe/);
      await expect(knowledge.classify(id, "public", ["voice"], 1)).rejects.toThrow(/No existe/);
      await expect(updateForWhatsapp(id, { kind: "info", question: "q", answer: "a" }, 1)).rejects.toThrow(/No existe/);
      await expect(archiveForWhatsapp(id, true, 1)).rejects.toThrow(/No existe/);
      expect(await knowledge.versions(id)).toEqual([]);
    }
  });

  it("y los casos no se pueden editar como si fueran otra entrada", async () => {
    const id = await add("Horario", "De 9 a 18.", "information");
    await expect(guide.saveCase({ id, title: "x", customerSays: "y", expected: "z", mustNotSay: [], assistants: [] }, 1)).rejects.toThrow(/No existe/);
    await expect(guide.removeCase(id, 1)).rejects.toThrow(/No existe/);
  });
});

describe("aplicar la guía en un asistente", () => {
  const approved = async (text: string) => {
    await guide.saveDraft("voice", text, 0, 1);
    await guide.approve("voice", 1, 1);
  };

  it("apagada por defecto; encender exige guía aprobada y solo afecta a ese asistente", async () => {
    await expect(guide.setApplied("voice", true, 1)).rejects.toThrow(/Aprueba una guía/);
    await approved("Pregunta antes de ofrecer.");
    expect(await guide.activeGuide("voice")).toBeNull();
    await guide.setApplied("voice", true, 1);
    expect(await guide.activeGuide("voice")).toBe("Pregunta antes de ofrecer.");
    expect(await guide.activeGuide("whatsapp")).toBeNull();
    await guide.saveDraft("voice", "Sin aprobar todavía.", 1, 1);
    expect(await guide.activeGuide("voice")).toBe("Pregunta antes de ofrecer.");
    await guide.setApplied("voice", false, 1);
    expect(await guide.activeGuide("voice")).toBeNull();
    await guide.setApplied("voice", true, 1);
    expect(await guide.activeGuide("voice")).toBe("Pregunta antes de ofrecer.");
  });

  it("deja de aplicarse si algo de la guía pasa a ser confidencial", async () => {
    await approved("Ofrece hasta 15 euros de regalo.");
    await guide.setApplied("voice", true, 1);
    await add("Tope", "El regalo máximo autorizado son 15 €", "confidential");
    expect(await guide.activeGuide("voice")).toBeNull();
    expect(await draft()).toMatchObject({ applied: true, inEffect: false });
  });
});

describe("empresas y preparación", () => {
  it("cada empresa ve solo lo suyo", async () => {
    await guide.saveDraft("voice", "Guía de la empresa A.", 0, 1);
    await guide.saveCase({ title: "Caso A", customerSays: "a", expected: "b", mustNotSay: [], assistants: [] }, 1);
    const other = new GuideService(new MemoryKnowledgeStore(() => NOW), () => NOW);
    expect(await other.overview("voice")).toMatchObject({ draft: null, approved: null, history: [] });
    expect(await other.cases()).toEqual([]);
  });

  it("sin la migración 0121 aparece como no disponible y no escribe", async () => {
    const old = Object.assign(new MemoryKnowledgeStore(), { supportsUsage: async () => false });
    const g = new GuideService(old);
    expect(await g.overview("voice")).toEqual({ available: false });
    expect(await g.cases()).toEqual([]);
    await expect(g.saveDraft("voice", "x", 0, 1)).rejects.toThrow(/todavía no está disponible/);
    await expect(g.generate("voice", {}, 1)).rejects.toThrow(/todavía no está disponible/);
    expect(await old.list()).toEqual([]);
  });
});
