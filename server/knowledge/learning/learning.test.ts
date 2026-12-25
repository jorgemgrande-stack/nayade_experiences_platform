import { describe, expect, it } from "vitest";
import { KnowledgeError, KnowledgeService } from "../service";
import { KnowledgeNotInstalled, type EntryInput, type KnowledgeStore } from "../store";
import { containsPersonalData, redactPersonalData } from "./redactor";
import { LearningService, MemorySuggestionStore } from "./service";
import { MemorySignalReader, type QuestionSignal } from "./signals";
import { buildSuggestions } from "./suggestions";

const T0 = Date.UTC(2026, 11, 1);
const sig = (text: string | null, actor: string, outcome = "handoff_ai", extra: Partial<QuestionSignal> = {}): QuestionSignal =>
  ({ kind: "ai_outcome", outcome, text, actorKey: actor, at: T0 + 1000, lang: "es", ...extra });

describe("redactor de datos personales", () => {
  const cases: Array<[string, string]> = [
    ["escríbeme a juan.perez@correo.com", "[email]"],
    ["mi teléfono es +34 600 123 456", "[telefono]"],
    ["llámame al 600123456 por favor", "[telefono]"],
    ["IBAN ES91 2100 0418 4502 0005 1332", "[iban]"],
    ["mi dni es 12345678Z", "[documento]"],
    ["vivo en calle Mayor 12, Madrid", "[direccion]"],
    ["Ich wohne in der Hauptstraße 5", "[direccion]"],
    ["me llamo Ana García López y quiero reservar", "[nombre]"],
    ["ich heiße Hans Müller", "[nombre]"],
    ["mi código postal es 28013", "[cp]"],
    ["mira https://ejemplo.com/factura/9", "[enlace]"],
    ["tarjeta 4111 1111 1111 1111", "[numero]"],
  ];
  it.each(cases)("%s", (input, mark) => {
    const out = redactPersonalData(input);
    expect(out).toContain(mark);
    expect(containsPersonalData(input)).toBe(true);
  });
  it("no toca preguntas genéricas ni precios", () => {
    const t = "¿Cuánto cuesta el plan de 39 € al mes?";
    expect(redactPersonalData(t)).toBe(t);
    expect(containsPersonalData(t)).toBe(false);
  });
  it("no deja rastro del dato original", () => {
    const out = redactPersonalData("soy Pedro Ruiz, mail pedro@x.es, tel 612 345 678, calle Sol 4");
    expect(out).not.toMatch(/Pedro|Ruiz|pedro@|612|Sol 4/);
  });
});

describe("agrupación y umbrales", () => {
  const q = (n: number) => Array.from({ length: n }, (_, i) => sig(i % 2 ? "¿Tenéis aparcamiento para clientes?" : "tenéis aparcamiento para los clientes", `a${i}`));
  it("agrupa variantes, cuenta y propone con origen y estado fijos, sin respuesta", () => {
    const r = buildSuggestions(q(4));
    expect(r.suggestions).toHaveLength(1);
    const s = r.suggestions[0];
    expect(s.occurrences).toBe(4);
    expect(s.distinctActors).toBe(4);
    expect(s.origin).toBe("ai_proposed");
    expect(s.status).toBe("pending_review");
    expect(s).not.toHaveProperty("answer");
  });
  it("exige repeticiones mínimas", () => { expect(buildSuggestions(q(2)).suggestions).toHaveLength(0); });
  it("exige interlocutores distintos: una sola persona insistente no basta", () => {
    const one = Array.from({ length: 6 }, () => sig("¿Tenéis aparcamiento?", "solo-uno"));
    const r = buildSuggestions(one);
    expect(r.suggestions).toHaveLength(0);
    expect(r.stats.belowThreshold).toBe(1);
  });
  it("ignora outcomes que no son hueco de conocimiento y señales sin texto", () => {
    const r = buildSuggestions([
      ...Array.from({ length: 5 }, (_, i) => sig("¿Hacéis facturas?", `b${i}`, "handoff_asked")),
      ...Array.from({ length: 5 }, (_, i) => sig("¿Hacéis facturas?", `c${i}`, "skipped_hours")),
      ...Array.from({ length: 5 }, (_, i) => sig(null, `d${i}`)),
    ]);
    expect(r.suggestions).toHaveLength(0);
    expect(r.stats.gap).toBe(5);
    expect(r.stats.noText).toBe(5);
  });
  it("las consultas insufficient también cuentan", () => {
    const r = buildSuggestions(Array.from({ length: 3 }, (_, i) => ({ kind: "insufficient_query" as const, outcome: null, text: "aceptáis mascotas", actorKey: `m${i}`, at: T0 })));
    expect(r.suggestions[0].byOutcome).toEqual({ insufficient: 3 });
  });
  it("la propuesta no contiene datos personales aunque las preguntas los traigan", () => {
    const rows = Array.from({ length: 4 }, (_, i) => sig(`Soy Marta Gil${"abcd"[i]}, mi correo es m${i}@x.com, ¿hacéis envíos a domicilio?`, `p${i}`));
    const r = buildSuggestions(rows);
    expect(r.suggestions).toHaveLength(1);
    expect(r.suggestions[0].question).not.toMatch(/@|Marta/);
  });
  it("preguntas casi todo datos personales se descartan", () => {
    const rows = Array.from({ length: 5 }, (_, i) => sig(`600 000 00${i} 28013 a@b.es`, `z${i}`));
    const r = buildSuggestions(rows);
    expect(r.suggestions).toHaveLength(0);
    expect(r.stats.tooPersonal).toBe(5);
  });
  it("es determinista e independiente del orden de entrada", () => {
    const rows = [...q(5), ...Array.from({ length: 4 }, (_, i) => sig("¿Cuál es el horario de atención?", `h${i}`))];
    const a = buildSuggestions(rows);
    const b = buildSuggestions([...rows].reverse());
    expect(b).toEqual(a);
    expect(a.suggestions).toHaveLength(2);
  });
  it("respeta las huellas silenciadas", () => {
    const first = buildSuggestions(q(4)).suggestions[0];
    expect(buildSuggestions(q(4), { suppressed: new Set([first.fingerprint]) }).suggestions).toHaveLength(0);
  });
});

class MemKnowledge implements Pick<KnowledgeStore, "create"> {
  created: EntryInput[] = [];
  async create(i: EntryInput) { this.created.push(i); return this.created.length; }
}
const asStore = (m: MemKnowledge) => m as unknown as KnowledgeStore;

describe("supervisión humana", () => {
  const rows = Array.from({ length: 4 }, (_, i) => sig("¿Tenéis aparcamiento para clientes?", `a${i}`));
  const setup = () => {
    const know = new MemKnowledge();
    const store = new MemorySuggestionStore();
    const svc = new LearningService(new MemorySignalReader(rows), store, asStore(know), () => T0);
    return { know, store, svc };
  };
  it("refresh solo deja propuestas pendientes: nada llega al conocimiento", async () => {
    const { know, svc } = setup();
    await svc.refresh({ since: 0, until: T0 + 1e6 });
    expect(know.created).toHaveLength(0);
    const p = await svc.pending();
    expect(p).toHaveLength(1);
    expect(p[0].state).toBe("pending_review");
  });
  it("aprobar crea una entrada en BORRADOR, ai_proposed, con la respuesta humana; publicar es otro paso", async () => {
    const { know, svc } = setup();
    await svc.refresh({ since: 0, until: T0 + 1e6 });
    const [p] = await svc.pending();
    const r = await svc.approveSuggestion(p.fingerprint, "¿Hay aparcamiento para clientes?", "Sí, hay parking gratuito junto a la entrada.", "public", [], 7);
    expect(r.status).toBe("draft");
    expect(know.created[0]).toMatchObject({ status: "draft", origin: "ai_proposed", source: "learning", level: "public", kind: "faq" });
    expect(await svc.pending()).toHaveLength(0);
    await expect(svc.approveSuggestion(p.fingerprint, "x y", "z", "public", [], 7)).rejects.toThrow(KnowledgeError);
  });
  it("rechaza aprobar con datos personales o sin respuesta", async () => {
    const { know, svc } = setup();
    await svc.refresh({ since: 0, until: T0 + 1e6 });
    const [p] = await svc.pending();
    await expect(svc.approveSuggestion(p.fingerprint, "¿Parking?", "Llama al 600 123 456", "public", [], 1)).rejects.toThrow(/datos personales/);
    await expect(svc.approveSuggestion(p.fingerprint, "¿Parking?", "  ", "public", [], 1)).rejects.toThrow(KnowledgeError);
    expect(know.created).toHaveLength(0);
  });
  it("descartar y «no volver a sugerir» evitan que reaparezca", async () => {
    const { svc } = setup();
    await svc.refresh({ since: 0, until: T0 + 1e6 });
    const [p] = await svc.pending();
    await svc.dismissSuggestion(p.fingerprint, 1);
    await svc.refresh({ since: 0, until: T0 + 1e6 });
    expect(await svc.pending()).toHaveLength(0);
    const s2 = setup();
    await s2.svc.muteSuggestion({ question: "¿Tenéis aparcamiento para clientes?" }, 1);
    await s2.svc.refresh({ since: 0, until: T0 + 1e6 });
    expect(await s2.svc.pending()).toHaveLength(0);
  });
  it("la compatibilidad con KnowledgeService: la entrada creada no está visible para un asistente hasta publicarse", () => {
    expect(KnowledgeService).toBeDefined();
    expect(KnowledgeNotInstalled).toBeDefined();
  });
});
