/**
 * Formularios comerciales (CAP-07), parte 1 · contacto, solicitud de información, prueba gratuita y demostración.
 * Se construyen POR LA INTERFAZ (bloque «Formulario a medida») y se comprueban en la web pública del laboratorio con el
 * destino SIMULADO (`page.route` sobre `public.submitLead`): nada llega al servidor, no se crean oportunidades, presupuestos,
 * pedidos ni facturas. Datos ficticios. Páginas «qa-e2e-frm-…» que se retiran y borran.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-formularios-recorridos.spec.ts
 */
import { test, expect } from "@playwright/test";
import { BASE, HAS_ENV } from "./studio-cierre-helpers";
import { Evidencia } from "./studio-autonomia-helpers";
import { cicloFormulario, formularioPublico, recorridoError, recorridoPrecarga, recorridoUtm, simularDestino, PERSONA, type FormSpec } from "./studio-formularios-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(780_000);

const contacto: FormSpec = {
  clave: "contacto", titulo: "Escríbenos QA", intro: "Cuéntanos qué necesitas.", enviar: "Enviar consulta QA", exito: "Recibido: te respondemos en un día laborable.",
  campos: [{ tipo: "Desplegable", etiqueta: "Asunto", obligatorio: true, opciones: ["Consulta general", "Colaboración", "Soporte"] }],
  avanzado: { marketing: true, textoPrivacidad: "Acepto el tratamiento de mis datos para responder a mi consulta.", textoComercial: "Quiero recibir novedades comerciales (opcional).", textoError: "No hemos podido enviar tu consulta. Inténtalo de nuevo en unos minutos.", captcha: true },
};
const informacion: FormSpec = {
  clave: "información", titulo: "Pide información QA", intro: "Te enviamos lo que necesites.", enviar: "Pedir información QA", exito: "Gracias: te enviaremos la información.",
  campos: [
    { tipo: "Una opción (botones)", etiqueta: "Tipo de información", obligatorio: true, opciones: ["Producto", "Precios", "Plazos"] },
    { tipo: "Desplegable", etiqueta: "Cómo nos conociste", opciones: ["Buscador", "Recomendación"] },
  ],
};
const pruebaGratuita: FormSpec = {
  clave: "prueba gratuita", titulo: "Prueba gratuita QA", intro: "Empieza sin compromiso.", enviar: "Empezar prueba QA", exito: "Prueba solicitada: revisa tu correo.",
  campos: [
    { tipo: "Texto corto", etiqueta: "Empresa", obligatorio: true },
    { tipo: "Desplegable", etiqueta: "Plan", obligatorio: true, opciones: ["Essential", "Business", "Enterprise"] },
  ],
};
const demostracion: FormSpec = {
  clave: "demostración", titulo: "Solicita una demostración QA", intro: "Elige cuándo te viene bien.", enviar: "Solicitar demostración QA", exito: "Demostración solicitada.",
  campos: [
    { tipo: "Fecha", etiqueta: "Fecha preferida", obligatorio: true },
    { tipo: "Hora", etiqueta: "Hora preferida" },
    { tipo: "Número", etiqueta: "Tamaño del equipo" },
  ],
};

test("Formulario de contacto: construir, probar sin efectos, publicar y recorrer (1440, 768 y 390 px)", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const ev = new Evidencia("contacto", page);
  try {
    await cicloFormulario(page, ev, contacto, async ({ slug }) => {
      await recorridoError(page, slug, ev, contacto);
      await recorridoUtm(page, slug, ev, contacto);
      for (const w of [768, 390]) {
        await ev.paso(`contacto · ${w} px: sin desbordamiento horizontal y el envío funciona`, async () => {
          await page.unrouteAll({ behavior: "ignoreErrors" });
          const caps = await simularDestino(page);
          await page.setViewportSize({ width: w, height: 900 });
          await page.goto(`/${slug}`, { waitUntil: "domcontentloaded" });
          const form = formularioPublico(page, contacto.enviar);
          await expect(form).toBeVisible({ timeout: 60_000 });
          const ancho = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
          expect(ancho.sw, `scrollWidth ${ancho.sw} > ${ancho.iw}`).toBeLessThanOrEqual(ancho.iw + 1);
          await form.getByLabel(/^Nombre\s*\*?$/).first().fill(PERSONA.nombre);
          await form.getByLabel(/^Correo electrónico\s*\*?$/).first().fill(PERSONA.correo);
          await form.getByLabel(/^Asunto\s*\*?$/).first().selectOption({ label: "Soporte" });
          await form.getByRole("checkbox", { name: /tratamiento de mis datos/i }).check();
          await form.getByRole("button", { name: contacto.enviar, exact: true }).click();
          await expect.poll(() => caps.length, { timeout: 15_000 }).toBe(1);
          const caja = await form.getByRole("button", { name: contacto.enviar, exact: true }).boundingBox().catch(() => null);
          if (caja) expect(caja.height, "botón táctil").toBeGreaterThanOrEqual(36);
        });
      }
    });
  } finally { await ctx.close(); }
  ev.verificar();
});

test("Solicitud de información: construir, probar sin efectos, publicar y recorrer", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const ev = new Evidencia("información", page);
  try { await cicloFormulario(page, ev, informacion); } finally { await ctx.close(); }
  ev.verificar();
});

test("Prueba gratuita: construir, publicar, recorrer y precarga por enlace (?query y #ancla)", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const ev = new Evidencia("prueba-gratuita", page);
  try {
    await cicloFormulario(page, ev, pruebaGratuita, async ({ slug }) => {
      await recorridoPrecarga(page, slug, ev, pruebaGratuita, [{ param: "plan", valor: "essential", campo: "Plan", tipo: "select", esperado: "Essential" }]);
    });
  } finally { await ctx.close(); }
  ev.verificar();
});

test("Demostración: construir, probar sin efectos, publicar y recorrer", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const ev = new Evidencia("demostración", page);
  try { await cicloFormulario(page, ev, demostracion); } finally { await ctx.close(); }
  ev.verificar();
});
