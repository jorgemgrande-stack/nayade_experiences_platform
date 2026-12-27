/**
 * CAP-20 · bloques globales vinculados. Laboratorio con administrador efímero (no se ejecuta en local):
 * crea un global, lo publica, enlaza dos páginas, comprueba que la web pública muestra el contenido publicado, que cambiar el global exige
 * confirmar el alcance, que retirarlo no rompe las páginas y que se limpia todo al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-bloques-globales.spec.ts
 */
import { test, expect, type Page } from "@playwright/test";
import { BASE, HAS_ENV, createPage, dispose, login, rnd, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(300_000);
test.use({ trace: "off", video: "off", screenshot: "only-on-failure", baseURL: BASE || undefined });

const text = (id: string, title: string) => ({ id, type: "text", data: { title, html: `<p>${title}</p>`, align: "left" } });
const ref = (id: string, key: string) => ({ id, type: "global_ref", data: { globalKey: key, accent: "auto" } });

test("global vinculado: publicar, alcance con confirmación, retirar sin romper y desvincular", async ({ page }: { page: Page }) => {
  await login(page);
  const tag = rnd();
  const marca1 = `Global-v1-${tag}`, marca2 = `Global-v2-${tag}`;
  const slugs: string[] = [];
  let gid = 0, key = "";
  try {
    const c = await trpc(page, "studioGlobalBlocks.create", { name: `QA global ${tag}`, category: "cta", blocks: [text("g1", marca1)] });
    expect(c.status, c.error ?? c.raw).toBe(200);
    gid = c.data.id; key = c.data.key;

    const a = await createPage(page, "QA global A", [text("a1", "Página A"), ref("ra", key)], "qa-e2e-glob-");
    const b = await createPage(page, "QA global B", [text("b1", "Página B"), ref("rb", key)], "qa-e2e-glob-");
    slugs.push(a.slug, b.slug);

    // Con el global sin publicar, la página no se publica y se explica el motivo
    const bloqueada = await trpc(page, "cms.publishPage", { slug: a.slug });
    expect(bloqueada.status).toBe(400);

    expect((await trpc(page, "studioGlobalBlocks.publish", { id: gid })).status).toBe(200);
    for (const s of slugs) expect((await trpc(page, "cms.publishPage", { slug: s })).status).toBe(200);

    for (const s of slugs) {
      await page.goto("/" + s, { waitUntil: "domcontentloaded" });
      await expect(page.locator("body")).toContainText(marca1, { timeout: 60_000 });
    }

    // Cambiar el global: el alcance muestra las dos páginas y se exige confirmarlo
    const g = await trpc(page, "studioGlobalBlocks.get", { id: gid }, "GET");
    await trpc(page, "studioGlobalBlocks.saveDraft", { id: gid, expectedVersion: g.data.version, blocks: [text("g1", marca2)] });
    const scope = await trpc(page, "studioGlobalBlocks.scope", { id: gid }, "GET");
    expect(scope.data.livePages.length).toBe(2);
    expect((await trpc(page, "studioGlobalBlocks.publish", { id: gid })).status).toBe(412);
    expect((await trpc(page, "studioGlobalBlocks.publish", { id: gid, confirmLivePages: 2 })).status).toBe(200);
    for (const s of slugs) {
      await page.goto("/" + s, { waitUntil: "domcontentloaded" });
      await expect(page.locator("body")).toContainText(marca2, { timeout: 60_000 });
      await expect(page.locator("body")).not.toContainText(marca1);
    }

    // Editor: el panel «Globales» de la biblioteca lista el global y el lienzo marca el bloque vinculado
    await page.goto(`/admin/studio/${a.slug}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByText(`QA global ${tag}`).first()).toBeVisible({ timeout: 90_000 });

    // Retirado: ninguna página se rompe y el global no se ve
    expect((await trpc(page, "studioGlobalBlocks.unpublish", { id: gid, confirmLivePages: 2 })).status).toBe(200);
    await page.goto("/" + b.slug, { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toContainText("Página B");
    await expect(page.locator("body")).not.toContainText(marca2);

    // Desvincular en todas: el contenido pasa a ser copia propia y el global desaparece
    expect((await trpc(page, "studioGlobalBlocks.publish", { id: gid, confirmLivePages: 2 })).status).toBe(200);
    expect((await trpc(page, "studioGlobalBlocks.remove", { id: gid })).status).toBe(412);
    expect((await trpc(page, "studioGlobalBlocks.remove", { id: gid, unlinkAll: true, confirmLivePages: 2 })).status).toBe(200);
    gid = 0;
    await page.goto("/" + b.slug, { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toContainText(marca2);
  } finally {
    if (gid) await trpc(page, "studioGlobalBlocks.remove", { id: gid, unlinkAll: true, confirmLivePages: 2 }).catch(() => undefined);
    for (const s of slugs) await dispose(page, s).catch(() => undefined);
  }
});
