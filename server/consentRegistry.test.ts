/**
 * CAP-07 · registro versionado de consentimientos. Todo en memoria: sin BD, sin correo real, sin analítica.
 */
import { describe, it, expect } from "vitest";
import { createBlock, type BlockDataMap } from "../shared/pageBlocks";
import { processStudioSubmission, type ConsentCapture, type SubmitDeps } from "./_core/studioFormsSubmit";
import { CONSENT_PURPOSES, DEFAULT_POLICY, parsePolicy, retainUntil, validatePolicyInput, verifyWithdrawToken, withdrawToken, ConsentInputError } from "./consent/core";
import { ConsentRegistry, type WithdrawMailPort } from "./consent/service";
import { MemoryConsentStore } from "./consent/store";

const SECRET = "s".repeat(40);
let clock = 1_800_000_000_000;
function registry(store = new MemoryConsentStore(), tenantId = "acme", mail?: WithdrawMailPort) {
  return new ConsentRegistry({ store, tenantId, now: () => clock, secrets: () => [SECRET], baseUrl: () => "https://web.ejemplo.test", mail });
}
const form = (extra: Partial<BlockDataMap["form"]> = {}): BlockDataMap["form"] => ({ ...createBlock("form").data, ...extra });
const base = { elapsedMs: 8000, consent: true, values: { f0: "Ana Pérez", f1: "ana@ejemplo.es" } as Record<string, string> };

function sim(published: BlockDataMap["form"], reg: ConsentRegistry, opts: { failRegistry?: boolean } = {}) {
  const captured: ConsentCapture[] = [];
  const deps: SubmitDeps = {
    tenantId: "acme", now: () => clock, allow: () => true,
    getForm: async (slug, id) => (slug === "demo" && id === "b1" ? { slug, data: published } : null),
    captchaConfig: async () => null, verifyCaptcha: async () => true, findRecent: async () => null,
    createLead: async () => 7, addLeadNote: async () => {}, recordSubmission: async () => {}, notifyOwner: async () => {}, lock: (_k, fn) => fn(), ipSecret: "x",
    recordConsents: async (c) => {
      captured.push(c);
      if (opts.failRegistry) throw new Error("BD caída");
      await reg.recordSubmission(c);
    },
  };
  return { deps, captured };
}
const send = (t: ReturnType<typeof sim>, extra: Record<string, unknown> = {}) => processStudioSubmission({ slug: "demo", blockId: "b1", ...base, ...extra } as never, "203.0.113.9", t.deps);

describe("registro por envío", () => {
  it("guarda privacidad dada y comercial NO dada cuando se mostró y no se marcó", async () => {
    const reg = registry();
    const r = await send(sim(form({ marketingConsent: "on" }), reg));
    expect(r.ok).toBe(true);
    const v = await reg.viewForLead(7, "ana@ejemplo.es");
    expect(v.records.map((x) => [x.purpose, x.given]).sort()).toEqual([["marketing_email", false], ["privacy", true]]);
    expect(v.current).toEqual({ privacy: true, marketing_email: false, analytics: false });
  });
  it("una casilla no mostrada no genera registro (comercial apagada)", async () => {
    const reg = registry();
    await send(sim(form({ marketingConsent: "off" }), reg), { marketingConsent: true });
    expect((await reg.viewForLead(7, "ana@ejemplo.es")).records.map((x) => x.purpose)).toEqual(["privacy"]);
  });
  it("nunca nace premarcada ni se fía del navegador: sin marketingConsent=true queda como no dada", async () => {
    const reg = registry();
    await send(sim(form({ marketingConsent: "on" }), reg), { marketingConsent: "yes" });
    const m = (await reg.viewForLead(7, "ana@ejemplo.es")).records.find((x) => x.purpose === "marketing_email")!;
    expect(m.given).toBe(false);
    expect(m.givenAt).toBeNull();
  });
  it("el texto guardado es el del formulario publicado, no el que mande el navegador", async () => {
    const reg = registry();
    const store = (reg as any).d.store as MemoryConsentStore;
    await send(sim(form({ marketingConsent: "on", marketingConsentText: "Texto del servidor" }), reg), { marketingConsent: true, marketingConsentText: "Texto falso del cliente" });
    expect(store.texts.find((t) => t.purpose === "marketing_email")!.text).toBe("Texto del servidor");
  });
  it("un fallo del registro no rompe el envío", async () => {
    const reg = registry();
    const r = await send(sim(form(), reg, { failRegistry: true }));
    expect(r.ok).toBe(true);
  });
  it("sin casillas mostradas (privacidad apagada y comercial apagada) no se registra nada", async () => {
    const reg = registry();
    const t = sim(form({ consent: "off", marketingConsent: "off" }), reg);
    await send(t, { consent: false });
    expect(t.captured).toHaveLength(0);
  });
  it("registra la página de origen y el idioma por la ruta", async () => {
    const reg = registry();
    const t = sim(form(), reg);
    await send(t, { meta: { page: "/de/kontakt" } });
    expect(t.captured[0]).toMatchObject({ locale: "de", source: "form:demo:b1" });
  });
});

describe("versionado de textos", () => {
  it("un texto nuevo crea otra versión; las anteriores se conservan intactas y los registros apuntan a la suya", async () => {
    const store = new MemoryConsentStore();
    const reg = registry(store);
    const box = (text: string) => ({ email: "a@b.es", leadId: 1, locale: "es", source: "form:x:y", ipHash: null, boxes: [{ purpose: "marketing_email" as const, text, given: true }] });
    await reg.recordSubmission(box("Versión uno"));
    await reg.recordSubmission(box("Versión dos"));
    await reg.recordSubmission(box("Versión uno"));
    expect(store.texts.map((t) => [t.version, t.text])).toEqual([[1, "Versión uno"], [2, "Versión dos"]]);
    expect(store.records.map((r) => r.textVersion)).toEqual([1, 2, 1]);
  });
  it("el mismo texto en otro idioma o finalidad lleva su propia numeración", async () => {
    const store = new MemoryConsentStore();
    const reg = registry(store);
    await reg.recordSubmission({ email: "a@b.es", leadId: 1, locale: "es", source: "s", ipHash: null, boxes: [{ purpose: "privacy", text: "Acepto", given: true }] });
    await reg.recordSubmission({ email: "a@b.es", leadId: 1, locale: "de", source: "s", ipHash: null, boxes: [{ purpose: "privacy", text: "Acepto", given: true }] });
    expect(store.texts.map((t) => t.version)).toEqual([1, 1]);
  });
});

describe("retirada", () => {
  const given = async (reg: ConsentRegistry) => reg.recordSubmission({ email: "ana@ejemplo.es", leadId: 7, locale: "es", source: "form:demo:b1", ipHash: null, boxes: [{ purpose: "marketing_email", text: "Novedades", given: true }] });
  it("por el enlace del correo: retira, deja canal y fecha, es idempotente y avisa por correo en memoria", async () => {
    const sent: unknown[] = [];
    const store = new MemoryConsentStore();
    const reg = registry(store, "acme", { send: async (m) => void sent.push(m) });
    const [rec] = await given(reg);
    const token = reg.withdrawUrl(rec.id).split("/").pop()!;
    clock += 1000;
    expect(await reg.withdrawByToken(token)).toEqual({ ok: true, changed: 1 });
    expect(await reg.withdrawByToken(token)).toEqual({ ok: true, changed: 0 });
    const r = (await reg.viewForLead(7, null)).records[0];
    expect(r).toMatchObject({ withdrawnChannel: "email_link", withdrawnAt: clock });
    expect(r.given).toBe(true); // la prueba de que se dio sigue ahí
    expect(sent).toHaveLength(1);
    expect(store.evs.map((e) => e.action)).toEqual(["given", "withdrawn"]);
  });
  it("desde la ficha: queda quién la hizo", async () => {
    const reg = registry();
    await given(reg);
    expect(await reg.withdrawFromFicha(7, "marketing_email", "Marta")).toEqual({ changed: 1, explicitRefusal: false });
    expect((await reg.viewForLead(7, null)).records[0]).toMatchObject({ withdrawnChannel: "ficha", withdrawnBy: "equipo:Marta" });
  });
  it("un «no» posterior no revoca un sí anterior; solo la retirada lo hace", async () => {
    const reg = registry();
    await given(reg);
    await reg.recordSubmission({ email: "ana@ejemplo.es", leadId: 8, locale: "es", source: "s", ipHash: null, boxes: [{ purpose: "marketing_email", text: "Novedades", given: false }] });
    expect((await reg.viewForLead(8, "ana@ejemplo.es")).current.marketing_email).toBe(true);
    await reg.withdrawFromFicha(7, "marketing_email", "Marta");
    expect((await reg.viewForLead(8, "ana@ejemplo.es")).current.marketing_email).toBe(false);
  });
  it("tras retirar, un nuevo sí vuelve a valer (nuevo registro)", async () => {
    const reg = registry();
    await given(reg);
    await reg.withdrawFromFicha(7, "marketing_email", "Marta");
    await given(reg);
    expect((await reg.viewForLead(7, "ana@ejemplo.es")).current.marketing_email).toBe(true);
  });
});

describe("ausencia de aceptación ≠ oposición expresa", () => {
  const unticked = (reg: ConsentRegistry, leadId = 7) => reg.recordSubmission({ email: "ana@ejemplo.es", leadId, locale: "es", source: "form:demo:b1", ipHash: null, boxes: [{ purpose: "marketing_email", text: "Novedades", given: false }] });
  it("casilla sin marcar en una solicitud nueva: estado «no marcada», sin retirada ni oposición", async () => {
    const reg = registry();
    await unticked(reg);
    const v = await reg.viewForLead(7, "ana@ejemplo.es");
    expect(v.status.marketing_email).toBe("not_ticked");
    expect(v.records[0]).toMatchObject({ given: false, withdrawnAt: null, withdrawnChannel: null });
    expect(v.events.map((e) => e.action)).toEqual(["not_given"]);
  });
  it("la persona indica que no desea comunicaciones: queda oposición EXPRESA, visible y distinta de no haber marcado", async () => {
    const reg = registry();
    await unticked(reg);
    clock += 10;
    expect(await reg.withdrawFromFicha(7, "marketing_email", "Marta", "ana@ejemplo.es")).toEqual({ changed: 1, explicitRefusal: true });
    const v = await reg.viewForLead(7, "ana@ejemplo.es");
    expect(v.status.marketing_email).toBe("refused");
    expect(v.records[0]).toMatchObject({ given: false, withdrawnAt: clock, withdrawnChannel: "ficha", withdrawnBy: "equipo:Marta", source: "oposicion:ficha" });
    expect(v.events.map((e) => e.action)).toEqual(["not_given", "withdrawn"]);
    expect(v.current.marketing_email).toBe(false);
  });
  it("sin ningún registro previo (ni casilla) también se puede registrar la oposición, y repetirla no duplica", async () => {
    const reg = registry();
    expect(await reg.withdrawFromFicha(9, "marketing_email", "Marta", "luis@ejemplo.es")).toMatchObject({ explicitRefusal: true });
    expect(await reg.withdrawFromFicha(9, "marketing_email", "Marta", "luis@ejemplo.es")).toEqual({ changed: 0, explicitRefusal: false });
    expect((await reg.viewForLead(9, "luis@ejemplo.es")).records).toHaveLength(1);
    await expect(reg.withdrawFromFicha(10, "marketing_email", "Marta", "no-es-correo")).rejects.toBeInstanceOf(ConsentInputError);
  });
  it("la oposición expresa no abre ningún destino y un sí posterior en un formulario vuelve a valer", async () => {
    const reg = registry();
    await reg.setPolicy({ retentionMonths: null, destinations: { newsletter: true, analytics: false } });
    await reg.withdrawFromFicha(9, "marketing_email", "Marta", "ana@ejemplo.es");
    expect(await reg.allows("ana@ejemplo.es", "newsletter")).toBe(false);
    await reg.recordSubmission({ email: "ana@ejemplo.es", leadId: 11, locale: "es", source: "form:demo:b1", ipHash: null, boxes: [{ purpose: "marketing_email", text: "Novedades", given: true }] });
    expect(await reg.allows("ana@ejemplo.es", "newsletter")).toBe(true);
  });
  it("tras retirar un sí, el estado es «retirada»; el enlace público sobre una casilla sin marcar registra oposición expresa", async () => {
    const reg = registry();
    const [no] = await unticked(reg);
    const token = reg.withdrawUrl(no.id).split("/").pop()!;
    expect(await reg.withdrawByToken(token)).toEqual({ ok: true, changed: 1 });
    expect((await reg.viewForLead(7, null)).status.marketing_email).toBe("refused");
    expect(await reg.withdrawByToken(token)).toEqual({ ok: true, changed: 0 });
  });
});

describe("enlaces de baja", () => {
  it("firmados por empresa: manipulado, de otra empresa o con otro secreto no valen", async () => {
    const t = withdrawToken(5, "acme", SECRET);
    expect(verifyWithdrawToken(t, "acme", [SECRET])).toBe(5);
    expect(verifyWithdrawToken(t, "otra", [SECRET])).toBeNull();
    expect(verifyWithdrawToken(t, "acme", ["z".repeat(40)])).toBeNull();
    expect(verifyWithdrawToken(t.replace(/^5/, "6"), "acme", [SECRET])).toBeNull();
    expect(verifyWithdrawToken("basura", "acme", [SECRET])).toBeNull();
    expect(verifyWithdrawToken(undefined, "acme", [SECRET])).toBeNull();
  });
  it("el enlace de una empresa no retira nada en otra aunque comparta almacén", async () => {
    const store = new MemoryConsentStore();
    const a = registry(store, "acme");
    const b = registry(store, "beta");
    const [rec] = await a.recordSubmission({ email: "ana@ejemplo.es", leadId: 1, locale: "es", source: "s", ipHash: null, boxes: [{ purpose: "marketing_email", text: "N", given: true }] });
    const token = a.withdrawUrl(rec.id).split("/").pop()!;
    expect(await b.withdrawByToken(token)).toEqual({ ok: false, changed: 0 });
    expect((await a.viewForLead(1, null)).current.marketing_email).toBe(true);
  });
});

describe("aislamiento multiempresa", () => {
  it("la ficha, el correo y las políticas de una empresa no se ven desde otra", async () => {
    const store = new MemoryConsentStore();
    const a = registry(store, "acme");
    const b = registry(store, "beta");
    await a.recordSubmission({ email: "ana@ejemplo.es", leadId: 1, locale: "es", source: "s", ipHash: null, boxes: [{ purpose: "marketing_email", text: "N", given: true }] });
    expect((await b.viewForLead(1, "ana@ejemplo.es")).records).toHaveLength(0);
    await a.setPolicy({ retentionMonths: 12, destinations: { newsletter: true, analytics: false } });
    expect(await a.allows("ana@ejemplo.es", "newsletter")).toBe(true);
    expect(await b.allows("ana@ejemplo.es", "newsletter")).toBe(false);
    expect((await b.getPolicy())).toEqual(DEFAULT_POLICY);
    await expect(b.withdrawFromFicha(1, "marketing_email", "x")).rejects.toBeInstanceOf(ConsentInputError);
  });
});

describe("política y destinos cerrados por defecto", () => {
  it("de serie ningún destino lee consentimientos, aunque exista un sí vigente", async () => {
    const reg = registry();
    await reg.recordSubmission({ email: "ana@ejemplo.es", leadId: 1, locale: "es", source: "s", ipHash: null, boxes: [{ purpose: "marketing_email", text: "N", given: true }, { purpose: "analytics", text: "A", given: true }] });
    expect(await reg.allows("ana@ejemplo.es", "newsletter")).toBe(false);
    expect(await reg.allows("ana@ejemplo.es", "analytics")).toBe(false);
  });
  it("abierto el destino, solo lee dado y no retirado; correo inválido nunca", async () => {
    const reg = registry();
    await reg.setPolicy({ retentionMonths: null, destinations: { newsletter: true, analytics: false } });
    await reg.recordSubmission({ email: "ana@ejemplo.es", leadId: 1, locale: "es", source: "s", ipHash: null, boxes: [{ purpose: "marketing_email", text: "N", given: true }] });
    expect(await reg.allows("ana@ejemplo.es", "newsletter")).toBe(true);
    expect(await reg.allows("ANA@ejemplo.es ", "newsletter")).toBe(true);
    expect(await reg.allows("no-es-correo", "newsletter")).toBe(false);
    await reg.withdrawFromFicha(1, "marketing_email", "M");
    expect(await reg.allows("ana@ejemplo.es", "newsletter")).toBe(false);
  });
  it("abrir un destino con otra finalidad no basta: la analítica exige su propia casilla dada", async () => {
    const reg = registry();
    await reg.setPolicy({ retentionMonths: null, destinations: { newsletter: false, analytics: true } });
    await reg.recordSubmission({ email: "ana@ejemplo.es", leadId: 1, locale: "es", source: "s", ipHash: null, boxes: [{ purpose: "marketing_email", text: "N", given: true }] });
    expect(await reg.allows("ana@ejemplo.es", "analytics")).toBe(false);
  });
  it("política leída con basura vuelve a cerrado; la validación estricta rechaza lo desconocido y plazos absurdos", () => {
    expect(parsePolicy("{no json")).toEqual(DEFAULT_POLICY);
    expect(parsePolicy({ retentionMonths: 0, destinations: { newsletter: "true" } })).toEqual(DEFAULT_POLICY);
    expect(() => validatePolicyInput({ retentionMonths: 0, destinations: {} })).toThrow(ConsentInputError);
    expect(() => validatePolicyInput({ retentionMonths: 999, destinations: {} })).toThrow(ConsentInputError);
    expect(() => validatePolicyInput({ retentionMonths: null, destinations: { otro: true } })).toThrow(ConsentInputError);
    expect(() => validatePolicyInput({ retentionMonths: null, destinations: { newsletter: "sí" } })).toThrow(ConsentInputError);
    expect(validatePolicyInput({ retentionMonths: null, destinations: {} })).toEqual(DEFAULT_POLICY);
  });
  it("conservación sin duración validada: sin fecha límite, y nada se purga; con duración configurada se calcula", async () => {
    expect(retainUntil(DEFAULT_POLICY, clock)).toBeNull();
    const store = new MemoryConsentStore();
    const reg = registry(store);
    await reg.recordSubmission({ email: "ana@ejemplo.es", leadId: 1, locale: "es", source: "s", ipHash: null, boxes: [{ purpose: "privacy", text: "P", given: true }] });
    expect(store.records[0].retainUntil).toBeNull();
    await reg.setPolicy({ retentionMonths: 24, destinations: { newsletter: false, analytics: false } });
    await reg.recordSubmission({ email: "ana@ejemplo.es", leadId: 1, locale: "es", source: "s", ipHash: null, boxes: [{ purpose: "privacy", text: "P", given: true }] });
    expect(store.records[1].retainUntil).toBe(new Date(clock).setUTCMonth(new Date(clock).getUTCMonth() + 24));
    expect(store.records).toHaveLength(2); // el servicio no expone ninguna purga
    expect(Object.getOwnPropertyNames(ConsentRegistry.prototype).some((n) => /purg|delete|remove/i.test(n))).toBe(false);
  });
  it("finalidades: lista cerrada", () => {
    expect([...CONSENT_PURPOSES]).toEqual(["privacy", "marketing_email", "analytics"]);
  });
});
