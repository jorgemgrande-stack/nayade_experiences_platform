/**
 * Recorridos visuales DEFINITIVOS de Mi Big Elephant (Playwright, Chromium) sobre la pila local de demostración.
 *
 *   VP=1440|768|390 OUT=<carpeta> node scripts/mibe/capturas-mibe.mjs
 *
 * Necesita scripts/mibe/demo-stack.mts en marcha (siembra consumos de 14 días, presupuesto con aviso disparado y empleados
 * con roles distintos: Ana = comercial/editora, Sara = administradora, Pablo = comercial con ajuste «publicar», Luis y Marta).
 * Es idempotente entre anchos (las activaciones solo se hacen la primera vez), así que se puede lanzar 1440, 768 y 390 seguidos.
 * Todo ficticio y aislado: sin proveedores reales, sin correos, sin cobros. Las contraseñas son claves de prueba locales.
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const CRM = process.env.DEMO_CRM ?? "http://localhost:8085";
const OUT = process.env.OUT ?? "capturas";
const W = Number(process.env.VP ?? 1440);
const VP = { 1440: { width: 1440, height: 900 }, 768: { width: 768, height: 1024 }, 390: { width: 390, height: 844, mobile: true } }[W];
if (!VP) throw new Error("VP debe ser 1440, 768 o 390");
const USERS = {
  root: "Raiz-Segura-Prado-2026!",
  ana: "Ventas-Luna-Sol-4821",
  pablo: "Cobre-Faro-Nube-5512",
};
fs.mkdirSync(OUT, { recursive: true });

const log = [];
const note = (m) => { log.push(m); console.log(m); };
const problems = [];
let n = 0;
let currentStep = "inicio";
const NOISE = /\/cp\/v1\/(domain-center|tickets|incidents|backups|implementations|finance|auth\/session)|\/api\/ghl\/inbox\/stream/;

const browser = await chromium.launch();
const newCtx = () => browser.newContext({ viewport: { width: VP.width, height: VP.height }, isMobile: !!VP.mobile, deviceScaleFactor: 1, locale: "es-ES" });
function watch(page, who) {
  page.on("response", (r) => { if (r.status() >= 400 && !NOISE.test(r.url())) problems.push(`[${currentStep}/${who}] HTTP ${r.status()} ${r.url().replace(/\?.*$/, "").slice(0, 140)}`); });
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push(`[${currentStep}/${who}] consola: ${m.text().replace(/\s+/g, " ").slice(0, 200)}`); });
  page.on("pageerror", (e) => problems.push(`[${currentStep}/${who}] excepción: ${e.message.slice(0, 200)}`));
}
async function session(user) {
  const ctx = await newCtx();
  const page = await ctx.newPage();
  watch(page, user);
  await page.goto(CRM + "/");
  await page.fill("#login-user", user);
  await page.fill("#login-password", USERS[user]);
  await page.getByRole("button", { name: /entrar|acceder|iniciar/i }).first().click();
  await page.waitForSelector("#login-user", { state: "detached", timeout: 20000 });
  await page.waitForTimeout(1200);
  return page;
}

/** Medidas de desborde y de textos técnicos (se anotan en el registro y en los problemas). */
async function checks(page, name) {
  const over = await page.evaluate(() => {
    const de = document.documentElement;
    const inScroller = (e) => { for (let p = e.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === "auto" || o === "scroll") return true; } return false; };
    const wide = [...document.querySelectorAll("main *, body > div *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > window.innerWidth + 1 && getComputedStyle(e).position !== "fixed" && !inScroller(e); });
    if (de.scrollWidth <= window.innerWidth + 1 && !wide.length) return null;
    return `contenido fuera de la pantalla (${de.scrollWidth}px de documento, ${window.innerWidth}px de ventana, ${wide.length} elementos: ${wide.slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 40)}`).join(", ")})`;
  });
  const raw = await page.evaluate(() => (document.body.innerText.match(/\b(undefined|NaN|\[object Object\]|TRPCClientError|\{"json")\b/g) ?? []).slice(0, 3).join(","));
  if (over) problems.push(`[${name}] ${over}`);
  if (raw) problems.push(`[${name}] texto técnico visible: ${raw}`);
  return { over, raw };
}
const tall = async (page, h = 3600) => { await page.setViewportSize({ width: VP.width, height: h }); await page.waitForTimeout(500); };
const normal = async (page) => { await page.setViewportSize({ width: VP.width, height: VP.height }); };

/** Captura. mode: "view" (ventana), "full" (alarga hasta el final del contenido) o {from, to?, toTop?} (rango de elementos). */
async function snap(page, name, desc, mode = "full") {
  currentStep = name;
  await page.waitForTimeout(900);
  n += 1;
  const nn = String(n).padStart(2, "0");
  const file = path.join(OUT, `${nn}-${name}-${W}.png`);
  const { over, raw } = await checks(page, name);
  if (mode === "view") await page.screenshot({ path: file });
  else if (mode === "full") {
    await tall(page);
    const h = await page.evaluate(() => Math.ceil(Math.max(...[...document.querySelectorAll("main *, body > div > *")].map((e) => e.getBoundingClientRect().bottom).filter((b) => b < 3500), 0)));
    await page.setViewportSize({ width: VP.width, height: Math.min(Math.max(VP.height, h + 40), 3500) });
    await page.waitForTimeout(500);
    await page.screenshot({ path: file });
    await normal(page);
  } else {
    await tall(page, 4200);
    const box = await page.evaluate(({ from, to, toTop }) => {
      const a = document.querySelector(from)?.getBoundingClientRect();
      const b = to ? document.querySelector(to)?.getBoundingClientRect() : a;
      if (!a || !b) return null;
      return { x: Math.max(0, Math.floor(Math.min(a.left, b.left)) - 8), y: Math.max(0, Math.floor(a.top) - 8), r: Math.ceil(Math.max(a.right, b.right)) + 8, b: Math.ceil(toTop ? b.top : b.bottom) + 8 };
    }, mode);
    if (!box) throw new Error(`no existe ${mode.from}`);
    await page.screenshot({ path: file, clip: { x: box.x, y: box.y, width: Math.min(VP.width, box.r) - box.x, height: box.b - box.y } });
    await normal(page);
  }
  note(`${nn}-${name}-${W}.png | ${desc}${over ? ` | DESBORDE ${over}` : ""}${raw ? ` | TEXTO TECNICO ${raw}` : ""}`);
}
async function step(id, label, fn) {
  currentStep = id;
  try { await fn(); note(`PASO ${id} OK: ${label}`); }
  catch (e) { note(`PASO ${id} FALLO: ${label} -> ${String(e.message).split("\n")[0]}`); problems.push(`[${id}] ${label}: ${String(e.message).split("\n")[0]}`); }
}
const crmGo = async (page, hash) => { await page.goto(`${CRM}/#/${hash}`); await page.waitForTimeout(1300); };
const origin = (page) => new URL(page.url()).origin;
const panelGo = async (page, p) => { await page.goto(origin(page) + p); await page.waitForTimeout(2800); };

const root = await session("root");

// ── Activaciones (solo la primera vez) ──────────────────────────────────────────────
await crmGo(root, "mi-big-elephant/connect");
await root.waitForSelector('[data-product="internal-studio"]');
for (const key of ["internal-studio", "connect-voice"]) {
  const card = root.locator(`[data-product="${key}"]`);
  if ((await card.getByRole("button", { name: /^Activar/ }).count()) > 0) {
    await card.getByRole("button", { name: /^Activar/ }).click();
    await root.waitForSelector("text=Confirmar operación");
    await root.getByRole("button", { name: "Activar", exact: true }).last().click();
    await root.waitForSelector(`[data-product="${key}"] >> text=/Licencia activa/`, { timeout: 15000 });
    note(`(preparación) activado ${key}`);
  }
}

// Elephant Voice queda «pendiente de configurar» hasta marcarlo operativo: solo entonces su licencia abre Voice AI y Telefonía en la barra
{
  const setup = root.locator('[data-product="connect-voice"]').getByRole("button", { name: /Marcar configuración completada/ });
  if ((await setup.count()) > 0) { await setup.click(); await root.waitForSelector('[data-product="connect-voice"] >> text=/Operativo/', { timeout: 15000 }); note("(preparación) Elephant Voice marcado operativo"); }
}

// ═══ (a) Navegación corporativa ═══════════════════════════════════════════════════════
await step("a1", "CRM: menú Mi Big Elephant con módulos activos", async () => {
  await crmGo(root, "dashboard");
  await root.waitForTimeout(1500);
  await snap(root, "nav-crm-dashboard-menu", "Dashboard del CRM con el bloque «Mi Big Elephant» en el menú (Mi espacio, Connect, módulos activos, Mis recursos, Configuración)", "view");
});
await step("a2", "Barra corporativa en el panel (Telefonía)", async () => {
  await crmGo(root, "mi-big-elephant/modulo/telephony");
  await root.getByRole("button", { name: /^Abrir Telefon/ }).click();
  await root.waitForSelector("[data-corporate-bar]", { timeout: 30000 });
  await root.waitForTimeout(2500);
  await snap(root, "nav-barra-corporativa", "Panel de la empresa con la barra corporativa: identidad Big Elephant, Dashboard, Mi espacio, Elephant Connect, Mis recursos, módulos activos y «Volver al CRM»", "view");
  note(`  enlaces CRM de la barra: ${await root.locator("[data-corporate-crm] a").allInnerTexts()} | módulos: ${await root.locator("[data-corporate-modules] a").allInnerTexts()}`);
});
await step("a3", "Navegación directa entre dos módulos sin volver al CRM", async () => {
  const before = root.url();
  await root.locator('[data-corporate-modules] [data-module="voice-ai"]').click();
  await root.waitForURL(/agente-ia/, { timeout: 15000 });
  await root.waitForTimeout(2500);
  note(`  de ${before.replace(/^https?:\/\/[^/]+/, "")} a ${root.url().replace(/^https?:\/\/[^/]+/, "")} (mismo origen: ${origin(root) === new URL(before).origin})`);
  await snap(root, "nav-directa-entre-modulos", "Voice AI abierto desde la barra, sin pasar por el CRM; el módulo actual queda resaltado", "view");
});
await step("a4", "Studio a pantalla completa con botón de regreso", async () => {
  await panelGo(root, "/admin/studio");
  await root.waitForSelector("[data-corporate-back]", { timeout: 30000 });
  await root.waitForTimeout(2500);
  await snap(root, "nav-studio-pantalla-completa", "Elephant Studio a pantalla completa con el botón «Volver al CRM»", "view");
});
await step("a5", "Panel: dashboard con licencia corporativa", async () => {
  await panelGo(root, "/admin");
  await root.waitForSelector("[data-corporate-bar]", { timeout: 30000 });
  await root.waitForTimeout(2000);
  const forbidden = await root.locator("text=/no tienen acceso a esta sección|sin acceso/i").count();
  const essential = await root.locator("text=/Tu plan:?\\s*Essential/i").count();
  const lic = await root.locator("[data-corporate-license]").allInnerTexts();
  note(`  inicio del panel: tarjetas «sin acceso» = ${forbidden}; «Tu plan: Essential» = ${essential}; licencia mostrada = ${JSON.stringify(lic)}`);
  if (forbidden || essential || !lic.length) problems.push(`[a5] inicio del panel: sin acceso=${forbidden}, Essential=${essential}, licencia=${lic.length}`);
  await snap(root, "panel-dashboard-licencia-corporativa", "Inicio del panel con «Licencia corporativa · Big Elephant»; sin tarjetas «sin acceso» ni «Tu plan: Essential»", "full");
});
await step("a6", "Regreso al CRM desde la barra", async () => {
  await root.locator("[data-corporate-bar] button").click();
  await root.waitForURL(/localhost:8085\/#\/mi-big-elephant|localhost:8085\/#\//, { timeout: 20000 });
  note(`  regreso: ${root.url()}`);
  await root.waitForTimeout(1500);
  await snap(root, "nav-regreso-al-crm", "De vuelta en el CRM, en la pantalla de origen de Mi Big Elephant", "view");
});

// ═══ (b) Mi espacio ═══════════════════════════════════════════════════════════════════
await step("b", "Mi espacio", async () => {
  await crmGo(root, "mi-big-elephant/espacio");
  await snap(root, "mi-espacio", "Mi espacio: estado de la plataforma propia, módulos y licencias, integraciones", "full");
});

// ═══ (c) Elephant Connect ═════════════════════════════════════════════════════════════
await step("c1", "Connect: catálogo", async () => {
  await crmGo(root, "mi-big-elephant/connect");
  await root.waitForSelector('[data-product="connect-voice"]');
  await snap(root, "connect-catalogo", "Elephant Connect: catálogo con buscador, módulos propios y productos por familias (parte superior)", "view");
});
await step("c2", "Connect: ficha", async () => {
  await root.fill("#mibe-search", "elephant voice");
  await root.waitForTimeout(500);
  await root.locator('[data-product="connect-voice"]').getByRole("button", { name: "Ver ficha" }).click();
  await root.waitForSelector('[data-ficha="connect-voice"]');
  await snap(root, "connect-ficha", "Ficha de Elephant Voice (buscador filtrado): qué incluye, estado y costes de terceros", "full");
});

// ═══ (d) Activación de módulos (confirmación de coste de terceros) ═══════════════════
await step("d1", "Confirmación de coste de terceros", async () => {
  await crmGo(root, "mi-big-elephant/connect");
  await root.fill("#mibe-search", "");
  await root.waitForSelector('[data-product="connect-whatsapp-ai"]');
  await root.locator('[data-product="connect-whatsapp-ai"]').getByRole("button", { name: /^Activar/ }).click();
  await root.waitForSelector("text=Confirmar operación");
  const dialog = await root.locator('[role="dialog"], dialog').first().innerText().catch(() => "");
  if (!/Costes de terceros/.test(dialog)) throw new Error("la confirmación no muestra los costes de terceros");
  await snap(root, "activar-confirmacion-costes", "Activar un módulo pide confirmar los costes de terceros (activar no autoriza gasto). Se cancela: no se activa", "view");
  await root.getByRole("button", { name: /^Cancelar$/ }).first().click().catch(() => root.keyboard.press("Escape"));
  await root.waitForTimeout(500);
});
await step("d2", "Módulos activos", async () => {
  await crmGo(root, "mi-big-elephant/connect");
  await root.fill("#mibe-search", "");
  await root.waitForSelector('[data-product="internal-studio"]');
  await root.fill("#mibe-search", "elephant voice");
  await root.waitForTimeout(500);
  await snap(root, "activar-modulos-activos", "Elephant Voice con licencia activa y operativa; Studio, Voice AI y Telefonía aparecen en el menú «Activos» de Mi Big Elephant", "full");
});

// ═══ (e) Elephant Studio: editor sin permiso de publicar y publicador ═════════════════
const ana = await session("ana");
await step("e1", "Studio con empleada editora (Ana)", async () => {
  await crmGo(ana, "mi-big-elephant/modulo/studio");
  await ana.getByRole("button", { name: /Abrir Elephant Studio/ }).click();
  await ana.getByRole("button", { name: /Publicar/ }).first().waitFor({ timeout: 30000 });
  await ana.waitForTimeout(3500);
  const btn = ana.getByRole("button", { name: /Publicar/ }).first();
  const info = await btn.evaluate((e) => ({ disabled: e.disabled, title: e.title }));
  note(`  Ana: Publicar deshabilitado=${info.disabled}; aviso (title)=«${info.title}»`);
  if (!info.disabled || !/permiso de publicación/.test(info.title)) throw new Error("Publicar no está deshabilitado con el aviso esperado");
  await btn.hover({ force: true }).catch(() => undefined);
  await snap(ana, "studio-editor-sin-publicar", "Studio con empleada editora: edita y guarda borradores; «Publicar» deshabilitado (aviso «Necesitas permiso de publicación» al pasar el cursor)", "view");
});
await step("e2", "Aviso de permiso en la gestión de páginas", async () => {
  await panelGo(ana, "/admin/cms/paginas");
  await ana.waitForSelector('[data-testid="studio-permission-notice"]', { timeout: 20000 });
  await snap(ana, "studio-aviso-permiso-publicar", "Gestión de páginas con el aviso fijo «Necesitas permiso de publicación»: puede editar y guardar, no publicar", "view");
});
await ana.context().close();
const pablo = await session("pablo");
await step("e3", "Studio con publicador (Pablo)", async () => {
  await crmGo(pablo, "mi-big-elephant/modulo/studio");
  await pablo.getByRole("button", { name: /Abrir Elephant Studio/ }).click();
  await pablo.getByRole("button", { name: /Publicar/ }).first().waitFor({ timeout: 30000 });
  await pablo.waitForTimeout(3500);
  const info = await pablo.getByRole("button", { name: /Publicar/ }).first().evaluate((e) => ({ disabled: e.disabled, title: e.title }));
  note(`  Pablo: Publicar deshabilitado=${info.disabled}`);
  if (info.disabled) throw new Error("Publicar sigue deshabilitado para el publicador");
  await snap(pablo, "studio-publicador", "Studio con un empleado con permiso de publicación: «Publicar» disponible (no se pulsa)", "view");
});
await pablo.context().close();

// ═══ (f) Gestión de empleados ═════════════════════════════════════════════════════════
await step("f1", "Empleados: operadores del CRM", async () => {
  await crmGo(root, "administracion/operadores");
  await root.waitForSelector("text=Nuevo operador");
  await snap(root, "empleados-operadores", "Administración › Operadores: plantilla con roles distintos (superadministrador, administrador, comercial, soporte, solo lectura), estado y último acceso", "full");
});
await step("f2", "Empleados: nuevo operador", async () => {
  await root.getByRole("button", { name: /Nuevo operador/ }).click();
  await root.waitForTimeout(900);
  await snap(root, "empleados-nuevo-operador", "Alta de un empleado: usuario, rol y contraseña inicial (formulario sin enviar)", "view");
  await root.keyboard.press("Escape");
  await root.waitForTimeout(500);
});

// ═══ (g) Permisos ═════════════════════════════════════════════════════════════════════
await step("g", "Permisos de las personas", async () => {
  await crmGo(root, "mi-big-elephant/configuracion");
  await root.waitForSelector("[data-permissions] table", { timeout: 15000 });
  await snap(root, "permisos-editor", "Editor de permisos: una columna por capacidad (consultar, activar, configurar, administrar Studio, editar, publicar, comunicaciones, consumos, presupuestos, credenciales, costes) y casillas por persona", { from: "[data-permissions]" });
  await root.evaluate(() => { const t = document.querySelector("[data-permissions] table")?.parentElement; if (t) t.scrollLeft = t.scrollWidth; });
  await snap(root, "permisos-columnas-publicar-administrar", "Columnas de la derecha del editor (publicar, presupuestos, credenciales, costes) y leyenda con la ayuda de cada permiso", { from: "[data-permissions]" });
});

// ═══ (h) Mis recursos ═════════════════════════════════════════════════════════════════
await step("h", "Mis recursos", async () => {
  await crmGo(root, "mi-big-elephant/recursos");
  await root.waitForSelector("[data-budgets]", { timeout: 15000 });
  await root.waitForTimeout(800);
  await snap(root, "recursos-resumen-alertas", "Mis recursos: base de cálculo, los cuatro conceptos (consumo, límite, presupuesto, coste), coste del mes, «Sin precio de lista» y alertas disparadas", { from: "[data-resources-basis]", to: "[data-alerts]" });
  await snap(root, "recursos-consumo-coste", "Consumo por recurso con nombres e unidades comprensibles, coste por módulo y por proveedor (real frente a estimado) y evolución diaria", { from: "[data-consumption]", to: "[data-limits]", toTop: true });
  await snap(root, "recursos-limites", "Límites de uso: consumo, tope, porcentaje, estado y qué ocurre al alcanzarlo", { from: "[data-limits]" });
  await snap(root, "recursos-presupuestos", "Presupuestos mensuales (tope de gasto en euros, informa y avisa) con el formulario para fijarlos", { from: "[data-budgets]", to: "[data-budget-form]" });
});

// ═══ (i) Configuración corporativa ════════════════════════════════════════════════════
await step("i", "Configuración corporativa", async () => {
  await crmGo(root, "mi-big-elephant/configuracion");
  await root.waitForSelector("[data-activation-history]", { timeout: 15000 });
  await snap(root, "configuracion-licencia-historial", "Configuración: clase de licencia corporativa y su historial, módulos activados con quién y cuándo", { from: "main h3", to: "[data-activation-history]" });
  await snap(root, "configuracion-avisos", "Preferencias de aviso guardadas en el servidor (de la empresa y personales), avisos ya emitidos y alertas de consumo", { from: "[data-alert-prefs]", to: "[data-alert-prefs] ~ .card" });
});

await browser.close();
note(`\nPROBLEMAS (${problems.length}):\n${problems.length ? problems.join("\n") : "ninguno"}`);
fs.writeFileSync(path.join(OUT, `registro-${W}.txt`), `REGISTRO MI BIG ELEPHANT (simulación, datos ficticios). Ancho ${W}\n\n${log.join("\n")}\n`);
