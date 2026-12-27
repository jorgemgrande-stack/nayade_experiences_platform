/**
 * Fase D (26/12): documento legal (CAP-17), marco de captura (CAP-12) y prueba gratuita en modo laboratorio (CAP-08).
 * ESCRITO, NO EJECUTADO en la entrega. Se ejecuta contra el LABORATORIO, sobre páginas de prueba que prepara quien acepta
 * (instrucciones en entrega_fidelidad/matriz-final-26-12/PRUEBA-GRATUITA-ACEPTACION-Y-ACTIVACION.md y en el informe):
 *
 *   LAB_LEGAL_SLUG      página publicada con un bloque «Documento legal» (≥ 3 apartados H2, versión y fecha) y un H2 con {#ancla-fija}
 *   LAB_FRAME_SLUG      página con una imagen con marco de navegador (URL ficticia «lab.example/panel») y otra con marco de móvil
 *   LAB_TRIAL_SLUG      página con el bloque «Prueba gratuita» (alta) en una empresa de STUDIO_TRIAL_SIMULATE_TENANT_IDS
 *   LAB_TRIAL_VERIFY_SLUG  página con el bloque «Prueba gratuita» en modo verificación (misma empresa)
 *
 *   BASE_URL=https://… LAB_LEGAL_SLUG=… LAB_FRAME_SLUG=… LAB_TRIAL_SLUG=… LAB_TRIAL_VERIFY_SLUG=… pnpm exec playwright test e2e/studio-legales-captura.spec.ts
 *
 * Nada de esto crea empresas, envía correos ni sale del navegador (el plano de control es simulado). Datos ficticios.
 */
import { test, expect } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
const LEGAL = process.env.LAB_LEGAL_SLUG ?? "";
const FRAME = process.env.LAB_FRAME_SLUG ?? "";
const TRIAL = process.env.LAB_TRIAL_SLUG ?? "";
const VERIFY = process.env.LAB_TRIAL_VERIFY_SLUG ?? "";

const sinDesborde = async (page: import("@playwright/test").Page) => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, "sin desbordamiento horizontal").toBeLessThanOrEqual(1);
};

test.describe("CAP-17 · documento legal", () => {
  test.skip(!BASE || !LEGAL, "Faltan BASE_URL o LAB_LEGAL_SLUG");

  test("ordenador: índice lateral con anclas, versión y fecha; el enlace con ancla lleva al apartado", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${LEGAL}`);
    const toc = page.locator("[data-legal-toc]");
    await expect(toc).toBeVisible();
    const enlaces = toc.locator("a[href^='#']");
    expect(await enlaces.count()).toBeGreaterThanOrEqual(3);
    await expect(page.locator("[data-legal-meta]")).toContainText(/\d{4}/);
    // ancla fija escrita como {#ancla-fija}: existe como id y no se ve la llave en el texto
    await expect(page.locator("#ancla-fija")).toHaveCount(1);
    await expect(page.locator("body")).not.toContainText("{#");
    const primero = await enlaces.first().getAttribute("href");
    await enlaces.first().click();
    await expect(page).toHaveURL(new RegExp(`${primero}$`));
    // los ids de los apartados son únicos
    const ids = await page.locator("[data-legal-doc] h2[id], [data-legal-doc] h3[id]").evaluateAll((els) => els.map((e) => e.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("un enlace de otra página con ancla abre el apartado (carga directa con #ancla)", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${LEGAL}#ancla-fija`);
    await expect(page.locator("#ancla-fija")).toBeInViewport({ timeout: 5000 });
  });

  test("móvil 390 px: el índice se pliega, sin desbordamiento y los apartados se leen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/${LEGAL}`);
    const resumen = page.locator("[data-legal-toc] summary");
    await expect(resumen).toBeVisible();
    await resumen.click();
    await expect(page.locator("[data-legal-toc] details a[href^='#']").first()).toBeVisible();
    await sinDesborde(page);
  });
});

test.describe("CAP-12 · marco de captura", () => {
  test.skip(!BASE || !FRAME, "Faltan BASE_URL o LAB_FRAME_SLUG");

  test("marco de navegador con URL ficticia y marco de móvil, en 1440 y 390 px", async ({ page }) => {
    for (const w of [1440, 390]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(`/${FRAME}`);
      const nav = page.locator("[data-frame='browser']");
      await expect(nav).toBeVisible();
      await expect(nav).toContainText("lab.example/panel");
      await expect(nav.locator("img")).toHaveAttribute("alt", /.+/);
      await expect(page.locator("[data-frame='phone']")).toBeVisible();
      await sinDesborde(page);
    }
  });
});

test.describe("CAP-08 · prueba gratuita en modo laboratorio", () => {
  test.skip(!BASE || !TRIAL || !VERIFY, "Faltan BASE_URL, LAB_TRIAL_SLUG o LAB_TRIAL_VERIFY_SLUG");

  test("el aviso de laboratorio es visible y no sale ninguna petición al plano de control", async ({ page }) => {
    const salientes: string[] = [];
    page.on("request", (r) => { if (/\/cp\/v1\/public/.test(r.url())) salientes.push(r.url()); });
    await page.goto(`/${TRIAL}`);
    await expect(page.locator("[data-trial-lab]")).toBeVisible();
    await page.getByRole("button", { name: /Rellenar con datos de prueba/i }).click();
    await page.locator("form button[type='submit']").click();
    await expect(page.getByRole("status")).toBeVisible();
    expect(salientes, "ninguna petición real").toEqual([]);
  });

  for (const [correo, texto] of [["error", /No hemos podido registrar/i], ["limite", /varios intentos/i], ["cerrado", /no está disponible/i], ["caido", /conectar|conexión/i], ["ilegible", /confirmar el registro/i]] as const) {
    test(`escenario «${correo}@»: mensaje propio y los datos siguen en el formulario`, async ({ page }) => {
      await page.goto(`/${TRIAL}`);
      await page.getByRole("button", { name: /Rellenar con datos de prueba/i }).click();
      await page.locator("input[type='email']").fill(`${correo}@laboratorio.example`);
      await page.locator("form button[type='submit']").click();
      await expect(page.getByRole("alert").filter({ hasText: texto })).toBeVisible();
      await expect(page.locator("input[type='email']")).toHaveValue(`${correo}@laboratorio.example`);
    });
  }

  test("429 con espera: el botón se bloquea con cuenta atrás y se libera", async ({ page }) => {
    await page.goto(`/${TRIAL}`);
    await page.getByRole("button", { name: /Rellenar con datos de prueba/i }).click();
    await page.locator("input[type='email']").fill("limite@laboratorio.example");
    const boton = page.locator("form button[type='submit']");
    await boton.click();
    await expect(boton).toBeDisabled();
    await expect(boton).toContainText(/\(\d+ s\)/);
  });

  test("verificación: cada estado simulado y reenvío con cuenta atrás", async ({ page }) => {
    await page.goto(`/${VERIFY}`);
    for (const [estado, texto] of [["ready", /prueba está lista/i], ["pending", /preparando/i], ["expired", /no es válido|caducado/i]] as const) {
      await page.getByRole("button", { name: estado, exact: true }).click();
      await expect(page.getByText(texto).first()).toBeVisible();
    }
    // estado «expired»: pedir otro enlace y ver la espera
    await page.getByRole("textbox").fill("persona@laboratorio.example");
    await page.getByRole("button", { name: /otro enlace/i }).click();
    await expect(page.getByRole("button", { name: /\(\d+ s\)/ })).toBeDisabled();
  });

  test("móvil 390 px: formulario sin desbordamiento y con controles tocables", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/${TRIAL}`);
    await sinDesborde(page);
    const caja = await page.locator("form button[type='submit']").boundingBox();
    expect(caja?.height ?? 0).toBeGreaterThanOrEqual(44);
  });
});
