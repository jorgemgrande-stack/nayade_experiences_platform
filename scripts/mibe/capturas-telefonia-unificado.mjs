/**
 * Recorrido de validación en navegador (Playwright, Chromium) DESDE Mi Big Elephant hasta la telefonía con Zadarma SIMULADO,
 * más la administración central del programa de socios (CRM › Plataforma › Telefonía).
 *
 *   VP=1440|768|390 OUT=<carpeta> node scripts/mibe/capturas-zadarma.mjs
 *
 * Necesita la pila local de scripts/mibe/demo-stack.mts recién arrancada (el recorrido cambia el estado: una pasada por
 * ancho y pila nueva en cada una). Todo es ficticio y aislado: ni una llamada a Zadarma ni a ningún proveedor, ni correos,
 * ni cobros. Las claves que se escriben son inventadas y el campo del secreto es de tipo contraseña.
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const CRM = process.env.DEMO_CRM ?? "http://localhost:8085";
const OUT = process.env.OUT ?? "capturas";
const W = Number(process.env.VP ?? 1440);
const VP = { 1440: { width: 1440, height: 900 }, 768: { width: 768, height: 1024 }, 390: { width: 390, height: 844, mobile: true } }[W];
if (!VP) throw new Error("VP debe ser 1440, 768 o 390");
fs.mkdirSync(OUT, { recursive: true });

const log = [];
const note = (m) => { log.push(m); console.log(m); };
const problems = [];
let n = 0;
let currentStep = "inicio";

const ctx0 = await (await chromium.launch()).newContext({ viewport: { width: VP.width, height: VP.height }, isMobile: !!VP.mobile, deviceScaleFactor: 1, locale: "es-ES" });
const browser = ctx0.browser();
const page = await ctx0.newPage();
// Ruido propio de la pila de demostración (rutas del CRM que la demo no monta) y de antes de iniciar sesión
const NOISE = /\/cp\/v1\/(domain-center|tickets|incidents|backups|implementations|finance|auth\/session)|\/api\/ghl\/inbox\/stream/;
page.on("response", (r) => { if (r.status() >= 400 && !NOISE.test(r.url())) problems.push(`[${currentStep}] HTTP ${r.status()} ${r.url().replace(/\?.*$/, "").slice(0, 140)}`); });
page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push(`[${currentStep}] consola: ${m.text().replace(/\s+/g, " ").slice(0, 200)}`); });
page.on("pageerror", (e) => problems.push(`[${currentStep}] excepción: ${e.message.slice(0, 200)}`));

/** Captura con número de orden y comprobación de desbordes (scroll horizontal) y de textos técnicos. */
async function snap(name, desc, { full = true } = {}) {
  currentStep = name;
  await page.waitForTimeout(900);
  n += 1;
  const nn = String(n).padStart(2, "0");
  const file = path.join(OUT, `${nn}-${name}-${W}.png`);
  const over = await page.evaluate(() => {
    const de = document.documentElement;
    const inScroller = (e) => { for (let p = e.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === "auto" || o === "scroll") return true; } return false; };
    const wide = [...document.querySelectorAll("main *, body > div *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > window.innerWidth + 1 && getComputedStyle(e).position !== "fixed" && !inScroller(e); });
    if (de.scrollWidth <= window.innerWidth + 1 && !wide.length) return null;
    return `contenido fuera de la pantalla (${de.scrollWidth}px de documento, ${window.innerWidth}px de ventana, ${wide.length} elementos: ${wide.slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 40)}`).join(", ")})`;
  });
  const raw = await page.evaluate(() => (document.body.innerText.match(/\b(undefined|NaN|\[object Object\]|TRPCClientError|\{"json")\b/g) ?? []).slice(0, 3).join(","));
  if (full) {
    // El panel desplaza su propio contenido: se alarga la ventana hasta el final del contenido en vez de usar fullPage (que repite la barra lateral)
    await page.setViewportSize({ width: VP.width, height: 3600 });
    await page.waitForTimeout(500);
    const h = await page.evaluate(() => Math.ceil(Math.max(...[...document.querySelectorAll("main *, body > div > *")].map((e) => e.getBoundingClientRect().bottom).filter((b) => b < 3500), 0)));
    await page.setViewportSize({ width: VP.width, height: Math.min(Math.max(VP.height, h + 40), 3500) });
    await page.waitForTimeout(500);
  }
  await page.screenshot({ path: file });
  if (full) await page.setViewportSize({ width: VP.width, height: VP.height });
  note(`${nn}-${name}-${W}.png | ${desc}${over ? ` | DESBORDE ${over}` : ""}${raw ? ` | TEXTO TECNICO ${raw}` : ""}`);
  if (over) problems.push(`[${name}] ${over}`);
  if (raw) problems.push(`[${name}] texto técnico visible: ${raw}`);
}
const text = async (sel) => (await page.locator(sel).first().innerText().catch(() => "")).replace(/\s+/g, " ");
/** Ejecuta un paso del recorrido: si falla, queda anotado y se sigue (no se oculta). */
async function step(id, label, fn) {
  currentStep = id;
  try { await fn(); note(`PASO ${id} OK: ${label}`); }
  catch (e) { note(`PASO ${id} FALLO: ${label} -> ${String(e.message).split("\n")[0]}`); problems.push(`[${id}] ${label}: ${String(e.message).split("\n")[0]}`); await snap(`fallo-${id}`, `estado tras el fallo del paso ${id}`).catch(() => undefined); }
}
const go = async (hash) => { await page.goto(`${CRM}/#/${hash}`); await page.waitForTimeout(1100); };
const panelBase = () => new URL(page.url()).origin;
const panelGo = async (p) => { await page.goto(panelBase() + p); await page.waitForTimeout(2600); };
const clickText = async (re, opt = {}) => page.getByRole("button", { name: re, ...opt }).first().click();

// ── Sesión ──────────────────────────────────────────────────────────────────────────
await page.goto(CRM + "/");
await page.fill("#login-user", process.env.DEMO_USER ?? "root");
await page.fill("#login-password", process.env.DEMO_PW ?? /root: "([^"]+)"/.exec(fs.readFileSync("server/elephantStack.testkit.ts", "utf8"))[1]);
await page.getByRole("button", { name: /entrar|acceder|iniciar/i }).first().click();
await page.waitForSelector("#login-user", { state: "detached", timeout: 20000 });
await page.waitForTimeout(1200);

// 1 · Acceder a Elephant Connect (marketplace ÚNICO de Core, acceso directo desde Mi Big Elephant, mismo pestaña)
await step(1, "Acceder a Elephant Connect (acceso directo)", async () => {
  await go("mi-big-elephant/espacio");
  await snap("crm-mi-espacio", "Paso 1: Mi Big Elephant › Mi espacio (CRM)");
  await page.goto(CRM + "/#/mi-big-elephant/connect");
  await page.waitForURL(/\/admin\/ampliar/, { timeout: 30000 });
  await page.waitForSelector('a[href^="/admin/ampliar/"]', { timeout: 30000 });
  await page.waitForTimeout(1500);
  await snap("core-marketplace", "Paso 1: marketplace único de Core, con el pase corporativo, sin pantalla intermedia");
});
// 2 · Localizar el producto de telefonía (buscador del marketplace)
await step(2, "Localizar Telefonía (buscador del marketplace)", async () => {
  await page.getByRole("searchbox").first().fill("telefonía");
  await page.waitForTimeout(700);
  const hitPhone = await page.getByText("Elephant Phone").count();
  const hitVoice = await page.getByText("Elephant Voice").count();
  if (hitPhone < 1) throw new Error("el buscador no encuentra Elephant Phone con «telefonía»");
  if (hitVoice < 1) throw new Error("el buscador no encuentra Elephant Voice con «telefonía»");
  const pilot = await page.locator('[data-testid="pilot-cards"]').count();
  if (pilot) throw new Error("siguen las tarjetas «en piloto» duplicadas de Centralita y SMS junto a Elephant Phone");
  await snap("buscar-telefonia", "Paso 2: búsqueda «telefonía»: aparecen Elephant Phone y Elephant Voice (que la incluye); sin tarjetas duplicadas");
  note("filtros corporativos: " + JSON.stringify(await page.evaluate(() => Array.from(document.querySelectorAll('[aria-pressed]')).map((e) => e.textContent?.trim()))));
});
// 3 · Ficha comercial con imagen y descripción
await step(3, "Consultar la ficha del producto", async () => {
  await page.getByRole("link", { name: /Ver ficha de Elephant Phone/ }).first().click();
  await page.waitForURL(/\/admin\/ampliar\/connect-phone/, { timeout: 15000 });
  await page.waitForTimeout(2200);
  if (!(await page.locator('[data-testid="phone-includes"]').count())) throw new Error("la ficha de Elephant Phone no muestra «Qué incluye»");
  const planned = await page.locator('[data-phone-feature="planned"]').count();
  const simulated = await page.locator('[data-phone-feature="simulated"]').count();
  note("ficha de Phone: funciones en simulación = " + simulated + "; previstas (sin desarrollar) = " + planned);
  if (!planned) throw new Error("la ficha no distingue las funciones pendientes de desarrollo");
  const t = await page.evaluate(() => document.body.innerText);
  note("ficha: estado visible = " + (t.match(/Piloto interno|Disponible|Próximamente|Activo|Activado|Pendiente de configuración|Requiere configuración/g) ?? []).slice(0, 3).join(" / ") + "; imágenes: " + (await page.locator("main img").count()) + "; botones de compra: " + (await page.getByText(/Contratar/i).count()));
  await snap("ficha-phone", "Paso 3: ficha de Elephant Phone en el marketplace único (qué incluye, qué está en simulación y qué previsto)");
  await page.goto(page.url().replace("connect-phone", "connect-voice"));
  await page.waitForTimeout(2200);
  const v = await page.evaluate(() => document.body.innerText);
  if (!/Elephant Phone/.test(v) || !/Qué incluye Elephant Voice/.test(v)) throw new Error("la ficha de Voice no deja claro que incluye Elephant Phone");
  await snap("ficha-voice-incluye-phone", "Paso 3: ficha de Elephant Voice: incluye Elephant Phone (telefonía) y el agente de voz con IA");
});
// 4 · Activación corporativa (se hace en el CRM, con permisos y reconocimiento de costes) y 5 · costes de terceros
await step(4, "Activar el conector (CRM, confirmación con costes)", async () => {
  await page.goto(CRM + "/#/mi-big-elephant/connect/connect-phone");
  await page.waitForSelector('[data-product="connect-phone"]', { timeout: 20000 });
  await page.getByRole("button", { name: /^Activar/ }).first().click();
  await page.waitForSelector("text=Confirmar operación");
  const dialog = await page.locator('[role="dialog"], dialog').first().innerText().catch(() => "");
  if (!/Costes de terceros/.test(dialog)) throw new Error("la confirmación no muestra los costes de terceros");
  if (/\.\./.test(dialog)) throw new Error("punto duplicado en la confirmación");
  await snap("activar-confirmacion-costes", "Pasos 4 y 5: confirmación de activación con los costes de terceros (activar no autoriza gasto)", { full: false });
  await page.getByRole("button", { name: "Activar", exact: true }).last().click();
  await page.waitForSelector('[data-testid="estado-corporativo"]', { timeout: 15000 });
  await page.waitForTimeout(1500);
});
await step(5, "Estado tras activar y costes de terceros", async () => {
  const st = await text('[data-testid="estado-corporativo"]');
  note("estado corporativo tras activar: " + st);
  await snap("conector-activado-costes", "Paso 5: ficha de gestión tras activar (estado corporativo, telefonía incluida, costes de terceros, estado real del conector)");
});

// 6 · Acceder al asistente (módulo Telefonía del menú → panel → asistente)
await step(6, "Acceder al asistente de telefonía", async () => {
  await go("mi-big-elephant/modulo/telephony");
  await snap("modulo-telefonia-crm", "Paso 6: producto «Telefonía» ya en el menú de Mi Big Elephant");
  await page.getByRole("button", { name: /Abrir Telefonía/ }).click();
  await page.waitForURL(/\.localhost:8085\/admin/, { timeout: 25000 });
  await page.waitForSelector("[data-corporate-bar]", { timeout: 25000 });
  await page.waitForTimeout(2200);
  await snap("panel-telefonia-sin-cuenta", "Paso 6: panel de telefonía de la empresa (pendiente de configurar, sin cuenta), simulado");
  await page.getByRole("link", { name: /Conectar la cuenta/ }).first().click().catch(async () => { await panelGo("/admin/atencion-comercial/telefonia/configurar"); });
  await page.waitForTimeout(2200);
  await snap("asistente-inicio", "Paso 6: asistente de telefonía en diez pasos, paso «Elige tu cuenta»");
});

// 7 · Catálogo de países · 8 · España · 9 · destinos, precios y tarifas
await step(7, "Explorar el catálogo de países", async () => {
  await panelGo("/admin/atencion-comercial/telefonia/configurar?paso=catalogo");
  await page.waitForSelector("select", { timeout: 15000 });
  await snap("catalogo-paises", "Paso 7: catálogo de numeración, selector de países (solo consulta)");
});
await step(8, "Seleccionar España", async () => {
  await page.locator("select").filter({ has: page.locator("option", { hasText: "España" }) }).first().selectOption("ES");
  await page.waitForSelector("text=/destinos/", { timeout: 15000 });
  await snap("catalogo-espana", "Paso 8: España seleccionada, nota de contratación directa y destinos");
});
await step(9, "Consultar destinos, precios y tarifas", async () => {
  await page.getByPlaceholder("Madrid, 91…").fill("Madrid");
  await page.waitForTimeout(500);
  await snap("catalogo-destinos-filtrados", "Paso 9: destinos de España filtrados por zona, con cuota mensual, alta y documentación");
  await page.getByRole("tab", { name: /Tarifas y paquetes/ }).click();
  await page.waitForSelector("text=/Tarifas \\(/", { timeout: 15000 });
  await snap("catalogo-tarifas-paquetes", "Paso 9: tarifas y paquetes del proveedor con su origen y aviso de datos orientativos");
  await page.getByRole("tab", { name: /Numeración por país/ }).click();
});

// 10 · Registro mediante enlace de socio (cuenta nueva)
await step(10, "Simular el registro mediante enlace de socio", async () => {
  await panelGo("/admin/atencion-comercial/telefonia/configurar?paso=cuenta");
  await page.getByRole("radio", { name: /Necesito una cuenta nueva/ }).click();
  await page.waitForTimeout(800);
  await panelGo("/admin/atencion-comercial/telefonia/configurar?paso=registro");
  await snap("registro-enlace-socio", "Paso 10: registro con enlace de socio (explicación y aviso de qué significa el enlace)");
  await clickText(/Registrarme en el proveedor/);
  await page.waitForSelector("text=/enlace es ficticio/", { timeout: 15000 });
  await snap("registro-enlace-emitido", "Paso 10: enlace de socio entregado (ficticio en simulación; no se abre ninguna web)");
  await clickText(/Ya me he registrado y he contratado/);
  await page.waitForTimeout(1200);
  await snap("registro-confirmado", "Paso 10: registro y contratación confirmados por la empresa");
});

// 11 · Vinculación de una cuenta existente
await step(11, "Simular la vinculación de una cuenta existente", async () => {
  await panelGo("/admin/atencion-comercial/telefonia/configurar?paso=cuenta");
  await page.getByRole("radio", { name: /Ya tengo una cuenta/ }).click();
  await page.waitForTimeout(800);
  await panelGo("/admin/atencion-comercial/telefonia/configurar?paso=vinculacion");
  await page.getByLabel(/Clave de usuario/).first().fill("demo-clave-0001");
  await page.getByLabel(/Clave secreta/).first().fill("demo-secreto-0001");
  await snap("vinculacion-claves-ficticias", "Paso 11: vincular cuenta existente con claves ficticias (el secreto va oculto)");
  await clickText(/Conectar mi cuenta/);
  await page.waitForSelector("text=/Cuenta de telefonía activa/", { timeout: 20000 });
  await snap("vinculacion-cuenta-activa", "Paso 11: cuenta vinculada y activa (consulta de saldo simulada)");
});

// 12 · Sincronizar numeración simulada
await step(12, "Sincronizar numeración simulada", async () => {
  await panelGo("/admin/atencion-comercial/telefonia/configurar?paso=numeros");
  await page.getByRole("radio", { name: /Ya tengo un número contratado/ }).click();
  await page.waitForTimeout(800);
  await snap("numeros-antes-de-sincronizar", "Paso 12: sin números detectados todavía; contratación simulada disponible solo en pruebas");
  await clickText(/Simular la contratación en Zadarma/);
  await page.waitForTimeout(1500);
  await clickText(/Comprobar mis números/);
  await page.waitForSelector('[aria-label="Números detectados"] li', { timeout: 15000 });
  await snap("numeros-sincronizados", "Paso 12: números sincronizados desde la cuenta simulada");
});

// Para operar (asignar números, centralita) la licencia debe estar activa: «Marcar configuración completada» en el CRM
await step("12b", "Estado real del conector y confirmación de la configuración", async () => {
  await go("mi-big-elephant/connect/connect-phone");
  await page.waitForSelector('[data-testid="estado-corporativo"]', { timeout: 20000 });
  note("estado antes de confirmar (telefonía sincronizada): " + (await text('[data-testid="estado-corporativo"]')));
  await snap("conector-estado-real", "Elephant Voice con la telefonía sincronizada: el CRM lee el estado real de la conexión");
  const btn = page.getByRole("button", { name: /Marcar configuración completada/ });
  note("  botón «Marcar configuración completada» habilitado = " + (await btn.isEnabled()));
  await btn.click();
  await page.waitForTimeout(2500);
  const st = await text('[data-testid="estado-corporativo"]');
  note("estado tras confirmar: " + st);
  if (!/Activo/.test(st)) throw new Error("tras confirmar con la telefonía conectada debería figurar Activo; figura: " + st);
  await snap("conector-operativo", "Elephant Voice «Activo»: configuración confirmada y conexión comprobada");
  // WhatsApp AI: se activa, pero NO puede declararse operativo sin conexión con Meta (comprobación automática)
  await page.goto(CRM + "/#/mi-big-elephant/connect/connect-whatsapp-ai");
  await page.waitForSelector('[data-testid="estado-corporativo"]', { timeout: 20000 });
  if (await page.getByRole("button", { name: /^Activar/ }).count()) {
    await page.getByRole("button", { name: /^Activar/ }).first().click();
    await page.getByRole("button", { name: "Activar", exact: true }).last().click();
    await page.waitForTimeout(2500);
  }
  note("WhatsApp AI estado: " + (await text('[data-testid="estado-corporativo"]')) + " | aviso de conexión: " + (await text('[data-testid="servicio-sin-conexion"]')));
  const wb = page.getByRole("button", { name: /Marcar configuración completada/ });
  note("  WhatsApp AI: «Marcar configuración completada» habilitado = " + (await wb.isEnabled().catch(() => "n/a")));
  await snap("whatsapp-sin-conexion", "WhatsApp AI activado pero sin conexión con Meta: no se puede declarar operativo");
});

// 13 · Asignar un número a Voice AI
await step(13, "Asignar un número a la Centralita (licencia de Phone)", async () => {
  await page.goto(CRM + "/#/mi-big-elephant/modulo/telephony");
  await page.getByRole("button", { name: /Abrir Telefonía/ }).click();
  await page.waitForURL(/\.localhost:8085\/admin/, { timeout: 25000 });
  await panelGo("/admin/atencion-comercial/telefonia/configurar?paso=servicios");
  const voice = page.locator("li").filter({ has: page.locator("input[type=checkbox]") }).filter({ hasText: "Centralita" }).first();
  const selOf = () => page.locator("li").filter({ hasText: "Centralita" }).locator("select").first();
  for (let i = 0; i < 3 && !(await selOf().count()); i++) {
    if (!(await voice.locator("input[type=checkbox]").isChecked())) await voice.locator("input[type=checkbox]").check();
    await page.waitForTimeout(2500);
    const toasts = await page.locator("[data-sonner-toast]").allInnerTexts();
    if (toasts.length) note(`  avisos al marcar Centralita: ${toasts.join(" | ").replace(/\s+/g, " ")}`);
    if (!(await selOf().count())) await panelGo("/admin/atencion-comercial/telefonia/configurar?paso=servicios");
  }
  const sel = selOf();
  await sel.waitFor({ timeout: 15000 });
  const opts = await sel.locator("option").allTextContents();
  const target = (await sel.locator("option").evaluateAll((os) => os.map((o) => o.value).filter(Boolean)))[0];
  if (!target) throw new Error(`Centralita no ofrece números (${opts.join("|")})`);
  await sel.selectOption(target);
  await page.waitForTimeout(1500);
  await snap("servicios-voice-numero-asignado", "Paso 13: número de la empresa asignado a la Centralita con la licencia de Phone (el número sigue siendo de la empresa)");
});

// 14 · Pantalla de Centralita y estado de Voice (no operable: falta la IA)
await step(14, "Comprobar la Centralita y que Voice AI no se ofrece sin su proveedor", async () => {
  await panelGo("/admin/atencion-comercial/telefonia/configurar?paso=servicios");
  const vb = page.locator("li").filter({ has: page.locator("input[type=checkbox]") }).filter({ hasText: "Voice AI" }).first();
  if (await vb.count()) note("  Voice AI en el asistente: casilla " + ((await vb.locator("input[type=checkbox]").isDisabled()) ? "bloqueada" : "disponible") + "; texto: " + (await vb.innerText()).replace(/\s+/g, " ").slice(0, 160));
  await snap("servicios-sin-voice", "Paso 14: servicios del asistente con la licencia de Phone (Voice AI no es operable sin su licencia y su proveedor)");
  await panelGo("/admin/atencion-comercial/centralita");
  await snap("centralita", "Paso 14: pantalla de Centralita (extensiones, grupo de atención y aplicar)");
});

// 15 · Estado de WhatsApp AI
await step(15, "Consultar el estado de WhatsApp AI", async () => {
  await panelGo("/admin/atencion-comercial/telefonia/configurar?paso=servicios");
  const wa = page.locator("li").filter({ has: page.locator("input[type=checkbox]") }).filter({ hasText: "WhatsApp" }).first();
  const box = wa.locator("input[type=checkbox]");
  const bloqueado = await box.isDisabled();
  note("  WhatsApp AI en el asistente: casilla " + (bloqueado ? "bloqueada (sin conexión con Meta la licencia no es operativa)" : "disponible") + "; texto: " + (await wa.innerText()).replace(/\s+/g, " ").slice(0, 200));
  await snap("servicios-whatsapp-estado", "Paso 15: servicios del asistente; WhatsApp AI no se ofrece como operativo sin conexión comprobada con Meta (simulación: no hay credenciales)");
  if (!bloqueado) await box.check();
  await page.waitForTimeout(800);
  await panelGo("/admin/atencion-comercial/telefonia/configurar?paso=comprobacion");
  await clickText(/Comprobar ahora/);
  await page.waitForTimeout(2500);
  await snap("comprobacion-servicios-whatsapp", "Paso 15: comprobación por servicio (qué funciona y qué necesita intervención)");
});

// 16 · Panel de telefonía
await step(16, "Revisar el panel de telefonía", async () => {
  await panelGo("/admin/atencion-comercial/telefonia");
  const side = (await page.locator("nav, aside").allInnerTexts()).join(" ");
  for (const must of ["Telefonía", "Centralita"]) if (!side.includes(must)) throw new Error("con la licencia de Phone falta en el menú: " + must);
  if (side.includes("Llamadas IA")) throw new Error("con solo Phone aparece «Llamadas IA» en el menú");
  const diag = await text('[data-testid="diag-phone-estado"]');
  note("  diagnóstico de Elephant Phone: " + diag + " | de Elephant Voice: " + (await text('[data-testid="diag-voice-estado"]') || "sin licencia"));
  if (!diag) throw new Error("el panel no muestra el diagnóstico de Elephant Phone");
  await snap("panel-telefonia", "Paso 16: panel de telefonía con la licencia exclusiva de Phone: diagnóstico independiente, saldo, tarifa, números y llamadas (simulado)");
  await panelGo("/admin/atencion-comercial/mis-numeros");
  await snap("mis-numeros", "Paso 16: Mis números, con las asignaciones a cada servicio");
});

// 17 · Desactivar y reactivar el conector
await step(17, "Desactivar y reactivar el conector", async () => {
  await go("mi-big-elephant/connect/connect-phone");
  await page.waitForSelector('[data-testid="estado-corporativo"]', { timeout: 20000 });
  await page.getByRole("button", { name: "Desactivar" }).first().click();
  await page.waitForSelector("text=Confirmar operación");
  await snap("desactivar-confirmacion", "Paso 17: confirmación de desactivación (los datos se conservan)", { full: false });
  await page.getByRole("button", { name: "Desactivar", exact: true }).last().click();
  await page.waitForTimeout(2500);
  note("estado tras desactivar: " + (await text('[data-testid="estado-corporativo"]')));
  await snap("desactivado", "Paso 17: Elephant Voice desactivado; la telefonía sale del menú");
  await page.getByRole("button", { name: /Reactivar|^Activar/ }).first().click();
  await page.waitForSelector("text=Confirmar operación");
  await page.getByRole("button", { name: /Reactivar|Activar/ }).last().click();
  await page.waitForTimeout(2500);
  note("estado tras reactivar: " + (await text('[data-testid="estado-corporativo"]')));
  await snap("reactivado", "Paso 17: Elephant Voice reactivado con sus datos conservados");
  await go("mi-big-elephant/modulo/telephony");
  await page.getByRole("button", { name: /Abrir Telefonía/ }).click();
  await page.waitForURL(/\.localhost:8085\/admin/, { timeout: 25000 });
  await panelGo("/admin/atencion-comercial/telefonia");
  const keeps = (await page.locator("body").innerText()).includes("+34");
  note(`  tras reactivar: el panel conserva números = ${keeps}`);
  await snap("panel-tras-reactivar", "Paso 17: panel de telefonía tras reactivar (cuenta y números conservados)");
});

// V1 · Elephant Voice: se activa, incluye Phone, pero NO es operativa sin su proveedor de IA (ni por tener Zadarma)
await step("V1", "Elephant Voice no se declara operativo solo con la telefonía conectada", async () => {
  await go("mi-big-elephant/connect/connect-voice");
  await page.waitForSelector('[data-testid="estado-corporativo"]', { timeout: 20000 });
  await page.getByRole("button", { name: /^Activar/ }).first().click();
  await page.waitForSelector("text=Confirmar operación");
  await page.getByRole("button", { name: "Activar", exact: true }).last().click();
  await page.waitForTimeout(2500);
  const st = await text('[data-testid="estado-corporativo"]');
  const warn = await text('[data-testid="servicio-sin-conexion"]');
  note("Voice tras activar (telefonía conectada, sin proveedor de IA): " + st + " | aviso: " + warn);
  const btn = page.getByRole("button", { name: /Marcar configuración completada/ });
  const enabled = await btn.isEnabled().catch(() => false);
  note("  «Marcar configuración completada» habilitado = " + enabled);
  if (/Activo$|Activo /.test(st) && !/Activado/.test(st)) throw new Error("Voice figura Activo sin el proveedor de IA: " + st);
  if (enabled) throw new Error("se puede marcar Voice como configurado sin el proveedor de IA");
  await snap("voice-sin-ia", "Elephant Voice activado: incluye Phone, pero no es operativo hasta que responda el proveedor de voz con IA");
  await page.getByRole("button", { name: "Desactivar" }).first().click();
  await page.waitForSelector("text=Confirmar operación");
  await page.getByRole("button", { name: "Desactivar", exact: true }).last().click();
  await page.waitForTimeout(2200);
  await go("mi-big-elephant/connect/connect-phone");
  await page.waitForSelector('[data-testid="estado-corporativo"]', { timeout: 20000 });
  const ph = await text('[data-testid="estado-corporativo"]');
  note("Phone tras activar y desactivar Voice: " + ph);
  if (/Disponible/.test(ph)) throw new Error("al desactivar Voice se perdió la licencia de Phone");
  await snap("phone-conservado-tras-voice", "Desactivar Voice no retira Phone: sigue activo con su configuración");
});

// ── Administración central (CRM › Plataforma › Telefonía) ─────────────────────────────────────────────
await step("S1", "Socios: proveedor (configuración central)", async () => {
  await go("plataforma/telefonia");
  await page.getByRole("heading", { name: "Telefonía" }).first().waitFor({ timeout: 15000 });
  await snap("crm-proveedor", "Socios: pestaña Proveedor, modo, modalidades y países (configuración central)");
});
await step("S2", "Socios: empresas (métricas por empresa)", async () => {
  await go("plataforma/telefonia/empresas");
  await page.waitForTimeout(1500);
  await snap("crm-empresas", "Métricas: empresas con vinculación, números y servicios (solo recuentos y estados)");
  const row = page.locator("table tbody tr, [data-company]").first();
  if (await row.count()) { await row.click().catch(() => undefined); await page.waitForTimeout(1200); await snap("crm-empresa-detalle", "Métricas: detalle de la empresa (sin teléfonos ni contenidos)"); }
});
await step("S3", "Socios: configuración comercial del programa", async () => {
  await go("plataforma/telefonia/socios");
  await page.waitForSelector("text=/Programa de socios/", { timeout: 15000 });
  await snap("crm-socios-vacio", "Socios: programa de socios sin configurar (preparación pendiente)");
  await page.getByLabel(/Enlace de socio/).fill("https://zadarma.com/es/?ref=ficticio-demo");
  await page.getByLabel(/Porcentaje contractual/).fill("10");
  await page.getByLabel(/Umbral de retirada · PayPal/).fill("10");
  await page.getByLabel(/Umbral de retirada · transferencia/).fill("20");
  await page.getByLabel(/Condiciones de liquidación/).fill("Condiciones ficticias de demostración.");
  await page.getByRole("button", { name: /Guardar configuración/ }).click();
  await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
  await page.getByRole("button", { name: "Guardar", exact: true }).last().click();
  await page.waitForSelector("text=/Configuración guardada/", { timeout: 15000 });
  await snap("crm-socios-configurado", "Socios: configuración privada guardada (enlace enmascarado; datos ficticios)");
});
await step("S4", "Socios: comisiones, atribución y apuntes", async () => {
  await go("plataforma/telefonia/comisiones");
  await page.waitForTimeout(1500);
  const sec = (h) => page.locator("section, .card").filter({ has: page.getByRole("heading", { name: h }) }).first();
  const confirmIfAny = async () => { await page.waitForTimeout(500); if (await page.locator('[role="dialog"]').count()) await page.locator('[role="dialog"]').getByRole("button").last().click(); await page.waitForTimeout(900); };
  await sec("Porcentaje de comisión").getByLabel("Porcentaje", { exact: true }).fill("10");
  await sec("Porcentaje de comisión").getByLabel("Vigente desde").fill("2026-12-01");
  await sec("Porcentaje de comisión").getByRole("button", { name: /Añadir porcentaje/ }).click();
  await confirmIfAny();
  const at = sec("Atribución por empresa");
  await at.locator("select").nth(0).selectOption({ index: 1 });
  await at.locator("select").nth(1).selectOption("confirmed");
  await at.getByLabel("Desde").fill("2026-12-01");
  await at.getByLabel("En qué se basa").fill("Dato ficticio de demostración");
  await at.getByRole("button", { name: /Anotar atribución/ }).click();
  await confirmIfAny();
  const en = sec("Anotar un apunte");
  await en.locator("select").nth(1).selectOption({ index: 1 });
  await en.getByLabel("Fecha").fill("2026-12-10");
  await en.getByLabel("Importe").fill("50");
  await en.getByLabel("Referencia del proveedor").fill("DEMO-0001");
  await en.getByRole("button", { name: /Guardar apunte/ }).click();
  await confirmIfAny();
  await page.waitForTimeout(1200);
  await snap("crm-comisiones", "Comisiones y métricas: porcentaje vigente, atribución confirmada y un apunte ficticio con la comisión estimada");
});

fs.writeFileSync(path.join(OUT, `registro-${W}.txt`), [`# Ancho ${W}`, ...log, "", "# Errores de consola/red y avisos", ...(problems.length ? problems : ["(ninguno)"])].join("\n"));
await browser.close();
console.log(`\nPROBLEMAS (${problems.length})\n${problems.join("\n")}`);
