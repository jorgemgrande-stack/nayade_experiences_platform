/**
 * Recorrido visual de Mi Big Elephant en Playwright (Chromium) sobre la pila local de demostración (scripts/mibe/demo-stack.mts).
 * Uso: DEMO_USER=root DEMO_PW=<clave de prueba local> OUT=<carpeta> node scripts/mibe/capturas.mjs
 * Solo entorno aislado local; no toca ningún servicio real.
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const CRM = process.env.DEMO_CRM ?? "http://localhost:8085";
const OUT = process.env.OUT ?? "capturas";
fs.mkdirSync(OUT, { recursive: true });
const VIEWPORTS = [
  { tag: "1440", width: 1440, height: 900 },
  { tag: "1280", width: 1280, height: 800 },
  { tag: "768", width: 768, height: 1024 },
  { tag: "390", width: 390, height: 844, mobile: true },
];
const log = [];
const note = (m) => { log.push(m); console.log(m); };

async function login(page) {
  await page.goto(CRM + "/");
  await page.fill("#login-user", process.env.DEMO_USER ?? "root");
  await page.fill("#login-password", process.env.DEMO_PW);
  await page.getByRole("button", { name: /entrar|acceder|iniciar/i }).first().click();
  await page.waitForSelector("#login-user", { state: "detached", timeout: 20000 });
  await page.waitForTimeout(1200);
}
const shot = async (page, vp, name, full = false) => {
  await page.waitForTimeout(700);
  const file = path.join(OUT, `${name}-${vp.tag}.png`);
  await page.screenshot({ path: file, fullPage: full });
  note(`captura ${file}`);
};
const go = async (page, hash) => { await page.goto(`${CRM}/#/${hash}`); await page.waitForTimeout(900); };

const browser = await chromium.launch();
for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.mobile, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await login(page);
  await shot(page, vp, "01-dashboard-crm");
  // Mi espacio y Connect
  await go(page, "mi-big-elephant/espacio");
  await shot(page, vp, "02-mi-espacio");
  await go(page, "mi-big-elephant/connect");
  await shot(page, vp, "03-connect-catalogo");
  // Estado del Studio: activarlo solo la primera vez
  const card = page.locator('[data-product="internal-studio"]');
  const needsActivation = (await card.getByRole("button", { name: /^Activar/ }).count()) > 0;
  if (needsActivation) {
    await card.getByRole("button", { name: /^Activar/ }).click();
    await page.waitForTimeout(600);
    await shot(page, vp, "04-confirmacion-activar-studio");
    await page.getByRole("button", { name: "Activar", exact: true }).last().click();
    await page.waitForSelector('[data-product="internal-studio"] >> text=/Licencia activa/', { timeout: 15000 });
  }
  await shot(page, vp, "05-studio-activo");
  // Abrir el módulo y entrar al panel en la MISMA pestaña
  await go(page, "mi-big-elephant/modulo/studio");
  await shot(page, vp, "06-modulo-studio");
  const before = page.url();
  await page.getByRole("button", { name: /Abrir Elephant Studio/ }).click();
  await page.waitForURL(/\.localhost:8085\/admin/, { timeout: 20000 });
  note(`navegación misma pestaña: ${before} → ${page.url()} (pestañas abiertas: ${ctx.pages().length})`);
  await page.waitForSelector("[data-corporate-back]", { timeout: 25000 });
  await shot(page, vp, "07-studio-pantalla-completa-con-regreso");
  // Inicio del panel: tarjetas sin licencia ocultas
  await page.goto(new URL("/admin", page.url()).toString());
  await page.waitForSelector("[data-corporate-bar]", { timeout: 25000 });
  await page.waitForTimeout(1800);
  const forbidden = await page.locator("text=/no tienen acceso a esta sección/i").count();
  note(`inicio del panel: tarjetas con «sin acceso» = ${forbidden}`);
  await shot(page, vp, "08-inicio-panel-adaptado", true);
  // Volver al CRM con el botón de la barra
  await page.locator("[data-corporate-bar] button").click();
  await page.waitForURL(/localhost:8085\/#\/mi-big-elephant/, { timeout: 20000 });
  note(`regreso: ${page.url()}`);
  await page.waitForTimeout(1200);
  await shot(page, vp, "09-regreso-al-crm");
  // Recursos y configuración
  await go(page, "mi-big-elephant/recursos");
  await page.waitForSelector("[data-budgets]", { timeout: 15000 });
  await shot(page, vp, "10-mis-recursos", true);
  await go(page, "mi-big-elephant/configuracion");
  await page.waitForSelector("[data-permissions]", { timeout: 15000 });
  await shot(page, vp, "11-configuracion-permisos", true);
  await ctx.close();
}
await browser.close();
fs.writeFileSync(path.join(OUT, "registro.txt"), log.join("\n"));
