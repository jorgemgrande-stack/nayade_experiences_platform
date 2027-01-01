/**
 * CAP-03 (opt-in, REGISTRY_TEST_DATABASE_URL): colecciones de Studio contra MySQL real, con dos empresas.
 * Ficha publicada visible solo en su empresa, 404 real tras despublicar, redirección 301 al cambiar el slug,
 * plantilla nunca servida y aislamiento total entre empresas. Escrita; se ejecuta en CI.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startEssentialApp, data, errCode, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const FIELDS = [
  { label: "Resumen", type: "text", required: true, key: "resumen" },
  { label: "Precio", type: "price", key: "precio" },
];

describe.skipIf(!URL_)("Studio — colecciones", () => {
  let ess: EssentialApp;
  let a: string;
  let b: string;
  let colId: number;
  // La web pública (404 real, redirecciones y fichas) solo existe con el servidor estático montado
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), "colecciones-mysql-"));
  let entryId: number;
  beforeAll(async () => {
    fs.copyFileSync(path.join(__dirname, "..", "client", "index.html"), path.join(dist, "index.html"));
    ess = await startEssentialApp(URL_!, "colecciones", { webDist: dist });
    a = await ess.login("a", "admin");
    b = await ess.login("b", "admin");
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
    fs.rmSync(dist, { recursive: true, force: true });
  });

  it("crea una colección con campos y su plantilla de ficha", async () => {
    const r = await ess.m("a", "studioCollections.create", { name: "Servicios", prefix: "servicios", fields: FIELDS }, a);
    expect(r.status).toBe(200);
    colId = (data(r) as { id: number }).id;
    const tpl = (data(r) as { templateSlug: string }).templateSlug;
    expect(tpl).toMatch(/^ficha-plantilla-/);
    // la plantilla no se sirve nunca como página pública
    expect((await ess.call("a", "GET", `/${tpl}`)).status).toBe(404);
  });

  it("valida campos obligatorios y publica una ficha", async () => {
    // Un borrador se guarda incompleto; el campo obligatorio se exige al publicar
    const draft = await ess.m("a", "studioCollections.saveEntry", { collectionId: colId, title: "Limpieza", slug: "limpieza", data: {} }, a);
    expect(draft.status).toBe(200);
    entryId = (data(draft) as { id: number }).id;
    expect((await ess.m("a", "studioCollections.publishEntry", { id: entryId }, a)).status).toBe(400);
    expect((await ess.call("a", "GET", "/servicios/limpieza")).status).toBe(404);
    const ok = await ess.m("a", "studioCollections.saveEntry", { id: entryId, collectionId: colId, title: "Limpieza", slug: "limpieza", data: { resumen: "Servicio de prueba" } }, a);
    expect(ok.status).toBe(200);
    expect((await ess.call("a", "GET", "/servicios/limpieza")).status).toBe(404); // borrador: no público
    expect((await ess.m("a", "studioCollections.publishEntry", { id: entryId }, a)).status).toBe(200);
    expect((await ess.call("a", "GET", "/servicios/limpieza")).status).toBe(200);
  });

  it("el listado trae la ficha publicada y no cruza empresas", async () => {
    const q = () => ess.q("a", "studioCollections.publicListing", { collection: "servicios", sort: "title", maxItems: 5 }, a);
    const first = data(await q()) as { items: Array<{ title: string; linkUrl: string }> };
    expect(first.items).toMatchObject([{ title: "Limpieza", linkUrl: "/servicios/limpieza" }]);
    expect(data(await q())).toEqual(first); // segunda lectura: la caché
    expect((data(await ess.q("b", "studioCollections.publicListing", { collection: "servicios" }, b)) as { found: boolean }).found).toBe(false);
  });

  it("la otra empresa no ve ni la colección ni la ficha", async () => {
    expect((await ess.call("b", "GET", "/servicios/limpieza")).status).toBe(404);
    const list = data(await ess.q("b", "studioCollections.list", undefined, b)) as unknown[];
    expect(list).toHaveLength(0);
    const peek = await ess.q("b", "studioCollections.entry", { id: entryId }, b);
    expect(peek.status).not.toBe(200);
    const sm = await ess.call("b", "GET", "/sitemap.xml");
    expect(sm.text ?? JSON.stringify(sm.json ?? "")).not.toContain("/servicios/limpieza");
  });

  it("la ficha publicada entra en el sitemap de su empresa", async () => {
    const sm = await ess.call("a", "GET", "/sitemap.xml");
    expect(sm.text ?? "").toContain("/servicios/limpieza");
  });

  it("cambiar el slug de una ficha publicada deja un 301 al nuevo", async () => {
    const r = await ess.m("a", "studioCollections.saveEntry", { id: entryId, collectionId: colId, title: "Limpieza", slug: "limpieza-pro", data: { resumen: "Servicio de prueba" } }, a);
    expect(r.status).toBe(200);
    const old = await ess.call("a", "GET", "/servicios/limpieza");
    expect([301, 308]).toContain(old.status);
    expect((await ess.call("a", "GET", "/servicios/limpieza-pro")).status).toBe(200);
  });

  it("despublicar da 404 real y fuera del sitemap", async () => {
    expect((await ess.m("a", "studioCollections.unpublishEntry", { id: entryId }, a)).status).toBe(200);
    expect((await ess.call("a", "GET", "/servicios/limpieza-pro")).status).toBe(404);
    const sm = await ess.call("a", "GET", "/sitemap.xml");
    expect(sm.text ?? "").not.toContain("limpieza-pro");
  });

  it("un agente sin permiso de administración no gestiona colecciones", async () => {
    const ag = await ess.login("a", "agente");
    const r = await ess.m("a", "studioCollections.create", { name: "Otra", fields: [] }, ag);
    expect(r.status).not.toBe(200);
    expect(errCode(r)).toBeTruthy();
  });

  it("borrar la colección exige confirmar el nombre y limpia sus fichas", async () => {
    const no = await ess.m("a", "studioCollections.deleteCollection", { id: colId, confirmName: "otro" }, a);
    expect(no.status).not.toBe(200);
    expect((await ess.m("a", "studioCollections.deleteCollection", { id: colId, confirmName: "Servicios" }, a)).status).toBe(200);
    const left = await ess.sql("a", "SELECT COUNT(*) AS n FROM studio_collection_entries");
    expect(Number(left[0].n)).toBe(0);
  });
});
