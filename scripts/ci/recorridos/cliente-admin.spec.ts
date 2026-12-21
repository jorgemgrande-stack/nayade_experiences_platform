/** Recorrido EMPRESA CLIENTE (tenant A) y ADMINISTRADOR de la empresa: sesión, panel, datos propios, administración y cierre de sesión. Perfil A. */
import { test } from "@playwright/test";
import { Recorrido, pila, ctx, sesion, ver, montada, vigilar, trpc, exige, PW_A } from "./helpers";

test("recorrido empresa cliente + administrador", async ({ browser }) => {
  const s = pila(); test.skip(s.perfil !== "a", "solo perfil A");
  const A = s.companies[0];
  const r = new Recorrido("empresa-cliente-administrador");
  let st: any;
  await r.paso("C1 login admin A", "POST /api/auth/login con credenciales de laboratorio → 200 y cookie de sesión", async () => {
    const x = await sesion(browser, A, A.adminEmail, PW_A); exige(x.status === 200 && x.st, `HTTP ${x.status}`); st = x.st; return `HTTP 200 · cookies=${x.st!.cookies.length}`;
  });
  exige(st, "sin sesión no se continúa");
  const c = await ctx(browser, st); const p = await c.newPage(); const errs = vigilar(p);
  await r.paso("C2 auth.me", "auth.me devuelve el administrador de A con rol admin", async () => {
    const x = await c.request.get(trpc(A.origin, "auth.me")); const j = await x.json(); const u = j?.result?.data?.json;
    exige(u?.role === "admin", `rol ${u?.role}`); exige(!JSON.stringify(u).match(/passwordHash/), "expone passwordHash"); return `rol=${u.role}`;
  });
  await r.paso("C3 panel /admin", "el panel carga con menú lateral y sin formulario de login", async () => {
    const v = await ver(p, `${A.origin}/admin`); exige(await montada(p), "blanco"); exige(/Saltar al contenido|Clientes|Inicio/.test(v.texto) && (await p.locator("input[type=password]").count()) === 0, "sin armazón del panel"); exige(!/\/login/.test(v.url), v.url); return v.url.replace(A.origin, "");
  });
  await r.paso("C4 datos propios", "/admin/crm/clientes muestra el cliente sintético de A", async () => {
    const v = await ver(p, `${A.origin}/admin/crm/clientes`); exige(A.client && v.texto.includes(A.client), `no aparece «${A.client}»`); return "cliente visible";
  });
  await r.paso("C5 solicitud propia", "/admin/crm/leads muestra la solicitud sintética de A", async () => {
    const v = await ver(p, `${A.origin}/admin/crm/leads`); exige(A.lead && v.texto.includes(A.lead), `no aparece «${A.lead}»`); return "solicitud visible";
  });
  for (const ruta of ["/admin/usuarios", "/admin/configuracion", "/admin/suscripcion", "/admin/numeracion", "/admin/contabilidad", "/admin/productos", "/admin/cms/paginas", "/admin/soporte"]) {
    await r.paso(`C6 admin ${ruta}`, "pantalla de administración carga (no blanco, no login, sin 5xx)", async () => {
      const v = await ver(p, `${A.origin}${ruta}`); exige(await montada(p), "blanco"); exige(!/\/login/.test(v.url), `login: ${v.url}`); return `${v.url.replace(A.origin, "")} · ${v.texto.length} car.`;
    });
  }
  await r.paso("C7 usuarios de la empresa", "/admin/usuarios lista al administrador de A y a nadie de B", async () => {
    const v = await ver(p, `${A.origin}/admin/usuarios`); const B = s.companies[1];
    exige(v.texto.includes(A.adminEmail), "no aparece el admin de A"); exige(!v.texto.includes(B.adminEmail), "aparece el admin de B"); return "solo usuarios de A";
  });
  await r.paso("C8 navegación sin recarga completa", "pasar de /admin a /admin/crm/clientes con el menú no produce error de página", async () => {
    await ver(p, `${A.origin}/admin`);
    const enlace = p.locator("aside a[href*='/admin/crm'], nav a[href*='/admin/crm']").first();
    if (!(await enlace.count())) return "sin enlace CRM en el menú (omitido)";
    await enlace.click(); await p.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {}); exige(await montada(p), "blanco tras navegar"); return p.url().replace(A.origin, "");
  });
  await r.paso("C9 logout", "POST /api/auth/logout invalida la sesión: /admin vuelve a pedir login y la API privada deja de responder 200", async () => {
    const o = await c.request.post(`${A.origin}/api/auth/logout`); exige(o.status() < 500, `logout HTTP ${o.status()}`);
    const x = await c.request.get(trpc(A.origin, "crm.clients.list", { limit: 5, offset: 0 }));
    exige(x.status() >= 400, `tras logout crm.clients.list → ${x.status()}`);
    const v = await ver(p, `${A.origin}/admin`); exige(/\/login/.test(v.url) || (await p.locator("input[type=password]").count()) > 0, `sigue dentro: ${v.url}`); return `logout ${o.status()} · API ${x.status()}`;
  });
  await r.paso("C10 consola/red", "sin excepciones de página ni 5xx en el recorrido", async () => { exige(errs.length === 0, errs.slice(0, 3).join(" | ")); return "limpio"; });
  r.nota("C11 alta de usuario / invitación por correo", "correo real de invitación", "no medible: correo en proveedor falso, sin envíos reales", "no-medible");
  await c.close(); r.cerrar();
});
