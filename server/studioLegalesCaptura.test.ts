/**
 * Elephant Studio, fase D: «Documento legal» (CAP-17), marco de captura (CAP-12) y vínculo formulario ↔ versión del documento.
 * Sin base de datos ni red. Los textos son marcadores de ejemplo: aquí no hay ningún texto legal.
 */
import { describe, it, expect } from "vitest";
import { BLOCK_TYPES, createBlock, defaultBlockData, type BlockDataMap, type PageBlock } from "../shared/pageBlocks";
import { moduleDef, LIBRARY_ELEMENTS } from "../shared/studio/modules";
import { normalizeBlocks, blocksToHtml } from "./_core/pageBlocks";
import { prePublishIssues } from "../shared/studio/prePublish";
import { buildLegalToc, cleanUpdatedAt, cleanVersionCode, describeLegalDocRef, formatUpdatedAt, hasExampleText, headingSlug, legalDocSlugFromUrl, relatedDocs } from "../shared/studio/legalDoc";
import { processStudioSubmission, type ConsentCapture, type SubmitDeps, type SubmissionRecord } from "./_core/studioFormsSubmit";

describe("CAP-17 · índice y anclas estables", () => {
  it("genera ids de H2/H3 sin acentos, sin repetir y con el mismo resultado cada vez", () => {
    const html = "<h2>Qué datos tratamos</h2><p>x</p><h2>Qué datos tratamos</h2><h3>Plazo de conservación</h3><h2>Más información &amp; contacto</h2>";
    const a = buildLegalToc(html, "h3");
    expect(a.toc.map((t) => t.id)).toEqual(["que-datos-tratamos", "que-datos-tratamos-2", "plazo-de-conservacion", "mas-informacion-y-contacto"]);
    expect(a.toc.map((t) => t.level)).toEqual([2, 2, 3, 2]);
    expect(buildLegalToc(html, "h3")).toEqual(a);
    expect(a.html).toContain('<h2 id="que-datos-tratamos">');
    expect(a.html).toContain('<h3 id="plazo-de-conservacion">');
  });

  it("con «solo apartados» el H3 lleva ancla pero no entra en el índice", () => {
    const r = buildLegalToc("<h2>Uno</h2><h3>Sub</h3><h2>Dos</h2>", "h2");
    expect(r.toc.map((t) => t.id)).toEqual(["uno", "dos"]);
    expect(r.html).toContain('<h3 id="sub">');
  });

  it("el ancla explícita {#…} se mantiene aunque cambie el título, y se quita del texto", () => {
    const r = buildLegalToc("<h2>Cookies que usamos {#cookies}</h2><h2>Cookies</h2>", "h2");
    expect(r.toc[0]).toMatchObject({ id: "cookies", text: "Cookies que usamos" });
    expect(r.toc[1].id).not.toBe("cookies"); // el automático nunca pisa uno explícito
    expect(r.html).not.toContain("{#");
    const renamed = buildLegalToc("<h2>Política de cookies, versión nueva {#cookies}</h2>", "h2");
    expect(renamed.toc[0].id).toBe("cookies");
  });

  it("no se fía de ids ya presentes en el HTML y repite un ancla explícita duplicada con sufijo", () => {
    const r = buildLegalToc('<h2 id="evil" onclick="x">A {#a}</h2><h2>B {#a}</h2>', "h2");
    expect(r.html).not.toContain("evil");
    expect(r.toc.map((t) => t.id)).toEqual(["a", "b"]);
  });

  it("headingSlug cubre vacíos y símbolos", () => {
    expect(headingSlug("¿Qué es esto?")).toBe("que-es-esto");
    expect(headingSlug("   ")).toBe("apartado");
    expect(headingSlug("A".repeat(200)).length).toBeLessThanOrEqual(60);
  });
});

describe("CAP-17 · versión, fecha y referencias", () => {
  it("fecha real AAAA-MM-DD y formato por idioma", () => {
    expect(cleanUpdatedAt("2026-12-01")).toBe("2026-12-01");
    expect(cleanUpdatedAt("2026-02-30")).toBe("");
    expect(cleanUpdatedAt("01/12/2026")).toBe("");
    expect(formatUpdatedAt("2026-12-01", "es")).toMatch(/1 de diciembre de 2026/);
    expect(formatUpdatedAt("2026-12-01", "de")).toMatch(/1\. Dezember 2026/);
    expect(formatUpdatedAt("nada", "es")).toBe("");
  });

  it("código de versión corto y seguro", () => {
    expect(cleanVersionCode(" v2 2026/12 <b> ")).toBe("v2-202612-b");
    expect(cleanVersionCode(7)).toBe("");
  });

  it("dirección de un documento del propio sitio → slug (con o sin idioma, ancla o dominio); lo externo, null", () => {
    expect(legalDocSlugFromUrl("/privacidad")).toBe("privacidad");
    expect(legalDocSlugFromUrl("/es/privacidad#cookies")).toBe("privacidad");
    expect(legalDocSlugFromUrl("https://web.example/de/datenschutz/?x=1")).toBe("datenschutz");
    expect(legalDocSlugFromUrl("//otro.example/x")).toBeNull();
    expect(legalDocSlugFromUrl("javascript:alert(1)")).toBeNull();
    expect(legalDocSlugFromUrl("")).toBeNull();
    expect(describeLegalDocRef({ slug: "privacidad", version: "2026-12", updatedAt: "2026-12-01" })).toBe("privacidad · v2026-12 · actualizado 2026-12-01");
  });

  it("enlaces entre documentos: solo con texto y destino", () => {
    expect(relatedDocs([{ label: "Cookies", url: "/cookies" }, { label: "", url: "/x" }, { label: "Sin destino", url: "" }])).toEqual([{ label: "Cookies", url: "/cookies" }]);
  });
});

describe("CAP-17 · el bloque en el constructor", () => {
  it("está registrado, en la biblioteca y nace con marcadores de ejemplo (sin texto legal)", () => {
    expect(BLOCK_TYPES).toContain("legal_doc");
    const def = moduleDef("legal_doc")!;
    expect(def.family).toBe("contenido");
    for (const k of ["title", "versionCode", "updatedAt", "html", "tocLevels", "related"]) expect(def.fields.some((f) => f.key === k)).toBe(true);
    expect(LIBRARY_ELEMENTS.some((c) => c.types.includes("legal_doc"))).toBe(true);
    const d = defaultBlockData("legal_doc");
    expect(hasExampleText(d)).toBe(true);
    expect(d.html).not.toMatch(/responsable del tratamiento|RGPD|LSSI/i);
  });

  it("saneado: HTML con lista blanca, fecha inválida vacía, versión limpia y filas incompletas descartadas", () => {
    const [b] = normalizeBlocks([{ id: "l1", type: "legal_doc", data: { title: "Privacidad", versionCode: "2026 12!", updatedAt: "mañana", html: '<h2 id="x" onclick="y">Uno</h2><script>alert(1)</script><p>ok</p>', related: [{ label: "Cookies", url: "/cookies" }, { label: "", url: "/x" }, { label: "Mal", url: "javascript:alert(1)" }] } }]) as PageBlock[];
    const d = b.data as BlockDataMap["legal_doc"];
    expect(d.versionCode).toBe("2026-12");
    expect(d.updatedAt).toBe("");
    expect(d.html).not.toMatch(/script|onclick|id=/);
    expect(d.related.map((r) => r.label)).toEqual(["Cookies"]);
    expect(d.tocLevels).toBe("h2");
  });

  it("la versión HTML de la página (buscadores) incluye el título y los apartados", () => {
    const blocks = normalizeBlocks([{ id: "l1", type: "legal_doc", data: { title: "Privacidad", html: "<h2>Uno</h2><p>Texto</p>" } }]) as PageBlock[];
    expect(blocksToHtml(blocks)).toContain("<h2>Uno</h2>");
  });

  it("revisión previa: el texto de ejemplo BLOQUEA; sin versión o fecha, avisa", () => {
    const ejemplo = [createBlock("legal_doc")];
    const issues = prePublishIssues(ejemplo);
    expect(issues.some((i) => i.blocking && /ejemplo/i.test(i.message))).toBe(true);
    const real = [createBlock("legal_doc", { title: "Privacidad", html: "<h2>A</h2><p>t</p>", versionCode: "", updatedAt: "" })];
    const j = prePublishIssues(real);
    expect(j.some((i) => i.blocking)).toBe(false);
    expect(j.filter((i) => /versión|fecha/.test(i.message))).toHaveLength(2);
    const ok = [createBlock("legal_doc", { title: "Privacidad", html: "<h2>A</h2><p>t</p>", versionCode: "2026-12", updatedAt: "2026-12-01" })];
    expect(prePublishIssues(ok)).toEqual([]);
  });
});

describe("CAP-12 · marco de captura", () => {
  it("el bloque imagen admite marco, dirección ficticia, sombra e inclinación; sin ellos queda como antes", () => {
    const def = moduleDef("image")!;
    for (const k of ["frame", "frameUrl", "frameShadow", "frameTilt"]) expect(def.fields.some((f) => f.key === k)).toBe(true);
    const [plain] = normalizeBlocks([{ id: "i1", type: "image", data: { url: "/uploads/a.png", alt: "Panel" } }]) as PageBlock[];
    expect(plain.data).not.toHaveProperty("frame");
    const [framed] = normalizeBlocks([{ id: "i2", type: "image", data: { url: "/uploads/a.png", alt: "Panel", frame: "browser", frameUrl: "tu-empresa.example/panel", frameShadow: "l", frameTilt: "left" } }]) as PageBlock[];
    expect(framed.data).toMatchObject({ frame: "browser", frameUrl: "tu-empresa.example/panel", frameShadow: "l", frameTilt: "left" });
  });

  it("valores desconocidos se descartan; la sombra media y «sin marco» son lo de serie", () => {
    const [b] = normalizeBlocks([{ id: "i3", type: "image", data: { url: "/uploads/a.png", alt: "x", frame: "tv", frameShadow: "m", frameTilt: "diagonal" } }]) as PageBlock[];
    expect(b.data).not.toHaveProperty("frame");
    expect(b.data).not.toHaveProperty("frameTilt");
    expect(b.data).not.toHaveProperty("frameShadow");
  });

  it("una captura enmarcada sin descripción avisa antes de publicar; sin marco no cambia nada", () => {
    const sinAlt = createBlock("image", { url: "/uploads/a.png", alt: "", frame: "phone" } as never);
    expect(prePublishIssues([sinAlt]).some((i) => /descripción/.test(i.message))).toBe(true);
    expect(prePublishIssues([createBlock("image", { url: "/uploads/a.png", alt: "" })]).some((i) => /captura enmarcada/.test(i.message))).toBe(false);
  });
});

describe("CAP-17 · el formulario guarda la versión aceptada del documento", () => {
  const baseForm = (extra: Partial<BlockDataMap["form"]> = {}): BlockDataMap["form"] => ({ ...createBlock("form").data, ...extra });
  function harness(form: BlockDataMap["form"], doc: { slug: string; version: string; updatedAt: string } | null | "boom") {
    const leads: string[] = [];
    const subs: SubmissionRecord[] = [];
    const consents: ConsentCapture[] = [];
    const deps: SubmitDeps = {
      tenantId: "a", now: () => 1_800_000_000_000, allow: () => true,
      getForm: async (slug, blockId) => (slug === "contacto" && blockId === "b1" ? { slug, data: form } : null),
      captchaConfig: async () => null, verifyCaptcha: async () => true, findRecent: async () => null,
      createLead: async (l) => { leads.push(l.message); return leads.length; },
      addLeadNote: async () => {}, recordSubmission: async (r) => void subs.push(r), recordConsents: async (c) => void consents.push(c),
      notifyOwner: async () => {}, lock: (_k, fn) => fn(), ipSecret: "s",
      resolveLegalDoc: async (url) => { if (doc === "boom") throw new Error("db"); return doc && url === "/privacidad" ? doc : null; },
    };
    return { deps, leads, subs, consents };
  }
  const send = (deps: SubmitDeps) => processStudioSubmission({ slug: "contacto", blockId: "b1", values: { f0: "Ana Pérez", f1: "ana@ejemplo.es" }, elapsedMs: 9000, consent: true }, "203.0.113.5", deps);

  it("con documento enlazado: la nota del CRM y el registro de consentimiento llevan versión y fecha", async () => {
    const h = harness(baseForm({ consentDocUrl: "/privacidad" }), { slug: "privacidad", version: "2026-12", updatedAt: "2026-12-01" });
    expect(await send(h.deps)).toMatchObject({ ok: true });
    expect(h.leads[0]).toContain("documento aceptado: privacidad · v2026-12 · actualizado 2026-12-01");
    const box = h.consents[0].boxes[0];
    expect(box.text).toContain("[Documento: privacidad · v2026-12");
    expect(box.docRef).toEqual({ slug: "privacidad", version: "2026-12", updatedAt: "2026-12-01" });
  });

  it("sin documento enlazado, o si el documento no existe o falla la lectura: el envío funciona igual y no se inventa nada", async () => {
    for (const [form, doc] of [[baseForm(), { slug: "privacidad", version: "1", updatedAt: "" }], [baseForm({ consentDocUrl: "/privacidad" }), null], [baseForm({ consentDocUrl: "/privacidad" }), "boom"]] as const) {
      const h = harness(form, doc);
      expect(await send(h.deps)).toMatchObject({ ok: true });
      expect(h.leads[0]).not.toContain("documento aceptado");
      expect(h.consents[0].boxes[0].docRef).toBeUndefined();
    }
  });
});
