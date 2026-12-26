import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { KnowledgeEntry } from "../../../shared/knowledge";
import { createDynamicLookups, describeDynamic, productRef, type DynamicDeps } from "../dynamic";
import type { EntryInput, KnowledgeStore, SchemaStatus } from "../store";
import { MemoryCatalogReader, recordToDoc, syncCatalog, type CatalogRecord } from "./catalog";
import { MemoryCompanyReader, docsFromProfile, syncCompany, type CompanyProfile } from "./company";

const NOW = Date.UTC(2026, 11, 26, 8, 0, 0);
const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");

/** Almacén en memoria: una instancia = una empresa (en producción, una BD por empresa). */
class MemStore implements KnowledgeStore {
  rows = new Map<number, EntryInput & { version: number; updatedAt: number }>();
  enabled = new Set<string>();
  private seq = 0;
  async schema(): Promise<SchemaStatus> { return { ready: true, missing: [], legacyReady: true }; }
  private toEntry(id: number): KnowledgeEntry { const r = this.rows.get(id)!; return { id: `k:${id}`, ...r } as KnowledgeEntry; }
  async list() { return Array.from(this.rows.keys()).map((i) => this.toEntry(i)); }
  async legacy() { return []; }
  async get(id: number) { return this.rows.has(id) ? this.toEntry(id) : null; }
  async create(i: EntryInput) { const id = ++this.seq; this.rows.set(id, { ...i, version: 1, updatedAt: NOW }); return id; }
  async update(id: number, i: EntryInput) { const r = this.rows.get(id); if (!r) return false; this.rows.set(id, { ...i, version: r.version + 1, updatedAt: NOW }); return true; }
  async versions() { return []; }
  async sources() { return Array.from(this.enabled).map((source) => ({ source, enabled: true, lastSyncAt: null, lastStatus: null })); }
  async setSourceEnabled(source: string, enabled: boolean) { if (enabled) this.enabled.add(source); else this.enabled.delete(source); }
  bySource(s: string) { return Array.from(this.rows.values()).filter((r) => r.source === s); }
}

const rec = (over: Partial<CatalogRecord> = {}): CatalogRecord => ({
  type: "experience", id: 1, slug: "ruta-sintetica", name: "Ruta sintética", shortDescription: "Paseo guiado de prueba", description: "Un recorrido inventado para pruebas.",
  features: ["Duración: 2 h"], includes: ["Guía", "Seguro"], excludes: ["Comida"], conditions: ["Calzado cómodo"], audience: null, ...over,
});
const reader = (...r: CatalogRecord[]) => new MemoryCatalogReader(r);

describe("fuente catalog: contenido documental", () => {
  it("copia lo documental como imported, pending_review y sin clasificar", async () => {
    const s = new MemStore(); s.enabled.add("catalog");
    const rep = await syncCatalog({ store: s, reader: reader(rec()), mode: "apply", siteBaseUrl: "https://demo.example/" });
    expect(rep.applied).toBe(true);
    const [e] = s.bySource("catalog");
    expect(e).toMatchObject({ origin: "imported", status: "pending_review", level: null, channels: [], source: "catalog", sourceRef: "experience:1", conflictKey: "product:experience:1", manualOverride: false, kind: "product" });
    expect(e.content).toContain("Incluye:\n- Guía");
    expect(e.content).toContain("No incluye:\n- Comida");
    expect(e.url).toMatch(/^https:\/\/demo\.example\//);
  });

  it("el precio no se copia como hecho vigente; el texto remite a la consulta en vivo", () => {
    const withPrice = { ...rec(), basePrice: 49.9, discountPercent: 10 } as CatalogRecord;
    const d = recordToDoc(withPrice);
    expect(JSON.stringify(d)).not.toMatch(/49[.,]9|10 ?%|€/);
    expect(d.content).toContain("se consultan en vivo");
    expect(d.dynamic).toBe(false);
  });

  it("el lector SQL no selecciona precio, descuento, impuesto ni stock", () => {
    const queries = read("./catalog.ts").match(/SELECT[\s\S]*?FROM/g) ?? [];
    expect(queries.length).toBeGreaterThanOrEqual(5);
    for (const q of queries) expect(q).not.toMatch(/basePrice|\bprice\b|discount|taxRate|depositPerGuest|priceModifier|totalUnits/i);
  });

  it("no mezcla el catálogo comercial de Big Elephant", () => {
    for (const f of ["./catalog.ts", "./company.ts", "./sync.ts", "../dynamic.ts"]) {
      expect(read(f).split("\n").filter((l) => /^\s*(import|.*import\()/.test(l)).join("\n")).not.toMatch(/(\.\.\/)+catalog\/|server\/catalog/);
    }
  });

  it("criterio de público: activo y publicado en el lector SQL; solo entra lo que el lector entrega", async () => {
    const src = read("./catalog.ts");
    expect(src).toMatch(/FROM experiences WHERE isActive = 1 AND isPublished = 1/);
    expect(src).toMatch(/FROM lego_packs WHERE isActive = 1 AND isPublished = 1/);
    expect(src).toMatch(/FROM room_types WHERE isActive = 1/);
    const s = new MemStore(); s.enabled.add("catalog");
    await syncCatalog({ store: s, reader: reader(rec({ id: 1 }), rec({ id: 2, name: "Otra" })), mode: "apply" });
    expect(s.bySource("catalog")).toHaveLength(2);
  });
});

describe("sincronización", () => {
  it("preview no escribe; apply con la fuente desactivada tampoco", async () => {
    const s = new MemStore();
    const p = await syncCatalog({ store: s, reader: reader(rec()), mode: "preview" });
    expect(p.counts.create).toBe(1); expect(p.applied).toBe(false); expect(s.rows.size).toBe(0);
    const a = await syncCatalog({ store: s, reader: reader(rec()), mode: "apply" });
    expect(a.skippedReason).toBe("source_disabled"); expect(a.applied).toBe(false); expect(s.rows.size).toBe(0);
  });

  it("es idempotente", async () => {
    const s = new MemStore(); s.enabled.add("catalog");
    const r = reader(rec(), rec({ id: 2, name: "Dos" }));
    await syncCatalog({ store: s, reader: r, mode: "apply" });
    const before = JSON.stringify(Array.from(s.rows.entries()));
    const again = await syncCatalog({ store: s, reader: r, mode: "apply" });
    expect(again.counts).toMatchObject({ create: 0, update: 0, obsolete: 0, unchanged: 2 });
    expect(JSON.stringify(Array.from(s.rows.entries()))).toBe(before);
  });

  it("un cambio de la fuente actualiza, conserva la clasificación y vuelve a revisión", async () => {
    const s = new MemStore(); s.enabled.add("catalog");
    await syncCatalog({ store: s, reader: reader(rec()), mode: "apply" });
    const row = s.rows.get(1)!; row.level = "public"; row.status = "published";
    const rep = await syncCatalog({ store: s, reader: reader(rec({ description: "Texto nuevo" })), mode: "apply" });
    expect(rep.counts.update).toBe(1);
    expect(s.rows.get(1)).toMatchObject({ level: "public", status: "pending_review", version: 2 });
    expect(s.rows.get(1)!.content).toContain("Texto nuevo");
  });

  it("una corrección manual no se sobrescribe y queda señalada", async () => {
    const s = new MemStore(); s.enabled.add("catalog");
    await syncCatalog({ store: s, reader: reader(rec()), mode: "apply" });
    const row = s.rows.get(1)!; row.manualOverride = true; row.content = "Texto corregido por la empresa"; row.hash = "manual";
    const rep = await syncCatalog({ store: s, reader: reader(rec({ description: "Cambio en origen" })), mode: "apply" });
    expect(rep.counts.keep_manual_flag_review).toBe(1);
    expect(rep.needsReview).toEqual(["experience:1"]);
    expect(s.rows.get(1)!.content).toBe("Texto corregido por la empresa");
  });

  it("una baja deja la entrada obsolete y, si vuelve, reaparece en revisión", async () => {
    const s = new MemStore(); s.enabled.add("catalog");
    await syncCatalog({ store: s, reader: reader(rec(), rec({ id: 2, name: "Dos" })), mode: "apply" });
    const rep = await syncCatalog({ store: s, reader: reader(rec()), mode: "apply" });
    expect(rep.counts.obsolete).toBe(1);
    expect(s.rows.get(2)!.status).toBe("obsolete");
    const back = await syncCatalog({ store: s, reader: reader(rec(), rec({ id: 2, name: "Dos" })), mode: "apply" });
    expect(back.counts.reactivate).toBe(1);
    expect(s.rows.get(2)!.status).toBe("pending_review");
  });

  it("si el lector falla no se da nada de baja", async () => {
    const s = new MemStore(); s.enabled.add("catalog");
    await syncCatalog({ store: s, reader: reader(rec()), mode: "apply" });
    const rep = await syncCatalog({ store: s, reader: new MemoryCatalogReader([], new Error("BD caída")), mode: "apply" });
    expect(rep.skippedReason).toBe("read_failed");
    expect(s.rows.get(1)!.status).toBe("pending_review");
  });

  it("aislamiento entre empresas y entre fuentes", async () => {
    const a = new MemStore(), b = new MemStore(); a.enabled.add("catalog"); b.enabled.add("catalog");
    await syncCatalog({ store: a, reader: reader(rec({ name: "Solo de A" })), mode: "apply" });
    await syncCatalog({ store: b, reader: reader(rec({ id: 9, name: "Solo de B" })), mode: "apply" });
    expect(a.bySource("catalog").map((r) => r.title)).toEqual(["Solo de A"]);
    expect(b.bySource("catalog").map((r) => r.title)).toEqual(["Solo de B"]);
    a.rows.set(99, { ...a.rows.get(1)!, source: "manual", sourceRef: null, title: "A mano" });
    await syncCatalog({ store: a, reader: reader(), mode: "apply" });
    expect(a.rows.get(99)!.status).toBe("pending_review");
  });
});

describe("fuente company", () => {
  const profile = (over: Partial<CompanyProfile> = {}): CompanyProfile => ({
    reception: { businessSummary: "Empresa ficticia de turismo activo.", address: "Calle Falsa 1", openingHours: "L-V 9-18", timezone: "Europe/Madrid", humanHours: [{ day: 1, from: "09:00", to: "14:00" } as any] },
    locations: [{ id: 3, name: "Base norte", description: "Punto de encuentro", address: "Camino 2" }],
    sites: [], siteSettings: [
      { key: "company_name", value: "Demo S.L." }, { key: "phone", value: "+34 600 000 000" }, { key: "cancellation_policy", value: "Gratis hasta 48 h antes." },
      { key: "faqs", value: JSON.stringify([{ question: "¿Hay parking?", answer: "Sí, gratuito." }]) },
    ], ...over,
  });

  it("excluye cualquier ajuste fuera de la lista blanca o de nombre sensible", () => {
    const docs = docsFromProfile(profile({ siteSettings: [
      ...profile().siteSettings,
      { key: "ghl_api_token", value: "TOKEN-SECRETO" }, { key: "bank_iban", value: "ES00 0000" }, { key: "stripe_secret", value: "sk_x" }, { key: "vapi_webhook_secret", value: "w" },
    ] }));
    const all = JSON.stringify(docs);
    expect(all).not.toMatch(/TOKEN-SECRETO|ES00 0000|sk_x/);
    expect(all).toContain("Demo S.L.");
    expect(read("./company.ts")).not.toMatch(/SELECT \* FROM site_settings/);
  });

  it("entradas company con source_ref estable, sin clasificar, en revisión e idempotentes", async () => {
    const s = new MemStore(); s.enabled.add("company");
    await syncCompany({ store: s, reader: new MemoryCompanyReader(profile()), mode: "apply" });
    const rows = s.bySource("company");
    expect(rows.length).toBeGreaterThanOrEqual(7);
    for (const r of rows) expect(r).toMatchObject({ level: null, status: "pending_review", origin: "imported", source: "company" });
    expect(rows.map((r) => r.sourceRef)).toEqual(expect.arrayContaining(["reception:summary", "reception:human_hours", "location:3", "site:phone"]));
    expect(rows.find((r) => r.kind === "faq")!.question).toBe("¿Hay parking?");
    const again = await syncCompany({ store: s, reader: new MemoryCompanyReader(profile()), mode: "apply" });
    expect(again.counts.create + again.counts.update + again.counts.obsolete).toBe(0);
  });

  it("la dirección en dos orígenes comparte conflictKey", () => {
    const docs = docsFromProfile(profile({ siteSettings: [{ key: "address", value: "Otra calle 5" }] }));
    expect(docs.filter((d) => d.conflictKey === "company:address")).toHaveLength(2);
  });
});

describe("consultas dinámicas", () => {
  const deps = (over: Partial<DynamicDeps> = {}): DynamicDeps => ({
    price: async () => ({ amount: 30, currency: "EUR", discountPercent: null, taxRate: 10 }),
    experienceSlots: async () => [{ id: 1, label: "Mañana", startTime: "10:00", capacity: 10, booked: 4, remaining: 6 }],
    hotelAvailability: async () => [{ roomTypeId: 7, availableUnits: 2, isAvailable: true }],
    restaurantShifts: async () => [{ shiftName: "Comida", startTime: "13:00", available: 12, isFull: false }],
    variants: async () => [{ name: "Con transporte", description: null }],
    ...over,
  });
  const get = (type: Parameters<typeof createDynamicLookups>[0], id: number, d: DynamicDeps, kind: string) =>
    createDynamicLookups(type, id, d, () => NOW).find((l) => l.kind === kind)!;

  it("la referencia coincide con el conflictKey de la entrada documental", () => {
    expect(recordToDoc(rec({ id: 12 })).conflictKey).toBe(productRef("experience", 12));
    expect(get("experience", 12, deps(), "price").ref).toBe("product:experience:12");
  });

  it("devuelve el precio vivo con su fecha de consulta", async () => {
    const r = await get("experience", 1, deps(), "price").resolve();
    expect(r).toMatchObject({ value: { amount: 30, currency: "EUR" }, asOf: NOW, unavailable: false, needsConfirmation: false });
  });

  it("precio ausente, nulo o 0 NO es gratis: necesita confirmación", async () => {
    for (const amount of [null, 0, Number.NaN]) {
      const r = await get("experience", 1, deps({ price: async () => ({ amount, currency: "EUR", discountPercent: null, taxRate: null }) }), "price").resolve();
      expect(r.value).toBeNull();
      expect(r.needsConfirmation).toBe(true);
      expect(r.note).toMatch(/no significa que sea gratuito/i);
    }
    expect((await get("experience", 1, deps({ price: async () => null }), "price").resolve()).needsConfirmation).toBe(true);
  });

  it("si la consulta falla: «no puedo comprobarlo», sin valor y sin lanzar", async () => {
    const boom = deps({ price: async () => { throw new Error("db down"); }, experienceSlots: async () => { throw new Error("x"); } });
    const p = await get("experience", 1, boom, "price").resolve();
    expect(p).toMatchObject({ value: null, unavailable: true, needsConfirmation: true });
    expect(describeDynamic(p)).toMatch(/no puedo comprobar/i);
    const a = await get("experience", 1, boom, "availability").resolve({ date: "2026-12-30" });
    expect(a.unavailable).toBe(true);
    expect(describeDynamic(a)).toMatch(/no comprobado/);
  });

  it("disponibilidad: sin fecha o sin aforo publicado no afirma plazas", async () => {
    expect((await get("experience", 1, deps(), "availability").resolve({})).needsConfirmation).toBe(true);
    const noCap = deps({ experienceSlots: async () => [{ id: 1, label: "M", startTime: null, capacity: null, booked: 0, remaining: null }] });
    const r = await get("experience", 1, noCap, "availability").resolve({ date: "2026-12-30" });
    expect(r.value).toBeNull(); expect(r.needsConfirmation).toBe(true);
    const ok = await get("experience", 1, deps(), "availability").resolve({ date: "2026-12-30" });
    expect(ok.needsConfirmation).toBe(false); expect((ok.value as any).slots[0].remaining).toBe(6);
  });

  it("hotel y restaurante: lecturas existentes; días cerrados o fechas inválidas piden confirmación", async () => {
    const h = await get("room_type", 7, deps(), "availability").resolve({ checkIn: "2026-12-30", checkOut: "2027-01-02" });
    expect(h.value).toMatchObject({ availableUnits: 2, isAvailable: true });
    expect((await get("room_type", 7, deps(), "availability").resolve({ checkIn: "2027-01-02", checkOut: "2026-12-30" })).needsConfirmation).toBe(true);
    expect((await get("restaurant", 2, deps({ restaurantShifts: async () => [] }), "availability").resolve({ date: "2026-12-30" })).needsConfirmation).toBe(true);
  });
});
