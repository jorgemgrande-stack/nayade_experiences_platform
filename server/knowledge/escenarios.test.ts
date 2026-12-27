/**
 * Escenarios autónomos de cierre (I, J, K, L) con datos sintéticos: sin red, sin proveedores, sin cuentas reales.
 * Cada uno recorre: permisos, activación, configuración, uso, historial, consumo, errores, aislamiento y reversión.
 * Una instancia de almacén = una empresa (el aislamiento real es una base de datos por empresa).
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, buildKnowledgeBlock } from "../../shared/receptionAi";
import { KnowledgeService } from "./service";
import { effectiveFlags, makeKnowledgeFlags, offSet, type KnowledgeFlagSet } from "./flags";
import { whatsappKnowledgeResult } from "./adapters/whatsapp";
import { receptionKnowledgeBlock } from "./adapters/reception";
import { MemoryKnowledgeStore } from "./documents/memory";
import { MemoryCollectionsReader, MemoryOwnCatalogReader, STUDIO_CATALOG_SOURCE, STUDIO_COLLECTIONS_SOURCE, syncStudioCatalog, syncStudioCollections } from "./sources/studioContenido";

const NOW = Date.UTC(2026, 11, 27, 9, 0, 0);
const WA = { channel: "whatsapp" as const };
const VOICE = { channel: "voice" as const };
const ADMIN = { channel: "admin" as const, role: "admin" as const };

class Store extends MemoryKnowledgeStore {
  failList = false;
  legacyRows: Array<Record<string, unknown>> = [];
  constructor(private enabled: string[] = []) { super(() => NOW); }
  async sources() { return this.enabled.map((source) => ({ source, enabled: true, lastSyncAt: null, lastStatus: null })); }
  async list() { if (this.failList) throw new Error("boom"); return super.list(); }
}
const company = (enabled: string[] = []) => { const store = new Store(enabled); return { store, svc: new KnowledgeService(store, () => NOW) }; };
const faq = (q: string, a: string, level: "public" | "commercial" | "internal" | "restricted" = "public") => ({ kind: "faq" as const, title: q, question: q, answer: a, level });
async function publish(svc: KnowledgeService, d: ReturnType<typeof faq>) {
  const { id } = await svc.create(d, 1);
  await svc.classify(id, d.level, ["whatsapp", "voice"], 1);
  await svc.setStatus(id, "published", 1);
  return id;
}
const BLOCK = { companyName: "Empresa sintética", settings: DEFAULT_SETTINGS, items: [], catalog: [] };
const flagsOf = (on: Partial<KnowledgeFlagSet>) => ({ ...offSet(), ...on });

describe("Escenario I: empresa con contenido de Knowledge", () => {
  it("alta, clasificación, publicación, historial, retirada y reversión; solo lo publicado llega al canal autorizado", async () => {
    const { svc } = company();
    // Permisos/navegación: sin clasificar no se publica y un borrador no llega a nadie.
    const { id } = await svc.create({ kind: "faq", title: "Horario", question: "¿Horario?", answer: "9 a 18 h" }, 1);
    await expect(svc.setStatus(id, "published", 1)).rejects.toThrow(/quién puede ver/);
    expect((await svc.forConsumer(WA, "horario")).block).toBe("");
    expect((await svc.simulate("horario", WA)).hits).toHaveLength(0); // sin clasificar: denegado por defecto
    expect((await svc.list({ level: "none" })).map((e) => e.id)).toContain(`k:${id}`); // el administrador lo ve en su lista para clasificarlo
    // Activación/uso.
    await svc.classify(id, "commercial", ["whatsapp"], 1);
    await svc.setStatus(id, "published", 1);
    expect((await svc.forConsumer(WA, "horario")).block).toContain("9 a 18 h");
    expect((await svc.forConsumer(VOICE, "horario")).block).toBe(""); // comercial: solo los canales autorizados
    // Historial/versionado.
    await svc.update(id, { kind: "faq", title: "Horario", question: "¿Horario?", answer: "10 a 19 h", level: "commercial", channels: ["whatsapp"] }, 1);
    expect((await svc.provenance(`k:${id}`)).version).toBeGreaterThanOrEqual(2);
    // Información interna/restringida jamás sale a un canal externo.
    await publish(svc, faq("Margen", "40 %", "restricted"));
    await publish(svc, faq("Proceso interno", "paso secreto", "internal"));
    const r = await svc.forConsumer(WA, "margen proceso secreto");
    expect(r.block).not.toMatch(/40 %|secreto/);
    // Reversión: retirar quita el contenido sin borrarlo.
    await svc.setStatus(id, "archived", 1);
    expect((await svc.forConsumer(WA, "horario")).block).toBe("");
    expect((await svc.list({ status: "archived" })).map((e) => e.id)).toContain(`k:${id}`);
  });

  it("caducidad y contradicciones: lo caducado se retira y se señala; nunca se inventa respuesta", async () => {
    const { svc } = company();
    const { id } = await svc.create({ ...faq("Oferta", "-10 %"), validUntil: NOW - 1000 }, 1);
    await svc.setStatus(id, "published", 1);
    const r = await svc.forConsumer(WA, "oferta");
    expect(r.block).toBe("");
    expect(r.state).not.toBe("ok");
    expect((await svc.review()).some((x) => x.reason === "expired")).toBe(true);
    const none = await svc.simulate("pregunta sin respuesta alguna", WA);
    expect(none.hits).toEqual([]);
    expect(none.insufficient).toBe(true);
  });

  it("errores: un fallo técnico devuelve estado «error» con bloque vacío, sin texto improvisado", async () => {
    const { svc, store } = company();
    await publish(svc, faq("Parking", "Gratis"));
    store.failList = true;
    expect(await svc.forConsumer(WA, "parking")).toMatchObject({ state: "error", block: "" });
    const wa = await whatsappKnowledgeResult({ flags: flagsOf({ whatsapp: true }), legacy: async () => "", service: () => svc }, "parking");
    expect(wa).toMatchObject({ state: "error", block: "" });
  });

  it("consumo y contrato con la función apagada: WhatsApp devuelve el bloque histórico y Reception el bloque idéntico al de siempre", async () => {
    const { svc } = company();
    await publish(svc, faq("Parking", "Gratis"));
    const wa = await whatsappKnowledgeResult({ flags: offSet(), legacy: async () => "# Histórico\n- ¿Parking?: Sí", service: () => svc }, "parking");
    expect(wa.block).toBe("# Histórico\n- ¿Parking?: Sí");
    expect(wa.sources).toEqual(["reception_legacy"]);
    expect(await receptionKnowledgeBlock(BLOCK, { flags: offSet(), service: () => svc })).toBe(buildKnowledgeBlock(BLOCK));
  });

  it("con la función encendida solo cambia el origen del contenido y respeta nivel y canal", async () => {
    const { svc } = company();
    await publish(svc, faq("Parking", "Gratis para clientes"));
    await publish(svc, faq("Costes", "dato interno", "internal"));
    const wa = await whatsappKnowledgeResult({ flags: flagsOf({ whatsapp: true }), legacy: async () => "histórico", service: () => svc }, "parking");
    expect(wa.block).toContain("Gratis para clientes");
    expect(wa.block).not.toContain("histórico");
    const block = await receptionKnowledgeBlock(BLOCK, { flags: flagsOf({ reception: true }), service: () => svc });
    expect(block).toContain("Gratis para clientes");
    expect(block).not.toContain("dato interno");
  });
});

describe("Escenario J: empresa sin conocimiento", () => {
  it("todos los canales reciben estado honesto, bloque vacío y ninguna invención; las pantallas siguen operativas", async () => {
    const { svc } = company();
    for (const c of [WA, VOICE, { channel: "web_chat" as const }]) {
      const r = await svc.forConsumer(c, "¿cuánto cuesta?");
      expect(r.block).toBe("");
      expect(["empty", "unconfigured", "unavailable"]).toContain(r.state);
    }
    const s = await svc.summary();
    expect(s.total).toBe(0);
    expect((await svc.list())).toEqual([]);
    expect((await svc.review())).toEqual([]);
    const sim = await svc.simulate("lo que sea", WA);
    expect(sim.insufficient).toBe(true);
    expect(sim.missing).toBe("nothing_accessible");
  });

  it("sin Knowledge activado los contratos de WhatsApp y Reception no cambian y no se contacta con ningún proveedor", async () => {
    const { svc } = company();
    expect(await receptionKnowledgeBlock(BLOCK, { flags: offSet(), service: () => svc })).toBe(buildKnowledgeBlock(BLOCK));
    expect((await whatsappKnowledgeResult({ flags: offSet(), legacy: async () => "", service: () => svc }, "x")).state).toBe("empty");
    // Encendido pero sin contenido utilizable: Reception conserva su bloque histórico.
    expect(await receptionKnowledgeBlock(BLOCK, { flags: flagsOf({ reception: true }), service: () => svc })).toBe(buildKnowledgeBlock(BLOCK));
  });

  it("las fuentes nacen desactivadas: sin activarlas no se importa nada", async () => {
    const { svc, store } = company();
    const reader = new MemoryOwnCatalogReader([{ id: 1, key: "pro", name: "Pro", description: "d", commercialStatus: "available", includes: [] }]);
    const r = await syncStudioCatalog({ store, reader, mode: "apply" });
    expect(r.applied).toBe(false);
    expect(r.skippedReason).toBe("source_disabled");
    expect((await svc.sources()).every((x) => x.enabled === false)).toBe(true);
    expect((await svc.list())).toEqual([]);
  });
});

describe("Escenario K: empresa con catálogo y Studio", () => {
  const collections = () => new MemoryCollectionsReader({
    collections: [{ slug: "cursos", name: "Cursos", fields: [{ key: "resumen", label: "Resumen", type: "text" }, { key: "precio", label: "Precio", type: "price" }] }],
    entries: [{ collectionSlug: "cursos", slug: "yoga", title: "Yoga", category: "", data: { resumen: "Clases de yoga para todos", precio: { ref: "plan:yoga" } } }],
  });
  const catalog = () => new MemoryOwnCatalogReader([{ id: 1, key: "yoga", name: "Plan Yoga", description: "Acceso a todas las clases", commercialStatus: "available", includes: ["Esterilla"] }]);

  it("sincroniza con vista previa sin escribir; lo importado nace pendiente y sin clasificar y nada llega al asistente hasta que un humano lo aprueba", async () => {
    const { svc, store } = company([STUDIO_COLLECTIONS_SOURCE, STUDIO_CATALOG_SOURCE]);
    expect((await syncStudioCollections({ store, reader: collections(), mode: "preview" })).counts.create).toBe(1);
    expect((await svc.list())).toHaveLength(0);
    await syncStudioCollections({ store, reader: collections(), mode: "apply" });
    await syncStudioCatalog({ store, reader: catalog(), mode: "apply" });
    const all = await svc.list();
    expect(all).toHaveLength(2);
    expect(all.every((e) => e.status === "pending_review" && e.level == null && e.origin === "imported")).toBe(true);
    expect((await svc.forConsumer(WA, "yoga clases")).block).toBe("");
    // Aprobación humana → llega al canal autorizado.
    for (const e of all) { const n = Number(e.id.slice(2)); await svc.classify(n, "public", ["whatsapp"], 1); await svc.setStatus(n, "published", 1); }
    expect((await svc.forConsumer(WA, "clases de yoga")).block).toContain("Clases de yoga");
  });

  it("los precios vigentes no se copian: la ficha remite a consultar el importe actual", async () => {
    const { svc, store } = company([STUDIO_COLLECTIONS_SOURCE, STUDIO_CATALOG_SOURCE]);
    await syncStudioCollections({ store, reader: collections(), mode: "apply" });
    await syncStudioCatalog({ store, reader: catalog(), mode: "apply" });
    const text = (await svc.list()).map((e) => `${e.title} ${e.answer ?? ""} ${e.content ?? ""}`).join("\n");
    expect(text).not.toMatch(/\d+\s?(€|EUR)|amount|cents|plan:yoga/i);
    expect(text).toMatch(/importe no figura/i);
  });

  it("una ficha despublicada pasa a obsoleta y deja de llegar al asistente; una corrección manual no se sobrescribe", async () => {
    const { svc, store } = company([STUDIO_COLLECTIONS_SOURCE]);
    const reader = collections();
    await syncStudioCollections({ store, reader, mode: "apply" });
    const [e] = await svc.list();
    const id = Number(e.id.slice(2));
    await svc.update(id, { kind: "info", title: "Yoga", answer: "Texto corregido a mano", level: "public", channels: ["whatsapp"] }, 1);
    await syncStudioCollections({ store, reader, mode: "apply" });
    expect((await svc.list())[0].answer ?? (await svc.list())[0].content).toContain("corregido a mano");
    reader.data = { collections: reader.data.collections, entries: [] };
    expect((await syncStudioCollections({ store, reader, mode: "apply" })).counts.obsolete).toBe(1);
    expect((await svc.list())[0].status).toBe("obsolete");
    expect((await svc.forConsumer(WA, "yoga")).block).toBe("");
  });

  it("un fallo de lectura de la fuente no retira nada", async () => {
    const { svc, store } = company([STUDIO_CATALOG_SOURCE]);
    const reader = catalog();
    await syncStudioCatalog({ store, reader, mode: "apply" });
    reader.failWith = new Error("sin conexión");
    expect((await syncStudioCatalog({ store, reader, mode: "apply" })).skippedReason).toBe("read_failed");
    expect((await svc.list())[0].status).toBe("pending_review");
  });
});

describe("Escenario L: dos empresas con información completamente distinta", () => {
  it("contenido, búsqueda, simulador, resumen, fuentes y adaptadores quedan separados por empresa", async () => {
    const a = company();
    const b = company();
    await publish(a.svc, faq("Tarifa", "SOLO-DE-A"));
    await publish(b.svc, faq("Tarifa", "SOLO-DE-B"));
    await publish(b.svc, faq("Exclusivo", "ÚNICO-DE-B"));
    for (const [x, own, other] of [[a, "SOLO-DE-A", "SOLO-DE-B"], [b, "SOLO-DE-B", "SOLO-DE-A"]] as const) {
      expect((await x.svc.forConsumer(WA, "tarifa")).block).toContain(own);
      expect((await x.svc.forConsumer(WA, "tarifa")).block).not.toContain(other);
      expect(JSON.stringify(await x.svc.simulate("tarifa", ADMIN))).not.toContain(other);
    }
    expect((await a.svc.forConsumer(WA, "exclusivo")).block).toBe("");
    expect((await a.svc.summary()).total).toBe(1);
    expect((await b.svc.summary()).total).toBe(2);
    const wa = await whatsappKnowledgeResult({ flags: flagsOf({ whatsapp: true }), legacy: async () => "", service: () => a.svc }, "exclusivo ÚNICO");
    expect(wa.block).not.toContain("ÚNICO-DE-B");
    const rec = await receptionKnowledgeBlock(BLOCK, { flags: flagsOf({ reception: true }), service: () => a.svc });
    expect(rec).not.toContain("DE-B");
  });

  it("las banderas se resuelven por empresa y canal: una empresa no puede leer ni heredar las de otra, y la emergencia apaga todas", async () => {
    const settings: Record<string, Partial<KnowledgeFlagSet>> = { a: { whatsapp: true }, b: { reception: true } };
    let current: string | null = "a";
    const flags = makeKnowledgeFlags({ readSettings: async () => settings[current!] ?? {}, currentTenant: () => current, env: () => ({}) });
    expect(await flags("a")).toMatchObject({ whatsapp: true, reception: false });
    expect(await flags("b")).toEqual(offSet()); // la operación en curso es de «a»: no se lee el ajuste de «b»
    current = "b";
    expect(await flags("b")).toMatchObject({ whatsapp: false, reception: true });
    expect(await flags("a")).toEqual(offSet());
    expect(await flags("../x")).toEqual(offSet());
    // Interruptor de emergencia por canal.
    expect(effectiveFlags({ whatsapp: true, reception: true }, { ES_KNOWLEDGE_WHATSAPP: "off" })).toMatchObject({ whatsapp: false, reception: true });
    // Reversión: apagar el ajuste devuelve el contrato histórico sin tocar el conocimiento.
    const svc = company().svc;
    expect((await whatsappKnowledgeResult({ flags: offSet(), legacy: async () => "histórico", service: () => svc }, "x")).block).toBe("histórico");
  });

  it("cancelar o apagar un asistente no borra el conocimiento de la empresa", async () => {
    const { svc } = company();
    await publish(svc, faq("Parking", "Gratis"));
    await whatsappKnowledgeResult({ flags: offSet(), legacy: async () => "", service: () => svc }, "parking");
    expect((await svc.list()).length).toBe(1);
    expect((await svc.forConsumer(WA, "parking")).block).toContain("Gratis");
  });
});

describe('Distribución por canales (decisión de Dirección 27/12)', () => {
  const mk = async (svc: KnowledgeService, level: 'public' | 'commercial' | 'internal' | 'restricted', channels: Array<'whatsapp' | 'voice' | 'web_chat'>, mode?: 'unset' | 'selected' | 'none') => {
    const { id } = await svc.create({ kind: 'faq', title: 'Promo', question: 'Promo', answer: 'PROMO-X' }, 1);
    await svc.classify(id, level, channels, 1, mode);
    await svc.setStatus(id, 'published', 1);
    return id;
  };
  const sees = async (svc: KnowledgeService, c: 'whatsapp' | 'voice' | 'web_chat') => (await svc.forConsumer({ channel: c }, 'promo')).block.includes('PROMO-X');

  it('público sin configurar: histórico compatible, llega a todos los canales externos', async () => {
    const { svc } = company();
    await mk(svc, 'public', []);
    expect([await sees(svc, 'whatsapp'), await sees(svc, 'voice'), await sees(svc, 'web_chat')]).toEqual([true, true, true]);
  });
  it('público limitado a WhatsApp y chat web: el recepcionista telefónico no lo usa', async () => {
    const { svc } = company();
    await mk(svc, 'public', ['whatsapp', 'web_chat']);
    expect([await sees(svc, 'whatsapp'), await sees(svc, 'voice'), await sees(svc, 'web_chat')]).toEqual([true, false, true]);
  });
  it('público con «ningún canal» expreso no llega a ningún asistente externo, pero sigue en la lista y en el simulador del administrador', async () => {
    const { svc } = company();
    const id = await mk(svc, 'public', [], 'none');
    expect([await sees(svc, 'whatsapp'), await sees(svc, 'voice'), await sees(svc, 'web_chat')]).toEqual([false, false, false]);
    expect((await svc.simulate('promo', { channel: 'admin', role: 'admin' })).hits.map((h) => h.id)).toContain('k:' + id);
    // Reversión: volver a «sin configurar» restablece el comportamiento histórico.
    await svc.classify(id, 'public', [], 1, 'unset');
    expect(await sees(svc, 'voice')).toBe(true);
  });
  it('«selected» sin canales nunca equivale a «todos»', async () => {
    const { svc } = company();
    await mk(svc, 'public', [], 'selected');
    expect(await sees(svc, 'whatsapp')).toBe(false);
  });
  it('comercial: sin configurar = ningún canal; elegido = solo ese', async () => {
    const a = company(); await mk(a.svc, 'commercial', []);
    expect(await sees(a.svc, 'whatsapp')).toBe(false);
    const b = company(); await mk(b.svc, 'commercial', ['voice']);
    expect([await sees(b.svc, 'whatsapp'), await sees(b.svc, 'voice')]).toEqual([false, true]);
  });
  it('interno y restringido jamás llegan a un canal externo, elijas el canal que elijas', async () => {
    for (const level of ['internal', 'restricted'] as const) {
      const { svc } = company();
      await mk(svc, level, ['whatsapp', 'voice', 'web_chat'], 'selected');
      expect([await sees(svc, 'whatsapp'), await sees(svc, 'voice'), await sees(svc, 'web_chat')]).toEqual([false, false, false]);
    }
  });
});

describe('Aceptación ampliada (Dirección 27/12)', () => {
  it('consulta de precio sin fuente fiable: no hay cifra que citar; con ficha de catálogo solo se remite a consultar el importe vigente', async () => {
    const sin = company();
    await publish(sin.svc, faq('Horario', '9 a 18 h'));
    const r0 = await sin.svc.simulate('¿cuánto cuesta la clase suelta?', WA);
    expect(r0.hits.some((h) => /\d+\s?(€|eur)/i.test(h.text))).toBe(false);
    const con = company([STUDIO_CATALOG_SOURCE]);
    await syncStudioCatalog({ store: con.store, reader: new MemoryOwnCatalogReader([{ id: 1, key: 'yoga', name: 'Plan Yoga', description: 'Clases de yoga', commercialStatus: 'available', includes: [] }]), mode: 'apply' });
    const [e] = await con.svc.list();
    await con.svc.classify(Number(e.id.slice(2)), 'public', [], 1);
    await con.svc.setStatus(Number(e.id.slice(2)), 'published', 1);
    const r1 = await con.svc.forConsumer(WA, 'precio plan yoga');
    expect(r1.block).not.toMatch(/\d+\s?(€|eur)/i);
    expect(r1.block).toMatch(/importe no figura/i);
  });

  it('empresa con solo WhatsApp AI, solo Reception AI o Connect completo: cada canal usa su bandera y los demás conservan su contrato', async () => {
    const { svc } = company();
    await publish(svc, faq('Parking', 'Gratis para clientes'));
    const legacy = async () => '# Histórico';
    const cases: Array<[Partial<KnowledgeFlagSet>, boolean, boolean]> = [[{ whatsapp: true }, true, false], [{ reception: true }, false, true], [{ whatsapp: true, reception: true }, true, true], [{}, false, false]];
    for (const [on, waNew, recNew] of cases) {
      const wa = await whatsappKnowledgeResult({ flags: flagsOf(on), legacy, service: () => svc }, 'parking');
      expect(wa.block.includes('Gratis para clientes')).toBe(waNew);
      const rec = await receptionKnowledgeBlock(BLOCK, { flags: flagsOf(on), service: () => svc });
      expect(rec.includes('Gratis para clientes')).toBe(recNew);
      if (!recNew) expect(rec).toBe(buildKnowledgeBlock(BLOCK));
    }
  });

  it('desactivar y reactivar un asistente no pierde el conocimiento ni cambia lo publicado', async () => {
    const { svc } = company();
    await publish(svc, faq('Parking', 'Gratis'));
    const on = { flags: flagsOf({ whatsapp: true }), legacy: async () => 'h', service: () => svc };
    const off = { ...on, flags: offSet() };
    expect((await whatsappKnowledgeResult(on, 'parking')).block).toContain('Gratis');
    expect((await whatsappKnowledgeResult(off, 'parking')).block).toBe('h');
    expect((await whatsappKnowledgeResult(on, 'parking')).block).toContain('Gratis');
    expect((await svc.summary()).total).toBe(1);
  });

  it('contenido comercial limitado a un canal y público limitado a otro conviven sin mezclarse', async () => {
    const { svc } = company();
    const a = (await svc.create({ kind: 'faq', title: 'Oferta A', question: 'oferta a', answer: 'SOLO-VOZ' }, 1)).id;
    await svc.classify(a, 'commercial', ['voice'], 1); await svc.setStatus(a, 'published', 1);
    const b = (await svc.create({ kind: 'faq', title: 'Oferta B', question: 'oferta b', answer: 'SOLO-WA' }, 1)).id;
    await svc.classify(b, 'public', ['whatsapp'], 1, 'selected'); await svc.setStatus(b, 'published', 1);
    const wa = (await svc.forConsumer(WA, 'oferta')).block, vo = (await svc.forConsumer(VOICE, 'oferta')).block;
    expect(wa).toContain('SOLO-WA'); expect(wa).not.toContain('SOLO-VOZ');
    expect(vo).toContain('SOLO-VOZ'); expect(vo).not.toContain('SOLO-WA');
  });
});
