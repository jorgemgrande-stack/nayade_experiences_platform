/**
 * Acceso a Elephant Studio según el rol, en el LABORATORIO remoto (credenciales solo del entorno: BASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD).
 *  - Perfil «rol-acotado» (usuario «agente»): /admin/studio y /admin/studio/<página> muestran «Sin acceso», sin la cáscara de Studio.
 *  - Perfil con administrador: Studio se abre como siempre y no aparece el aviso de «sin acceso».
 * Salida: líneas «ACCESO {json}» en el registro.
 */
import { test, expect } from "@playwright/test";
import { BASE, HAS_ENV, login, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(180_000);

test("acceso a Studio según el rol", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page);
  const me = await trpc(page, "auth.me", undefined as unknown, "GET");
  const role = me.data?.role ?? null;
  const out: Record<string, unknown> = { role };
  const rutas = ["/admin/studio", "/admin/studio/lab-pagina"];

  for (const ruta of rutas) {
    await page.goto(ruta, { waitUntil: "domcontentloaded" });
    // Primer instante: nunca la cáscara de Studio mientras se decide
    const sinAcceso = page.getByTestId("studio-sin-acceso");
    const tabEstructura = page.getByRole("tab", { name: "Estructura" });
    await page.waitForTimeout(6000);
    const r = {
      url: page.url().replace(/^https?:\/\/[^/]+/, ""),
      sinAcceso: await sinAcceso.count(),
      tabEstructura: await tabEstructura.count(),
      botonImportar: await page.getByRole("button", { name: /Importar/ }).count(),
      texto: (await page.locator("body").innerText()).slice(0, 200).replace(/\s+/g, " "),
    };
    out[ruta] = r;
    console.log(`ACCESO ${ruta} ${JSON.stringify(r)}`);
    if (role === "admin") {
      expect(r.sinAcceso, `${ruta}: el administrador no debe ver «sin acceso»`).toBe(0);
    } else {
      expect(r.sinAcceso, `${ruta}: debe mostrarse «sin acceso»`).toBe(1);
      expect(r.tabEstructura, `${ruta}: sin cáscara de Studio`).toBe(0);
      expect(r.botonImportar, `${ruta}: sin importación`).toBe(0);
    }
  }

  if (role === "admin") {
    await page.goto("/admin/studio", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("tab", { name: "Estructura" }).first()).toBeVisible({ timeout: 60_000 });
  } else {
    // El menú del panel tampoco lo ofrece
    await page.goto("/admin", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(4000);
    const enMenu = await page.locator('a[href="/admin/studio"]').count();
    out.enMenu = enMenu; console.log(`ACCESO menu ${enMenu}`);
    expect(enMenu).toBe(0);
  }
  console.log(`ACCESO resumen ${JSON.stringify(out)}`);
  await ctx.close();
});
