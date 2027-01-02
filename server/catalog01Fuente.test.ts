/**
 * CATALOG-01 (02/01/2027): lo publicado desde el CRM es la fuente de lo que ve la empresa, y lo que aún no existe no se
 * ofrece contratar. Recorrido completo en memoria: editar → borrador → publicar → tarjeta y ficha → revisiones de
 * catálogo → recuperar una versión. Datos sintéticos.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { seedElephantSource } from "./catalog/seed";
import { quoteCatalogFromSite } from "./catalog/snapshot";
import { applyListingReview } from "./catalog/review20261108fichas";
import { TEXTOS_VOICE_2026_12_28 } from "./catalog/review20261228textos";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";
import { panelCatalog } from "./commerce/panelCatalog";
import { receivePanelRequest } from "./commerce/panelRequests";
import { buildConnectCatalog } from "./connectMarketplace";
import { corporateStateOf } from "../shared/connectCorporate";
import { COMMS_CONTENT, VOICE_KEY } from "../shared/connectComms";

const NOW = Date.UTC(2027, 0, 2, 12);
let web: WebAdminService;
let store: MemoryWebStore;

beforeAll(async () => {
  store = new MemoryWebStore();
  web = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => NOW });
  await seedElephantSource(web, store);
});

/** Lo que ve una empresa: proyección pública → catálogo del panel (plano de control) → escaparate (Core). */
async function tenantView(key: string) {
  const site = await web.site("published");
  const items = panelCatalog(quoteCatalogFromSite(site).products, { version: "v", purchasesEnabled: true, site }).items;
  return buildConnectCatalog({ items }, [], NOW, "essential").find((i) => i.key === key)!;
}

type Draft = Record<string, any>;
async function editAndSave(key: string, patch: (d: Draft) => void) {
  const cur = (await store.getEntry("product", key))!;
  const draft = structuredClone(cur.draft) as Draft;
  patch(draft);
  return web.save("product", key, { draft, expectedVersion: cur.draftVersion }, "operator:editorial");
}

describe("CATALOG-01 · el contenido publicado manda", () => {
  it("borrador no publica; publicar llega a tarjeta y ficha; las revisiones no lo pisan y la versión anterior se recupera", async () => {
    const before = await tenantView(VOICE_KEY);
    const saved = await editAndSave(VOICE_KEY, (d) => {
      d.catalog.commercialStatus = "on_request";
      d.commercial = { ...(d.commercial ?? {}), headline: "Tu centralita telefónica en el navegador", valueProposition: "Texto de tarjeta editado.", longDescription: "Descripción editorial completa.", benefits: ["Beneficio editorial"], faq: [] };
    });
    // Borrador: la empresa sigue viendo lo anterior
    expect((await tenantView(VOICE_KEY)).sheet.headline).toBe(before.sheet.headline);

    await web.publish("product", VOICE_KEY, saved.draftVersion, "operator:editorial");
    const after = await tenantView(VOICE_KEY);
    expect(after.sheet.headline).toBe("Tu centralita telefónica en el navegador");
    expect(after.sheet.valueProposition).toBe("Texto de tarjeta editado.");
    expect(after.sheet.longDescription).toBe("Descripción editorial completa.");
    expect(after.sheet.benefits).toEqual(["Beneficio editorial"]);
    // Vacío a propósito: no se rellena con el texto de la constante
    expect(after.sheet.faq).toEqual([]);
    expect(after.sheet.headline).not.toBe(COMMS_CONTENT[VOICE_KEY].headline);

    // La revisión de textos del 28/12 parte de otros valores: informa conflicto y no toca nada
    await applyListingReview(web, store, { apply: true, author: "operator:revision", changes: TEXTOS_VOICE_2026_12_28 });
    expect((await tenantView(VOICE_KEY)).sheet.headline).toBe("Tu centralita telefónica en el navegador");

    const versionPublicada = (await store.getEntry("product", VOICE_KEY))!.publishedVersion!;
    const second = await editAndSave(VOICE_KEY, (d) => { d.commercial.headline = "Titular equivocado"; });
    await web.publish("product", VOICE_KEY, second.draftVersion, "operator:editorial");
    const restored = await web.restore("product", VOICE_KEY, versionPublicada, "operator:editorial");
    expect((await tenantView(VOICE_KEY)).sheet.headline).toBe("Titular equivocado");
    await web.publish("product", VOICE_KEY, restored.draftVersion, "operator:editorial");
    expect((await tenantView(VOICE_KEY)).sheet.headline).toBe("Tu centralita telefónica en el navegador");
  });

  it("una solución Net muestra la descripción y los beneficios publicados y conserva el desglose por áreas", async () => {
    const saved = await editAndSave("hotel-net-complete", (d) => {
      d.description = "Descripción editorial de Hotel Net.";
      d.commercial = { ...(d.commercial ?? {}), benefits: ["Beneficio de hotel publicado"] };
    });
    await web.publish("product", "hotel-net-complete", saved.draftVersion, "operator:editorial");
    const hotel = await tenantView("hotel-net-complete");
    expect(hotel.description).toBe("Descripción editorial de Hotel Net.");
    expect(hotel.sheet.benefits).toEqual(["Beneficio de hotel publicado"]);
    expect(hotel.net!.areas.length).toBeGreaterThan(0);
  });
});

describe("CATALOG-01 · lo que está en preparación no se ofrece", () => {
  it("cliente: AI Suite y Copilot sin contratación asistida; corporativa: no «Disponible», salvo piloto", async () => {
    for (const key of ["connect-pack-ai", "connect-copilot"]) {
      const cur = (await store.getEntry("product", key))!;
      const status = (cur.draft as Draft).catalog.commercialStatus;
      expect(["coming_soon", "in_preparation"]).toContain(status);
      const view = await tenantView(key);
      expect(view.state, key).toBe("coming_soon");
      expect(view.assisted, key).toBeNull();
      expect(view.purchasable, key).toBe(false);
    }
    expect((await tenantView("connect-pack-ai")).stateLabel).toBe("En preparación");

    const pack = { key: "connect-pack-ai", state: "coming_soon" as const, dependencies: [], technical: "partial", commercialStatus: "in_preparation" };
    expect(corporateStateOf(pack, false, () => true)).toEqual({ state: "coming_soon", label: "En preparación", kind: "upcoming" });
    expect(corporateStateOf({ ...pack, key: "extra-accounting", state: "available", commercialStatus: "coming_soon" }, true, () => true)).toMatchObject({ label: "Piloto interno", kind: "pilot" });
    // Lo ya concedido sigue activo
    expect(corporateStateOf({ ...pack, state: "active" }, false, () => true).label).toBe("Activo");
  });
});

describe("CATALOG-01 · ningún producto en preparación inicia contratación, cobro ni licencia", () => {
  it("todo el catálogo publicado: sin contratación asistida, sin compra en línea y rechazado por el servidor", async () => {
    const site = await web.site("published");
    const catalog = quoteCatalogFromSite(site);
    const items = panelCatalog(catalog.products, { version: "v", purchasesEnabled: true, site }).items;
    const upcoming = items.filter((i) => i.commercialStatus === "coming_soon" || i.commercialStatus === "in_preparation");
    const keys = upcoming.map((i) => i.key);
    expect(keys).toEqual(expect.arrayContaining(["connect-pack-ai", "addon-site-business"]));

    for (const plan of ["essential", "business", "enterprise"]) {
      for (const card of buildConnectCatalog({ items }, [], NOW, plan).filter((i) => keys.includes(i.key))) {
        expect({ key: card.key, assisted: card.assisted, purchasable: card.purchasable }).toEqual({ key: card.key, assisted: null, purchasable: false });
      }
    }
    const d = { site, internal: false, requests: {} as never, crm: {} as never };
    for (const interest of keys) {
      const body = { type: "implementation" as const, interest, requester: { name: "Ana", email: "ana@tienda.example" }, idempotencyKey: `clave-${interest}` };
      await expect(receivePanelRequest(d, "t-demo", body), interest).rejects.toMatchObject({ status: 409 });
    }
  });
});
