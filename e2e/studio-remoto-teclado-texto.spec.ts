/**
 * ST-13 (teclado en las pestañas del panel), ST-22 (efecto mostrar/ocultar panel sobre texto con formato),
 * ST-25 (origen de los enlaces y foco) y ST-26 (texto enriquecido: limpiar formato y listas) en navegador REMOTO.
 * Laboratorio con administrador efímero; páginas «qa-e2e-…» propias, que se borran. ST-25 crea 3 enlaces de menú
 * «QA e2e …» y los borra al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-remoto-teclado-texto.spec.ts
 */
import { test, expect, type Frame, type Page } from "@playwright/test";
import { BASE, HAS_ENV, canvasReady, createPage, dismissGuide, dispose, editorBlocks, login, rnd, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure", viewport: { width: 1568, height: 1000 } });
test.setTimeout(360_000);

const inspector = (page: Page) => page.locator("aside[aria-label='Inspector']");
const rows = (page: Page) => page.locator("ol[aria-label='Bloques de la página'] > li");
const text = (id: string, html: string, extra: Record<string, unknown> = {}) => ({ id, type: "text", data: { title: "", html, align: "left" }, style: { hideOn: [] }, ...extra });

async function openStudio(page: Page, slug: string, minBlocks = 1) {
  await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
  await dismissGuide(page);
  await expect(page.getByRole("tab", { name: "Estructura" })).toBeVisible({ timeout: 60_000 });
  return canvasReady(page, minBlocks);
}
async function selectInCanvas(page: Page, id: string): Promise<Frame> {
  const fr = await canvasReady(page, 1);
  await fr.locator(`[data-studio-block="${id}"]`).first().click({ position: { x: 12, y: 12 } });
  await expect(inspector(page)).toBeVisible({ timeout: 20_000 });
  return fr;
}

// ─────────────────────────────────────────── ST-13
test("ST-13: pestañas Añadir / Estructura / Sitio con teclado (WAI-ARIA) y selección con Enter en Estructura", async ({ page }) => {
  const token = rnd();
  let slug = "";
  try {
    await login(page);
    ({ slug } = await createPage(page, `QA teclado ${token}`, [text("a1", "<p>Uno</p>"), text("a2", "<p>Dos</p>"), text("a3", "<p>Tres</p>")]));
    await openStudio(page, slug, 3);
    const tabs = page.getByRole("tablist", { name: "Panel" }).getByRole("tab");
    const focused = () => page.evaluate(() => (document.activeElement?.getAttribute("role") === "tab" ? (document.activeElement as HTMLElement).innerText.trim() : "fuera:" + (document.activeElement?.tagName ?? "")));
    const selected = () => page.locator('[role=tablist][aria-label="Panel"] [aria-selected=true]').innerText();

    await test.step("T0-T2: tres pestañas, ligadas a su panel y con tabindex itinerante", async () => {
      await expect(tabs).toHaveCount(3);
      expect((await tabs.allInnerTexts()).map((s) => s.trim())).toEqual(["Añadir", "Estructura", "Sitio"]);
      const assoc = await page.evaluate(() => [...document.querySelectorAll('[role=tablist][aria-label="Panel"] [role=tab]')].map((t) => {
        const el = document.getElementById(t.getAttribute("aria-controls") ?? "");
        return !!el && el.getAttribute("role") === "tabpanel" && el.getAttribute("aria-labelledby") === t.id;
      }));
      expect(assoc).toEqual([true, true, true]);
      await tabs.nth(0).click();
      expect(await tabs.evaluateAll((ts) => ts.map((t) => t.getAttribute("tabindex")))).toEqual(["0", "-1", "-1"]);
    });

    await test.step("T3: flechas, Inicio y Fin mueven el foco, activan la pestaña y dan la vuelta", async () => {
      await tabs.nth(0).focus();
      await page.keyboard.press("ArrowRight");
      expect(await focused()).toBe("Estructura");
      expect((await selected()).trim()).toBe("Estructura");
      await page.keyboard.press("End");
      expect(await focused()).toBe("Sitio");
      await page.keyboard.press("ArrowRight");
      expect(await focused(), "→ en la última da la vuelta").toBe("Añadir");
      await page.keyboard.press("ArrowLeft");
      expect(await focused(), "← en la primera da la vuelta").toBe("Sitio");
      await page.keyboard.press("Home");
      expect(await focused()).toBe("Añadir");
    });

    await test.step("T4/T7: Tab desde la pestaña activa entra en el contenido de su panel (en las tres)", async () => {
      for (const i of [0, 1, 2]) {
        await tabs.nth(i).click();
        await tabs.nth(i).focus();
        await page.keyboard.press("Tab");
        const r = await page.evaluate(() => ({ inTablist: !!document.activeElement?.closest("[role=tablist]"), body: document.activeElement?.tagName === "BODY", inPanel: !!document.activeElement?.closest("[role=tabpanel]") }));
        expect(r.inTablist, `pestaña ${i}`).toBe(false);
        expect(r.body, `pestaña ${i}`).toBe(false);
        expect(r.inPanel, `pestaña ${i}: el foco cae dentro de su panel`).toBe(true);
      }
    });

    await test.step("T5: en Estructura, Enter sobre un bloque lo selecciona (aria-current en una sola fila), el foco se queda en la lista y el inspector lo muestra", async () => {
      await tabs.nth(1).click();
      await expect(rows(page)).toHaveCount(3, { timeout: 30_000 });
      const first = rows(page).nth(1).locator("button").first();
      await first.focus();
      await page.keyboard.press("Enter");
      await expect(inspector(page)).toBeVisible({ timeout: 20_000 });
      await expect.poll(() => page.locator("ol[aria-label='Bloques de la página'] [aria-current]").count()).toBe(1);
      const r = await page.evaluate(() => ({ inList: !!document.activeElement?.closest("ol[aria-label='Bloques de la página']"), cur: document.activeElement?.getAttribute("aria-current") }));
      expect(r.inList, "el foco no se pierde").toBe(true);
      expect(r.cur).toBeTruthy();
    });

    await test.step("T6: ir a Sitio y volver a Estructura por teclado conserva la selección y Tab entra en la lista", async () => {
      await tabs.nth(1).focus();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowLeft");
      expect((await selected()).trim()).toBe("Estructura");
      expect(await page.locator("ol[aria-label='Bloques de la página'] [aria-current]").count()).toBe(1);
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => !!document.activeElement?.closest("ol[aria-label='Bloques de la página']"))).toBe(true);
    });
  } finally {
    if (slug) await dispose(page, slug);
  }
});

// ─────────────────────────────────────────── ST-22
const FX_BLOCKS = (token: string) => [
  { id: "c1", type: "cta", data: { title: `Abrir ${token}`, text: "", buttonLabel: "Mostrar detalle", buttonUrl: "#detalle", secondaryLabel: "", secondaryUrl: "" }, style: { hideOn: [] },
    effects: [{ id: "fxtoggle1", trigger: "click", preset: "toggle", on: "button", target: { blockId: "t1", part: "self" }, order: "with", options: { duration: 300 } }] },
  text("t1", `<p>Texto con <strong>negrita ${token}</strong> y <em>cursiva</em></p>`),
  text("t2", "<p>Otro bloque</p>"),
];

test("ST-22 (editor): el texto con formato no se reescribe al cambiar de selección entre bloques", async ({ page }) => {
  const token = rnd();
  let slug = "";
  try {
    await login(page);
    ({ slug } = await createPage(page, `QA fx editor ${token}`, FX_BLOCKS(token)));
    expect(JSON.stringify(await editorBlocks(page, slug))).toContain("fxtoggle1");
    await openStudio(page, slug, 3);
    const fr = await selectInCanvas(page, "t1");
    const strong = fr.locator('[data-studio-block="t1"] strong');
    await expect(strong).toHaveText(`negrita ${token}`);
    await fr.evaluate(() => {
      const b = document.querySelector('[data-studio-block="t1"]')!;
      const w = window as unknown as { __st: Element | null; __mut: number; __log: string[] };
      w.__st = b.querySelector("strong");
      w.__mut = 0;
      w.__log = [];
      const describe = (n: Node) => (n.nodeType === 1 ? (n as Element).tagName + "." + ((n as Element).className || "").toString().slice(0, 40) : n.nodeName);
      // Solo el párrafo que contiene el texto con formato (no el marco de selección del bloque)
      new MutationObserver((m) => { w.__mut += m.length; for (const r of m) w.__log.push(r.type + " en " + describe(r.target) + " +[" + [...r.addedNodes].map(describe).join(",") + "] -[" + [...r.removedNodes].map(describe).join(",") + "]"); }).observe(w.__st!.parentElement!, { subtree: true, childList: true, characterData: true });
    });
    await page.getByRole("tab", { name: "Estructura" }).click();
    await expect(rows(page)).toHaveCount(3, { timeout: 30_000 });
    for (const i of [0, 2, 1, 2, 0, 1]) {
      await rows(page).nth(i).locator("button").first().click();
      await expect.poll(() => page.locator("ol[aria-label='Bloques de la página'] [aria-current]").count()).toBe(1);
    }
    const r = await fr.evaluate(() => {
      const w = window as unknown as { __st: Element | null; __mut: number; __log: string[] };
      const cur = document.querySelector('[data-studio-block="t1"] strong');
      return { same: cur === w.__st, connected: !!w.__st?.isConnected, mut: w.__mut, log: w.__log.slice(0, 12), txt: cur?.textContent ?? "" };
    });
    expect(r.same, "el nodo <strong> es el mismo (no se rehízo)").toBe(true);
    expect(r.connected).toBe(true);
    console.log("[ST-22] mutaciones:", JSON.stringify(r.log));
    expect(r.mut, "0 mutaciones en el texto con formato tras 6 cambios de selección").toBe(0);
    expect(r.txt).toBe(`negrita ${token}`);
  } finally {
    if (slug) await dispose(page, slug);
  }
});

test("ST-22 (web pública): «Mostrar u ocultar un panel» sobre texto con negrita/cursiva abre y cierra, con ratón, teclado y tras cambiar de tamaño", async ({ page }) => {
  const token = rnd();
  let slug = "";
  try {
    await login(page);
    ({ slug } = await createPage(page, `QA fx web ${token}`, FX_BLOCKS(token)));
    expect((await trpc(page, "cms.publishPage", { slug })).status).toBe(200);
    await page.goto("/" + slug, { waitUntil: "domcontentloaded" });
    const control = page.locator('[data-fx-block="c1"] [aria-controls]').first();
    const panel = page.locator('[data-fx-block="t1"]');
    await test.step("preparado: id, aria-controls, aria-expanded=false y panel oculto", async () => {
      await expect(control).toHaveAttribute("aria-expanded", "false", { timeout: 60_000 });
      const id = await control.getAttribute("aria-controls");
      expect(id).toMatch(/^fx-panel-/);
      await expect(page.locator(`#${id}`)).toHaveAttribute("data-fx-collapsed", "true");
      await expect(panel).toBeHidden();
    });
    await test.step("clic: se abre y el texto con formato sigue intacto; segundo clic: se cierra", async () => {
      await control.click();
      await expect(control).toHaveAttribute("aria-expanded", "true");
      await expect(panel).toBeVisible();
      await expect(panel.locator("strong")).toHaveText(`negrita ${token}`);
      await expect(panel.locator("em")).toHaveText("cursiva");
      await control.click();
      await expect(control).toHaveAttribute("aria-expanded", "false");
      await expect(panel).toBeHidden();
    });
    await test.step("teclado: Enter sobre el control lo abre", async () => {
      await control.focus();
      await page.keyboard.press("Enter");
      await expect(control).toHaveAttribute("aria-expanded", "true");
      await expect(panel).toBeVisible();
    });
    await test.step("tras cambiar el tamaño de la ventana (móvil y vuelta) sigue funcionando, con el formato intacto", async () => {
      await page.setViewportSize({ width: 390, height: 800 });
      await page.setViewportSize({ width: 1280, height: 800 });
      await expect(control).toHaveAttribute("aria-controls", /fx-panel-/, { timeout: 30_000 });
      await expect(panel.locator("strong")).toHaveText(`negrita ${token}`);
      const before = await control.getAttribute("aria-expanded");
      await control.click();
      await expect(control).toHaveAttribute("aria-expanded", before === "true" ? "false" : "true");
    });
  } finally {
    if (slug) await dispose(page, slug);
  }
});

// ─────────────────────────────────────────── ST-25
test("ST-25: «Origen de los enlaces» lista cada enlace con su origen y sus botones llevan el foco al control que lo edita", async ({ page }) => {
  const token = rnd();
  const ids: number[] = [];
  const mk = async (label: string, url: string, zone: "header" | "footer") => {
    const r = await trpc(page, "cms.createMenuItem", { label, url, menuZone: zone, sortOrder: 900, target: "_self", isActive: true });
    expect(r.status, r.error ?? r.raw).toBe(200);
    ids.push(r.data?.id);
  };
  let slug = "";
  try {
    await login(page);
    ({ slug } = await createPage(page, `QA origen ${token}`, [text("a1", "<p>Uno</p>")]));
    await mk(`QA e2e Inicio ${token}`, "/", "header");
    await mk(`QA e2e Aviso ${token}`, "/aviso-legal", "footer");
    await mk(`QA e2e Externa ${token}`, `https://example.org/qa-e2e-${token}`, "footer");
    await openStudio(page, slug, 1);
    await page.getByRole("tab", { name: "Sitio" }).click();
    await page.getByRole("button", { name: /Cabecera y pie/ }).first().click();
    const dlg = page.getByRole("dialog").filter({ hasText: "Cabecera y pie de tu web" });
    const sec = dlg.locator("section[aria-labelledby='origen-enlaces']");
    await expect(sec.getByRole("heading", { name: "Origen de los enlaces" })).toBeVisible({ timeout: 30_000 });
    const row = (t: string | RegExp) => sec.locator("li").filter({ hasText: t });
    const active = () => page.evaluate(() => { const a = document.activeElement as HTMLInputElement | null; return { id: a?.id ?? "", tag: a?.tagName ?? "", value: a?.value ?? "" }; });

    await test.step("cada enlace muestra su nombre, su dirección y de dónde sale", async () => {
      await expect(row(`QA e2e Inicio ${token}`)).toContainText("Menú de la cabecera (arriba)");
      await expect(row(`QA e2e Inicio ${token}`)).toContainText("/");
      await expect(row(`QA e2e Aviso ${token}`)).toContainText("Enlaces del pie (arriba)");
      await expect(row(`QA e2e Externa ${token}`)).toContainText("Web externa");
      await expect(row(`QA e2e Externa ${token}`)).toContainText(`https://example.org/qa-e2e-${token}`);
      await expect(row(/Automático: interruptor «Contacto» de la cabecera/)).toContainText("/contacto");
      await expect(row(/Automático: textos legales/)).toHaveCount(3);
      await expect(row(/Automático: textos legales/).filter({ hasText: "Ya enlazado en el menú: no se repite" }), "el aviso legal propio evita la repetición").toHaveCount(1);
    });
    await test.step("«Ir a editarlo» (menú de la cabecera) → el foco queda en el campo de ese enlace", async () => {
      await row(`QA e2e Inicio ${token}`).getByRole("button", { name: "Ir a editarlo" }).click();
      await expect.poll(async () => (await active()).value).toBe(`QA e2e Inicio ${token}`);
      expect((await active()).id).toMatch(/^chrome-menu-header-\d+-label$/);
    });
    await test.step("«Ir a editarlo» (menú del pie) → foco en el campo de ese enlace", async () => {
      await row(`QA e2e Externa ${token}`).getByRole("button", { name: "Ir a editarlo" }).click();
      await expect.poll(async () => (await active()).value).toBe(`QA e2e Externa ${token}`);
      expect((await active()).id).toMatch(/^chrome-menu-footer-\d+-label$/);
    });
    await test.step("«Ir a editarlo» del «Contacto» automático → foco en el interruptor chrome-header-contact", async () => {
      await row(/Automático: interruptor «Contacto»/).getByRole("button", { name: "Ir a editarlo" }).click();
      await expect.poll(async () => (await active()).id).toBe("chrome-header-contact");
      expect((await active()).tag).toBe("BUTTON");
    });
    await test.step("«Ir a enlazar el mío» de los textos legales → foco en «Añadir enlace» del pie", async () => {
      await row(/Automático: textos legales/).first().getByRole("button", { name: "Ir a enlazar el mío" }).click();
      await expect.poll(async () => (await active()).id).toBe("chrome-menu-footer-add");
    });
    await test.step("con teclado: foco en el botón y Enter produce el mismo resultado", async () => {
      const b = row(`QA e2e Inicio ${token}`).getByRole("button", { name: "Ir a editarlo" });
      await b.focus();
      await page.keyboard.press("Enter");
      await expect.poll(async () => (await active()).value).toBe(`QA e2e Inicio ${token}`);
    });
    await test.step("sin identificadores duplicados «chrome-*» (el foco es inequívoco)", async () => {
      const dup = await page.evaluate(() => { const l = [...document.querySelectorAll("[id^='chrome-']")].map((e) => e.id); return l.filter((x, i) => l.indexOf(x) !== i); });
      expect(dup).toEqual([]);
    });
  } finally {
    for (const id of ids) if (id) await trpc(page, "cms.deleteMenuItem", { id }).catch(() => undefined);
    if (slug) await dispose(page, slug);
  }
});

// ─────────────────────────────────────────── ST-26
async function richEditor(page: Page, slug: string, blockId: string) {
  await openStudio(page, slug, 1);
  await selectInCanvas(page, blockId);
  const ed = inspector(page).getByRole("textbox", { name: "Texto", exact: true });
  await expect(ed).toBeVisible({ timeout: 20_000 });
  return ed;
}
const setHtml = (ed: ReturnType<Page["locator"]>, html: string) =>
  ed.evaluate((el, h) => { (el as HTMLElement).focus(); el.innerHTML = h; el.dispatchEvent(new Event("input", { bubbles: true })); }, html);

test("ST-26: «Limpiar formato» quita vacíos, espacios, saltos y restos de Word; se deshace con Ctrl+Z; guardar y reabrir lo deja igual", async ({ page }) => {
  const token = rnd();
  let slug = "";
  const messy = `<p>Hola ${token}</p><p></p><p><br></p><p>&nbsp;</p><p class="MsoNormal"><o:p>&nbsp;</o:p></p><p>Texto&nbsp;&nbsp;&nbsp;con espacios</p><p>Fin<br><br><br><br>del texto</p>`;
  const ps = (ed: ReturnType<Page["locator"]>) => ed.locator("p").evaluateAll((l) => l.map((p) => (p.textContent ?? "").replace(/\u00a0/g, " ")));
  try {
    await login(page);
    ({ slug } = await createPage(page, `QA limpiar ${token}`, [text("t1", "<p>Inicial</p>")]));
    const ed = await richEditor(page, slug, "t1");
    await setHtml(ed, messy);
    expect((await ps(ed)).length, "el texto sucio tiene muchos párrafos").toBeGreaterThanOrEqual(6);

    await test.step("Limpiar formato", async () => {
      await inspector(page).getByRole("button", { name: "Limpiar formato" }).click();
      await expect(page.getByText("Formato limpiado. Puedes deshacerlo con Ctrl+Z.").first()).toBeVisible({ timeout: 15_000 });
      expect(await ps(ed)).toEqual([`Hola ${token}`, "Texto con espacios", "Fin" + "del texto"]);
      expect(await ed.innerHTML()).not.toMatch(/Mso|o:p/);
      expect(await ed.locator("br").count(), "máximo dos saltos seguidos y ninguno colgando").toBeLessThanOrEqual(2);
    });
    await test.step("Ctrl+Z restaura lo anterior", async () => {
      await page.keyboard.press("Control+z");
      await expect.poll(async () => (await ps(ed)).length, { timeout: 10_000, message: "tras deshacer vuelven los párrafos sucios" }).toBeGreaterThan(3);
      await inspector(page).getByRole("button", { name: "Limpiar formato" }).click();
      await expect.poll(async () => (await ps(ed)).length).toBe(3);
    });
    await test.step("limpiar un texto ya limpio avisa «El texto ya está limpio» y no cambia nada", async () => {
      const before = await ed.innerHTML();
      await inspector(page).getByRole("button", { name: "Limpiar formato" }).click();
      await expect(page.getByText("El texto ya está limpio").first()).toBeVisible({ timeout: 15_000 });
      expect(await ed.innerHTML()).toBe(before);
    });
    await test.step("guardar y reabrir: el servidor y el editor tienen lo mismo, ya limpio", async () => {
      await page.getByRole("tab", { name: "Añadir" }).click(); // sacar el foco confirma el cambio
      await expect.poll(async () => JSON.stringify((await editorBlocks(page, slug))[0]?.data?.html ?? ""), { timeout: 45_000 }).toContain("Texto con espacios");
      const saved: string = (await editorBlocks(page, slug))[0].data.html;
      expect((saved.match(/<p/g) ?? []).length).toBe(3);
      expect(saved).not.toMatch(/Mso|o:p|<p><\/p>|<p><br>/);
      const ed2 = await richEditor(page, slug, "t1");
      expect(await ps(ed2)).toEqual([`Hola ${token}`, "Texto con espacios", "Fin" + "del texto"]);
    });
  } finally {
    if (slug) await dispose(page, slug);
  }
});

test("ST-26: listas — viñetas partidas se unen, vacíos fuera; los botones Lista y Lista numerada funcionan y se guardan", async ({ page }) => {
  const token = rnd();
  let slug = "";
  try {
    await login(page);
    ({ slug } = await createPage(page, `QA listas ${token}`, [text("t1", "<p>Inicial</p>")]));
    const ed = await richEditor(page, slug, "t1");
    await setHtml(ed, "<ul><li>a</li><li></li></ul><ul><li>b</li></ul><ol><li>1</li></ol><ol><li>2</li></ol>");
    await inspector(page).getByRole("button", { name: "Limpiar formato" }).click();
    await expect(page.getByText("Formato limpiado. Puedes deshacerlo con Ctrl+Z.").first()).toBeVisible({ timeout: 15_000 });
    expect(await ed.locator("ul").count(), "las viñetas partidas se unen").toBe(1);
    expect(await ed.locator("ul > li").allInnerTexts()).toEqual(["a", "b"]);
    expect(await ed.locator("ol").count(), "las numeradas partidas NO se unen (puede ser un reinicio a propósito)").toBe(2);
    expect(await ed.locator("li:empty").count()).toBe(0);

    await setHtml(ed, "<p>uno</p><p>dos</p>");
    await ed.click();
    await page.keyboard.press("Control+a");
    await inspector(page).getByRole("button", { name: "Lista", exact: true }).click();
    await expect.poll(() => ed.locator("ul > li").count()).toBe(2);
    await inspector(page).getByRole("button", { name: "Lista numerada" }).click();
    await expect.poll(() => ed.locator("ol > li").count()).toBe(2);
    expect(await ed.locator("ul").count()).toBe(0);
    await inspector(page).getByRole("button", { name: "Lista numerada" }).click();
    await expect.poll(() => ed.locator("ol").count(), { message: "pulsar otra vez quita la lista" }).toBe(0);
    await inspector(page).getByRole("button", { name: "Lista", exact: true }).click();
    await expect.poll(() => ed.locator("ul > li").count()).toBe(2);

    await page.getByRole("tab", { name: "Añadir" }).click();
    await expect.poll(async () => String((await editorBlocks(page, slug))[0]?.data?.html ?? ""), { timeout: 45_000 }).toMatch(/<ul>\s*<li>[^]*uno[^]*<\/li>\s*<li>[^]*dos/);
    const ed2 = await richEditor(page, slug, "t1");
    expect(await ed2.locator("ul > li").allInnerTexts()).toEqual(["uno", "dos"]);
  } finally {
    if (slug) await dispose(page, slug);
  }
});
