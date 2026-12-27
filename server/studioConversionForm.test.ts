/**
 * Fase B · CAP-07: formularios avanzados (parámetro de precarga estable, resultado con referencia y duplicado, mensajes por tipo de
 * fallo, clave de idempotencia, atribución visible en el CRM). Sin base de datos.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { createBlock, newFormField, type BlockDataMap } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";
import { duplicateParams, fieldKey, fieldParam, formPrefill, prefillExample } from "../shared/studio/formPrefill";
import { formAfterLinks, formErrorKind, formErrorText, newIdempotencyKey, IDEMPOTENCY_KEY_RE } from "../shared/studio/formResult";
import { cleanReferrer, newSubmissionReference, processStudioSubmission, resetIdempotencyForTests, type SubmitDeps } from "./_core/studioFormsSubmit";

const form = (extra: Partial<BlockDataMap["form"]> = {}): BlockDataMap["form"] => ({ ...createBlock("form").data, ...extra });

describe("CAP-07 · parámetro de precarga visible y estable", () => {
  const fields = [
    newFormField("select", "¿Qué experiencia te interesa?", { options: "Viaje del Alma\nRetiro" }),
    newFormField("radio", "Tipo de viaje", { options: "Grupo\nPrivado" }),
  ];
  it("sin clave propia se deriva de la pregunta, como siempre", () => {
    expect(fieldKey(fields[0])).toBe(fieldParam(fields[0].label));
    expect(formPrefill(fields, "experiencia=Retiro")).toEqual({ f0: "Retiro" });
  });
  it("con clave propia, renombrar la pregunta NO rompe el enlace", () => {
    const before = [{ ...fields[0], param: "experiencia" }, fields[1]];
    const renamed = [{ ...fields[0], label: "Elige tu viaje", param: "experiencia" }, fields[1]];
    expect(formPrefill(before, "experiencia=Retiro")).toEqual({ f0: "Retiro" });
    expect(formPrefill(renamed, "experiencia=Retiro")).toEqual({ f0: "Retiro" });
    // sin clave propia, el mismo cambio sí rompería el enlace antiguo
    expect(formPrefill([{ ...fields[0], label: "Elige tu viaje" }, fields[1]], "experiencia=Retiro")).toEqual({});
  });
  it("la clave se normaliza y los campos de texto siguen sin rellenarse desde un enlace", () => {
    expect(fieldKey({ label: "x", param: "  Mi Clave Á " })).toBe("mi-clave-a");
    expect(formPrefill([newFormField("text", "Nombre", { param: "nombre" } as never)], "nombre=Ana")).toEqual({});
  });
  it("avisa de claves repetidas y da un enlace de ejemplo", () => {
    expect(duplicateParams([{ ...fields[0], param: "viaje" }, { ...fields[1], param: "viaje" }])).toEqual(["viaje"]);
    expect(duplicateParams(fields)).toEqual([]);
    expect(prefillExample({ ...fields[0], param: "experiencia" }, "solicitud")).toBe("#solicitud?experiencia=Viaje%20del%20Alma");
  });
  it("el servidor guarda la clave limpia y no añade nada a los campos que no la tienen", () => {
    const out = normalizeBlocks([{ id: "f", type: "form", data: { ...form(), fields: [{ ...fields[0], param: "Mi Clave!" }, fields[1]] } }]) as Array<{ data: BlockDataMap["form"] }>;
    expect(out[0].data.fields[0].param).toBe("mi-clave");
    expect("param" in out[0].data.fields[1]).toBe(false);
  });
  it("los ajustes nuevos del formulario no cambian un formulario existente al guardarlo", () => {
    const out = normalizeBlocks([{ id: "f", type: "form", data: form() }]) as Array<{ data: Record<string, unknown> }>;
    for (const k of ["resultTitle", "showReference", "duplicateMessage", "rateLimitMessage", "unavailableMessage", "afterLinks", "captchaTheme", "captchaErrorMessage", "sourceLabel"]) expect(k in out[0].data).toBe(false);
  });
  it("guarda los ajustes de resultado cuando la empresa los escribe", () => {
    const out = normalizeBlocks([{ id: "f", type: "form", data: form({ resultTitle: "Recibido", showReference: "on", unavailableMessage: "Caído", afterLinks: [{ label: "Ver programas", url: "/programas" }], captchaTheme: "dark", sourceLabel: "Landing otoño" }) }]) as Array<{ data: BlockDataMap["form"] }>;
    expect(out[0].data).toMatchObject({ resultTitle: "Recibido", showReference: "on", unavailableMessage: "Caído", captchaTheme: "dark", sourceLabel: "Landing otoño", afterLinks: [{ label: "Ver programas", url: "/programas" }] });
  });
});

describe("CAP-07 · mensajes por tipo de fallo y enlaces posteriores", () => {
  const d = { general: "G", conflict: "C", rateLimit: "R", unavailable: "U" };
  it("clasifica el fallo por estado HTTP o código", () => {
    expect(formErrorKind({ status: 409 })).toBe("conflict");
    expect(formErrorKind({ code: "TOO_MANY_REQUESTS", status: 429 })).toBe("rate_limit");
    expect(formErrorKind({ status: 503 })).toBe("unavailable");
    expect(formErrorKind({ status: 500 })).toBe("unavailable");
    expect(formErrorKind({})).toBe("unavailable");
    expect(formErrorKind(null)).toBe("unavailable");
    expect(formErrorKind({ status: 400, code: "BAD_REQUEST" })).toBe("general");
  });
  it("cada caso usa su mensaje propio y, sin él, el de serie", () => {
    expect(formErrorText("conflict", { duplicateMessage: " Ya lo tenemos " }, d)).toBe("Ya lo tenemos");
    expect(formErrorText("conflict", {}, d)).toBe("C");
    expect(formErrorText("rate_limit", { rateLimitMessage: "Espera" }, d)).toBe("Espera");
    expect(formErrorText("rate_limit", { errorMessage: "general propio" }, d)).toBe("R");
    expect(formErrorText("unavailable", { unavailableMessage: "Caído", errorMessage: "g" }, d)).toBe("Caído");
    expect(formErrorText("unavailable", { errorMessage: "g" }, d)).toBe("g");
    expect(formErrorText("unavailable", {}, d)).toBe("U");
    expect(formErrorText("general", { errorMessage: "Falló" }, d)).toBe("Falló");
    expect(formErrorText("general", {}, d)).toBe("G");
  });
  it("solo salen los enlaces con texto y destino (máximo tres)", () => {
    expect(formAfterLinks([{ label: "A", url: "/a" }, { label: "", url: "/b" }, { label: "C", url: "" }, { label: "D", url: "/d" }, { label: "E", url: "/e" }, { label: "F", url: "/f" }])).toEqual([{ label: "A", url: "/a" }, { label: "D", url: "/d" }, { label: "E", url: "/e" }]);
    expect(formAfterLinks(undefined)).toEqual([]);
  });
  it("la clave de idempotencia tiene el formato que acepta el servidor y no se repite", () => {
    const a = newIdempotencyKey();
    expect(a).toMatch(IDEMPOTENCY_KEY_RE);
    expect(newIdempotencyKey()).not.toBe(a);
  });
});

function tenant(id: string) {
  const leads: Array<{ id: number; email: string; message: string }> = [];
  const notes: string[] = [];
  const subs: Array<{ email: string; slug: string; blockId: string; at: number; leadId: number }> = [];
  let clock = 1_800_000_000_000;
  const published = form({ sourceLabel: "Landing otoño", showReference: "on" });
  const deps: SubmitDeps = {
    tenantId: id, now: () => clock, allow: () => true,
    getForm: async (slug, blockId) => (slug === "contacto" && blockId === "blk1" ? { slug, data: published } : null),
    captchaConfig: async () => null, verifyCaptcha: async () => true,
    findRecent: async (email, slug, blockId, since) => { const s = [...subs].reverse().find((x) => x.email === email && x.slug === slug && x.blockId === blockId && x.at >= since); return s ? { leadId: s.leadId } : null; },
    createLead: async (l) => { leads.push({ id: leads.length + 1, email: l.email, message: l.message }); return leads.length; },
    addLeadNote: async (_id, text) => void notes.push(text),
    recordSubmission: async (r) => void subs.push({ email: r.email, slug: r.slug, blockId: r.blockId, at: r.at, leadId: r.leadId }),
    notifyOwner: async () => {}, lock: (_k, fn) => fn(), ipSecret: "s",
  };
  return { deps, leads, notes, tick: (ms: number) => (clock += ms) };
}
const input = (extra: Record<string, unknown> = {}) => ({ slug: "contacto", blockId: "blk1", values: { f0: "Ana Pérez", f1: "ana@ejemplo.es" } as Record<string, string>, elapsedMs: 8000, consent: true, ...extra });

describe("CAP-07 · resultado, idempotencia y atribución", () => {
  beforeEach(() => resetIdempotencyForTests());

  it("devuelve una referencia propia (no el número interno) y la anota con la atribución en la oportunidad del CRM", async () => {
    const t = tenant("a");
    const r = await processStudioSubmission(input({ meta: { page: "/programas", referrer: "https://www.google.com/search?q=secreto&x=1", utm: { source: "news" } } }), "203.0.113.9", t.deps);
    expect(r.ok && r.reference).toMatch(/^R-[0-9A-F]{8}$/);
    expect(r.ok && r.duplicate).toBe(false);
    const msg = t.leads[0].message;
    expect(msg).toContain(`Referencia: ${r.ok && r.reference}`);
    expect(msg).toContain("Origen: /programas");
    expect(msg).toContain("Procedencia (web de la que venía): www.google.com");
    expect(msg).not.toContain("secreto");
    expect(msg).toContain("Etiqueta de procedencia: Landing otoño");
    expect(msg).toContain("UTM source: news");
  });

  it("el mismo envío con la misma clave devuelve el mismo resultado marcado como duplicado y no crea otra solicitud", async () => {
    const t = tenant("a");
    const key = newIdempotencyKey();
    const first = await processStudioSubmission(input({ idempotencyKey: key }), "1.1.1.1", t.deps);
    const again = await processStudioSubmission(input({ idempotencyKey: key }), "1.1.1.1", t.deps);
    expect(first.ok && first.duplicate).toBe(false);
    expect(again.ok && again.duplicate).toBe(true);
    expect(again.ok && first.ok && again.reference).toBe(first.reference);
    expect(t.leads).toHaveLength(1);
    expect(t.notes).toHaveLength(0);
  });

  it("dos envíos simultáneos con la misma clave crean una sola solicitud", async () => {
    const t = tenant("a");
    const key = newIdempotencyKey();
    const [a, b] = await Promise.all([processStudioSubmission(input({ idempotencyKey: key }), "1.1.1.1", t.deps), processStudioSubmission(input({ idempotencyKey: key }), "1.1.1.1", t.deps)]);
    expect(t.leads).toHaveLength(1);
    expect([a.ok && a.duplicate, b.ok && b.duplicate].sort()).toEqual([false, true]);
  });

  it("la clave no se comparte entre empresas ni entre formularios, y una clave mal formada se ignora", async () => {
    const a = tenant("a"), b = tenant("b");
    const key = newIdempotencyKey();
    await processStudioSubmission(input({ idempotencyKey: key }), "1.1.1.1", a.deps);
    await processStudioSubmission(input({ idempotencyKey: key }), "1.1.1.1", b.deps);
    expect(a.leads).toHaveLength(1);
    expect(b.leads).toHaveLength(1);
    const c = tenant("c");
    const r1 = await processStudioSubmission(input({ idempotencyKey: "corta" }), "1.1.1.1", c.deps);
    expect(r1.ok && r1.duplicate).toBe(false);
  });

  it("un envío no válido no consume la clave: se puede corregir y reenviar con la misma", async () => {
    const t = tenant("a");
    const key = newIdempotencyKey();
    const bad = await processStudioSubmission(input({ idempotencyKey: key, values: { f0: "Ana Pérez", f1: "no-es-correo" } }), "1.1.1.1", t.deps);
    expect(bad.ok).toBe(false);
    const good = await processStudioSubmission(input({ idempotencyKey: key }), "1.1.1.1", t.deps);
    expect(good.ok && good.duplicate).toBe(false);
    expect(t.leads).toHaveLength(1);
  });

  it("el mismo correo en la ventana corta sigue marcándose como duplicado (nota en la solicitud existente)", async () => {
    const t = tenant("a");
    await processStudioSubmission(input(), "1.1.1.1", t.deps);
    t.tick(1000);
    const r = await processStudioSubmission(input(), "1.1.1.1", t.deps);
    expect(r.ok && r.duplicate).toBe(true);
    expect(t.leads).toHaveLength(1);
    expect(t.notes[0]).toContain("Referencia:");
  });

  it("referencias y dominios de procedencia", () => {
    expect(newSubmissionReference()).not.toBe(newSubmissionReference());
    expect(cleanReferrer("https://Ejemplo.ES/ruta?a=1")).toBe("ejemplo.es");
    expect(cleanReferrer("javascript:alert(1)")).toBe("");
    expect(cleanReferrer("")).toBe("");
  });
});
