/**
 * Formularios comerciales (CAP-07), parte 2 · presupuesto (con adjunto), contratación (con redirección y precarga de
 * desplegable y botones de opción) y onboarding. Misma técnica que la parte 1: construcción por la interfaz y destino SIMULADO.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-formularios-recorridos-2.spec.ts
 */
import { test } from "@playwright/test";
import { BASE, HAS_ENV } from "./studio-cierre-helpers";
import { Evidencia } from "./studio-autonomia-helpers";
import { cicloFormulario, recorridoAdjuntos, recorridoPrecarga, type FormSpec } from "./studio-formularios-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(780_000);

const presupuesto: FormSpec = {
  clave: "presupuesto", titulo: "Pide presupuesto QA", intro: "Adjunta lo que tengas.", enviar: "Pedir presupuesto QA", exito: "Presupuesto solicitado.",
  campos: [
    { tipo: "Número", etiqueta: "Número de personas", obligatorio: true },
    { tipo: "Texto largo", etiqueta: "Detalle del encargo" },
    { tipo: "Archivo adjunto", etiqueta: "Documento adjunto" },
  ],
  avanzado: { marketing: true },
};
const contratacion: FormSpec = {
  clave: "contratación", titulo: "Contratación QA", intro: "Elige plan y periodo.", enviar: "Contratar QA", exito: "Solicitud de contratación recibida.",
  campos: [
    { tipo: "Desplegable", etiqueta: "Plan", obligatorio: true, opciones: ["Essential", "Business", "Enterprise"] },
    { tipo: "Una opción (botones)", etiqueta: "Periodo", obligatorio: true, opciones: ["Mensual", "Anual"] },
    { tipo: "Varias opciones", etiqueta: "Módulos", opciones: ["Facturación", "Reservas"] },
    { tipo: "Casilla de sí/no", etiqueta: "Acepto las condiciones de contratación", obligatorio: true },
  ],
  avanzado: { redirect: "/qa-e2e-gracias-contratacion" },
};
const onboarding: FormSpec = {
  clave: "onboarding", titulo: "Empezamos QA", intro: "Cuéntanos de tu empresa.", enviar: "Empezar onboarding QA", exito: "Onboarding iniciado.",
  campos: [
    { tipo: "Texto corto", etiqueta: "Nombre de la empresa", obligatorio: true },
    { tipo: "Desplegable", etiqueta: "Sector", obligatorio: true, opciones: ["Turismo", "Comercio", "Servicios"] },
    { tipo: "Oculto (dato fijo)", etiqueta: "Origen", valorFijo: "onboarding-qa" },
  ],
};

test("Presupuesto: construir, probar sin efectos, publicar, recorrer y adjuntos", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const ev = new Evidencia("presupuesto", page);
  try {
    await cicloFormulario(page, ev, presupuesto, async ({ slug }) => { await recorridoAdjuntos(page, slug, ev, presupuesto, "Documento adjunto"); });
  } finally { await ctx.close(); }
  ev.verificar();
});

test("Contratación: construir, publicar, recorrer con redirección y precarga (desplegable y botones)", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const ev = new Evidencia("contratación", page);
  try {
    await cicloFormulario(page, ev, contratacion, async ({ slug }) => {
      await recorridoPrecarga(page, slug, ev, contratacion, [
        { param: "plan", valor: "business", campo: "Plan", tipo: "select", esperado: "Business" },
        { param: "periodo", valor: "anual", campo: "Periodo", tipo: "radio", esperado: "Anual" },
      ]);
    });
  } finally { await ctx.close(); }
  ev.verificar();
});

test("Onboarding: construir, probar sin efectos, publicar y recorrer", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const ev = new Evidencia("onboarding", page);
  try { await cicloFormulario(page, ev, onboarding); } finally { await ctx.close(); }
  ev.verificar();
});
