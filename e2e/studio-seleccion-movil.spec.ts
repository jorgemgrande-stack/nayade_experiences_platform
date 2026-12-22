/**
 * Elephant Studio · selección y edición en el lienzo con TOQUE y con clic (emulación móvil; no es un dispositivo físico).
 * Pregunta: ¿puede un usuario táctil seleccionar un bloque del lienzo, llegar a su inspector y editarlo (texto, imagen, enlace)?
 * Es una prueba de OBSERVACIÓN: registra lo que ocurre (no falla por el resultado) y lo guarda en OUT_DIR/e2e-specs.
 * Empresa de LABORATORIO con administrador efímero; crea una página «qa-e2e-selmov-…» y la borra al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-seleccion-movil.spec.ts
 *
 * El toque es REAL a nivel de pantalla (page.touchscreen.tap en las coordenadas del elemento del iframe), como un dedo:
 * no pasa por la comprobación de «accionable» de Playwright, de modo que si algo tapa el bloque (p. ej. la cortina de un
 * cajón) el toque cae sobre lo que haya encima, igual que en un dispositivo. Las credenciales solo se leen del entorno.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type BrowserContext, type Frame, type Page } from "@playwright/test";
import { createBlock } from "../shared/pageBlocks";
import { BASE, HAS_ENV, canvasReady, createPage, dismissGuide, dispose, login } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(420_000);

function outPath(name: string): string {
  const base = process.env.OUT_DIR ? join(process.env.OUT_DIR, "e2e-specs") : test.info().outputPath(".");
  mkdirSync(base, { recursive: true });
  return join(base, name);
}

const COMBOS = [
  { w: 360, h: 740, how: "tap", touch: true },
  { w: 390, h: 844, how: "tap", touch: true },
  { w: 1024, h: 768, how: "click", touch: false },
] as const;

const blocks = (tag: string) => [
  { ...createBlock("text"), id: "t1", data: { title: "", align: "left", html: `<p>${tag} texto con <a href="/contacto">un enlace</a> y más palabras para tocar.</p>` } },
  { ...createBlock("image"), id: "i1", data: { ...createBlock("image").data, url: "/brand/dominio-banner.webp", alt: "Banner de laboratorio", caption: "Pie de foto" } },
  { ...createBlock("carousel"), id: "c1", data: { title: "Galería", images: [1, 2, 3, 4].map((i) => ({ url: "/brand/elephant-mark.png", alt: `Foto ${i}` })), perView: "2", autoplay: "off", lightbox: "off" } },
  { ...createBlock("button"), id: "b1" },
  { ...createBlock("form"), id: "f1" },
  { ...createBlock("text"), id: "t9", data: { title: "", align: "left", html: `<p>${tag} cierre</p>` } },
];

let setup: { slug: string; tag: string; storageState: Awaited<ReturnType<BrowserContext["storageState"]>> } | null = null;
const results: Record<string, unknown> = {};

test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE });
  const page = await ctx.newPage();
  await login(page);
  const tag = "QA selmov " + Math.random().toString(36).slice(2, 6);
  const c = await createPage(page, `${tag} pagina`, blocks(tag), "qa-e2e-selmov-");
  expect(c.save.status, c.save.error).toBe(200);
  setup = { slug: c.slug, tag, storageState: await ctx.storageState() };
  await ctx.close();
});

test.afterAll(async ({ browser }) => {
  if (setup) {
    const ctx = await browser.newContext({ baseURL: BASE, storageState: setup.storageState });
    const page = await ctx.newPage();
    await page.goto("/admin");
    await dispose(page, setup.slug);
    await ctx.close();
  }
  writeFileSync(outPath("studio-seleccion-movil.json"), JSON.stringify(results, null, 1));
});

const canvasOf = (page: Page): Frame | undefined => page.frames().find((f) => f !== page.mainFrame());

/** Estado visible del editor: lo que vería el usuario. */
async function observe(page: Page) {
  const parent = await page.evaluate(() => {
    const vis = (el: Element | null) => { if (!el) return false; const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
    const insp = document.querySelector("aside[aria-label='Inspector']");
    const crumb = insp?.querySelector("nav[aria-label='Dónde estás'] span:last-child");
    const opts = Array.from(document.querySelectorAll("button")).find((b) => /^Opciones de «/.test((b.textContent || "").trim()));
    const left = document.querySelector("[role=tab][aria-selected]");
    return {
      inspectorAbierto: vis(insp),
      inspectorBloque: crumb ? (crumb.textContent || "").trim() : null,
      inspectorNadaSeleccionado: !!insp && /No hay nada seleccionado/.test(insp.textContent || ""),
      botonOpciones: opts ? (opts.textContent || "").trim().slice(0, 60) : null,
      panelIzquierdoAbierto: vis(left),
      cortina: vis(document.querySelector("button[aria-hidden='true'].absolute.inset-0")),
      url: location.pathname,
    };
  });
  const fr = canvasOf(page);
  const canvas = fr
    ? await fr.evaluate(() => {
        const a = document.activeElement as HTMLElement | null;
        const tb = document.querySelector("[role=toolbar][aria-label^='Acciones de']");
        const sel = window.getSelection();
        return {
          urlLienzo: location.pathname + location.search,
          barraAcciones: tb ? tb.getAttribute("aria-label") : null,
          enfocado: a ? { tag: a.tagName.toLowerCase(), parte: a.getAttribute("data-part"), editable: a.isContentEditable } : null,
          seleccionTexto: sel ? sel.toString().slice(0, 40) : "",
          scrollY: Math.round(window.scrollY),
        };
      }).catch((e) => ({ error: String(e).slice(0, 120) }))
    : { error: "sin iframe" };
  return { ...parent, lienzo: canvas };
}

/** Centro (o esquina) de un elemento del iframe, en coordenadas de pantalla, tras traerlo a la vista. */
async function point(page: Page, sel: string, where: "center" | "corner" | "start" = "center") {
  const fr = canvasOf(page)!;
  const loc = fr.locator(sel).first();
  await loc.evaluate((e) => (e as HTMLElement).scrollIntoView({ block: "center" })).catch(() => undefined);
  await page.waitForTimeout(250);
  const box = await loc.boundingBox();
  if (!box) throw new Error("sin caja: " + sel);
  const x = where === "corner" ? box.x + 14 : where === "start" ? box.x + Math.min(20, box.width / 2) : box.x + box.width / 2;
  const y = where === "corner" ? box.y + 10 : box.y + box.height / 2;
  const top = await page.evaluate(([px, py]) => {
    const e = document.elementFromPoint(px, py) as HTMLElement | null;
    return e ? e.tagName.toLowerCase() + (e.getAttribute("aria-hidden") === "true" ? "[cortina]" : "") : null;
  }, [x, y] as [number, number]);
  return { x: Math.round(x), y: Math.round(y), bajoElDedo: top };
}

async function press(page: Page, how: "tap" | "click", x: number, y: number) {
  if (how === "tap") await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

for (const c of COMBOS) {
  const name = `${c.w}px ${c.how}`;
  test.describe(`Selección · ${name}`, () => {
    let ctx: BrowserContext;
    let page: Page;
    test.beforeEach(async ({ browser }) => {
      ctx = await browser.newContext({ baseURL: BASE, storageState: setup!.storageState, viewport: { width: c.w, height: c.h }, isMobile: c.w <= 768, hasTouch: c.touch, deviceScaleFactor: c.w <= 768 ? 2 : 1 });
      page = await ctx.newPage();
    });
    test.afterEach(async () => { await ctx.close(); });

    const open = async () => {
      await page.goto("/admin/studio/" + setup!.slug, { waitUntil: "domcontentloaded" });
      await dismissGuide(page);
      await canvasReady(page, 4, 90_000);
      await dismissGuide(page);
      await page.waitForTimeout(1500);
    };

    const TARGETS: Array<[string, string, "center" | "corner" | "start"]> = [
      ["texto-esquina", "[data-studio-block=t1]", "corner"],
      ["texto-parrafo", "[data-studio-block=t1] p", "start"],
      ["texto-enlace", "[data-studio-block=t1] a", "center"],
      ["imagen", "[data-studio-block=i1] img", "center"],
      ["boton-esquina", "[data-studio-block=b1]", "corner"],
      ["boton-contenido", "[data-studio-block=b1] a, [data-studio-block=b1] button", "center"],
      ["carrusel", "[data-studio-block=c1]", "center"],
    ];

    test(`objetivos: ${name}`, async () => {
      test.skip(true, "ya medido en el run anterior");
      await open();
      const out: Record<string, unknown> = { inicial: await observe(page) };
      for (const [id, sel, where] of TARGETS) {
        await open();
        const p = await point(page, sel, where);
        await press(page, c.how, p.x, p.y);
        await page.waitForTimeout(900);
        const first = await observe(page);
        // Segundo toque en el mismo sitio (con el bloque ya seleccionado): ¿entra en edición o navega?
        const p2 = await point(page, sel, where).catch(() => p);
        await press(page, c.how, p2.x, p2.y);
        await page.waitForTimeout(900);
        const second = await observe(page);
        out[id] = { punto: p, primero: first, segundo: second };
        console.log(`[selmov] ${name} ${id} ` + JSON.stringify({ bajoElDedo: p.bajoElDedo, insp1: first.inspectorAbierto, bloque1: first.inspectorBloque, nada1: first.inspectorNadaSeleccionado, opciones1: first.botonOpciones, barra1: first.lienzo && (first as any).lienzo.barraAcciones, bloque2: second.inspectorBloque, enf2: (second as any).lienzo?.enfocado, url2: (second as any).lienzo?.urlLienzo, pagina2: second.url }));
      }
      results[`objetivos ${name}`] = out;
    });

    test(`flujos: ${name}`, async () => {
      await open();
      const out: Record<string, unknown> = {};
      results[`flujos ${name}`] = out;
      const step = async (k: string, fn: () => Promise<unknown>) => {
        try { out[k] = await fn(); } catch (e: any) { out[k] = { error: String(e?.message ?? e).split("\n")[0].slice(0, 200) }; }
        console.log(`[selmov] ${name} flujo ${k} ` + JSON.stringify(out[k]).slice(0, 2500));
      };
      const insp = page.locator("aside[aria-label='Inspector']");
      const controls = async () => insp.evaluate((a) => Array.from(a.querySelectorAll("button,[role=combobox],[role=tab],input,textarea,select")).map((e) => ((e.getAttribute("aria-label") || e.getAttribute("placeholder") || e.textContent || "").trim().slice(0, 28))).filter(Boolean).slice(0, 40)).catch(() => []);

      // F1: tocar el bloque y llegar a su inspector (botón flotante «Opciones», o el icono de la barra superior)
      await step("F1 toque en texto y camino al inspector", async () => {
        const p = await point(page, "[data-studio-block=t1]", "corner");
        await press(page, c.how, p.x, p.y);
        await page.waitForTimeout(800);
        const tras = await observe(page);
        let via = "ya abierto";
        if (!tras.inspectorAbierto) {
          const opt = page.getByRole("button", { name: /^Opciones de «/ });
          if (await opt.isVisible().catch(() => false)) { const b = await opt.boundingBox(); await press(page, c.how, b!.x + b!.width / 2, b!.y + b!.height / 2); via = "boton Opciones"; }
          else { const b = await page.getByRole("button", { name: "Mostrar inspector" }).boundingBox(); await press(page, c.how, b!.x + b!.width / 2, b!.y + b!.height / 2); via = "icono Mostrar inspector"; }
          await page.waitForTimeout(800);
        }
        return { tras, via, despues: await observe(page), controles: await controls() };
      });

      // F2: la selección persiste al abrir el panel izquierdo y volver al inspector
      await step("F2 persistencia al abrir panel izquierdo", async () => {
        const izq = page.getByRole("button", { name: /Mostrar panel izquierdo|Ocultar panel izquierdo/ });
        if (/Mostrar/.test((await izq.getAttribute("aria-label")) ?? "")) { const b = (await izq.boundingBox())!; await press(page, c.how, b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(700); }
        const conIzquierdo = await observe(page);
        const ins = page.getByRole("button", { name: /Mostrar inspector|Ocultar inspector/ });
        if (/Mostrar/.test((await ins.getAttribute("aria-label")) ?? "")) { const b = (await ins.boundingBox())!; await press(page, c.how, b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(700); }
        return { conIzquierdo, alVolverAlInspector: await observe(page) };
      });

      // F3: el botón «Editar» de la barra del bloque (dentro del lienzo) abre el inspector
      await step("F3 boton Editar de la barra del bloque", async () => {
        await open();
        const p = await point(page, "[data-studio-block=i1] img", "center");
        await press(page, c.how, p.x, p.y);
        await page.waitForTimeout(800);
        const antes = await observe(page);
        const fr = canvasOf(page)!;
        const ed = fr.locator("[role=toolbar][aria-label^='Acciones de'] button[aria-label^='Editar']").first();
        const visible = await ed.isVisible().catch(() => false);
        let tam = null as any;
        if (visible) {
          await ed.evaluate((e) => (e as HTMLElement).scrollIntoView({ block: "center" })).catch(() => undefined);
          const b = (await ed.boundingBox())!;
          tam = { w: Math.round(b.width), h: Math.round(b.height) };
          await press(page, c.how, b.x + b.width / 2, b.y + b.height / 2);
          await page.waitForTimeout(900);
        }
        return { antes, botonEditarVisible: visible, tam, despues: await observe(page), controlesImagen: await controls() };
      });

      // F4: edición en línea con toque: primero se selecciona el bloque, luego se vuelve a medir el párrafo (el bloque
      // seleccionado muestra el campo de título y desplaza el texto) y se toca dos veces
      await step("F4 edicion en linea del texto (doble toque)", async () => {
        await open();
        const fr = canvasOf(page)!;
        const antesDelTexto = await fr.locator("[data-studio-block=t9] p").first().innerText();
        const p = await point(page, "[data-studio-block=t9] p", "start");
        await press(page, c.how, p.x, p.y);
        await page.waitForTimeout(900);
        const unToque = await observe(page);
        const p2 = await point(page, "[data-studio-block=t9] p", "start");
        await press(page, c.how, p2.x, p2.y);
        await page.waitForTimeout(900);
        const segundoToque = await observe(page);
        const editable = !!(segundoToque as any).lienzo?.enfocado?.editable;
        let textoTras = null as string | null;
        let teclado = "no";
        if (editable) {
          await page.keyboard.type(" EDITADO", { delay: 20 });
          teclado = await fr.evaluate(() => (document.activeElement as HTMLElement | null)?.innerText ?? "").catch(() => "?");
          const b = (await page.getByRole("button", { name: /Mostrar inspector|Ocultar inspector/ }).boundingBox())!;
          await press(page, c.how, b.x + b.width / 2, b.y + b.height / 2); // fuera del texto: confirma
          await page.waitForTimeout(1200);
          textoTras = await fr.locator("[data-studio-block=t9] p").first().innerText().catch(() => null);
        }
        return { antesDelTexto, puntoPrimero: p, puntoSegundo: p2, unToqueEnfocado: (unToque as any).lienzo?.enfocado, segundoToque: (segundoToque as any).lienzo?.enfocado, editable, tecladoVisto: teclado, textoTras };
      });

      // F5: botón: inspector con «A dónde lleva»; imagen: controles de sustitución
      await step("F5 boton: inspector y enlace", async () => {
        await open();
        const p = await point(page, "[data-studio-block=b1]", "corner");
        await press(page, c.how, p.x, p.y);
        await page.waitForTimeout(800);
        if (!(await insp.isVisible().catch(() => false))) {
          const b = (await page.getByRole("button", { name: /Mostrar inspector/ }).boundingBox())!;
          await press(page, c.how, b.x + b.width / 2, b.y + b.height / 2);
          await page.waitForTimeout(800);
        }
        const combo = insp.getByRole("combobox", { name: "A dónde lleva" });
        return { estado: await observe(page), comboVisible: await combo.isVisible().catch(() => false), controles: await controls() };
      });
    });
  });
}

// Réplica de la secuencia de «studio-revision-responsive»: clic en (14,10), inspector, Escape, siguiente estado
test.describe("Réplica del spec de revisión responsive a 390 px", () => {
  test.skip(true, "ya medido en el run anterior");
  test("secuencia t1, f1, b1 con click del localizador", async ({ browser }) => {
    const ctx = await browser.newContext({ baseURL: BASE, storageState: setup!.storageState, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const out: Record<string, unknown> = {};
    results["replica"] = out;
    try {
      await page.goto("/admin/studio/" + setup!.slug, { waitUntil: "domcontentloaded" });
      await dismissGuide(page);
      const fr = await canvasReady(page, 4, 90_000);
      await dismissGuide(page);
      await page.waitForTimeout(1500);
      const INSPECTOR = "aside[aria-label='Inspector']";
      const ensureInspector = async () => {
        if (await page.locator(INSPECTOR).isVisible().catch(() => false)) return "ya";
        await page.getByRole("button", { name: "Mostrar inspector" }).click({ timeout: 15_000 });
        await expect(page.locator(INSPECTOR)).toBeVisible({ timeout: 15_000 });
        return "abierto";
      };
      const selectBlock = async (id: string) => {
        const g = page.getByRole("button", { name: "Ocultar panel izquierdo" });
        if (await g.isVisible().catch(() => false)) await g.click();
        await fr.locator(`[data-studio-block="${id}"]`).first().evaluate((e) => (e as HTMLElement).scrollIntoView({ block: "center" })).catch(() => undefined);
        await page.waitForTimeout(250);
        const antes = await observe(page);
        let click = "ok";
        try { await fr.locator(`[data-studio-block="${id}"]`).first().click({ position: { x: 14, y: 10 }, timeout: 20_000 }); } catch (e: any) { click = String(e.message).split("\n").slice(0, 3).join(" | ").slice(0, 300); }
        await page.waitForTimeout(500);
        const trasClic = await observe(page);
        let via = "error";
        try { via = await ensureInspector(); } catch (e: any) { via = "FALLO: " + String(e.message).split("\n")[0]; }
        return { antes, click, trasClic, via, final: await observe(page) } as Record<string, unknown>;
      };
      for (const id of ["t1", "f1", "b1"]) {
        const r = await selectBlock(id);
        out[id] = r;
        if (id === "b1") {
          const combo = page.locator(INSPECTOR).getByRole("combobox", { name: "A dónde lleva" });
          r.comboVisible = await combo.isVisible().catch(() => false);
          r.controles = await page.locator(INSPECTOR).evaluate((a) => Array.from(a.querySelectorAll("button,[role=combobox],[role=tab]")).map((e) => (e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 28)).filter(Boolean).slice(0, 30)).catch(() => []);
        }
        console.log(`[selmov] replica ${id} ` + JSON.stringify(r).slice(0, 2000));
        await page.keyboard.press("Escape").catch(() => undefined);
        await page.waitForTimeout(400);
        out[id + " tras Escape"] = await observe(page);
        console.log(`[selmov] replica ${id} tras Escape ` + JSON.stringify(out[id + " tras Escape"]).slice(0, 800));
      }
    } finally { await ctx.close(); }
  });
});
