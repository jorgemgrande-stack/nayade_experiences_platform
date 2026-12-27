import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type KnowledgeItem } from "../../../shared/receptionAi";
import { MemoryKnowledgeStore } from "../documents/memory";
import { TRANSITION_SOURCE, applyReceptionTransition, planReceptionTransition, revertReceptionTransition } from "./reception";

const it_ = (id: number, question: string, answer: string, over: Partial<KnowledgeItem> = {}): KnowledgeItem => ({ id, kind: "faq", question, answer, sortOrder: id, archived: false, ...over });
const settings = { ...DEFAULT_SETTINGS, businessSummary: "Escuela de yoga", address: "Calle Sol 1", openingHours: "L-V 9-18", greeting: "Hola, soy Recepción", extraRules: "Nunca digas precios", transferNumber: "+34600000000" };

describe("transición del conocimiento histórico de Reception", () => {
  const items = [
    it_(1, "¿Hay parking?", "Sí, gratuito."),
    it_(2, "¿Hay parking?", "Sí, gratuito."),
    it_(3, "¿Cuánto cuesta?", "La clase suelta cuesta 15 €."),
    it_(4, "Horario festivos", "Cerrado.", { archived: true }),
    it_(5, "Mascotas", "Sí."),
    it_(6, "Mascotas", "No."),
    it_(7, "Tono", "Debes saludar siempre con una sonrisa y transferir las llamadas de ventas."),
  ];

  it("la vista previa clasifica sin escribir: importable, duplicado, conflicto, revisión, comportamiento y archivado", () => {
    const plan = planReceptionTransition({ items, settings, existing: [] });
    const by = (ref: string) => plan.rows.find((r) => r.ref === ref)!;
    expect(plan.readOnly).toBe(true);
    expect(by("legacy:1").action).toBe("import");
    expect(by("legacy:2")).toMatchObject({ action: "duplicate", relatedTo: "legacy:1" });
    expect(by("legacy:3")).toMatchObject({ action: "review" });
    expect(by("legacy:3").reasons).toContain("contains_price");
    expect(by("legacy:4").action).toBe("archived");
    expect(by("legacy:6")).toMatchObject({ action: "conflict", relatedTo: "legacy:5" });
    expect(by("legacy:7").action).toBe("behavior");
  });

  it("saludo, reglas, tono y número de transferencia son comportamiento, nunca conocimiento; la información del negocio sí es reutilizable", () => {
    const plan = planReceptionTransition({ items: [], settings, existing: [] });
    for (const f of ["greeting", "extraRules", "tone", "transferNumber"]) expect(plan.rows.find((r) => r.ref === `settings:${f}`)?.action).toBe("behavior");
    for (const f of ["businessSummary", "address", "openingHours"]) expect(plan.rows.find((r) => r.ref === `settings:${f}`)?.action).toBe("import");
  });

  it("aplicar es idempotente, deja todo pendiente y sin clasificar, y no copia lo que es comportamiento, duplicado, conflicto o archivado", async () => {
    const store = new MemoryKnowledgeStore(() => 1);
    const plan = planReceptionTransition({ items, settings, existing: [] });
    const r1 = await applyReceptionTransition({ store, plan, items, settings, actor: 1 });
    // import: legacy 1, 5 + ajustes (3); review: legacy 3
    expect(r1.created).toBe(6);
    const all = await store.list();
    expect(all.every((e) => e.status === "pending_review" && e.level == null && e.source === TRANSITION_SOURCE && e.origin === "imported")).toBe(true);
    expect(all.some((e) => /Debes saludar|Hola, soy/.test(`${e.answer} ${e.content}`))).toBe(false);
    const again = await applyReceptionTransition({ store, plan: planReceptionTransition({ items, settings, existing: await store.list() }), items, settings, actor: 1 });
    expect(again.created).toBe(0);
    expect((await store.list()).length).toBe(6);
  });

  it("una pregunta ya existente en el conocimiento nativo se marca como duplicada o en conflicto, no se duplica", async () => {
    const store = new MemoryKnowledgeStore(() => 1);
    await store.create({ ...(await import("../service")).buildInput({ kind: "faq", title: "¿Hay parking?", question: "¿Hay parking?", answer: "No." }), status: "published", level: "public" }, 1);
    const plan = planReceptionTransition({ items: [it_(1, "¿Hay parking?", "Sí, gratuito.")], settings: { ...DEFAULT_SETTINGS }, existing: await store.list() });
    expect(plan.rows[0]).toMatchObject({ action: "conflict", relatedTo: "k:1" });
  });

  it("la reversión archiva solo lo de la transición y no toca el resto", async () => {
    const store = new MemoryKnowledgeStore(() => 1);
    const other = await store.create({ ...(await import("../service")).buildInput({ kind: "info", title: "Otra", answer: "x" }), status: "published", level: "public" }, 1);
    await applyReceptionTransition({ store, plan: planReceptionTransition({ items, settings, existing: [] }), items, settings, actor: 1 });
    const r = await revertReceptionTransition(store, 1);
    expect(r.archived).toBe(6);
    expect((await store.get(other))!.status).toBe("published");
    expect((await store.list()).filter((e) => e.source === TRANSITION_SOURCE).every((e) => e.status === "archived")).toBe(true);
  });
});
