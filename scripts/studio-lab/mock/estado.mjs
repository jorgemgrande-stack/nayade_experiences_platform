/**
 * Estado del laboratorio de Studio: una «base de datos» en memoria por empresa, persistida en `.lab-data/<escenario>.json`
 * (carpeta ignorada por git). Los servicios de catálogo, colecciones y bloques globales son los REALES del repositorio, cargados con
 * Vite SSR y conectados a almacenes en memoria; las páginas, versiones, menús y formularios los simula este fichero.
 * Nada sale de la máquina: no hay red, ni secretos, ni datos reales.
 */
import fs from "node:fs";
import path from "node:path";
import { ESCENARIOS, NOMBRES_ESCENARIO } from "../fixtures/escenarios.mjs";

const clone = (v) => JSON.parse(JSON.stringify(v));

export class AlmacenCatalogo {
  constructor(m, datos) { this.m = m; this.plans = datos?.plans ?? []; this.prices = datos?.prices ?? []; this.seq = datos?.seq ?? 1; }
  volcar() { return { plans: this.plans, prices: this.prices, seq: this.seq }; }
  async listPlans() { return this.plans.map((p) => ({ ...p })); }
  async listPrices() { return this.prices.map((p) => ({ ...p })); }
  async getPlan(id) { const p = this.plans.find((x) => x.id === id); return p ? { ...p } : null; }
  async getPrice(id) { const p = this.prices.find((x) => x.id === id); return p ? { ...p } : null; }
  async insertPlan(p) {
    if (this.plans.some((x) => x.key === p.key)) throw new this.m.DuplicatePlanKey();
    const row = { id: this.seq++, key: p.key, name: p.name, description: p.description, commercialStatus: p.commercialStatus, sortOrder: p.sortOrder, includes: p.includes, limits: p.limits, status: "draft", version: 1, updatedAt: p.now, publishedAt: null };
    this.plans.push(row); return { ...row };
  }
  async updatePlan(id, v, p, now) { const r = this.plans.find((x) => x.id === id); if (!r || r.version !== v) return null; Object.assign(r, p, { version: r.version + 1, updatedAt: now }); return { ...r }; }
  async setPlanStatus(id, status, now) { const r = this.plans.find((x) => x.id === id); if (!r) return null; r.status = status; r.version++; r.updatedAt = now; if (status === "published") r.publishedAt ??= now; return { ...r }; }
  async deletePlan(id) { this.plans = this.plans.filter((x) => x.id !== id); this.prices = this.prices.filter((x) => x.planId !== id); }
  async insertPrice(p) {
    const plan = this.plans.find((x) => x.id === p.planId);
    const row = { id: this.seq++, planId: p.planId, planKey: plan.key, kind: p.kind, amountCents: p.amountCents, currency: p.currency, taxIncluded: p.taxIncluded, taxRateBp: p.taxRateBp, status: "draft", sortOrder: 0, createdAt: p.now, publishedAt: null, retiredAt: null };
    this.prices.push(row); return { ...row };
  }
  async updateDraftPrice(id, p) { const r = this.prices.find((x) => x.id === id && x.status === "draft"); if (!r) return null; Object.assign(r, p); return { ...r }; }
  async deleteDraftPrice(id) { this.prices = this.prices.filter((x) => !(x.id === id && x.status === "draft")); }
  async publishPrice(id, now) {
    const r = this.prices.find((x) => x.id === id && x.status === "draft"); if (!r) return null;
    for (const o of this.prices) if (o.planId === r.planId && o.kind === r.kind && o.status === "published") { o.status = "retired"; o.retiredAt = now; }
    r.status = "published"; r.publishedAt = now; return { ...r };
  }
  async retirePrice(id, now) { const r = this.prices.find((x) => x.id === id && x.status === "published"); if (!r) return null; r.status = "retired"; r.retiredAt = now; return { ...r }; }
}

export class AlmacenColecciones {
  constructor(datos) { this.cols = datos?.cols ?? []; this.entries = datos?.entries ?? []; this.vers = datos?.vers ?? []; this.seq = datos?.seq ?? 0; this.redirects = datos?.redirects ?? []; }
  volcar() { return { cols: this.cols, entries: this.entries, vers: this.vers, seq: this.seq, redirects: this.redirects }; }
  async listCollections() { return this.cols.map((c) => ({ ...c })); }
  async getCollectionById(id) { return this.cols.find((c) => c.id === id) ?? null; }
  async getCollectionBySlug(s) { return this.cols.find((c) => c.slug === s) ?? null; }
  async getCollectionByPrefix(p) { return this.cols.find((c) => c.prefix === p) ?? null; }
  async insertCollection(c, _a, now) { const id = ++this.seq; this.cols.push({ ...c, id, version: 1, createdAt: now, updatedAt: now }); return id; }
  async updateCollection(id, p, now) { const c = this.cols.find((x) => x.id === id); Object.assign(c, p, { updatedAt: now, version: c.version + 1 }); }
  async replaceFields(id, fields, now) { const c = this.cols.find((x) => x.id === id); c.fields = fields; c.updatedAt = now; }
  async deleteCollection(id) { this.cols = this.cols.filter((c) => c.id !== id); const ids = new Set(this.entries.filter((e) => e.collectionId === id).map((e) => e.id)); this.entries = this.entries.filter((e) => e.collectionId !== id); this.vers = this.vers.filter((v) => !ids.has(v.entryId)); }
  async listEntries(cid, f = {}) {
    return this.entries.filter((e) => e.collectionId === cid && (!f.status || e.status === f.status) && (!f.category || e.category === f.category) && (!f.q || e.title.toLowerCase().includes(f.q.toLowerCase()))).sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id).map((e) => ({ ...e }));
  }
  async getEntryById(id) { const e = this.entries.find((x) => x.id === id); return e ? { ...e } : null; }
  async getEntryBySlug(cid, slug) { const e = this.entries.find((x) => x.collectionId === cid && x.slug === slug); return e ? { ...e } : null; }
  async insertEntry(e, _a, now) {
    if (this.entries.some((x) => x.collectionId === e.collectionId && x.slug === e.slug)) throw new Error("Duplicate entry");
    const id = ++this.seq; this.entries.push({ ...e, id, status: "draft", published: null, publishedAt: null, version: 1, createdAt: now, updatedAt: now }); return id;
  }
  async updateEntry(id, p, expected, now) { const e = this.entries.find((x) => x.id === id); if (!e) return false; if (expected != null && e.version !== expected) return false; Object.assign(e, p, { updatedAt: now, version: e.version + 1 }); return true; }
  async deleteEntry(id) { this.entries = this.entries.filter((e) => e.id !== id); this.vers = this.vers.filter((v) => v.entryId !== id); }
  async addVersion(v) { this.vers = this.vers.filter((x) => !(x.entryId === v.entryId && x.version === v.version)); this.vers.push(v); }
  async listVersions(id) { return this.vers.filter((v) => v.entryId === id).sort((a, b) => b.version - a.version); }
  async pruneVersions(id, keep) { const k = new Set((await this.listVersions(id)).slice(0, keep).map((v) => v.version)); this.vers = this.vers.filter((v) => v.entryId !== id || k.has(v.version)); }
}

export function crearGestor({ raiz, cargarModulos, escenarioId }) {
  const carpeta = path.join(raiz, "scripts", "studio-lab", ".lab-data");
  const archivo = (id) => path.join(carpeta, `${id}.json`);
  const gestor = { escenarioId, tenants: new Map(), mods: null, carpeta };

  async function nuevoTenant(spec, guardado) {
    const m = gestor.mods;
    const T = { id: spec.id, host: spec.host, spec, rev: guardado?.rev ?? 1, leads: guardado?.leads ?? [], quoteRequests: guardado?.quoteRequests ?? [], versions: guardado?.versions ?? {}, theme: guardado?.theme ?? {}, seo: guardado?.seo ?? { pages: {}, site: {} }, savedBlocks: guardado?.savedBlocks ?? [], menuExtra: guardado?.menuExtra ?? [], home: guardado?.home ?? "inicio" };
    const repo = new m.MemoryGlobalsRepo();
    if (guardado?.repo) {
      repo.rows.push(...guardado.repo.rows); repo.versions.push(...guardado.repo.versions); repo.pages.push(...guardado.repo.pages);
      repo.seq = guardado.repo.seq; repo.vseq = guardado.repo.vseq;
    }
    T.repo = repo;
    T.catalogoStore = new m.AlmacenCatalogo(m, guardado?.cat);
    T.catalogo = new m.OwnCatalogService(T.catalogoStore);
    T.colStore = new AlmacenColecciones(guardado?.col);
    const catalogoStore = T.catalogoStore;
    const precios = {
      source: "catalog",
      async resolve(ref) {
        const mm = /^plan:([a-z0-9_-]+)(?::(monthly|yearly))?$/.exec(ref); if (!mm) return null;
        const plan = catalogoStore.plans.find((p) => p.key === mm[1] && p.status === "published"); if (!plan) return null;
        const pr = catalogoStore.prices.find((x) => x.planId === plan.id && x.status === "published" && x.kind === (mm[2] ?? "monthly")); if (!pr) return null;
        return { amountCents: pr.amountCents, currency: pr.currency, includesTax: pr.taxIncluded };
      },
      async options() { const out = []; for (const p of catalogoStore.plans.filter((x) => x.status === "published")) { const ref = `plan:${p.key}`; out.push({ ref, label: p.name, price: await this.resolve(ref) }); } return out; },
    };
    const ports = {
      sanitizeRich: (h) => String(h).replace(/<script[\s\S]*?<\/script>/gi, ""),
      pages: {
        async ensureTemplate(slug, title, blocks) { if (!repo.pages.some((p) => p.slug === slug)) repo.pages.push({ slug, title, isPublished: false, published: [], draft: blocks, content: "", updatedAt: Date.now(), plantilla: true }); },
        async templateBlocks(slug, draft) { const p = repo.pages.find((x) => x.slug === slug); if (!p) return null; return draft ? (p.draft ?? p.published) : (p.isPublished ? p.published : null); },
        async removeTemplate(slug) { const i = repo.pages.findIndex((x) => x.slug === slug); if (i >= 0) repo.pages.splice(i, 1); },
      },
      redirects: { async rename(from, to) { T.colStore.redirects.push({ from, to }); }, async create(from, to) { T.colStore.redirects.push({ from, to }); } },
      prices: precios, now: () => Date.now(),
    };
    T.colecciones = new m.CollectionsService(T.colStore, ports);
    T.precios = precios;
    return T;
  }

  function volcar(T) {
    return { rev: T.rev, leads: T.leads, quoteRequests: T.quoteRequests, versions: T.versions, theme: T.theme, seo: T.seo, savedBlocks: T.savedBlocks, menuExtra: T.menuExtra, home: T.home,
      repo: { rows: T.repo.rows, versions: T.repo.versions, pages: T.repo.pages, seq: T.repo.seq, vseq: T.repo.vseq }, cat: T.catalogoStore.volcar(), col: T.colStore.volcar() };
  }
  let temporizador = null;
  gestor.guardar = () => {
    clearTimeout(temporizador);
    temporizador = setTimeout(() => {
      try {
        fs.mkdirSync(carpeta, { recursive: true });
        const datos = {};
        for (const T of gestor.tenants.values()) datos[T.id] = volcar(T);
        fs.writeFileSync(archivo(gestor.escenarioId), JSON.stringify({ escenario: gestor.escenarioId, tenants: datos }));
      } catch (e) { console.warn("[studio-lab] no se pudo guardar el estado:", e.message); }
    }, 150);
  };

  async function sembrar(T) {
    const m = gestor.mods; const spec = T.spec;
    const B = (type, data) => m.createBlock(type, data);
    const L = (es, de) => es;
    const LD = (es, de) => de;
    let n = 0;
    // Catálogo propio
    for (const p of spec.plans) {
      const plan = await T.catalogo.createPlan({ name: p.name, description: p.description, commercialStatus: p.status ?? "available", sortOrder: n++, includes: p.includes, limits: p.limits }, 1);
      if (p.m) { const a = await T.catalogo.createPrice(plan.id, { kind: "monthly", amountCents: p.m, currency: "EUR", taxIncluded: false, taxRateBp: 2100 }, 1); await T.catalogo.publishPrice(a.id); }
      if (p.y) { const b = await T.catalogo.createPrice(plan.id, { kind: "yearly", amountCents: p.y, currency: "EUR", taxIncluded: false, taxRateBp: 2100 }, 1); await T.catalogo.publishPrice(b.id); }
      if (spec.publishPlans) await T.catalogo.setPlanPublished(plan.id, true);
    }
    // Páginas (ES en el editor; DE en `i18n.de`)
    for (const p of spec.paginas) {
      const es = m.normalizeBlocks(p.contenido(B, L));
      const de = m.normalizeBlocks(p.contenido(B, LD));
      T.repo.pages.push({ slug: p.slug, title: p.title, isPublished: !!p.publicada, published: p.publicada ? es : [], draft: null, content: "", updatedAt: Date.now(), inHeader: !!p.menu, inFooter: !!p.footer, metaTitle: null, metaDescription: null, i18n: { de: { title: p.title, blocks: de } } });
      T.versions[p.slug] = p.publicada ? [{ id: 1, blocks: es, publishedAt: Date.now(), by: "Laboratorio" }] : [];
    }
    if (spec.paginas.some((p) => p.home)) T.home = spec.paginas.find((p) => p.home).slug;
    // Bloques globales
    for (const g of spec.globales) {
      const r = await m.createGlobal(T.repo, { id: "1" }, { name: g.name, description: null, category: g.category, blocks: m.normalizeBlocks(g.blocks(B, L)) });
      await m.publishGlobal(T.repo, { id: "1" }, { id: r.id, confirmLivePages: 0 });
    }
    // Colecciones y fichas dinámicas
    for (const c of spec.colecciones) {
      const col = await T.colecciones.create({ name: c.name, slug: c.slug, prefix: c.prefix, categories: c.categories, schemaType: c.schemaType, fields: c.fields }, { id: 1, name: "Laboratorio" });
      const tpl = T.repo.pages.find((p) => p.slug === col.templateSlug);
      if (tpl) { tpl.published = tpl.draft; tpl.draft = null; tpl.isPublished = true; }
      for (const e of c.entradas) { const r = await T.colecciones.saveEntry({ collectionId: col.id, title: e.title, category: e.category, data: e.data }, { id: 1, name: "Laboratorio" }); await T.colecciones.publish(r.id, { id: 1, name: "Laboratorio" }); }
    }
  }

  gestor.cargar = async () => {
    gestor.mods = await cargarModulos(); gestor.tenants.clear();
    let guardado = null;
    try { guardado = JSON.parse(fs.readFileSync(archivo(gestor.escenarioId), "utf8")); } catch { /* primera vez */ }
    const esc = ESCENARIOS[gestor.escenarioId];
    for (const spec of esc.tenants) {
      const T = await nuevoTenant(spec, guardado?.tenants?.[spec.id]);
      gestor.tenants.set(spec.id, T);
      if (!guardado?.tenants?.[spec.id]) await sembrar(T);
    }
    gestor.guardar();
  };
  gestor.reiniciar = async (id) => { if (id && NOMBRES_ESCENARIO.includes(id)) gestor.escenarioId = id; try { fs.unlinkSync(archivo(gestor.escenarioId)); } catch { /* no existía */ } await gestor.cargar(); };
  gestor.tenantDeHost = (host) => {
    const h = String(host ?? "").split(":")[0].toLowerCase();
    for (const T of gestor.tenants.values()) if (T.host === h) return T;
    return gestor.tenants.values().next().value;
  };
  return gestor;
}
