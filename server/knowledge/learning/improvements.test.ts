import { describe, expect, it } from "vitest";
import { MemoryKnowledgeStore } from "../documents/memory";
import { KnowledgeService, KnowledgeError } from "../service";
import { channelIntegration } from "../router";
import { ImprovementsService, MemoryImprovementStore, signalsFlagOn } from "./improvements";
import { MemorySignalReader, type QuestionSignal } from "./signals";

const NOW = Date.UTC(2026, 11, 20);
function setup(opts: { signalsOn?: boolean; reader?: QuestionSignal[] | null } = {}) {
  const entries = new MemoryKnowledgeStore(() => NOW);
  const knowledge = new KnowledgeService(entries, () => NOW);
  const store = new MemoryImprovementStore();
  const svc = new ImprovementsService({ store, knowledge, entries, signals: opts.reader ? new MemorySignalReader(opts.reader) : null, signalsEnabled: () => !!opts.signalsOn, now: () => NOW });
  return { entries, knowledge, store, svc };
}
const publish = async (k: KnowledgeService, d: Parameters<KnowledgeService["create"]>[0]) => { const { id } = await k.create(d, 1); await k.classify(id, "public", [], 1); await k.setStatus(id, "published", 1); return id; };

describe("mejoras sugeridas: aprobar no publica ni clasifica", () => {
  it("aprobar crea una entrada nueva pending_review, sin clasificar, y no toca las existentes", async () => {
    const { entries, svc, knowledge } = setup();
    const before = await publish(knowledge, { kind: "faq", title: "Horario", question: "¿Horario?", answer: "9 a 18" });
    const { id } = await svc.propose({ title: "Falta el aparcamiento", question: "¿Hay aparcamiento?" }, 7);
    const r = await svc.approve(id, { question: "¿Hay aparcamiento?", answer: "Sí, gratuito." }, 7);
    expect(r.status).toBe("pending_review");
    const e = await entries.get(r.entryId);
    expect(e).toMatchObject({ status: "pending_review", level: null, channels: [], source: "learning" });
    expect(e!.origin).toBe("manual"); // propuesta de persona
    expect((await entries.get(before))!.version).toBe(3); // sin cambios por aprobar (solo clasificar+publicar previos)
    // sin clasificar: ningún asistente la recupera
    const sim = await knowledge.simulate("aparcamiento", { channel: "whatsapp" });
    expect(sim.hits).toHaveLength(0);
  });
  it("no se puede aprobar dos veces ni tras descartar; queda auditado", async () => {
    const { svc, store } = setup();
    const { id } = await svc.propose({ title: "Tema" }, 3);
    await svc.approve(id, { question: "¿Qué?", answer: "Esto." }, 3);
    await expect(svc.approve(id, { question: "¿Qué?", answer: "Esto." }, 3)).rejects.toBeInstanceOf(KnowledgeError);
    await expect(svc.dismiss(id, 3)).rejects.toBeInstanceOf(KnowledgeError);
    const a = await svc.audit(id);
    expect(a.map((x) => x.action)).toEqual(["created", "approved"]);
    expect(a[1]).toMatchObject({ actor: 3, at: NOW });
    expect(store.rows.get(id)!.state).toBe("approved");
  });
  it("descartar no crea entradas", async () => {
    const { svc, entries } = setup();
    const { id } = await svc.propose({ title: "Tema" }, 3);
    await svc.dismiss(id, 3);
    expect((await entries.list()).length).toBe(0);
    expect((await svc.audit(id)).map((x) => x.action)).toEqual(["created", "dismissed"]);
  });
  it("rechaza aprobar con datos personales o sin respuesta, y la mejora sigue pendiente", async () => {
    const { svc, store, entries } = setup();
    const { id } = await svc.propose({ title: "Tema" }, 3);
    await expect(svc.approve(id, { question: "¿Qué?", answer: "Llama al 600 123 456" }, 3)).rejects.toThrow(/datos personales/);
    await expect(svc.approve(id, { question: "¿Qué?", answer: "  " }, 3)).rejects.toThrow();
    expect(store.rows.get(id)!.state).toBe("pending_review");
    expect((await entries.list()).length).toBe(0);
  });
  it("si falla crear la entrada, la mejora vuelve a pendiente", async () => {
    const { svc, store, entries } = setup();
    const { id } = await svc.propose({ title: "Tema" }, 3);
    entries.create = async () => { throw new Error("boom"); };
    await expect(svc.approve(id, { question: "¿Qué?", answer: "Esto." }, 3)).rejects.toThrow("boom");
    expect(store.rows.get(id)!.state).toBe("pending_review");
  });
});

describe("mejoras sugeridas: datos personales", () => {
  it("se redactan antes de persistir (propuesta y edición)", async () => {
    const { svc, store } = setup();
    const r = await svc.propose({ title: "Cliente pide factura", question: "Escribid a ana.lopez@correo.com", detail: "Su teléfono es +34 600 123 456, vive en calle Mayor 12" }, 1);
    expect(r.redacted).toBe(true);
    const row = store.rows.get(r.id)!;
    expect(JSON.stringify(row)).not.toMatch(/ana\.lopez|600 123|Mayor 12/);
    const e = await svc.edit(r.id, { title: "Llamar a 612 345 678", detail: "ok" }, 1);
    expect(e.redacted).toBe(true);
    expect(JSON.stringify(store.rows.get(r.id))).not.toMatch(/612/);
  });
});

describe("mejoras sugeridas: análisis del propio conocimiento", () => {
  it("detecta datos básicos que faltan y es idempotente", async () => {
    const { svc } = setup();
    expect((await svc.analyze(1)).created).toBe(4);
    expect((await svc.analyze(1)).created).toBe(0);
    expect((await svc.list({ type: "company_incomplete" })).map((i) => i.detail).sort()).toEqual(["contact", "location", "policy", "schedule"]);
  });
  it("detecta información caducada sin modificarla", async () => {
    const { svc, knowledge } = setup();
    const { id } = await knowledge.create({ kind: "faq", title: "Oferta", question: "¿Oferta?", answer: "10 %", validUntil: NOW - 1000 }, 1);
    await knowledge.classify(id, "public", [], 1);
    await knowledge.setStatus(id, "published", 1);
    await svc.analyze(1);
    const out = await svc.list({ type: "outdated" });
    expect(out).toHaveLength(1);
    expect(out[0].refEntryId).toBe(`k:${id}`);
    expect((await knowledge.list({ status: "published" })).length).toBe(1);
  });
  it("dos entradas publicadas con la misma clave y contenido distinto generan una contradicción", async () => {
    const { svc, entries, knowledge } = setup();
    for (const [t, a] of [["Precio A", "10"], ["Precio B", "20"]] as const) {
      const { id } = await knowledge.create({ kind: "faq", title: t, question: t, answer: a, level: "public" }, 1);
      const cur = (await entries.get(id))!;
      await entries.update(id, { ...cur, status: "published", conflictKey: "price:x", manualOverride: false, level: "public" } as never, 1);
    }
    await svc.analyze(1);
    expect((await svc.list({ type: "contradiction" })).length).toBe(1);
  });
});

describe("mejoras sugeridas: señales de conversaciones detrás de bandera", () => {
  const rows: QuestionSignal[] = ["a", "b", "c"].map((a, i) => ({ kind: "ai_outcome", outcome: "handoff_ai", text: "¿Tenéis cuna para bebé?", actorKey: a, at: NOW - 1000 * i, lang: "es" }));
  it("bandera apagada: no lee nada ni crea nada", async () => {
    const { svc, store } = setup({ signalsOn: false, reader: rows });
    expect(await svc.refreshFromSignals({ since: 0, until: NOW }, 1)).toEqual({ status: "disabled", created: 0 });
    expect(store.rows.size).toBe(0);
  });
  it("bandera encendida pero sin lector real: honesto", async () => {
    const { svc } = setup({ signalsOn: true, reader: null });
    expect((await svc.refreshFromSignals({ since: 0, until: NOW }, 1)).status).toBe("no_reader");
  });
  it("con lector sintético: propuestas pendientes sin respuesta, agregadas y sin datos de clientes", async () => {
    const { svc, store, entries } = setup({ signalsOn: true, reader: rows });
    expect((await svc.refreshFromSignals({ since: 0, until: NOW }, 1)).created).toBe(1);
    const r = Array.from(store.rows.values())[0];
    expect(r).toMatchObject({ state: "pending_review", origin: "signals", occurrences: 3, distinctActors: 3, detail: null });
    expect((await entries.list()).length).toBe(0);
    expect((await svc.refreshFromSignals({ since: 0, until: NOW }, 1)).created).toBe(0);
  });
  it("la bandera solo se enciende con on/1/true", () => {
    expect(signalsFlagOn({})).toBe(false);
    expect(signalsFlagOn({ ES_KNOWLEDGE_LEARNING_SIGNALS: "off" })).toBe(false);
    expect(signalsFlagOn({ ES_KNOWLEDGE_LEARNING_SIGNALS: "on" })).toBe(true);
  });
});

describe("simulador por canal", () => {
  async function seeded() {
    const { knowledge, entries } = setup();
    await publish(knowledge, { kind: "faq", title: "Pública", question: "¿Dónde aparcar?", answer: "Parking público PUB-1." });
    const a = await knowledge.create({ kind: "faq", title: "Interna", question: "¿Dónde aparcar en la cocina?", answer: "Parking del equipo INT-9." }, 1);
    await knowledge.classify(a.id, "internal", [], 1); await knowledge.setStatus(a.id, "published", 1);
    return { knowledge, entries };
  }
  it("canales públicos no reciben interno; copilot interno sí; la política y las fuentes se informan", async () => {
    const { knowledge } = await seeded();
    for (const channel of ["whatsapp", "voice", "web_chat"] as const) {
      const r = await knowledge.simulate("dónde aparcar cocina", { channel, role: "admin", assistant: "simulator" });
      expect(JSON.stringify(r)).not.toContain("INT-9");
      expect(r.policy).toMatchObject({ external: true, levels: ["public", "commercial"] });
    }
    const c = await knowledge.simulate("dónde aparcar cocina", { channel: "copilot", role: "admin", assistant: "simulator" });
    expect(JSON.stringify(c.hits)).toContain("INT-9");
    expect(c.policy.external).toBe(false);
    expect(c.sources.length).toBeGreaterThan(0);
    expect(c.missing).toBeNull();
  });
  it("sin información: distingue «nada accesible» de «sin coincidencia»", async () => {
    const empty = setup().knowledge;
    expect((await empty.simulate("lo que sea", { channel: "whatsapp", role: "admin" })).missing).toBe("nothing_accessible");
    const { knowledge } = await seeded();
    expect((await knowledge.simulate("zzzz xxxx", { channel: "whatsapp", role: "admin" })).missing).toBe("no_match");
  });
  it("estado real de la conexión por canal, sin simular disponibilidad", () => {
    const off = { whatsapp: false, reception: false, elea: false, copilot: false, voice_tool: false };
    expect(channelIntegration("whatsapp", off)).toBe("flag_off");
    expect(channelIntegration("whatsapp", { ...off, whatsapp: true })).toBe("connected");
    expect(channelIntegration("voice", { ...off, reception: true })).toBe("connected");
    expect(channelIntegration("copilot", off)).toBe("flag_off");
    expect(channelIntegration("web_chat", { ...off, whatsapp: true })).toBe("flag_off"); // el chat web lo sirve Reception AI
    expect(channelIntegration("web_chat", { ...off, reception: true })).toBe("connected");
  });
});
