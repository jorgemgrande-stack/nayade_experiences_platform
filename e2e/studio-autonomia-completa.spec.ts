/**
 * Autonomía de edición de Studio · una persona SIN conocimientos técnicos, solo por la interfaz (nada de JSON ni de API para
 * operar; la API solo LEE el borrador para comprobar lo hecho y borra al final). Empresa de LABORATORIO con administrador
 * efímero. Página «qa-e2e-aut-…», que se retira y se borra. Cada paso se anota (OK / FALLA / NOTA) y un solo run enseña todo.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-autonomia-completa.spec.ts
 *
 * Anchos: 1440 y 768 px completos; 390 px con emulación táctil (Pixel 7) y un recorrido reducido a lo viable.
 * Las credenciales solo se leen del entorno. Sin ellas, la prueba se omite.
 */
import { test, expect, devices, type BrowserContext, type Page } from "@playwright/test";
import { BASE, HAS_ENV, canvasReady, dismissGuide, dispose, login, rnd, trpc } from "./studio-cierre-helpers";
import {
  Evidencia, nuevoContexto, abrirIzquierdo, anadirBloque, bloquesDe, cerrarCapas, crearPaginaUI, desplegarItem, inspector, listaEstructura,
  modoProfesional, pngMuestra, publicarUI, seleccionar,
} from "./studio-autonomia-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(420_000);

const { defaultBrowserType: _t, ...pixel } = devices["Pixel 7"];
const porId = (bs: any[], id: string) => bs.find((b) => b.id === id);

async function recorrido(page: Page, context: BrowserContext, ev: Evidencia, ancho: number, ligero: boolean) {
  const token = rnd();
  const titulo = `QA autonomía ${token}`;
  const slug = `qa-e2e-aut-${token}`;
  const marca = `Texto inicial ${token}`;
  const corregido = `Texto corregido ${token}`;
  const seoTitulo = `Titulo SEO QA ${token}`;
  const seoDesc = `Descripcion SEO de laboratorio ${token}`;
  let creada = false;
  const errores: string[] = [];
  const recursos404 = new Set<string>();
  page.on("response", (r) => { if (r.status() >= 400) recursos404.add(`${r.status()} ${new URL(r.url()).pathname}`.slice(0, 120)); });
  page.on("pageerror", (e) => errores.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.on("console", (m) => { if (m.type() === "error") errores.push(`console: ${m.text().slice(0, 200)}`); });
  const ids: Record<string, string> = {};

  try {
    await login(page);

    await ev.paso("01 Crear página (Páginas → Nueva página)", async () => { await crearPaginaUI(page, titulo, slug); creada = true; });
    if (!creada) return;
    const base = (await bloquesDe(page, slug)).length;
    ev.nota("01b Plantilla «En blanco»", `${base} bloque(s) iniciales`);

    // ── Añadir bloques de la biblioteca
    const lote: Array<[string, string, RegExp, string]> = ligero
      ? [["text", "Texto", /^Texto enriquecido: /, "text"], ["button", "Botón", /^Botón: /, "button"]]
      : [
          ["text", "Texto", /^Texto enriquecido: /, "text"], ["image", "Imagen", /^Imagen: /, "image"], ["button", "Botón", /^Botón: /, "button"],
          ["carousel", "Carrusel", /^Carrusel de imágenes: /, "carousel"], ["tabs", "Pestañas", /^Pestañas: /, "tabs"], ["pricing", "Tabla de precios", /^Tabla de precios: /, "pricing"],
          ["comparison", "Comparativa", /^Comparativa de planes: /, "comparison"], ["form", "Formulario a medida", /^Formulario a medida: /, "form"],
        ];
    for (const [clave, consulta, nombre, tipo] of lote) {
      await ev.paso(`02 Añadir bloque «${clave}» desde la biblioteca`, async () => { ids[clave] = await anadirBloque(page, slug, consulta, nombre, tipo); });
    }

    // Bloques de la noche (CAP-04/05) y los que NO existen en el catálogo
    await ev.paso("02z Catálogo: selector mensual/anual y comparador existen; lista filtrable y cotizador NO", async () => {
      await abrirIzquierdo(page, "Añadir");
      const buscar = page.getByLabel("Buscar en la biblioteca");
      const panel = page.locator("[data-studio-library]");
      for (const q of ["comparativa", "periodo", "filtrable", "cotizador", "calculadora", "filtro"]) {
        await buscar.fill(q);
        await page.waitForTimeout(400);
        const hay = await panel.getByRole("button", { name: /: / }).count();
        ev.nota(`02z búsqueda «${q}»`, `${hay} módulo(s) en la biblioteca`);
      }
      await buscar.fill("");
      await cerrarCapas(page);
    });

    // ── Editar texto directamente en el lienzo
    await ev.paso("03 Editar el texto en el lienzo", async () => {
      const fr = await seleccionar(page, ids.text);
      await cerrarCapas(page);
      const ed = fr.locator(`[data-studio-block="${ids.text}"] .studio-editable[data-placeholder="Escribe aquí el texto"]`).first();
      await expect(ed).toBeVisible({ timeout: 20_000 });
      await ed.click();
      await page.keyboard.press("Control+A");
      await page.keyboard.type(marca);
      await abrirIzquierdo(page, "Añadir"); // sacar el foco confirma el cambio
      await expect.poll(async () => JSON.stringify(porId(await bloquesDe(page, slug), ids.text)?.data?.html ?? ""), { timeout: 30_000 }).toContain(marca);
      await cerrarCapas(page);
    });

    // ── Botón: texto y enlace
    await ev.paso("04 Configurar el botón (texto y enlace)", async () => {
      await seleccionar(page, ids.button);
      await inspector(page).getByLabel("Texto del botón").fill("Contáctanos");
      await inspector(page).getByRole("combobox", { name: "A dónde lleva" }).click();
      await page.getByRole("option", { name: /^Otra dirección/ }).click();
      await inspector(page).getByLabel("Dirección del enlace").fill("/contacto");
      await expect.poll(async () => porId(await bloquesDe(page, slug), ids.button)?.data, { timeout: 30_000 }).toMatchObject({ label: "Contáctanos", url: expect.stringContaining("contacto") });
    });
    await ev.paso("04b Modificar el enlace del botón a otra dirección", async () => {
      await seleccionar(page, ids.button);
      // Al reabrir, el enlace «/contacto» se muestra como la página «Contacto»: para otra dirección se vuelve a elegir «Otra dirección»
      await inspector(page).getByRole("combobox", { name: "A dónde lleva" }).click();
      await page.getByRole("option", { name: /^Otra dirección/ }).click();
      await inspector(page).getByLabel("Dirección del enlace").fill("/contacto?origen=qa");
      await expect.poll(async () => String(porId(await bloquesDe(page, slug), ids.button)?.data?.url ?? ""), { timeout: 30_000 }).toContain("origen=qa");
    });

    if (!ligero) {
      // ── Imágenes: subir y cambiar
      let urlImagen = "";
      await ev.paso("05 Subir una imagen (login por formulario) y su descripción", async () => {
        await seleccionar(page, ids.image);
        await inspector(page).locator('input[type="file"]').first().setInputFiles({ name: "muestra-qa.png", mimeType: "image/png", buffer: pngMuestra(160) });
        await expect.poll(async () => porId(await bloquesDe(page, slug), ids.image)?.data?.url ?? "", { timeout: 60_000 }).not.toBe("");
        urlImagen = String(porId(await bloquesDe(page, slug), ids.image).data.url);
        const alt = inspector(page).getByLabel(/Descripción de la imagen|Texto alternativo|Descripción/i).first();
        if (await alt.isVisible().catch(() => false)) await alt.fill("Foto de muestra del laboratorio");
      });
      await ev.paso("05b Cambiar la imagen por otra", async () => {
        await seleccionar(page, ids.image);
        await inspector(page).locator('input[type="file"]').first().setInputFiles({ name: "muestra-qa-2.png", mimeType: "image/png", buffer: pngMuestra(40) });
        await expect.poll(async () => String(porId(await bloquesDe(page, slug), ids.image)?.data?.url ?? ""), { timeout: 60_000 }).not.toBe(urlImagen);
      });
      await ev.paso("05c Carrusel: «Añadir imagen» + subida (fricción conocida: ranura vacía)", async () => {
        await seleccionar(page, ids.carousel);
        await inspector(page).getByRole("button", { name: "Añadir imagen" }).click();
        const antes = (porId(await bloquesDe(page, slug), ids.carousel)?.data?.images ?? []).length;
        ev.nota("05c imágenes guardadas tras pulsar «Añadir imagen» (sin subir)", String(antes));
        await inspector(page).locator('input[type="file"]').last().setInputFiles({ name: "carrusel-qa.png", mimeType: "image/png", buffer: pngMuestra(90) });
        await expect.poll(async () => (porId(await bloquesDe(page, slug), ids.carousel)?.data?.images ?? []).filter((i: any) => i.url).length, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
      });

      // ── Pestañas
      await ev.paso("06 Pestañas: renombrar la primera", async () => {
        await seleccionar(page, ids.tabs);
        await desplegarItem(page, "Primera pestaña");
        await inspector(page).getByLabel("Nombre de la pestaña").first().fill("Pestaña QA");
        await expect.poll(async () => JSON.stringify(porId(await bloquesDe(page, slug), ids.tabs)?.data?.items ?? []), { timeout: 30_000 }).toContain("Pestaña QA");
      });

      // ── Precios: editar plan, selector mensual/anual, origen del precio
      await ev.paso("07 Tabla de precios: editar nombre y precio del primer plan", async () => {
        await seleccionar(page, ids.pricing);
        await desplegarItem(page, "Básico");
        await inspector(page).getByLabel("Nombre del plan").first().fill("Plan QA");
        await inspector(page).getByLabel("Precio", { exact: true }).first().fill("19 €");
        await expect.poll(async () => JSON.stringify(porId(await bloquesDe(page, slug), ids.pricing)?.data?.plans ?? []), { timeout: 30_000 }).toContain("Plan QA");
      });
      await ev.paso("07b Selector mensual/anual: activarlo y escribir el precio anual", async () => {
        await seleccionar(page, ids.pricing);
        await inspector(page).getByRole("radiogroup", { name: "Selector mensual / anual" }).getByRole("radio", { name: /^Mostrar/ }).click();
        await expect.poll(async () => porId(await bloquesDe(page, slug), ids.pricing)?.data?.billing, { timeout: 30_000 }).toBe("on");
        await desplegarItem(page, "Plan QA");
        const anual = inspector(page).getByLabel(/Precio anual/).first();
        if (await anual.isVisible().catch(() => false)) await anual.fill("190 €");
        else ev.nota("07b «Precio anual»", "el campo no se ve sin el modo profesional o sin ser avanzado");
      });
      await ev.paso("07c Plan: «Origen del precio» (Del catálogo) y qué se ve sin fuente", async () => {
        await seleccionar(page, ids.pricing);
        await desplegarItem(page, "Plan QA");
        const origen = inspector(page).getByTestId("origen-precio").first();
        await expect(origen).toBeVisible({ timeout: 15_000 });
        await origen.getByRole("radio", { name: "Del catálogo" }).click();
        await page.waitForTimeout(800);
        ev.nota("07c texto con «Del catálogo» (pricing)", await origen.innerText());
        await origen.getByRole("radio", { name: "Escrito a mano" }).click();
      });

      // ── Comparador
      await ev.paso("08 Comparativa: renombrar la primera opción", async () => {
        await seleccionar(page, ids.comparison);
        await desplegarItem(page, "Básico");
        await inspector(page).getByLabel("Nombre de la opción").first().fill("Opción QA");
        await expect.poll(async () => JSON.stringify(porId(await bloquesDe(page, slug), ids.comparison)?.data?.cols ?? []), { timeout: 30_000 }).toContain("Opción QA");
      });
      await ev.paso("08b Comparativa: «Precio de esta opción» (Del catálogo) y qué se ve sin fuente", async () => {
        await seleccionar(page, ids.comparison);
        await desplegarItem(page, "Opción QA");
        const origen = inspector(page).getByTestId("origen-precio").first();
        await expect(origen).toBeVisible({ timeout: 15_000 });
        await origen.getByRole("radio", { name: "Del catálogo" }).click();
        await page.waitForTimeout(800);
        ev.nota("08b texto con «Del catálogo» (comparison)", await origen.innerText());
        await origen.getByRole("radio", { name: "Escrito a mano" }).click();
      });
      await ev.paso("08c Comparativa: añadir un grupo y una fila", async () => {
        await seleccionar(page, ids.comparison);
        const n0 = (porId(await bloquesDe(page, slug), ids.comparison)?.data?.rows ?? []).length;
        await inspector(page).getByRole("button", { name: "Añadir grupo" }).click();
        await inspector(page).getByRole("button", { name: /^Añadir fila$/ }).click();
        await expect.poll(async () => (porId(await bloquesDe(page, slug), ids.comparison)?.data?.rows ?? []).length, { timeout: 30_000 }).toBe(n0 + 2);
      });
    }

    // ── Reordenar con «Mover a…»
    await ev.paso("09 Reordenar con «Mover a…»", async () => {
      const antes = (await bloquesDe(page, slug)).map((b) => b.type).join();
      await seleccionar(page, ids.button);
      await inspector(page).getByRole("button", { name: "Mover a…" }).click();
      const items = page.getByRole("menuitem");
      await expect(items.first()).toBeVisible();
      ev.nota("09 opciones de «Mover a…»", (await items.allInnerTexts()).slice(0, 4).join(" | "));
      await items.first().click();
      await expect.poll(async () => (await bloquesDe(page, slug)).map((b) => b.type).join(), { timeout: 30_000 }).not.toBe(antes);
    });

    // ── Duplicar, eliminar, deshacer
    await ev.paso("10 Duplicar, eliminar y deshacer", async () => {
      // En anchos estrechos cada acción cierra el panel (se abre el inspector del bloque): se vuelve a abrir antes de cada paso
      const filas = async () => { await abrirIzquierdo(page, "Estructura"); await expect(listaEstructura(page).first()).toBeVisible({ timeout: 30_000 }); return listaEstructura(page); };
      const bloques = await bloquesDe(page, slug);
      const n0 = bloques.length;
      const idx = bloques.findIndex((b) => b.id === ids.text);
      await (await filas()).nth(idx).getByRole("button", { name: "Duplicar bloque" }).click();
      await expect.poll(async () => (await bloquesDe(page, slug)).length, { timeout: 30_000 }).toBe(n0 + 1);
      await expect(await filas()).toHaveCount(n0 + 1);
      await (await filas()).nth(idx + 1).getByRole("button", { name: "Eliminar bloque" }).click();
      await expect.poll(async () => (await bloquesDe(page, slug)).length, { timeout: 30_000 }).toBe(n0);
      await page.getByRole("button", { name: "Deshacer", exact: true }).first().click();
      await expect.poll(async () => (await bloquesDe(page, slug)).length, { timeout: 30_000, message: "Deshacer devuelve el bloque eliminado" }).toBe(n0 + 1);
      await (await filas()).nth(idx + 1).getByRole("button", { name: "Eliminar bloque" }).click();
      await expect.poll(async () => (await bloquesDe(page, slug)).length, { timeout: 30_000 }).toBe(n0);
      await cerrarCapas(page);
    });

    // ── Responsive: ocultar por dispositivo
    await ev.paso("11 Modo sencillo: solo existe «Mostrar este bloque en la web» (sin por-dispositivo)", async () => {
      await seleccionar(page, ids.button);
      await inspector(page).getByRole("tab", { name: "Comportamiento" }).click();
      await expect(inspector(page).getByText("Mostrar este bloque en la web")).toBeVisible();
      const hayPorDispositivo = await inspector(page).getByText("Visible en", { exact: true }).count();
      ev.nota("11 «Visible en» (por dispositivo) en modo sencillo", hayPorDispositivo ? "SÍ visible" : "NO: exige modo profesional (pestaña Avanzado)");
    });
    await ev.paso("11b Modo profesional → Avanzado → ocultar el botón en móvil", async () => {
      await modoProfesional(page);
      await seleccionar(page, ids.button);
      await inspector(page).getByRole("tab", { name: "Avanzado" }).click();
      await inspector(page).getByRole("switch", { name: "Móvil" }).click();
      await expect.poll(async () => JSON.stringify(porId(await bloquesDe(page, slug), ids.button)?.style?.hideOn ?? []), { timeout: 30_000 }).toContain("mobile");
    });

    // ── Guardar, cerrar, reabrir
    const huella = JSON.stringify((await bloquesDe(page, slug)).map((b) => b.type));
    await ev.paso("12 Guardar, cerrar y reabrir: todo sigue ahí", async () => {
      const g = page.getByRole("button", { name: "Guardar", exact: true });
      if (await g.isEnabled().catch(() => false)) await g.click();
      await page.goto("/admin/cms/paginas", { waitUntil: "domcontentloaded" });
      await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
      await dismissGuide(page);
      await canvasReady(page, (JSON.parse(huella) as string[]).length);
      expect(JSON.stringify((await bloquesDe(page, slug)).map((b) => b.type))).toBe(huella);
      const fr = await canvasReady(page, 1);
      await expect(fr.locator("body")).toContainText(marca);
    });

    // ── SEO de la página
    await ev.paso("13 SEO de la página (título y descripción para buscadores)", async () => {
      if (ancho < 1024) {
        const b = page.getByRole("button", { name: "Mostrar inspector", exact: true });
        if (await b.isVisible().catch(() => false)) await b.click();
      }
      await expect(page.locator("#ps-mt")).toBeVisible({ timeout: 30_000 });
      await page.locator("#ps-mt").fill(seoTitulo);
      await page.locator("#ps-md").fill(seoDesc);
      await page.getByRole("button", { name: "Guardar ajustes de la página" }).click();
      await expect(page.getByText("Ajustes guardados").first()).toBeVisible({ timeout: 20_000 });
      await cerrarCapas(page);
    });

    // ── Vista previa
    await ev.paso("14 Vista previa del borrador", async () => {
      // Por debajo de 640 px el botón no está en la barra: sale en «Más opciones»
      const abrir = async () => {
        const boton = page.getByRole("button", { name: "Vista previa", exact: true });
        if (await boton.isVisible().catch(() => false)) await boton.click();
        else { await page.getByRole("button", { name: "Más opciones", exact: true }).click(); await page.getByRole("menuitem", { name: "Vista previa del borrador" }).click(); }
      };
      const [pv] = await Promise.all([context.waitForEvent("page"), abrir()]);
      await pv.waitForLoadState("domcontentloaded");
      await expect(pv.locator("body")).toContainText(marca, { timeout: 60_000 });
      await pv.close();
    });

    // ── Publicar (versión 1)
    await ev.paso("15 Publicar (Publicar → Publicar ahora)", async () => {
      const texto = await publicarUI(page, /^Publicar$/);
      ev.nota("15 diálogo de publicar (avisos)", texto);
    });

    await ev.paso("16 Página pública: texto, enlace, SEO, imagen y precios", async () => {
      const r = await page.goto("/" + slug, { waitUntil: "domcontentloaded" });
      expect(r?.status()).toBe(200);
      await expect(page.locator("body")).toContainText(marca, { timeout: 60_000 });
      if (ancho < 768) {
        // El paso 11b oculta el botón en móvil: a este ancho no debe verse (el paso 17 lo confirma)
        const visibleMovil = await page.getByRole("link", { name: "Contáctanos" }).first().isVisible().catch(() => false);
        expect(visibleMovil, "oculto en móvil: no debe verse a este ancho").toBe(false);
        ev.nota("16 enlace Contáctanos", "oculto en móvil (no se exige el href a " + ancho + " px)");
      } else {
        await expect(page.getByRole("link", { name: "Contáctanos" }).first()).toHaveAttribute("href", /contacto/);
      }
      expect(await page.title()).toContain(seoTitulo);
      expect(await page.locator('meta[name="description"]').first().getAttribute("content")).toContain(seoDesc);
      if (!ligero) {
        await expect(page.locator("main img, body img").first()).toBeAttached();
        const n = await page.evaluate(() => [...document.images].filter((i) => i.complete && i.naturalWidth > 0).length);
        ev.nota("16 imágenes cargadas en la página pública", String(n));
        await expect(page.locator("body")).toContainText("Plan QA");
        await expect(page.locator("body")).toContainText("Opción QA");
        await expect(page.locator("body")).toContainText("Pestaña QA");
        const sel = await page.getByTestId("periodo-mensual").count();
        ev.nota("16 selector mensual/anual público", sel ? "visible" : "no aparece (planes sin precio anual enlazado o valor)");
      }
    });

    await ev.paso("17 Responsive público: el botón oculto en móvil se ve en 1440 y no en 390", async () => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/" + slug, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("link", { name: "Contáctanos" }).first()).toBeVisible({ timeout: 30_000 });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(500);
      const visible = await page.getByRole("link", { name: "Contáctanos" }).first().isVisible().catch(() => false);
      expect(visible, "oculto en móvil: no debe verse en 390 px").toBe(false);
      await page.setViewportSize({ width: ancho, height: 900 });
    });

    // ── Corregir, volver a publicar y restaurar versión
    await ev.paso("18 Corregir el texto y volver a publicar", async () => {
      await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
      await dismissGuide(page);
      const fr = await seleccionar(page, ids.text);
      await cerrarCapas(page);
      const ed = fr.locator(`[data-studio-block="${ids.text}"] .studio-editable[data-placeholder="Escribe aquí el texto"]`).first();
      await ed.click();
      await page.keyboard.press("Control+A");
      await page.keyboard.type(corregido);
      await abrirIzquierdo(page, "Añadir");
      await expect.poll(async () => JSON.stringify(porId(await bloquesDe(page, slug), ids.text)?.data?.html ?? ""), { timeout: 30_000 }).toContain(corregido);
      await cerrarCapas(page);
      await publicarUI(page);
      await page.goto("/" + slug, { waitUntil: "domcontentloaded" });
      await expect(page.locator("body")).toContainText(corregido, { timeout: 60_000 });
    });
    await ev.paso("19 Historial de versiones: recuperar la primera y volver a publicar", async () => {
      await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
      await dismissGuide(page);
      await canvasReady(page, 1);
      const icono = page.getByRole("button", { name: "Historial de versiones", exact: true });
      if (await icono.isVisible().catch(() => false)) await icono.click();
      else { await page.getByRole("button", { name: "Más opciones", exact: true }).click(); await page.getByRole("menuitem", { name: "Historial de versiones" }).click(); }
      const rec = page.getByRole("button", { name: "Recuperar", exact: true });
      await expect(rec.first()).toBeVisible({ timeout: 30_000 });
      ev.nota("19 versiones con botón «Recuperar»", String(await rec.count()));
      await rec.last().click();
      const dlg = page.getByRole("alertdialog").first();
      await expect(dlg).toBeVisible({ timeout: 15_000 });
      await dlg.getByRole("button", { name: /Recuperar/ }).last().click();
      await expect(dlg).toBeHidden({ timeout: 30_000 });
      await expect.poll(async () => JSON.stringify(porId(await bloquesDe(page, slug), ids.text)?.data?.html ?? ""), { timeout: 30_000 }).toContain(marca);
      await page.keyboard.press("Escape");
      await cerrarCapas(page);
      await publicarUI(page);
      await page.goto("/" + slug, { waitUntil: "domcontentloaded" });
      await expect(page.locator("body")).toContainText(marca, { timeout: 60_000 });
      await expect(page.locator("body")).not.toContainText(corregido);
    });

    // ── Retirar
    await ev.paso("20 Retirar la página de la web desde Páginas", async () => {
      await page.goto("/admin/cms/paginas", { waitUntil: "domcontentloaded" });
      await page.getByLabel("Buscar páginas").fill(token);
      await page.getByRole("button", { name: new RegExp(`^Más opciones: .*${token}`) }).click({ timeout: 60_000 });
      await page.getByRole("menuitem", { name: "Retirar de la web" }).click();
      const dlg = page.getByRole("alertdialog");
      await expect(dlg).toBeVisible();
      await dlg.getByRole("button", { name: "Retirar de la web" }).click();
      await expect(dlg).toBeHidden({ timeout: 30_000 });
      const r = await page.goto("/" + slug, { waitUntil: "domcontentloaded" });
      await expect.poll(async () => (await page.locator("body").innerText()).includes(marca), { timeout: 30_000 }).toBe(false);
      ev.nota("20 estado HTTP de la página retirada", `${r?.status()} · texto: ${(await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 160)}`);
    });
  } finally {
    ev.nota("respuestas HTTP >= 400 durante el recorrido", recursos404.size ? [...recursos404].slice(0, 12).join(" | ") : "ninguna");
    ev.nota("errores de consola/página", errores.length ? errores.slice(0, 6).join(" || ") : "ninguno");
    if (creada) await dispose(page, slug);
  }
}

for (const ancho of [1440, 768]) {
  test(`Autonomía de edición · ${ancho} px`, async ({ browser }) => {
    const context = await nuevoContexto(browser, { viewport: { width: ancho, height: 900 } });
    const page = await context.newPage();
    const ev = new Evidencia(`${ancho}px`, page);
    try { await recorrido(page, context, ev, ancho, false); } finally { await context.close(); }
    ev.verificar();
  });
}

test("Autonomía de edición · 390 px (emulación táctil, recorrido reducido)", async ({ browser }) => {
  const context = await nuevoContexto(browser, { ...pixel });
  const page = await context.newPage();
  const ev = new Evidencia("390px-tactil", page);
  try { await recorrido(page, context, ev, 390, true); } finally { await context.close(); }
  ev.verificar();
});
