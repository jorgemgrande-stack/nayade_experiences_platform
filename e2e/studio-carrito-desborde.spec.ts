/**
 * Diagnostico del cajon fijo del carrito de la web publica: ¿amplia el scroll horizontal?
 * Pagina de laboratorio publicada («qa-e2e-…», solo bloques de texto, sin comparador) y la home.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-carrito-desborde.spec.ts
 *
 * Mide scrollWidth/clientWidth a 390, 768 y 1366 px con el cajon cerrado y abierto, lista los elementos que
 * sobresalen y repite la medida con el cajon retirado (contrafactual). Las credenciales solo se leen del entorno.
 */
import { test, expect, type Page } from "@playwright/test";
import { BASE, HAS_ENV, createPage, dispose, login, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(240_000);

const text = (id: string, t: string) => ({ id, type: "text", data: { title: "", html: `<p>${t}</p>`, align: "left" }, style: { hideOn: [] } });
const BLOCKS = [text("t1", "Primer bloque de laboratorio"), text("t2", "Segundo bloque de laboratorio"), text("t3", "Tercer bloque de laboratorio")];

/** Medida de la pagina y de lo que sobresale por la derecha, separando lo que va dentro de un ancestro fijo. */
const measure = (p: Page) => p.evaluate(() => {
  const de = document.documentElement;
  const vw = window.innerWidth;
  const over: string[] = [];
  for (const el of Array.from(document.body.querySelectorAll("*"))) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.right <= vw + 1) continue;
    const fixedAnc = el.closest(".fixed");
    const cs = getComputedStyle(el);
    over.push(`${el.tagName.toLowerCase()}.${String(el.getAttribute("class") ?? "").slice(0, 70)} right=${Math.round(r.right)} pos=${cs.position} fixedAnc=${!!fixedAnc}`);
    if (over.length >= 8) break;
  }
  return { vw, scrollWidth: de.scrollWidth, clientWidth: de.clientWidth, bodyScrollWidth: document.body.scrollWidth, delta: de.scrollWidth - de.clientWidth, over };
});

/** Ancestros del cajon con propiedades que lo convierten en bloque contenedor de lo fijo o que recortan. */
const drawerChain = (p: Page) => p.evaluate(() => {
  const d = Array.from(document.querySelectorAll("div.fixed")).find((e) => /max-w-md/.test(e.className));
  if (!d) return "cajon no encontrado";
  const out: string[] = [];
  for (let e: Element | null = d; e && e !== document.documentElement; e = e.parentElement) {
    const cs = getComputedStyle(e);
    out.push(`${e.tagName.toLowerCase()}[transform=${cs.transform}|filter=${cs.filter}|contain=${cs.contain}|overflowX=${cs.overflowX}|will=${cs.willChange}|persp=${cs.perspective}]`);
  }
  return out.join(" < ");
});

async function run(page: Page, where: string, notes: string[]) {
  for (const w of [390, 768, 1366]) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(400);
    const closed = await measure(page);
    notes.push(`${where} ${w} cerrado: ${JSON.stringify(closed)}`);
    // Abrir: el boton del carrito solo existe si la web tiene tienda
    const btn = page.locator('button[aria-label*="arrito" i], a[aria-label*="arrito" i]').first();
    let opened = "sin boton de carrito";
    if (await btn.isVisible().catch(() => false)) {
      await btn.click().catch(() => undefined);
      await page.waitForTimeout(600);
      opened = JSON.stringify(await measure(page));
      await page.keyboard.press("Escape").catch(() => undefined);
    }
    notes.push(`${where} ${w} abierto: ${opened}`);
    // Contrafactual: sin el cajon ni su velo
    const without = await page.evaluate(() => {
      const hidden: HTMLElement[] = [];
      document.querySelectorAll<HTMLElement>("div.fixed").forEach((e) => { if (/max-w-md/.test(e.className) || /inset-0/.test(e.className)) { e.dataset.prevDisplay = e.style.display; e.style.display = "none"; hidden.push(e); } });
      const r = { scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, hidden: hidden.length };
      hidden.forEach((e) => { e.style.display = e.dataset.prevDisplay ?? ""; });
      return r;
    });
    notes.push(`${where} ${w} sin cajon: ${JSON.stringify(without)}`);
  }
}

test("Carrito: el cajon fijo no debe ampliar el scroll horizontal (diagnostico)", async ({ page, browser }) => {
  await login(page);
  const { slug, save } = await createPage(page, "QA e2e carrito desborde", BLOCKS);
  const notes: string[] = [];
  try {
    expect(save.status, save.error ?? save.raw).toBe(200);
    expect((await trpc(page, "cms.publishPage", { slug })).status).toBe(200);
    const anon = await browser.newContext({ baseURL: BASE, viewport: { width: 1366, height: 900 } });
    try {
      const pub = await anon.newPage();
      for (const [where, path] of [["pagina", "/" + slug], ["home", "/"]] as const) {
        await pub.goto(path, { waitUntil: "domcontentloaded" });
        await pub.waitForTimeout(2000);
        notes.push(`${where} cadena: ${await drawerChain(pub)}`);
        await run(pub, where, notes);
      }
    } finally { await anon.close(); }
  } finally {
    await dispose(page, slug);
  }
  for (const n of notes) { console.log("[carrito] " + n); test.info().annotations.push({ type: "carrito", description: n.slice(0, 900) }); }
  // El diagnostico no falla por el desborde: lo informa. Solo se exige haber medido.
  expect(notes.length).toBeGreaterThan(6);
});
