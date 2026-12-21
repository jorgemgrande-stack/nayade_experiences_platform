/**
 * Plan de la validación visual del CORE (Core, Studio, CRM del panel, Connect, Administración, Multiempresa, comunicaciones).
 * Lo ejecuta scripts/ci/visual-validate.mjs contra la pila de scripts/ci/visual-stack.mts (empresas A y B de laboratorio).
 * Contraseñas efímeras: LAB_PASSWORD_A / LAB_PASSWORD_B (generadas por el job; nunca se imprimen).
 */
import fs from "node:fs";
import { parseRutasFichero, parseRutasLista, unirRutas, rutaConRedireccion } from "./visual-rutas.mjs";
const THEME_KEY = "nayade-admin-theme";

const trpcGet = (page, proc, input) =>
  page.evaluate(async ([p, i]) => {
    const r = await fetch(`/api/trpc/${p}${i === undefined ? "" : `?input=${encodeURIComponent(JSON.stringify({ json: i }))}`}`, { credentials: "include" });
    let j = null; try { j = await r.json(); } catch {}
    return { status: r.status, data: j?.result?.data?.json ?? null };
  }, [proc, input]);

export default async function plan({ stack, env }) {
  const [A, B] = stack.companies;
  const PWA = env.LAB_PASSWORD_A, PWB = env.LAB_PASSWORD_B;
  if (!PWA || !PWB) throw new Error("Faltan LAB_PASSWORD_A / LAB_PASSWORD_B");

  const login = (c, pw) => async (browser) => {
    const ctx = await browser.newContext();
    const r = await ctx.request.post(`${c.origin}/api/auth/login`, { data: { email: c.adminEmail, password: pw } });
    if (!r.ok()) throw new Error(`login ${c.co.toUpperCase()} HTTP ${r.status()}`);
    const st = await ctx.storageState();
    await ctx.close();
    return st;
  };
  const tA = { name: "A", co: "A", origin: A.origin, themeKey: THEME_KEY, login: login(A, PWA) };
  const tB = { name: "B", co: "B", origin: B.origin, themeKey: THEME_KEY, login: login(B, PWB) };
  const r = (group, ...paths) => paths.map((path) => ({ group, path }));
  // La pila de laboratorio no monta estas dos rutas del servidor real (contexto corporativo y flujo de la bandeja GHL)
  const ignore = [/\/_corp\/context/, /\/api\/ghl\/inbox\/stream/, /connect\.catalog/, /cardTerminalBatches\.getCrmPaymentAlerts/];
  // Servicios que el laboratorio no tiene (catálogo Connect, telefonía) y peticiones abortadas al navegar: no son defectos de la pantalla
  const ignoreText = [/El catálogo no está disponible/, /La telefonía no está disponible/, /TRPCClientError: Failed to fetch/];
  tA.ignore = ignore; tB.ignore = ignore; tA.ignoreText = ignoreText; tB.ignoreText = ignoreText;

  tA.routes = [
    ...r("core", "/admin", "/admin/primeros-pasos"),
    { group: "core", path: "/admin/mi-cuenta", allowLogin: true }, // formulario legítimo de cambio de contraseña
    ...r("crm", "/admin/crm", "/admin/crm/clientes", "/admin/crm/leads", "/admin/crm/presupuestos", "/admin/crm/tareas", "/admin/crm/etiquetas"),
    ...r("studio", "/admin/cms", "/admin/cms/paginas", "/admin/cms/multimedia"),
    { group: "studio", path: `/admin/studio/${A.page}`, allowEmpty: true }, // lienzo del editor: sin texto de página
    ...r("productos", "/admin/productos", "/admin/productos/experiencias", "/admin/productos/categorias"),
    ...r("connect", "/admin/atencion-comercial", "/admin/atencion-comercial/email", "/admin/atencion-comercial/whatsapp", "/admin/atencion-comercial/telefonia", "/admin/atencion-comercial/sms"),
    ...r("comunicaciones", "/admin/plantillas-email", "/admin/newsletter", "/admin/marketing"),
    { group: "administracion", path: "/admin/configuracion/integraciones", allowLogin: true },
    ...r("administracion", "/admin/usuarios", "/admin/configuracion", "/admin/suscripcion", "/admin/numeracion", "/admin/contabilidad", "/admin/soporte", "/admin/ayuda"),
  ];
  // `rutas` (coma o salto de línea): sustituye el conjunto de rutas /admin de la empresa A (p. ej. el inventario real de Soporte/UX)
  // `rutas_fichero`: ruta (relativa a la raíz del repositorio validado) de un fichero con una ruta por línea; # = comentario
  const rawFile = env.ROUTES_FILE ? fs.readFileSync(env.ROUTES_FILE, "utf8") : "";
  // «@dinamicas» en el fichero: añade las rutas con identificador que la pila sembró (stack.json → dinamicas)
  const fromFile = [...parseRutasFichero(rawFile), ...(/^\s*@dinamicas\s*$/m.test(rawFile) ? (stack.dinamicas ?? []) : [])];
  const custom = unirRutas(fromFile, parseRutasLista(env.ROUTES ?? ""));
  // Excepciones documentadas (motivo + propietario): estado vacío legítimo por depender de un servicio externo
  let excepciones = {}, evidencia = {};
  try { evidencia = JSON.parse(fs.readFileSync("scripts/ci/rutas/evidencia.json", "utf8")); } catch {}
  try { excepciones = JSON.parse(fs.readFileSync("scripts/ci/rutas/excepciones.json", "utf8")); } catch {}
  if (custom.length) tA.routes = custom.map((entrada) => { const { path, expect } = rutaConRedireccion(entrada); const exc = excepciones[path.split("?")[0]]; return { group: "rutas", path, expect, allowLogin: /mi-cuenta|integraciones|login/.test(path), evidencia: evidencia[path.split("?")[0]], allowEmpty: /studio|lienzo/.test(path) || !!exc, excepcion: exc ? `${exc.motivo} [propietario: ${exc.propietario}]` : undefined }; });
  // La empresa B (solo Essential): su propio panel; garantiza que el aislamiento no se rompe a ningún ancho
  tB.routes = r("multiempresa", "/admin", "/admin/crm/clientes", "/admin/usuarios");

  const journeys = [
    {
      name: "Teclado: foco visible y sin trampa en diálogos (WCAG 2.4.7 / 2.1.2)",
      group: "core",
      async run(h) {
        const ctx = await h.ctx(tA);
        const page = await h.page(ctx);
        await page.goto(`${A.origin}/admin/crm/clientes`, { waitUntil: "load" });
        await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
        // 1) Foco visible: tras cada Tab, el elemento enfocado debe mostrar contorno o sombra de foco
        const sinFoco = [];
        let enfocados = 0;
        for (let i = 0; i < 20; i++) {
          await page.keyboard.press("Tab");
          const f = await page.evaluate(() => {
            const el = document.activeElement; if (!el || el === document.body) return null;
            const cs = getComputedStyle(el);
            const outline = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0;
            const shadow = cs.boxShadow && cs.boxShadow !== "none";
            const ring = el.className && /ring|focus/.test(String(el.className));
            return { visible: outline || shadow || ring, desc: el.tagName + (el.getAttribute("aria-label") ? "[" + el.getAttribute("aria-label").slice(0, 30) + "]" : "") };
          });
          if (f) { enfocados++; if (!f.visible) sinFoco.push(f.desc); }
        }
        h.assert(enfocados >= 5, `el teclado solo alcanza ${enfocados} controles en 20 Tab (¿pantalla sin contenido o foco atrapado?)`);
        h.assert(sinFoco.length <= Math.floor(enfocados / 2), `foco no visible en ${sinFoco.length}/${enfocados} controles: ${[...new Set(sinFoco)].slice(0, 5).join(", ")}`);
        // 2) Trampa de foco en diálogos: se abre el primero que ofrezca la pantalla, el foco no sale con Tab y Escape lo cierra
        let abre = null;
        for (const ruta of ["/admin/crm/clientes", "/admin/crm/leads", "/admin/crm/tareas", "/admin/productos/experiencias", "/admin/usuarios"]) {
          await page.goto(`${A.origin}${ruta}`, { waitUntil: "load" });
          await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
          const c = page.locator("main button, main a[role=button]").filter({ hasText: /nuevo|nueva|añadir|crear|alta|invitar|\+/i }).first();
          if (await c.count()) { abre = c; break; }
        }
        if (!abre) { const nombres = await page.locator("button").allInnerTexts(); console.log("Teclado: sin botón de alta (botones: " + nombres.map((x) => x.trim()).filter(Boolean).slice(0, 12).join(" | ") + "); trampa de foco NO medida"); return; }
        await abre.click();
        const dlg = page.locator("[role=dialog], [role=alertdialog]").first();
        const abierto = await dlg.waitFor({ state: "visible", timeout: 4000 }).then(() => true).catch(() => false);
        if (!abierto) { console.log("Teclado: el alta no abre un diálogo; trampa de foco NO medida"); return; }
        let fuera = 0;
        for (let i = 0; i < 30; i++) {
          await page.keyboard.press(i % 2 ? "Tab" : "Shift+Tab");
          if (!(await page.evaluate(() => !!document.activeElement?.closest("[role=dialog],[role=alertdialog]")))) fuera++;
        }
        h.assert(fuera === 0, `el foco salió del diálogo ${fuera} veces en 30 pulsaciones (sin trampa de foco)`);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(500);
        h.assert(!(await dlg.isVisible().catch(() => false)), "Escape no cierra el diálogo");
      },
    },
    {
      name: "Acceso: formulario de login con contraseña efímera",
      group: "core",
      async run(h) {
        const ctx = await h.ctx(tA);
        const page = await h.page(ctx);
        await page.goto(`${A.origin}/login`, { waitUntil: "load" });
        await page.locator("input[type=email]").first().fill(A.adminEmail);
        await page.locator("input[type=password]").first().fill(PWA);
        await page.locator("button[type=submit]").first().click();
        await page.waitForURL(/\/admin/, { timeout: 20000 });
        await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
        h.assert(!(await page.locator("input[type=password]").count()), "tras entrar sigue el formulario de contraseña");
        // Contraseña errónea: se rechaza
        const ctx2 = await h.ctx(tA);
        const p2 = await h.page(ctx2);
        await p2.goto(`${A.origin}/login`, { waitUntil: "load" });
        await p2.locator("input[type=email]").first().fill(A.adminEmail);
        await p2.locator("input[type=password]").first().fill("incorrecta-" + Date.now());
        await p2.locator("button[type=submit]").first().click();
        await p2.waitForTimeout(1500);
        h.assert(!/\/admin(\/|$)/.test(new URL(p2.url()).pathname), "una contraseña errónea no debe dar acceso al panel");
      },
    },
    {
      name: "Studio: editor visual abre, se edita y se PUBLICA desde la interfaz",
      group: "studio",
      async run(h) {
        const state = await tA.login(h.browser);
        const ctx = await h.ctx(tA, { state });
        const page = await h.page(ctx);
        const errs = [];
        page.on("pageerror", (e) => errs.push(String(e).slice(0, 160)));
        await page.goto(`${A.origin}/admin/studio/${A.page}`, { waitUntil: "load" });
        await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
        // Antes de publicar, la página NO es pública
        const antes = await trpcGet(page, "public.getPublicPage", { slug: A.page });
        h.assert(antes.status === 200 && !antes.data, `la página de laboratorio no debería ser pública antes de publicar (${JSON.stringify(antes).slice(0, 120)})`);
        const pub = page.getByRole("button", { name: /^(Publicar|Volver a publicar)$/ }).first();
        await pub.waitFor({ state: "visible", timeout: 30000 });
        h.assert(await pub.isEnabled(), "el botón Publicar está deshabilitado en una página recién creada");
        await pub.click();
        await page.getByRole("button", { name: /Publicar ahora/ }).click({ timeout: 15000 });
        await page.waitForTimeout(2500);
        h.assert(!errs.length, `errores de JavaScript en el editor: ${errs.join(" | ")}`);
        const despues = await trpcGet(page, "public.getPublicPage", { slug: A.page });
        h.assert(despues.status === 200 && despues.data && despues.data.slug === A.page, `tras publicar, la página debe ser pública (${JSON.stringify(despues).slice(0, 160)})`);
        // La página publicada se pinta en la web pública de la empresa
        const pp = await h.page(await h.ctx(tA));
        await pp.goto(`${A.origin}/pagina/${A.page}`, { waitUntil: "load" });
        await pp.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
        h.assert((await pp.locator("body").innerText()).trim().length > 40, "la página publicada sale en blanco en la web pública");
        // Y NO existe en la empresa B
        const stB = await tB.login(h.browser);
        const pb = await h.page(await h.ctx(tB, { state: stB }));
        await pb.goto(`${B.origin}/admin`, { waitUntil: "load" });
        const enB = await trpcGet(pb, "public.getPublicPage", { slug: A.page });
        h.assert(enB.status === 200 && !enB.data, "la página publicada por A es visible desde B (fuga entre empresas)");
      },
    },
    {
      name: "Multiempresa: la empresa A no ve datos de B (ni B de A)",
      group: "multiempresa",
      async run(h) {
        const stA = await tA.login(h.browser), stB = await tB.login(h.browser);
        const pa = await h.page(await h.ctx(tA, { state: stA }));
        const pb = await h.page(await h.ctx(tB, { state: stB }));
        await pa.goto(`${A.origin}/admin/crm/clientes`, { waitUntil: "load" });
        await pb.goto(`${B.origin}/admin/crm/clientes`, { waitUntil: "load" });
        for (const p of [pa, pb]) await p.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
        const ta = await pa.locator("body").innerText(), tb = await pb.locator("body").innerText();
        h.assert(ta.includes(A.client), `A no ve su propio cliente «${A.client}»`);
        h.assert(!ta.includes(B.client) && !ta.includes("Segundo cliente B"), "A VE un cliente de B (fuga entre empresas)");
        h.assert(tb.includes(B.client), `B no ve su propio cliente «${B.client}»`);
        h.assert(!tb.includes(A.client) && !tb.includes("Segundo cliente A"), "B VE un cliente de A (fuga entre empresas)");
        // API: los listados de cada empresa solo contienen lo suyo
        const la = await trpcGet(pa, "crm.clients.list", { limit: 50, offset: 0 }), lb = await trpcGet(pb, "crm.clients.list", { limit: 50, offset: 0 });
        h.assert(la.status === 200 && lb.status === 200, `listados de clientes: ${la.status}/${lb.status}`);
        const names = (x) => JSON.stringify(x.data?.items ?? x.data ?? []);
        h.assert(!names(la).includes("exclusivo B") && !names(lb).includes("exclusivo A"), "la API de clientes devuelve datos de la otra empresa");
        const ea = await trpcGet(pa, "products.getAll"), eb = await trpcGet(pb, "products.getAll");
        h.assert(!JSON.stringify(ea.data ?? "").includes("exclusivo B") && !JSON.stringify(eb.data ?? "").includes("exclusivo A"), "la API de productos devuelve datos de la otra empresa");
        // Reutilizar la sesión de A contra el host de B no da acceso
        const cookies = (await pa.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
        const cross = await pa.context().request.get(`${B.origin}/api/trpc/crm.clients.list?input=${encodeURIComponent(JSON.stringify({ json: { limit: 50, offset: 0 } }))}`, { headers: { cookie: cookies } });
        const crossBody = await cross.text();
        h.assert(cross.status() >= 400 || !crossBody.includes("exclusivo"), `la sesión de A abre datos de B (HTTP ${cross.status()})`);
        h.assert(!crossBody.includes(B.client), "la sesión de A lista clientes de B");
        // Sin sesión no se lee ningún dato privado
        const anon = await (await h.ctx(tA)).request.get(`${A.origin}/api/trpc/crm.clients.list?input=${encodeURIComponent(JSON.stringify({ json: { limit: 5, offset: 0 } }))}`);
        h.assert(anon.status() >= 400, `sin sesión, crm.clients.list responde ${anon.status()}`);
      },
    },
    {
      name: "CRM del panel: cliente y solicitud sintéticos visibles y navegables",
      group: "crm",
      async run(h) {
        const st = await tA.login(h.browser);
        const p = await h.page(await h.ctx(tA, { state: st }));
        await p.goto(`${A.origin}/admin/crm/leads`, { waitUntil: "load" });
        await p.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
        h.assert((await p.locator("body").innerText()).includes(A.lead), `no aparece la solicitud «${A.lead}»`);
        await p.goto(`${A.origin}/admin/crm/clientes`, { waitUntil: "load" });
        await p.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
        const link = p.getByText(A.client).first();
        await link.waitFor({ state: "visible", timeout: 15000 });
        await link.click();
        await p.waitForTimeout(1500);
        h.assert(/\/admin\/crm\/clientes\/\d+/.test(p.url()) || (await p.locator("body").innerText()).includes(A.client), "la ficha del cliente no se abre");
      },
    },
    {
      name: "Connect y comunicaciones: integraciones sin configurar no rompen las pantallas",
      group: "comunicaciones",
      async run(h) {
        const st = await tA.login(h.browser);
        const ctx = await h.ctx(tA, { state: st });
        const p = await h.page(ctx);
        const bad = [];
        p.on("pageerror", (e) => bad.push("JS " + String(e).slice(0, 120)));
        p.on("response", (rs) => { if (rs.status() >= 500 && new URL(rs.url()).host === new URL(A.origin).host) bad.push(`${rs.status()} ${rs.url().replace(A.origin, "").slice(0, 80)}`); });
        for (const route of ["/admin/atencion-comercial", "/admin/atencion-comercial/email", "/admin/atencion-comercial/whatsapp", "/admin/atencion-comercial/telefonia", "/admin/atencion-comercial/sms", "/admin/plantillas-email", "/admin/newsletter", "/admin/configuracion/integraciones"]) {
          await p.goto(A.origin + route, { waitUntil: "load" });
          await p.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
          const t = await p.locator("body").innerText();
          h.assert(t.trim().length > 80, `${route}: pantalla sin contenido`);
          h.assert(!/algo sali[óo] mal|something went wrong|unexpected error/i.test(t), `${route}: la pantalla muestra un error de aplicación`);
        }
        h.assert(!bad.length, `errores en comunicaciones: ${bad.slice(0, 4).join(" | ")}`);
      },
    },
    {
      name: "Precio enlazado: el plan enlazado nunca pinta el precio manual y cada estado se ve bien",
      group: "precio",
      async run(h) {
        const st = await tA.login(h.browser);
        const ctx = await h.ctx(tA, { state: st });
        const api = ctx.request;
        const post = async (proc, json) => { const r = await api.post(`${A.origin}/api/trpc/${proc}`, { data: { json } }); if (!r.ok()) throw new Error(`${proc}: HTTP ${r.status()} ${(await r.text()).slice(0, 200)}`); };
        const MANUAL_VIEJO = "99 € obsoleto";
        const plan = (name, ref, price) => ({ name, price, period: "al mes", description: "", features: "Ventaja", buttonLabel: "Lo quiero", buttonUrl: "/contacto", highlighted: "off", ...(ref ? { priceRefPlan: ref, priceRefTariff: "monthly", priceRefV: "1" } : {}) });
        const blocks = [{ id: "pr1", type: "pricing", data: { title: "Tarifas de laboratorio", intro: "", plans: [
          plan("Plan Pro", "plan-pro", MANUAL_VIEJO), plan("Plan Equipo", "plan-equipo", MANUAL_VIEJO), plan("Plan Academia", "plan-academia", MANUAL_VIEJO), plan("Plan Roto", "plan-roto", MANUAL_VIEJO),
          plan("Plan Manual", null, "15 € manual"),
        ] } }];
        await post("cms.createSitePage", { title: "Precios de laboratorio", slug: "lab-precios", template: "blank", addToMenu: false });
        await post("cms.publishPage", { slug: "lab-precios", blocks });
        const page = await h.page(await h.ctx(tA));
        const errs = [];
        page.on("pageerror", (e) => errs.push(String(e).slice(0, 160)));
        await page.goto(`${A.origin}/lab-precios`, { waitUntil: "load" });
        await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
        await page.evaluate(() => window.scrollTo(0, 400));
        const dx = await page.evaluate(async (slug) => {
          const out = {};
          for (const proc of ["public.getPublicPage", "public.getTenantPage"]) {
            const r = await fetch(`/api/trpc/${proc}?input=${encodeURIComponent(JSON.stringify({ json: { slug } }))}`, { credentials: "include" });
            const t = await r.text(); out[proc] = `${r.status} ${t.length}b ${t.slice(0, 220)}`;
          }
          out.pricingNodes = document.querySelectorAll('[data-testid="precio-catalogo"]').length; out.articles = document.querySelectorAll("article").length;
          return out;
        }, "lab-precios");
        try { await page.locator('[data-testid="precio-catalogo"]').first().waitFor({ state: "attached", timeout: 15000 }); }
        catch { if ((await page.locator("body").innerText()).includes(MANUAL_VIEJO)) throw new Error("un plan enlazado pinta el precio manual en lugar del catálogo (regla de oro rota)"); throw new Error("la tabla de precios no se pinta en /lab-precios: " + JSON.stringify(dx).slice(0, 700)); }
        await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
        const card = (n) => page.locator("article", { hasText: n }).first();
        const estado = async (n) => card(n).locator('[data-testid="precio-catalogo"]').getAttribute("data-estado");
        const esperado = { "Plan Pro": "available", "Plan Equipo": "on_request", "Plan Academia": "coming_soon", "Plan Roto": "unavailable" };
        for (const [n, e] of Object.entries(esperado)) h.assert((await estado(n)) === e, `${n}: estado «${await estado(n)}» y se esperaba «${e}» (¿se compiló con VITE_PRICE_SIM=1?)`);
        const body = (await page.locator("body").innerText()).replace(/\s+/g, " ");
        h.assert(!body.includes(MANUAL_VIEJO) && !body.includes("99 €"), "un plan enlazado pinta el precio manual (regla de oro rota)");
        h.assert(/29\s?€/.test(await card("Plan Pro").innerText()), "el plan enlazado disponible no muestra el precio del catálogo (29 €)");
        for (const n of ["Plan Equipo", "Plan Academia", "Plan Roto"]) h.assert(!/\d\s?€/.test(await card(n).innerText()), `${n}: un plan sin precio disponible muestra un importe`);
        h.assert(/15 € manual/.test(await card("Plan Manual").innerText()), "el plan sin enlace no muestra su precio manual");
        h.assert(!errs.length, `errores de JavaScript en la página de precios: ${errs.join(" | ")}`);
        // La empresa B (sin esa página ni concesión) no ve nada de A
        const stB = await tB.login(h.browser);
        const pb = await h.page(await h.ctx(tB, { state: stB }));
        await pb.goto(`${B.origin}/lab-precios`, { waitUntil: "load" });
        await pb.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
        const tb = await pb.locator("body").innerText();
        h.assert(!tb.includes("Plan Pro") && !tb.includes("29 €") && !tb.includes("Tarifas de laboratorio"), "B ve la tabla de precios de A (fuga entre empresas)");
        h.assert((await pb.locator('[data-testid="precio-catalogo"]').count()) === 0, "B muestra un precio de catálogo que no tiene");
      },
    },
  ];

  return { title: "Validación visual y funcional del Core", targets: [tA, tB], journeys };
}
