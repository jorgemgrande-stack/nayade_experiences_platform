/**
 * CAP-03 · Colecciones y fichas dinámicas de Elephant Studio, en una empresa de LABORATORIO con administrador efímero.
 * Crea una colección «qa-e2e-…» con datos SINTÉTICOS, publica una ficha, comprueba la ruta pública, la lista, el 301 al
 * cambiar el slug, el 404 al despublicar y el sitemap. Retira todo al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-colecciones.spec.ts
 */
import { test, expect } from "@playwright/test";
import { BASE, HAS_ENV, login, rnd, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure", viewport: { width: 1440, height: 900 } });
test.setTimeout(180_000);

test("colecciones: crear, publicar, listar, renombrar (301), despublicar (404) y sitemap", async ({ page, request }) => {
  await login(page);
  const tag = rnd();
  const prefix = `qa-e2e-${tag}`;
  let colId = 0;
  let name = `QA ${tag}`;
  try {
    // Pantalla de gestión accesible
    await page.goto("/admin/cms/colecciones");
    await expect(page.getByRole("heading").first()).toBeVisible({ timeout: 30_000 });

    const c = await trpc(page, "studioCollections.create", {
      name, prefix, schemaType: "service",
      fields: [{ label: "Resumen", type: "text", key: "resumen", required: true }, { label: "Precio", type: "price", key: "precio" }],
    });
    expect(c.status, c.error ?? c.raw).toBe(200);
    colId = c.data.id;

    // Faltan datos obligatorios: se rechaza
    const bad = await trpc(page, "studioCollections.saveEntry", { collectionId: colId, title: "Ficha uno", data: {} });
    expect(bad.status).not.toBe(200);

    const e = await trpc(page, "studioCollections.saveEntry", { collectionId: colId, title: "Ficha uno", slug: "ficha-uno", data: { resumen: "Texto sintético" } });
    expect(e.status, e.error ?? e.raw).toBe(200);
    const entryId = e.data.id;

    // Borrador: 404 real
    expect((await request.get(`/${prefix}/ficha-uno`)).status()).toBe(404);

    const p = await trpc(page, "studioCollections.publishEntry", { id: entryId });
    expect(p.status, p.error ?? p.raw).toBe(200);
    const pub = await request.get(`/${prefix}/ficha-uno`);
    expect(pub.status()).toBe(200);

    // Lista pública (bloque collection_list)
    const list = await trpc(page, "studioCollections.publicListing", { collection: c.data.slug }, "GET");
    expect(list.status, list.error ?? list.raw).toBe(200);
    expect(JSON.stringify(list.data)).toContain("Ficha uno");

    // Sitemap
    const sm = await request.get("/sitemap.xml");
    expect(await sm.text()).toContain(`/${prefix}/ficha-uno`);

    // Cambio de slug: 301 desde el antiguo
    const r = await trpc(page, "studioCollections.saveEntry", { id: entryId, collectionId: colId, title: "Ficha uno", slug: "ficha-dos", data: { resumen: "Texto sintético" } });
    expect(r.status, r.error ?? r.raw).toBe(200);
    const old = await request.get(`/${prefix}/ficha-uno`, { maxRedirects: 0 });
    expect([301, 308]).toContain(old.status());
    expect((await request.get(`/${prefix}/ficha-dos`)).status()).toBe(200);

    // Despublicar: 404 y fuera del sitemap
    const u = await trpc(page, "studioCollections.unpublishEntry", { id: entryId });
    expect(u.status, u.error ?? u.raw).toBe(200);
    expect((await request.get(`/${prefix}/ficha-dos`)).status()).toBe(404);
    expect(await (await request.get("/sitemap.xml")).text()).not.toContain(`/${prefix}/ficha-dos`);
  } finally {
    if (colId) await trpc(page, "studioCollections.deleteCollection", { id: colId, confirmName: name }).catch(() => undefined);
  }
});
