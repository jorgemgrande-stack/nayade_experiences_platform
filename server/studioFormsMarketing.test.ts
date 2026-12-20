/**
 * CAP-07 · consentimiento comercial opcional, separado y trazable en el formulario a medida. Sin base de datos y con destino
 * SIMULADO (CRM, notas y constancias en memoria): no se envía nada real.
 */
import { describe, it, expect } from "vitest";
import { createBlock, DEFAULT_FORM_MARKETING_TEXT, type BlockDataMap } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";
import { evaluateFormSubmission, formMarketingText } from "./_core/studioForms";
import { processStudioSubmission, type SubmissionRecord, type SubmitDeps } from "./_core/studioFormsSubmit";

const form = (extra: Partial<BlockDataMap["form"]> = {}): BlockDataMap["form"] => ({ ...createBlock("form").data, ...extra });
const base = { elapsedMs: 8000, consent: true, values: { f0: "Ana Pérez", f1: "ana@ejemplo.es" } as Record<string, string> };

function simulated(published: BlockDataMap["form"]) {
  const leads: Array<{ email: string; message: string }> = [];
  const subs: SubmissionRecord[] = [];
  const deps: SubmitDeps = {
    tenantId: "sim",
    now: () => 1_800_000_000_000,
    allow: () => true,
    getForm: async (slug, blockId) => (slug === "demo" && blockId === "b1" ? { slug, data: published } : null),
    captchaConfig: async () => null,
    verifyCaptcha: async () => true,
    findRecent: async () => null,
    createLead: async (l) => (leads.push(l), leads.length),
    addLeadNote: async () => {},
    recordSubmission: async (r) => void subs.push(r),
    notifyOwner: async () => {},
    lock: (_k, fn) => fn(),
    ipSecret: "x",
  };
  return { deps, leads, subs };
}
const send = (t: ReturnType<typeof simulated>, extra: Record<string, unknown> = {}) => processStudioSubmission({ slug: "demo", blockId: "b1", ...base, ...extra } as never, "203.0.113.9", t.deps);

describe("CAP-07 · compatibilidad con formularios actuales", () => {
  it("un formulario existente sin las opciones nuevas queda con la casilla apagada y se comporta igual", () => {
    const legacy = normalizeBlocks([{ id: "f", type: "form", data: { title: "Hola", fields: [{ kind: "email", label: "Correo", role: "email", required: "on" }] } }]) as any;
    expect(legacy[0].data.marketingConsent ?? "off").toBe("off");
    const r = evaluateFormSubmission(form(), { ...base, marketingConsent: true }, { slug: "demo" });
    expect(r.kind === "ok" && r.marketing).toBeNull();
  });
  it("el nuevo bloque nace con la casilla apagada y sin texto propio", () => {
    expect(createBlock("form").data).toMatchObject({ marketingConsent: "off", marketingConsentText: "" });
  });
  it("la normalización conserva el interruptor y el texto, y sanea valores raros", () => {
    const n = normalizeBlocks([{ id: "f", type: "form", data: { fields: [], marketingConsent: "on", marketingConsentText: "Novedades" } }]) as any;
    expect(n[0].data).toMatchObject({ marketingConsent: "on", marketingConsentText: "Novedades" });
    const bad = normalizeBlocks([{ id: "f", type: "form", data: { fields: [], marketingConsent: "sí" } }]) as any;
    expect(bad[0].data.marketingConsent).toBe("off");
  });
});

describe("CAP-07 · validación en servidor", () => {
  it("es opcional: sin marcarla el envío es válido y queda anotado que NO la aceptó", () => {
    const r = evaluateFormSubmission(form({ marketingConsent: "on" }), { ...base }, { slug: "demo" });
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.marketing).toMatchObject({ given: false });
  });
  it("marcada, queda aceptada con el texto de la empresa y su versión; cambia el texto, cambia la versión", () => {
    const a = evaluateFormSubmission(form({ marketingConsent: "on", marketingConsentText: "Quiero novedades A" }), { ...base, marketingConsent: true }, { slug: "demo" });
    const b = evaluateFormSubmission(form({ marketingConsent: "on", marketingConsentText: "Quiero novedades B" }), { ...base, marketingConsent: true }, { slug: "demo" });
    expect(a.kind === "ok" && a.marketing).toMatchObject({ given: true, text: "Quiero novedades A" });
    expect(a.kind === "ok" && b.kind === "ok" && a.marketing!.version !== b.marketing!.version).toBe(true);
  });
  it("sin texto propio usa el de serie", () => {
    expect(formMarketingText({ marketingConsentText: "  " }).text).toBe(DEFAULT_FORM_MARKETING_TEXT);
  });
  it("un navegador no puede forzar la casilla si el formulario publicado no la ofrece", () => {
    const r = evaluateFormSubmission(form({ marketingConsent: "off" }), { ...base, marketingConsent: true }, { slug: "demo" });
    expect(r.kind === "ok" && r.marketing).toBeNull();
  });
  it("es independiente de la privacidad: marcar la comercial no sustituye a la privacidad", () => {
    const r = evaluateFormSubmission(form({ marketingConsent: "on" }), { ...base, consent: false, marketingConsent: true }, { slug: "demo" });
    expect(r.kind).toBe("invalid");
    expect(r.kind === "invalid" && r.errors.consent).toMatch(/privacidad/);
  });
  it("usa el texto traducido que la persona vio", () => {
    const r = evaluateFormSubmission(form({ marketingConsent: "on", marketingConsentText: "Novedades" }), { ...base, marketingConsent: true }, { slug: "demo", localized: form({ marketingConsent: "on", marketingConsentText: "Neuigkeiten" }) });
    expect(r.kind === "ok" && r.marketing?.text).toBe("Neuigkeiten");
  });
});

describe("CAP-07 · trazabilidad con destino simulado", () => {
  it("aceptada: el CRM simulado recibe fecha, texto y versión, y la constancia la marca como dada", async () => {
    const t = simulated(form({ marketingConsent: "on", marketingConsentText: "Quiero novedades" }));
    expect(await send(t, { marketingConsent: true })).toMatchObject({ ok: true });
    expect(t.leads[0].message).toContain("Novedades comerciales (consentimiento separado): ACEPTADAS el 2027-01-15T08:00:00.000Z");
    expect(t.leads[0].message).toContain("«Quiero novedades»");
    expect(t.leads[0].message).toContain("Consentimiento RGPD: aceptado el");
    expect(t.subs[0].marketing).toMatchObject({ given: true, text: "Quiero novedades", at: 1_800_000_000_000 });
    expect(t.subs[0].consent).toMatchObject({ given: true });
  });
  it("no aceptada: también queda constancia de que no", async () => {
    const t = simulated(form({ marketingConsent: "on" }));
    await send(t);
    expect(t.leads[0].message).toContain("NO aceptadas");
    expect(t.subs[0].marketing).toMatchObject({ given: false });
  });
  it("formulario sin la casilla: no se anota nada comercial", async () => {
    const t = simulated(form());
    await send(t, { marketingConsent: true });
    expect(t.leads[0].message).not.toContain("Novedades comerciales");
    expect(t.subs[0].marketing).toBeNull();
  });
});
