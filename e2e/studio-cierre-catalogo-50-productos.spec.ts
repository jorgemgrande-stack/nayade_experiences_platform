/**
 * Cierre de Studio · #1440: un bloque «Productos» de una categoría con más de 50 productos debe enseñarlos todos (también
 * los que quedan después de los 50 primeros) y filtrar bien por categoría. En una empresa de LABORATORIO con administrador
 * efímero. Los productos son FICTICIOS («QA55 …») y se crean por la API del administrador (`products.create`); la página es
 * «qa-e2e-cat-…». Todo se retira y se borra al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-cierre-catalogo-50-productos.spec.ts
 *
 * Las credenciales solo se leen del entorno. Sin ellas, la prueba se omite.
 */
import { test, expect, type Page } from "@playwright/test";
import { createBlock } from "../shared/pageBlocks";
import { BASE, HAS_ENV, createPage, dispose, login, rnd, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure", viewport: { width: 1440, height: 900 } });
test.setTimeout(600_000);

const BIG = 55;
const SMALL = 4;
const pad = (n: number) => String(n).padStart(3, "0");

async function must(r: { status: number; error?: string; raw?: string; data?: any }, what: string) {
  expect(r.status, `${what}: ${r.error ?? r.raw ?? ""}`).toBe(200);
  return r.data;
}

test("#1440: categoría con 55 productos, bloque «Productos» muestra todos y filtra por categoría", async ({ page }) => {
  await login(page);
  const tag = "QA55" + rnd().toUpperCase();
  const catBig = `qa55-grande-${rnd()}`;
  const catSmall = `qa55-pequena-${rnd()}`;
  const productIds: number[] = [];
  let catBigId = 0, catSmallId = 0, locId = 0;
  const slugs: string[] = [];

  try {
    // Datos ficticios: dos categorías, una sede y los productos. Los de la categoría pequeña se crean ANTES, para que
    // en el catálogo general ocupen los primeros puestos y los de la grande caigan más allá del 50.º.
    catSmallId = (await must(await trpc(page, "products.createCategory", { slug: catSmall, name: `${tag} Pequeña`, sortOrder: 0 }), "crear categoría pequeña")).id;
    catBigId = (await must(await trpc(page, "products.createCategory", { slug: catBig, name: `${tag} Grande`, sortOrder: 0 }), "crear categoría grande")).id;
    locId = (await must(await trpc(page, "products.createLocation", { slug: `qa55-sede-${rnd()}`, name: `${tag} Sede` }), "crear sede")).id;
    const mk = async (cat: number, slug: string, title: string) => {
      const d = await must(await trpc(page, "products.create", { slug, title, shortDescription: "Producto ficticio de laboratorio", categoryId: cat, locationId: locId, basePrice: "10", isPublished: true, isActive: true }), `crear producto ${title}`);
      productIds.push(d.id);
    };
    for (let i = 1; i <= SMALL; i++) await mk(catSmallId, `${tag.toLowerCase()}-s-${pad(i)}`, `${tag} S${pad(i)}`);
    for (let i = 1; i <= BIG; i++) await mk(catBigId, `${tag.toLowerCase()}-g-${pad(i)}`, `${tag} G${pad(i)}`);
    console.log(`[catalogo] creados ${productIds.length} productos ficticios (${SMALL} en la pequeña, ${BIG} en la grande)`);

    // La API pública, con el límite máximo de 50 por petición, no puede devolver los 55 de una vez: debe haber segunda página
    const pub = async (offset: number) => (await trpc(page, "public.getExperiences", { categorySlug: catBig, limit: 50, offset, includeSoldOut: true }, "GET"));
    const p1 = await pub(0), p2 = await pub(50);
    expect(p1.status, p1.error).toBe(200);
    expect(p2.status, p2.error).toBe(200);
    console.log(`[catalogo] API pública categoría grande: página 1 = ${p1.data?.length}, página 2 = ${p2.data?.length}`);
    expect(p1.data?.length).toBe(50);
    expect(p2.data?.length).toBe(BIG - 50);

    // Páginas con un bloque «Productos» por categoría (límite «todos» y límite 12)
    const block = (cat: string, limit: "all" | "12", id: string) => ({ ...createBlock("products"), id, data: { ...createBlock("products").data, title: `${tag} ${cat === catBig ? "grande" : "pequena"} ${limit}`, categorySlug: cat, limit, layout: "grid" } });
    const mkPage = async (title: string, blocks: unknown[]) => {
      const p = await createPage(page, title, blocks, "qa-e2e-cat-");
      slugs.push(p.slug);
      expect(p.save.status, p.save.error ?? p.save.raw).toBe(200);
      const pb = await trpc(page, "cms.publishPage", { slug: p.slug });
      expect(pb.status, pb.error ?? pb.raw).toBe(200);
      return p.slug;
    };
    const slugAll = await mkPage(`${tag} grande todos`, [block(catBig, "all", "pa")]);
    const slugSmall = await mkPage(`${tag} pequena`, [block(catSmall, "all", "pb")]);
    const slug12 = await mkPage(`${tag} grande 12`, [block(catBig, "12", "pc")]);

    const names = async (slug: string) => {
      const r = await page.goto("/" + slug, { waitUntil: "domcontentloaded" });
      expect(r?.status()).toBe(200);
      await expect(page.locator("[data-testid='bloque-productos']")).toBeVisible({ timeout: 60_000 });
      await expect.poll(async () => page.getByText(new RegExp(`^${tag} [GS]\\d{3}$`)).count(), { timeout: 60_000 }).toBeGreaterThan(0);
      await page.waitForTimeout(4000);
      const all = await page.getByText(new RegExp(`^${tag} [GS]\\d{3}$`)).allInnerTexts();
      return [...new Set(all.map((t) => t.trim()))].sort();
    };

    // 1) Categoría grande con «todos»: los 55, incluidos los posteriores al 50.º
    const big = await names(slugAll);
    console.log(`[catalogo] bloque «todos» de la categoría grande muestra ${big.length} productos; último = ${big[big.length - 1]}`);
    expect(big.filter((n) => / G\d{3}$/.test(n)).length, "productos de la categoría grande visibles").toBe(BIG);
    for (const i of [49, 50, 51, 52, 53, 54, 55]) expect(big, `producto G${pad(i)} (posterior al 50.º)`).toContain(`${tag} G${pad(i)}`);
    expect(big.filter((n) => / S\d{3}$/.test(n)), "no debe colarse ningún producto de la otra categoría").toEqual([]);

    // 2) Categoría pequeña: solo sus productos, ninguno de la grande
    const small = await names(slugSmall);
    expect(small).toEqual(Array.from({ length: SMALL }, (_, i) => `${tag} S${pad(i + 1)}`));

    // 3) Límite 12: exactamente 12 y todos de la categoría
    const twelve = await names(slug12);
    expect(twelve.length).toBe(12);
    expect(twelve.every((n) => / G\d{3}$/.test(n))).toBe(true);
  } finally {
    for (const s of slugs) await dispose(page, s);
    for (const id of productIds) await trpc(page, "products.hardDelete", { id }).catch(() => undefined);
    if (catBigId) await trpc(page, "products.hardDeleteCategory", { id: catBigId }).catch(() => undefined);
    if (catSmallId) await trpc(page, "products.hardDeleteCategory", { id: catSmallId }).catch(() => undefined);
    if (locId) await trpc(page, "products.hardDeleteLocation", { id: locId }).catch(() => undefined);
  }
});
