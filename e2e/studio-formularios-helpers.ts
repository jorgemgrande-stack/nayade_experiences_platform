/**
 * Recorridos de formularios comerciales (CAP-07) · construcción POR LA INTERFAZ y comprobación en la web pública del
 * laboratorio con el destino SIMULADO: `public.submitLead` se intercepta con `page.route` y nunca llega al servidor, así que no
 * se crean oportunidades, presupuestos, pedidos ni facturas. Datos ficticios (dominio «.invalid»).
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { DEFAULT_FORM_ERROR_MESSAGE } from "../shared/pageBlocks";
import { BASE, canvasReady, dismissGuide, dispose, login, rnd, trpc } from "./studio-cierre-helpers";
import { Evidencia, abrirIzquierdo, anadirBloque, bloquesDe, cerrarCapas, crearPaginaUI, desplegarItem, inspector, modoProfesional, publicarUI, segmentado, seleccionar } from "./studio-autonomia-helpers";

export const PERSONA = { nombre: "Persona Ficticia QA", correo: "persona.ficticia@qa-ficticio.invalid", telefono: "000 000 000" };

export interface Campo {
  /** Texto exacto del tipo en el desplegable «Tipo de campo» */
  tipo: string;
  etiqueta: string;
  obligatorio?: boolean;
  opciones?: string[];
  valorFijo?: string;
}
export interface Avanzado {
  marketing?: boolean;
  textoPrivacidad?: string;
  textoComercial?: string;
  textoError?: string;
  redirect?: string;
  captcha?: boolean;
}
export interface FormSpec {
  clave: string;
  titulo: string;
  intro: string;
  enviar: string;
  exito: string;
  campos: Campo[];
  avanzado?: Avanzado;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const reEtiqueta = (e: string) => new RegExp(`^${esc(e)}\\s*\\*?$`);

/** Construye el formulario con el inspector (añade el bloque, retoca los campos por defecto y añade los suyos). */
export async function construirFormulario(page: Page, slug: string, ev: Evidencia, f: FormSpec): Promise<string> {
  let id = "";
  await ev.paso(`${f.clave} · añadir el bloque «Formulario a medida»`, async () => {
    id = await anadirBloque(page, slug, "Formulario a medida", /^Formulario a medida: /, "form");
  });
  if (!id) return "";
  await ev.paso(`${f.clave} · título, introducción, botón y mensaje de éxito`, async () => {
    await seleccionar(page, id);
    const ins = inspector(page);
    await ins.getByLabel("Título", { exact: true }).first().fill(f.titulo);
    await ins.getByLabel("Texto de introducción").first().fill(f.intro);
    await ins.getByLabel("Texto del botón de envío").fill(f.enviar);
    await ins.getByLabel("Mensaje tras enviar").fill(f.exito);
    await expect.poll(async () => (await bloquesDe(page, slug)).find((b) => b.id === id)?.data?.successMessage, { timeout: 30_000 }).toBe(f.exito);
  });
  for (const c of f.campos) {
    await ev.paso(`${f.clave} · añadir campo «${c.etiqueta}» (${c.tipo}${c.obligatorio ? ", obligatorio" : ""})`, async () => {
      await seleccionar(page, id);
      const ins = inspector(page);
      await ins.getByRole("button", { name: /^Añadir campo$/ }).click();
      // El campo nuevo nace con el nombre «Nuevo campo» (los desplegables del inspector también llevan aria-expanded: no sirve «el último»)
      await desplegarItem(page, "Nuevo campo");
      await ins.getByLabel("Tipo de campo").click();
      await page.getByRole("option", { name: c.tipo, exact: true }).click();
      await ins.getByLabel("Pregunta o etiqueta").fill(c.etiqueta);
      if (c.obligatorio) await segmentado(page, "Obligatorio", "Sí");
      if (c.opciones) await ins.getByLabel("Opciones (una por línea)").fill(c.opciones.join("\n"));
      if (c.valorFijo) await ins.getByLabel("Valor fijo (solo campos ocultos)").fill(c.valorFijo);
      await expect.poll(async () => JSON.stringify((await bloquesDe(page, slug)).find((b) => b.id === id)?.data?.fields ?? []), { timeout: 30_000 }).toContain(c.etiqueta);
    });
  }
  if (f.avanzado) {
    const a = f.avanzado;
    await ev.paso(`${f.clave} · opciones avanzadas (modo profesional): ${Object.keys(a).join(", ")}`, async () => {
      await modoProfesional(page);
      await seleccionar(page, id);
      const ins = inspector(page);
      // En modo profesional las opciones avanzadas del formulario están en la pestaña «Avanzado»; la redirección, en «Comportamiento»
      await ins.getByRole("tab", { name: "Avanzado", exact: true }).click();
      if (a.textoPrivacidad !== undefined) await ins.getByLabel("Texto de la casilla de privacidad (opcional)").fill(a.textoPrivacidad);
      if (a.marketing) {
        await segmentado(page, /Casilla opcional de novedades comerciales/, "Sí");
        if (a.textoComercial) await ins.getByLabel(/Texto de la casilla comercial/).fill(a.textoComercial);
      }
      if (a.textoError) await ins.getByLabel("Mensaje si el envío falla (opcional)").fill(a.textoError);
      if (a.captcha) await segmentado(page, /Verificación antirrobots/, "Sí");
      if (a.redirect) {
        await ins.getByRole("tab", { name: "Comportamiento", exact: true }).click();
        await ins.getByRole("combobox", { name: /llevar a/ }).click();
        await page.getByRole("option", { name: /^Otra dirección/ }).click();
        await ins.getByLabel("Dirección del enlace").fill(a.redirect);
      }
      const esperado: string[] = [];
      if (a.marketing) esperado.push('"m":"on"');
      if (a.captcha) esperado.push('"c":"on"');
      if (a.redirect) esperado.push(a.redirect);
      if (a.textoPrivacidad) esperado.push(a.textoPrivacidad);
      if (a.textoError) esperado.push(a.textoError);
      await expect.poll(async () => {
        const d = (await bloquesDe(page, slug)).find((b) => b.id === id)?.data ?? {};
        const j = JSON.stringify({ m: d.marketingConsent, c: d.captcha, r: d.redirectUrl, t: d.consentText, e: d.errorMessage });
        return esperado.every((x) => j.includes(x));
      }, { timeout: 30_000, message: "las opciones avanzadas deben quedar guardadas" }).toBe(true);
    });
  }
  return id;
}

/** «Probar sin efectos» (ST-18) desde el inspector: valida sin consentimiento y luego con él; nada se crea. */
export async function probarSinEfectos(page: Page, slug: string, id: string, ev: Evidencia, f: FormSpec) {
  await ev.paso(`${f.clave} · «Probar formulario» (sin efectos) en el editor`, async () => {
    await seleccionar(page, id);
    await inspector(page).getByRole("button", { name: "Probar formulario" }).click();
    const dlg = page.getByRole("dialog").filter({ hasText: "Probar formulario" });
    await expect(dlg).toBeVisible({ timeout: 20_000 });
    await dlg.getByLabel(reEtiqueta("Nombre")).first().fill(PERSONA.nombre);
    await dlg.getByLabel(reEtiqueta("Correo electrónico")).first().fill(PERSONA.correo);
    for (const c of f.campos.filter((x) => x.obligatorio)) await rellenarCampo(dlg, c);
    await dlg.getByRole("button", { name: f.enviar }).click();
    await expect(dlg.getByText("Para enviarlo, acepta la política de privacidad.")).toBeVisible({ timeout: 10_000 });
    await dlg.getByRole("checkbox", { name: /privacidad/i }).check();
    await dlg.getByRole("button", { name: f.enviar }).click();
    await expect(dlg.getByText("Así respondería tu web")).toBeVisible({ timeout: 30_000 });
    await expect(dlg.getByText("Lo que recibiría tu CRM")).toBeVisible();
    ev.nota(`${f.clave} · resultado de la prueba sin efectos`, (await dlg.getByRole("status").innerText()).slice(0, 400));
    await page.keyboard.press("Escape");
  });
  await ev.paso(`${f.clave} · el servidor revalida: sin consentimiento y con campo obligatorio vacío (simulateForm)`, async () => {
    const block = (await bloquesDe(page, slug)).find((b) => b.id === id);
    const valores = valoresValidos(block);
    const sinConsent = await trpc(page, "cms.simulateForm", { block, values: valores, consent: false });
    ev.nota(`${f.clave} · simulateForm sin consentimiento`, JSON.stringify(sinConsent.data ?? sinConsent.error).slice(0, 300));
    expect(sinConsent.status, sinConsent.error).toBe(200);
    expect(sinConsent.data?.ok, "sin consentimiento el servidor no debe aceptar").toBe(false);
    const buenos = await trpc(page, "cms.simulateForm", { block, values: valores, consent: true });
    ev.nota(`${f.clave} · simulateForm con todo correcto`, JSON.stringify({ ok: buenos.data?.ok, nombre: buenos.data?.lead?.name, avisaria: buenos.data?.ownerWouldBeNotified, issues: buenos.data?.crm?.issues }).slice(0, 300));
    expect(buenos.data?.ok, JSON.stringify(buenos.data ?? buenos.error)).toBe(true);
    const vacio = await trpc(page, "cms.simulateForm", { block, values: {}, consent: true });
    expect(vacio.data?.ok, "con obligatorios vacíos el servidor no debe aceptar").toBe(false);
    ev.nota(`${f.clave} · simulateForm con obligatorios vacíos`, JSON.stringify(vacio.data?.errors ?? {}).slice(0, 300));
  });
}

/** Valores válidos por posición (f0, f1…) para todos los campos obligatorios del bloque. */
export function valoresValidos(block: any): Record<string, string | string[] | boolean> {
  const out: Record<string, string | string[] | boolean> = {};
  ((block?.data?.fields ?? []) as any[]).forEach((c, i) => {
    if (c.required !== "on" || c.kind === "file" || c.kind === "hidden") return;
    const op = String(c.options ?? "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    out[`f${i}`] = c.kind === "email" ? PERSONA.correo : c.kind === "checkbox" ? true : c.kind === "multi" ? [op[0] ?? ""] : c.kind === "select" || c.kind === "radio" ? op[0] ?? "" : c.kind === "number" ? "2" : c.kind === "date" ? "2030-01-15" : c.kind === "time" ? "10:30" : "Texto ficticio de laboratorio";
  });
  return out;
}

/** Rellena un campo del formulario público o del diálogo según su tipo. */
export async function rellenarCampo(form: Locator, c: Campo) {
  const et = reEtiqueta(c.etiqueta);
  switch (c.tipo) {
    case "Desplegable": await form.getByLabel(et).first().selectOption({ label: c.opciones![0] }); break;
    case "Una opción (botones)": await form.getByRole("radiogroup", { name: et }).getByLabel(c.opciones![0], { exact: true }).check(); break;
    case "Varias opciones": await form.getByRole("group", { name: et }).getByLabel(c.opciones![0], { exact: true }).check(); break;
    case "Casilla de sí/no": await form.getByRole("checkbox", { name: et }).check(); break;
    case "Número": await form.getByLabel(et).first().fill("2"); break;
    case "Fecha": await form.getByLabel(et).first().fill("2030-01-15"); break;
    case "Hora": await form.getByLabel(et).first().fill("10:30"); break;
    case "Archivo adjunto": break;
    case "Oculto (dato fijo)": break;
    default: await form.getByLabel(et).first().fill(c.tipo === "Correo electrónico" ? PERSONA.correo : "Texto ficticio de laboratorio");
  }
}

export interface Captura { url: string; input: any }

/** Intercepta el envío del formulario: responde como lo haría el servidor y guarda el cuerpo. NADA llega al servidor. */
export async function simularDestino(page: Page, exito: { redirectUrl?: string } = {}, modo: "ok" | "error500" = "ok"): Promise<Captura[]> {
  const caps: Captura[] = [];
  await page.route("**/api/trpc/public.submitLead**", async (route) => {
    const req = route.request();
    let body: any = null;
    try { body = JSON.parse(req.postData() ?? "null"); } catch { /* sin cuerpo */ }
    caps.push({ url: req.url(), input: body?.json ?? body?.["0"]?.json ?? null });
    const lote = req.url().includes("batch=1");
    if (modo === "error500") {
      const err = { error: { json: { message: "Fallo simulado de laboratorio", code: -32603, data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } } } };
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify(lote ? [err] : err) });
      return;
    }
    const data = { studio: { ok: true, message: "", redirectUrl: exito.redirectUrl ?? "" } };
    const ok = { result: { data: { json: data } } };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(lote ? [ok] : ok) });
  });
  return caps;
}

export const formularioPublico = (page: Page, enviar: string) => page.locator("form").filter({ has: page.getByRole("button", { name: enviar, exact: true }) }).first();

/** Recorrido público de un formulario: validación, consentimiento, éxito, cuerpo enviado y antispam visible. */
export async function recorridoPublico(page: Page, slug: string, ev: Evidencia, f: FormSpec) {
  const caps = await simularDestino(page, { redirectUrl: f.avanzado?.redirect });
  const externos = new Set<string>();
  const host = new URL(BASE).host;
  page.on("request", (r) => { try { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && u.host !== host) externos.add(u.host); } catch { /* data: */ } });
  const url = `/${slug}`;
  let form!: Locator;

  await ev.paso(`${f.clave} · web pública: el formulario se ve con su título y campos`, async () => {
    const r = await page.goto(url, { waitUntil: "domcontentloaded" });
    expect(r?.status()).toBe(200);
    form = formularioPublico(page, f.enviar);
    await expect(form).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("heading", { name: f.titulo }).first()).toBeVisible();
    for (const c of f.campos.filter((x) => x.tipo !== "Oculto (dato fijo)")) await expect(form.getByText(c.etiqueta, { exact: false }).first()).toBeVisible();
  });
  await ev.paso(`${f.clave} · antispam visible: campo trampa invisible y fuera de pantalla`, async () => {
    const trampa = form.locator('input[name="website"]');
    await expect(trampa).toHaveCount(1);
    // Está fuera de pantalla (a la izquierda) y mide 1 px: ni se ve ni se alcanza con el tabulador
    const caja = await trampa.boundingBox();
    expect(caja === null || caja.x + caja.width <= 0, `el campo trampa debe quedar fuera de pantalla: ${JSON.stringify(caja)}`).toBe(true);
    expect(await trampa.getAttribute("tabindex")).toBe("-1");
    expect(await trampa.evaluate((e) => !!e.closest("[aria-hidden='true']")), "oculto a lectores de pantalla").toBe(true);
  });
  await ev.paso(`${f.clave} · validación: enviar vacío muestra errores y NO envía`, async () => {
    await form.getByRole("button", { name: f.enviar, exact: true }).click();
    await expect(form.getByRole("alert").first()).toBeVisible({ timeout: 10_000 });
    expect(await form.getByRole("alert").count()).toBeGreaterThanOrEqual(2);
    expect(caps.length, "no debe haber envío").toBe(0);
  });
  const rellenar = async (correo = PERSONA.correo) => {
    await form.getByLabel(reEtiqueta("Nombre")).first().fill(PERSONA.nombre);
    await form.getByLabel(reEtiqueta("Correo electrónico")).first().fill(correo);
    for (const c of f.campos.filter((x) => x.obligatorio && x.tipo !== "Archivo adjunto")) await rellenarCampo(form, c);
  };
  await ev.paso(`${f.clave} · validación: correo con formato inválido`, async () => {
    await rellenar("esto-no-es-un-correo");
    await form.getByRole("checkbox", { name: /privacidad/i }).check();
    await form.getByRole("button", { name: f.enviar, exact: true }).click();
    await expect(form.getByText("Escribe un correo electrónico válido.")).toBeVisible({ timeout: 10_000 });
    expect(caps.length).toBe(0);
    await form.getByLabel(reEtiqueta("Correo electrónico")).first().fill(PERSONA.correo);
    await form.getByRole("checkbox", { name: /privacidad/i }).uncheck();
  });
  await ev.paso(`${f.clave} · consentimiento obligatorio: sin marcarlo no se envía`, async () => {
    await form.getByRole("button", { name: f.enviar, exact: true }).click();
    await expect(form.getByText("Para enviarlo, acepta la política de privacidad.")).toBeVisible({ timeout: 10_000 });
    expect(caps.length, "sin consentimiento no puede haber envío").toBe(0);
  });
  if (f.avanzado?.marketing) {
    await ev.paso(`${f.clave} · casilla comercial opcional, separada y desmarcada de origen`, async () => {
      const m = form.getByRole("checkbox", { name: /novedades|comercial/i }).first();
      await expect(m).toBeVisible();
      expect(await m.isChecked()).toBe(false);
    });
  }
  await ev.paso(`${f.clave} · envío correcto: éxito en pantalla y cuerpo con consentimiento y sin datos reales`, async () => {
    await form.getByRole("checkbox", { name: /privacidad/i }).check();
    await form.getByRole("button", { name: f.enviar, exact: true }).click();
    if (f.avanzado?.redirect) {
      await expect(page).toHaveURL(new RegExp(esc(f.avanzado.redirect)), { timeout: 15_000 });
    } else {
      await expect(page.getByRole("status").filter({ hasText: f.exito }).first()).toBeVisible({ timeout: 15_000 });
    }
    expect(caps.length).toBe(1);
    const i = caps[0].input;
    expect(i?.source).toBe("web_formulario");
    expect(i?.studioForm?.consent).toBe(true);
    expect(i?.studioForm?.website, "el campo trampa va vacío").toBe("");
    expect(typeof i?.studioForm?.elapsedMs).toBe("number");
    expect(i?.studioForm?.slug).toBe(slug);
    expect(i?.email).toBe(PERSONA.correo);
    const crudo = JSON.stringify(i);
    const correos = crudo.match(/[\w.+-]+@[\w.-]+/g) ?? [];
    expect(correos.every((c) => c.endsWith(".invalid")), `solo correos ficticios: ${correos.join(",")}`).toBe(true);
    ev.nota(`${f.clave} · claves del cuerpo enviado`, `studioForm: ${Object.keys(i.studioForm).join(",")} · values: ${Object.keys(i.studioForm.values).join(",")} · marketingConsent=${String(i.studioForm.marketingConsent)}`);
  });
  ev.nota(`${f.clave} · servidores externos contactados por la página`, externos.size ? [...externos].join(", ") : "ninguno");
}

/** Adjuntos: formato no permitido, tamaño excesivo y envío correcto con un archivo ficticio (nada se guarda: el destino es simulado). */
export async function recorridoAdjuntos(page: Page, slug: string, ev: Evidencia, f: FormSpec, etiqueta: string) {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  const caps = await simularDestino(page);
  await page.goto(`/${slug}`, { waitUntil: "domcontentloaded" });
  const form = formularioPublico(page, f.enviar);
  await expect(form).toBeVisible({ timeout: 60_000 });
  const campo = form.getByLabel(reEtiqueta(etiqueta)).first();
  const rellenarBase = async () => {
    await form.getByLabel(reEtiqueta("Nombre")).first().fill(PERSONA.nombre);
    await form.getByLabel(reEtiqueta("Correo electrónico")).first().fill(PERSONA.correo);
    for (const c of f.campos.filter((x) => x.obligatorio && x.tipo !== "Archivo adjunto")) await rellenarCampo(form, c);
    await form.getByRole("checkbox", { name: /privacidad/i }).check();
  };
  await ev.paso(`${f.clave} · adjuntos: formato no permitido`, async () => {
    await rellenarBase();
    await campo.setInputFiles({ name: "programa-qa.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ-ficticio") });
    await form.getByRole("button", { name: f.enviar, exact: true }).click();
    await expect(form.getByText(/Formato no admitido/)).toBeVisible({ timeout: 10_000 });
    expect(caps.length).toBe(0);
  });
  await ev.paso(`${f.clave} · adjuntos: tamaño excesivo (6 MB sobre un máximo de 5 MB)`, async () => {
    await campo.setInputFiles({ name: "grande-qa.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(6 * 1024 * 1024, 65) });
    await form.getByRole("button", { name: f.enviar, exact: true }).click();
    await expect(form.getByText(/supera el máximo/)).toBeVisible({ timeout: 10_000 });
    expect(caps.length).toBe(0);
  });
  await ev.paso(`${f.clave} · adjuntos: archivo válido viaja en el envío (simulado)`, async () => {
    await campo.setInputFiles({ name: "documento-qa.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 laboratorio-ficticio") });
    await form.getByRole("button", { name: f.enviar, exact: true }).click();
    await expect.poll(() => caps.length, { timeout: 15_000 }).toBe(1);
    const files = caps[0].input?.studioForm?.files ?? [];
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe("documento-qa.pdf");
  });
}

/** Errores de envío: el servidor responde 500 y la persona ve el mensaje (propio o el de siempre) sin perder lo escrito. */
export async function recorridoError(page: Page, slug: string, ev: Evidencia, f: FormSpec) {
  await ev.paso(`${f.clave} · error del servidor: mensaje visible y formulario conservado`, async () => {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    const caps = await simularDestino(page, {}, "error500");
    await page.goto(`/${slug}`, { waitUntil: "domcontentloaded" });
    const form = formularioPublico(page, f.enviar);
    await expect(form).toBeVisible({ timeout: 60_000 });
    await form.getByLabel(reEtiqueta("Nombre")).first().fill(PERSONA.nombre);
    await form.getByLabel(reEtiqueta("Correo electrónico")).first().fill(PERSONA.correo);
    for (const c of f.campos.filter((x) => x.obligatorio && x.tipo !== "Archivo adjunto")) await rellenarCampo(form, c);
    await form.getByRole("checkbox", { name: /privacidad/i }).check();
    await form.getByRole("button", { name: f.enviar, exact: true }).click();
    const esperado = f.avanzado?.textoError || DEFAULT_FORM_ERROR_MESSAGE;
    await expect(page.getByText(esperado, { exact: false }).first()).toBeVisible({ timeout: 15_000 });
    expect(caps.length).toBe(1);
    await expect(form.getByLabel(reEtiqueta("Nombre")).first()).toHaveValue(PERSONA.nombre);
    await expect(form.getByRole("button", { name: f.enviar, exact: true })).toBeEnabled();
  });
}

/** Precarga por enlace: ?query y #ancla?query, select y radio por etiqueta; el texto libre nunca se rellena. */
export async function recorridoPrecarga(page: Page, slug: string, ev: Evidencia, f: FormSpec, casos: Array<{ param: string; valor: string; campo: string; tipo: "select" | "radio"; esperado: string }>) {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await simularDestino(page);
  const valor = async (form: Locator, caso: { campo: string; tipo: "select" | "radio"; esperado: string }) =>
    caso.tipo === "select"
      ? form.getByLabel(reEtiqueta(caso.campo)).first().inputValue()
      : ((await form.getByRole("radiogroup", { name: reEtiqueta(caso.campo) }).getByLabel(caso.esperado, { exact: true }).isChecked()) ? caso.esperado : "");
  for (const caso of casos) {
    for (const forma of ["?query", "#ancla?query"] as const) {
      await ev.paso(`${f.clave} · precarga ${forma}: ${caso.param}=${caso.valor} → «${caso.campo}»`, async () => {
        const q = `${caso.param}=${encodeURIComponent(caso.valor)}`;
        await page.goto(forma === "?query" ? `/${slug}?${q}` : `/${slug}#solicitud?${q}`, { waitUntil: "domcontentloaded" });
        const form = formularioPublico(page, f.enviar);
        await expect(form).toBeVisible({ timeout: 60_000 });
        await expect.poll(() => valor(form, caso), { timeout: 8_000, message: `«${caso.campo}» debe quedar en «${caso.esperado}» con ${forma}` }).toBe(caso.esperado);
      });
    }
  }
  await ev.paso(`${f.clave} · precarga: un valor que no es opción se ignora y el texto libre no se rellena`, async () => {
    await page.goto(`/${slug}?${casos[0].param}=NoExiste&nombre=Intruso`, { waitUntil: "domcontentloaded" });
    const form = formularioPublico(page, f.enviar);
    await expect(form).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(1000);
    await expect(form.getByLabel(reEtiqueta("Nombre")).first()).toHaveValue("");
    if (casos[0].tipo === "select") await expect(form.getByLabel(reEtiqueta(casos[0].campo)).first()).toHaveValue("");
  });
}

/** Cuerpo con las UTM de la dirección (se guardan con el envío). */
export async function recorridoUtm(page: Page, slug: string, ev: Evidencia, f: FormSpec) {
  await ev.paso(`${f.clave} · la medición de campaña (utm_*) viaja con el envío`, async () => {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    const caps = await simularDestino(page);
    await page.goto(`/${slug}?utm_source=qa&utm_campaign=laboratorio`, { waitUntil: "domcontentloaded" });
    const form = formularioPublico(page, f.enviar);
    await expect(form).toBeVisible({ timeout: 60_000 });
    await form.getByLabel(reEtiqueta("Nombre")).first().fill(PERSONA.nombre);
    await form.getByLabel(reEtiqueta("Correo electrónico")).first().fill(PERSONA.correo);
    for (const c of f.campos.filter((x) => x.obligatorio && x.tipo !== "Archivo adjunto")) await rellenarCampo(form, c);
    await form.getByRole("checkbox", { name: /privacidad/i }).check();
    await form.getByRole("button", { name: f.enviar, exact: true }).click();
    await expect.poll(() => caps.length, { timeout: 15_000 }).toBe(1);
    expect(caps[0].input?.studioForm?.meta?.utm).toMatchObject({ source: "qa", campaign: "laboratorio" });
  });
}

/** Ciclo completo de una prueba: crea la página con la interfaz, construye el formulario, lo prueba, publica y verifica. */
export async function cicloFormulario(
  page: Page,
  ev: Evidencia,
  f: FormSpec,
  extra?: (ctx: { slug: string; id: string }) => Promise<void>,
) {
  const token = rnd();
  const slug = `qa-e2e-frm-${f.clave.replace(/[^a-z]/gi, "").toLowerCase().slice(0, 8)}-${token}`;
  let creada = false;
  try {
    await login(page);
    await ev.paso(`${f.clave} · crear página con la interfaz`, async () => { await crearPaginaUI(page, `QA formulario ${f.clave} ${token}`, slug); creada = true; });
    if (!creada) return;
    const id = await construirFormulario(page, slug, ev, f);
    if (!id) return;
    await probarSinEfectos(page, slug, id, ev, f);
    await ev.paso(`${f.clave} · publicar (el diálogo avisa de lo que conviene revisar)`, async () => {
      await cerrarCapas(page);
      const texto = await publicarUI(page, /^Publicar$/);
      ev.nota(`${f.clave} · diálogo de publicar`, texto.slice(0, 500));
    });
    await recorridoPublico(page, slug, ev, f);
    if (extra) await extra({ slug, id });
  } finally {
    if (creada) await dispose(page, slug);
  }
}

export { abrirIzquierdo, canvasReady, dismissGuide, test };
