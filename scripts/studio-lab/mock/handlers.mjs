/**
 * Procedimientos tRPC simulados del laboratorio de Studio. `(entrada, ctx) => valor`; `ctx = { T, g }` (T = empresa de la petición por Host;
 * g = gestor con los módulos reales cargados). Todo lo que cambia datos solo toca la memoria del laboratorio.
 */
export class LabError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const CODIGOS_GLOBALES = { NOT_FOUND: "NOT_FOUND", INVALID: "BAD_REQUEST", CONFLICT: "CONFLICT", CONFIRM_REQUIRED: "PRECONDITION_FAILED", SCOPE_CHANGED: "PRECONDITION_FAILED", IN_USE: "PRECONDITION_FAILED", LIMIT: "BAD_REQUEST" };

const PALETA = ["#2f6fed", "#0f9d8a", "#d97706", "#9333ea", "#e11d48", "#0891b2"];
const colorDe = (id) => { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETA[h % PALETA.length]; };
const SLUG = /^[a-z0-9-]{1,64}$/;
const slugify = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
const ahora = () => Date.now();
const UBICACION = { id: 1, openId: "lab-admin", name: "Persona del laboratorio", email: "admin@laboratorio.invalid", role: "admin", isActive: true };

const CAPS = ["admin-panel", "admin-users", "cms-editor", "cms-domain", "cms-pages-forms", "cms-blog", "cms-seo", "seo-control", "geo-control", "ads-manager", "shop-catalog", "shop-store", "crm-contacts", "crm-leads", "crm-quotes", "comms-email"];

const conGlobales = (g) => async (fn) => {
  try { return await fn(); } catch (e) {
    if (e?.name === "GlobalBlocksError" || (e && typeof e.code === "string" && CODIGOS_GLOBALES[e.code])) throw new LabError(CODIGOS_GLOBALES[e.code] ?? "BAD_REQUEST", e.message);
    if (e?.name === "PageBlocksError") throw new LabError("BAD_REQUEST", e.message);
    throw e;
  }
};
const conCatalogo = async (fn) => {
  try { return await fn(); } catch (e) {
    if (e?.name === "CatalogError" || e?.constructor?.name === "CatalogError") throw new LabError(e.code === "NOT_FOUND" ? "NOT_FOUND" : e.code === "CONFLICT" ? "CONFLICT" : e.code === "PRECONDITION_FAILED" ? "PRECONDITION_FAILED" : "BAD_REQUEST", e.message);
    throw e;
  }
};
const conColecciones = async (fn) => {
  try { return await fn(); } catch (e) {
    if (e?.name === "CollectionsError") throw new LabError({ invalid: "BAD_REQUEST", conflict: "CONFLICT", notFound: "NOT_FOUND" }[e.code] ?? "BAD_REQUEST", e.message);
    throw e;
  }
};

function pagina(T, slug) { return T.repo.pages.find((p) => p.slug === slug && !p.plantilla); }
function paginaOPlantilla(T, slug) { return T.repo.pages.find((p) => p.slug === slug); }
const esPlantilla = (slug) => /^ficha-plantilla-/.test(slug);
const token = (T, p) => `${p.slug}:${p.rev ?? 0}`;

function infoPagina(T, p) {
  const url = p.slug === T.home ? "/" : `/${p.slug}`;
  return { id: T.repo.pages.indexOf(p) + 1, slug: p.slug, title: p.title, isPublished: !!p.isPublished, metaTitle: p.metaTitle ?? null, metaDescription: p.metaDescription ?? null, updatedAt: new Date(p.updatedAt).toISOString(), hasDraft: !!p.draft, isHome: p.slug === T.home, isLegal: /^(aviso-legal|privacidad|cookies|terminos)/.test(p.slug), inHeader: !!p.inHeader, inFooter: !!p.inFooter, url };
}
const paginasReales = (T) => T.repo.pages.filter((p) => !p.plantilla && !esPlantilla(p.slug));

function menuDe(T, zona, locale) {
  const items = paginasReales(T).filter((p) => (zona === "header" ? p.inHeader : p.inFooter) && p.isPublished).map((p, i) => ({
    id: i + 1, label: locale === "de" && p.i18n?.de ? p.i18n.de.title : p.title, url: p.slug === T.home ? "/" : `/${p.slug}`, menuZone: zona, sortOrder: i, isActive: true, openInNewTab: false, parentId: null, children: [],
  }));
  return items;
}

async function resolverGlobales(g, T, blocks) {
  if (!blocks?.length) return blocks ?? [];
  try { return await g.mods.resolveBlocks(T.repo, blocks, "flat"); } catch { return blocks; }
}

function sitio(T) {
  return { brand_name: T.spec.brand, panel_install_mode: "multi", admin_ui_version: "2", site_locales: "es,de" };
}

export function crearHandlers(g) {
  const H = {
    // ── Sesión y panel ──────────────────────────────────────────────────────────────────────────────────────────────
    "auth.me": (_i, { T }) => ({ ...UBICACION, tenantId: T.id }),
    "auth.logout": () => ({ success: true }),
    "auth.myPermissions": () => ({ permissions: ["*"], role: "admin", all: true }),
    "subscription.overview": (_i, { T }) => ({ mode: "multi", licensing: "capabilities", plan: { key: "business", name: "Business" }, state: "active", trial: null, capabilities: CAPS.map((id) => ({ id, name: id, tier: "business", group: id.split("-")[0], writable: true })), visible: CAPS, readOnly: [], limits: [], upgradeUrl: "" }),
    "subscription.conversionStatus": { enabled: false },
    "config.getPublicSettings": (_i, { T }) => sitio(T),
    "config.listFeatureFlags": [],
    "config.setAdminUiVersion": { success: true },
    "modules.active": { modules: [], navigation: [] },
    "panel.navigation": { entries: [], routes: [] },
    "notifications.feed": { totalAlerts: 0, sections: [] },
    "uiLocale.get": { locale: "es" },
    "cms.studioPermissions": { restricted: false, edit: true, publish: true, admin: true },

    // ── Datos de la empresa y apariencia ───────────────────────────────────────────────────────────────────────────
    "cms.studioTokens": (_i, { T }) => ({ nombre: T.spec.brand, razon_social: `${T.spec.brand} S.L. (ficticia)`, nif: "B00000000", domicilio: "Calle Ficticia 1, 00000 Ciudad", email: "info@ejemplo.invalid", telefono: "+34 600 000 000", direccion: "Ciudad ficticia" }),
    "public.getTheme": (_i, { T, g }) => {
      const vals = { brand_name: T.spec.brand, brand_phone: "+34 600 000 000", site_business_email: "info@ejemplo.invalid", brand_location: "Ciudad ficticia", theme_primary_color: colorDe(T.id), ...(T.theme ?? {}) };
      const theme = g.mods.buildTheme((k) => vals[k] || undefined, { multi: true });
      return { ...theme, storefront: g.mods.FALLBACK_GENERIC_STOREFRONT, buyerEmails: false, payments: { redsys: false, stripe: false }, testSaleProductIds: [] };
    },
    "integrations.themeGet": (_i, { T }) => T.theme ?? {},
    "integrations.themeSave": (i, { T, g }) => { T.theme = { ...(T.theme ?? {}), ...(i ?? {}) }; g.guardar(); return { success: true }; },
    "public.getSiteLocales": { multilingual: true, defaultLocale: "es", locales: ["es", "de"] },
    "cms.i18nConfig": { defaultLocale: "es", locales: [{ locale: "es", isDefault: true, status: "validated", sortOrder: 0 }, { locale: "de", isDefault: false, status: "validated", sortOrder: 1 }], defaultPrefix: false, fallback: "hide", negotiate: false },
    "public.getFooterText": (_i, { T }) => `© ${T.spec.brand} · laboratorio, datos ficticios`,
    "public.getExperiences": [], "public.getCategories": [], "public.getLocations": [], "public.getSlideshowItems": [], "public.getFeaturedExperiences": [],
    "blog.publicList": [],
    "reviews.getSiteReviews": { reviews: [], average: 0, total: 0 },
    "recurringSessions.offersPublic": [],
    "public.getMenuItems": (i, { T }) => menuDe(T, i?.zone ?? "header", i?.locale),
    "cms.getMenuItems": (i, { T }) => menuDe(T, i?.zone ?? "header"),
    "cms.menuPreview": (i, { T }) => menuDe(T, i?.zone ?? "header", i?.locale),
    "public.getPageCrumbs": () => [],
    "public.studioFormCaptcha": { required: false, siteKey: null, provider: null },
    "public.studioTrialConfig": { available: false },
    "whatsappButton.get": (_i, { g }) => ({ whatsapp: "", valid: false, pending: false, ...g.mods.parseWhatsappButtonConfig("") }),
    "whatsappButton.save": { success: true }, "whatsappButton.publish": { success: true }, "whatsappButton.discard": { success: true },

    // ── Páginas ─────────────────────────────────────────────────────────────────────────────────────────────────────
    "cms.sitePages": (_i, { T }) => paginasReales(T).map((p) => infoPagina(T, p)),
    "cms.pagesOverview": (_i, { T }) => ({
      defaultLocale: "es", languages: [{ locale: "es", isDefault: true, isPublic: true, name: "Español" }, { locale: "de", isDefault: false, isPublic: true, name: "Deutsch" }],
      pages: paginasReales(T).map((p) => ({ ...infoPagina(T, p), versions: [
        { locale: "es", state: p.isPublished ? "published" : "draft", title: p.title, path: `/${p.slug}`, publicPath: p.isPublished ? `/${p.slug}` : null, review: false },
        { locale: "de", state: p.i18n?.de && p.isPublished ? "published" : "missing", title: p.i18n?.de?.title ?? null, path: p.i18n?.de ? `/de/${p.slug}` : null, publicPath: p.i18n?.de && p.isPublished ? `/de/${p.slug}` : null, review: false },
      ] })),
    }),
    "cms.pageEditor": (i, { T }) => {
      const p = paginaOPlantilla(T, i.slug); if (!p) return null;
      const fuente = p.draft ? "draft" : (p.isPublished || p.published?.length) ? "published" : "empty";
      return { page: infoPagina(T, p), blocks: p.draft ?? p.published ?? [], source: fuente, draftSavedAt: p.draft ? new Date(p.updatedAt).toISOString() : null, token: token(T, p) };
    },
    "cms.savePageDraft": async (i, { T, g }) => {
      const p = paginaOPlantilla(T, i.slug); if (!p) throw new LabError("NOT_FOUND", "La página no existe.");
      if (i.baseToken && i.baseToken !== token(T, p) && !i.force) throw new LabError("CONFLICT", "Esta página ha cambiado en otra pestaña desde que la abriste. Recárgala para no perder cambios.");
      const blocks = g.mods.normalizeBlocks(i.blocks);
      p.draft = blocks; p.updatedAt = ahora(); p.rev = (p.rev ?? 0) + 1; g.guardar();
      return { success: true, blocks, token: token(T, p) };
    },
    "cms.discardPageDraft": (i, { T, g }) => { const p = paginaOPlantilla(T, i.slug); if (p) { p.draft = null; p.rev = (p.rev ?? 0) + 1; g.guardar(); } return { success: true }; },
    "cms.pageSummarySize": () => ({ bytes: 0 }),
    "cms.publishPage": async (i, { T, g }) => {
      const p = paginaOPlantilla(T, i.slug); if (!p) throw new LabError("NOT_FOUND", "La página no existe.");
      if (i.baseToken && i.baseToken !== token(T, p) && !i.force) throw new LabError("CONFLICT", "Esta página ha cambiado en otra pestaña desde que la abriste.");
      const blocks = g.mods.normalizeBlocks(i.blocks ?? p.draft ?? p.published ?? []);
      try { await g.mods.assertRefsPublishable(T.repo, blocks); } catch (e) { throw new LabError("BAD_REQUEST", e.message); }
      p.published = blocks; p.draft = null; p.isPublished = true; p.updatedAt = ahora(); p.rev = (p.rev ?? 0) + 1;
      const v = (T.versions[p.slug] ??= []); v.push({ id: (v.at(-1)?.id ?? 0) + 1, blocks, publishedAt: ahora(), by: "Persona del laboratorio" });
      g.guardar();
      return { success: true, token: token(T, p) };
    },
    "cms.setPagePublished": (i, { T, g }) => { const p = pagina(T, i.slug); if (!p) throw new LabError("NOT_FOUND", "La página no existe."); p.isPublished = !!i.isPublished; p.updatedAt = ahora(); g.guardar(); return { success: true }; },
    "cms.createSitePage": (i, { T, g }) => {
      const slug = slugify(i.slug || i.title) || "pagina";
      if (T.repo.pages.some((p) => p.slug === slug)) throw new LabError("CONFLICT", "Ya existe una página con esa dirección.");
      const B = g.mods.createBlock;
      const blocks = i.template === "blank" ? [] : g.mods.normalizeBlocks([B("hero", { title: i.title }), B("text", {})]);
      T.repo.pages.push({ slug, title: i.title, isPublished: false, published: [], draft: blocks.length ? blocks : null, content: "", updatedAt: ahora(), inHeader: !!i.addToMenu, inFooter: false, metaTitle: null, metaDescription: i.metaDescription ?? null });
      g.guardar(); return { slug, title: i.title };
    },
    "cms.duplicateSitePage": (i, { T, g }) => {
      const p = pagina(T, i.slug); if (!p) throw new LabError("NOT_FOUND", "La página no existe.");
      let s = `${p.slug}-copia`, n = 2; while (T.repo.pages.some((x) => x.slug === s)) s = `${p.slug}-copia-${n++}`;
      T.repo.pages.push({ ...structuredClone(p), slug: s, title: `${p.title} (copia)`, isPublished: false, published: [], draft: structuredClone(p.draft ?? p.published), inHeader: false, inFooter: false, rev: 0 });
      g.guardar(); return { slug: s };
    },
    "cms.deleteSitePage": (i, { T, g }) => { const k = T.repo.pages.findIndex((p) => p.slug === i.slug && !p.plantilla); if (k < 0) throw new LabError("NOT_FOUND", "La página no existe."); T.repo.pages.splice(k, 1); delete T.versions[i.slug]; g.guardar(); return { success: true }; },
    "cms.updatePageSettings": (i, { T, g }) => {
      const p = pagina(T, i.slug); if (!p) throw new LabError("NOT_FOUND", "La página no existe.");
      const ns = i.newSlug ? slugify(i.newSlug) : p.slug;
      if (ns !== p.slug && T.repo.pages.some((x) => x.slug === ns)) throw new LabError("CONFLICT", "Ya existe una página con esa dirección.");
      if (T.home === p.slug) T.home = ns;
      T.versions[ns] = T.versions[p.slug] ?? []; if (ns !== p.slug) delete T.versions[p.slug];
      p.slug = ns; p.title = i.title; p.metaTitle = i.metaTitle || null; p.metaDescription = i.metaDescription || null; p.updatedAt = ahora(); g.guardar();
      return { success: true, slug: ns };
    },
    "cms.setPageMeta": (i, { T, g }) => { const p = pagina(T, i.slug); if (p) { if (i.metaTitle !== undefined) p.metaTitle = i.metaTitle; if (i.metaDescription !== undefined) p.metaDescription = i.metaDescription; g.guardar(); } return { success: true }; },
    "cms.setHomePage": (i, { T, g }) => { if (!pagina(T, i.slug)) throw new LabError("NOT_FOUND", "La página no existe."); T.home = i.slug; g.guardar(); return { success: true }; },
    "cms.setPageInMenu": (i, { T, g }) => { const p = pagina(T, i.slug); if (p) { if (i.zone === "header") p.inHeader = !!i.inMenu; else p.inFooter = !!i.inMenu; g.guardar(); } return { success: true }; },
    "cms.getPageSeo": (i, { T }) => ({ entry: T.seo.pages[i.slug] ?? {}, site: T.seo.site ?? {} }),
    "cms.setPageSeo": (i, { T, g }) => { T.seo.pages[i.slug] = i.entry ?? {}; g.guardar(); return { success: true }; },
    "cms.setSiteSeo": (i, { T, g }) => { T.seo.site = i.site ?? {}; g.guardar(); return { success: true }; },
    "cms.pageVersions": (i, { T }) => (T.versions[i.slug] ?? []).slice().reverse().map((v) => ({ id: v.id, publishedAt: new Date(v.publishedAt).toISOString(), by: v.by, blockCount: v.blocks.length, locale: i.locale ?? "es" })),
    "cms.pageVersionPreview": (i, { T }) => { const v = (T.versions[i.slug] ?? []).find((x) => x.id === i.id); return v ? { slug: i.slug, title: pagina(T, i.slug)?.title ?? i.slug, blocks: v.blocks } : null; },
    "cms.restorePageVersion": (i, { T, g }) => { const v = (T.versions[i.slug] ?? []).find((x) => x.id === i.id); const p = pagina(T, i.slug); if (!v || !p) throw new LabError("NOT_FOUND", "Esa versión ya no existe."); p.draft = structuredClone(v.blocks); p.rev = (p.rev ?? 0) + 1; g.guardar(); return { success: true, token: token(T, p) }; },
    "cms.pagePreview": (i, { T }) => { const p = paginaOPlantilla(T, i.slug); return p ? { slug: p.slug, title: p.title, blocks: p.draft ?? p.published } : null; },
    "cms.pagePoints": [],
    "cms.savedBlocks": (_i, { T }) => T.savedBlocks,
    "cms.saveReusableBlock": (i, { T, g }) => { const b = { id: (T.savedBlocks.at(-1)?.id ?? 0) + 1, name: i.name, blocks: i.blocks ?? [] }; T.savedBlocks.push(b); g.guardar(); return b; },
    "cms.deleteSavedBlock": (i, { T, g }) => { T.savedBlocks = T.savedBlocks.filter((b) => b.id !== i.id); g.guardar(); return { success: true }; },
    "cms.simulateForm": () => ({ ok: true }),
    "cms.footerTranslationEditor": { items: [] },
    "cms.translationStudio": () => null,

    // ── Formularios públicos ───────────────────────────────────────────────────────────────────────────────────────
    "public.submitLead": (i, { T, g }) => {
      const reference = `R-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
      T.leads.push({ id: T.leads.length + 1, at: ahora(), name: i.name, email: i.email, message: i.message ?? null, source: i.source ?? "web", studioForm: i.studioForm ? { slug: i.studioForm.slug, blockId: i.studioForm.blockId } : null, reference });
      g.guardar();
      return { success: true, studioForm: { ok: true, message: "Gracias: hemos recibido tu mensaje (laboratorio: no se envía nada).", reference, duplicate: false } };
    },
    "studioQuote.request": (i, { T, g }) => {
      const reference = `P-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
      T.quoteRequests.push({ id: T.quoteRequests.length + 1, at: ahora(), reference, input: { slug: i.slug, blockId: i.blockId, selection: i.selection ?? null, email: i.email ?? null } }); g.guardar();
      return { ok: true, message: "Solicitud recibida (laboratorio).", reference, duplicate: false };
    },

    // ── Catálogo propio ────────────────────────────────────────────────────────────────────────────────────────────
    "studioCatalog.overview": (_i, { T, g }) => conCatalogo(async () => {
      const { plans, prices } = await T.catalogo.overview();
      return { plans: plans.map((p) => ({ ...p, offer: g.mods.planOfferState(p, prices.filter((x) => x.planId === p.id && x.status === "published").length) })), prices };
    }),
    "studioCatalog.listPlans": async (_i, { T }) => {
      const { plans, prices } = await T.catalogo.overview();
      const pub = plans.filter((p) => p.status === "published");
      return { own: pub.map((p) => ({ source: "own", key: p.key, label: p.name, commercialStatus: p.commercialStatus, tariffs: Array.from(new Set(prices.filter((x) => x.planId === p.id && x.status === "published" && x.kind !== "one_time").map((x) => x.kind))) })), granted: [], draftPlans: plans.length - pub.length, hasOwnCatalog: plans.length > 0 };
    },
    "studioCatalog.listProducts": { source: "catalogo-propio", products: [] },
    "studioCatalog.createPlan": (i, { T, g }) => conCatalogo(async () => { const r = await T.catalogo.createPlan(i, 1); g.guardar(); return r; }),
    "studioCatalog.updatePlan": (i, { T, g }) => conCatalogo(async () => { const { id, version, ...rest } = i; const r = await T.catalogo.updatePlan(id, version, rest); g.guardar(); return r; }),
    "studioCatalog.setPlanPublished": (i, { T, g }) => conCatalogo(async () => { const r = await T.catalogo.setPlanPublished(i.id, i.published); g.guardar(); return r; }),
    "studioCatalog.deletePlan": (i, { T, g }) => conCatalogo(async () => { await T.catalogo.deletePlan(i.id); g.guardar(); return { ok: true }; }),
    "studioCatalog.createPrice": (i, { T, g }) => conCatalogo(async () => { const r = await T.catalogo.createPrice(i.planId, i, 1); g.guardar(); return r; }),
    "studioCatalog.updatePrice": (i, { T, g }) => conCatalogo(async () => { const r = await T.catalogo.updatePrice(i.id, i); g.guardar(); return r; }),
    "studioCatalog.deletePrice": (i, { T, g }) => conCatalogo(async () => { await T.catalogo.deletePrice(i.id); g.guardar(); return { ok: true }; }),
    "studioCatalog.publishPrice": (i, { T, g }) => conCatalogo(async () => { const r = await T.catalogo.publishPrice(i.id); g.guardar(); return r; }),
    "studioCatalog.retirePrice": (i, { T, g }) => conCatalogo(async () => { const r = await T.catalogo.retirePrice(i.id); g.guardar(); return r; }),

    // ── Colecciones ────────────────────────────────────────────────────────────────────────────────────────────────
    "studioCollections.list": (_i, { T }) => conColecciones(() => T.colecciones.list()),
    "studioCollections.get": (i, { T }) => conColecciones(() => T.colecciones.get(i.id)),
    "studioCollections.create": (i, { T, g }) => conColecciones(async () => { const r = await T.colecciones.create(i, { id: 1, name: "Laboratorio" }); g.guardar(); return r; }),
    "studioCollections.update": (i, { T, g }) => conColecciones(async () => { const { id, ...p } = i; const r = await T.colecciones.update(id, p, { id: 1, name: "Laboratorio" }); g.guardar(); return r; }),
    "studioCollections.saveFields": (i, { T, g }) => conColecciones(async () => { const r = await T.colecciones.saveFields(i.id, i.fields, { id: 1, name: "Laboratorio" }); g.guardar(); return r; }),
    "studioCollections.deleteCollection": (i, { T, g }) => conColecciones(async () => { const r = await T.colecciones.remove(i.id, { id: 1, name: "Laboratorio" }); g.guardar(); return r; }),
    "studioCollections.byTemplate": (i, { T }) => conColecciones(async () => (await T.colecciones.list()).find((c) => c.templateSlug === i.slug) ?? null),
    "studioCollections.templateHealth": (i, { T }) => conColecciones(() => T.colecciones.templateHealth(i.id)),
    "studioCollections.priceOptions": async (_i, { T }) => ({ source: T.precios.source, options: await T.precios.options() }),
    "studioCollections.entries": (i, { T }) => conColecciones(() => T.colecciones.entries(i.collectionId, { status: i.status, category: i.category, q: i.q })),
    "studioCollections.entry": (i, { T }) => conColecciones(() => T.colecciones.entry(i.id)),
    "studioCollections.saveEntry": (i, { T, g }) => conColecciones(async () => { const r = await T.colecciones.saveEntry(i, { id: 1, name: "Laboratorio" }); g.guardar(); return r; }),
    "studioCollections.publishEntry": (i, { T, g }) => conColecciones(async () => { const r = await T.colecciones.publish(i.id, { id: 1, name: "Laboratorio" }); g.guardar(); return r; }),
    "studioCollections.unpublishEntry": (i, { T, g }) => conColecciones(async () => { const r = await T.colecciones.unpublish(i.id, { redirectTo: i.redirectTo }, { id: 1, name: "Laboratorio" }); g.guardar(); return r; }),
    "studioCollections.deleteEntry": (i, { T, g }) => conColecciones(async () => { const r = await T.colecciones.removeEntry(i.id, { redirectTo: i.redirectTo }, { id: 1, name: "Laboratorio" }); g.guardar(); return r; }),
    "studioCollections.entryVersions": (i, { T }) => conColecciones(() => T.colecciones.versions(i.id)),
    "studioCollections.restoreVersion": (i, { T, g }) => conColecciones(async () => { const r = await T.colecciones.restore(i.id, i.version); g.guardar(); return r; }),
    "studioCollections.reorderEntries": (i, { T, g }) => conColecciones(async () => { const r = await T.colecciones.reorder(i.collectionId, i.ids); g.guardar(); return r; }),
    "studioCollections.previewEntry": (i, { T, g }) => conColecciones(() => T.colecciones.preview(i.id, { origin: `http://${T.host}`, brand: T.spec.brand })),
    "studioCollections.exportCsv": (i, { T }) => conColecciones(() => T.colecciones.exportCsv(i.collectionId)),
    "studioCollections.importCsv": (i, { T, g }) => conColecciones(async () => { const r = await T.colecciones.importCsv(i.collectionId, i.csv, { apply: i.apply, update: i.update }, { id: 1, name: "Laboratorio" }); g.guardar(); return r; }),
    "studioCollections.collectionChoices": (_i, { T }) => conColecciones(async () => (await T.colecciones.list()).map((c) => ({ slug: c.slug, name: c.name, selects: c.fields.filter((f) => f.type === "select").map((f) => ({ key: f.key, label: f.label })) }))),
    "studioCollections.publicEntry": (i, { T }) => conColecciones(async () => {
      const r = await T.colecciones.resolvePublic(i.prefix, i.slug, { origin: `http://${T.host}`, brand: T.spec.brand });
      return r ? { ...r, metaTitle: r.seo.title, metaDescription: r.seo.description } : null;
    }),
    "studioCollections.publicListing": (i, { T }) => conColecciones(async () => { const { collection, ...opts } = i; return T.colecciones.publicListing(collection, opts).catch(() => ({ items: [], typeLabel: "", modeLabel: "", found: false })); }),

    // ── Bloques globales ───────────────────────────────────────────────────────────────────────────────────────────
    "studioGlobalBlocks.list": (_i, { T, g }) => conGlobales(g)(() => g.mods.listGlobals(T.repo)),
    "studioGlobalBlocks.get": (i, { T, g }) => conGlobales(g)(() => g.mods.getGlobal(T.repo, i.id)),
    "studioGlobalBlocks.scope": (i, { T, g }) => conGlobales(g)(() => g.mods.globalScope(T.repo, i.id)),
    "studioGlobalBlocks.versions": (i, { T, g }) => conGlobales(g)(() => g.mods.globalVersions(T.repo, i.id)),
    "studioGlobalBlocks.versionPreview": (i, { T, g }) => conGlobales(g)(() => g.mods.globalVersionPreview(T.repo, i.id, i.versionNumber)),
    "studioGlobalBlocks.create": (i, { T, g }) => conGlobales(g)(async () => { const r = await g.mods.createGlobal(T.repo, { id: "1" }, i); g.guardar(); return { id: r.id, key: r.key, version: r.version }; }),
    "studioGlobalBlocks.saveDraft": (i, { T, g }) => conGlobales(g)(async () => { const { id, ...rest } = i; const r = await g.mods.saveGlobalDraft(T.repo, { id: "1" }, { id, ...rest }); g.guardar(); return { version: r.version }; }),
    "studioGlobalBlocks.discardDraft": (i, { T, g }) => conGlobales(g)(async () => { const r = await g.mods.discardGlobalDraft(T.repo, { id: "1" }, i.id); g.guardar(); return { version: r.version }; }),
    "studioGlobalBlocks.revert": (i, { T, g }) => conGlobales(g)(async () => { const r = await g.mods.revertGlobalDraft(T.repo, { id: "1" }, i.id, i.versionNumber); g.guardar(); return { version: r.version }; }),
    "studioGlobalBlocks.publish": (i, { T, g }) => conGlobales(g)(async () => { const r = await g.mods.publishGlobal(T.repo, { id: "1" }, i); g.guardar(); return { publishedVersion: r.publishedVersion, livePages: r.scope.livePages.length, draftPages: r.scope.draftPages.length }; }),
    "studioGlobalBlocks.unpublish": (i, { T, g }) => conGlobales(g)(async () => { const r = await g.mods.unpublishGlobal(T.repo, { id: "1" }, i); g.guardar(); return { livePages: r.scope.livePages.length }; }),
    "studioGlobalBlocks.remove": (i, { T, g }) => conGlobales(g)(async () => { const r = await g.mods.deleteGlobal(T.repo, { id: "1" }, i); g.guardar(); return { unlinkedPages: new Set([...r.unlinked.published, ...r.unlinked.drafts]).size }; }),
    "studioGlobalBlocks.unlinkCopy": (i, { T, g }) => conGlobales(g)(() => g.mods.unlinkCopy(T.repo, i)),

    // ── Web pública ────────────────────────────────────────────────────────────────────────────────────────────────
    "public.getTenantPage": async (i, { T, g }) => {
      const slug = i.slug === "inicio" ? T.home : i.slug;
      const p = pagina(T, slug); if (!p || !p.isPublished) return null;
      const de = i.locale === "de" && p.i18n?.de;
      const crudos = de ? p.i18n.de.blocks : p.published;
      const blocks = await resolverGlobales(g, T, crudos);
      return { slug: p.slug, title: de ? p.i18n.de.title : p.title, html: "", metaTitle: p.metaTitle ?? null, metaDescription: p.metaDescription ?? null, blocks: blocks.length ? blocks : null };
    },
    "public.getPublicPage": (i, { T }) => { const p = pagina(T, i.slug === "inicio" ? T.home : i.slug); return p && p.isPublished ? { id: 1, slug: p.slug, title: p.title, content: "", isPublished: true, metaTitle: p.metaTitle ?? null, metaDescription: p.metaDescription ?? null } : null; },
    "public.getPublicPageBlocks": async (i, { T, g }) => { const p = pagina(T, i.slug === "inicio" ? T.home : i.slug); if (!p || !p.isPublished) return []; return resolverGlobales(g, T, p.published); },
  };
  return H;
}

/** Valor seguro (nunca null) para un procedimiento sin handler. */
export const LISTADO = /(^|\.)(list\w*|getAll\w*|search\w*|all|items|rows|history|feed|recent\w*|get[A-Z]\w*[a-z]s|\w*(Events|Entries|Notes|Types|Options|Rules|Templates|Contacts|Versions|Points))$/;
export const NO_LISTA = /(Settings|Status|Stats|Details|Progress|Address|Access|Business|Process)$/;
