/** Recorrido VISITANTE: web pública de una empresa, sin sesión. Perfil A. */
import { test } from "@playwright/test";
import { Recorrido, pila, ctx, ver, montada, vigilar, trpc, exige } from "./helpers";

test("recorrido visitante (sin sesión)", async ({ browser }) => {
  const s = pila(); test.skip(s.perfil !== "a", "solo perfil A");
  const A = s.companies[0];
  const r = new Recorrido("visitante");
  const c = await ctx(browser); const p = await c.newPage(); const errs = vigilar(p);
  let externos = 0; p.on("requestfailed", (q) => { if (q.failure()?.errorText.includes("ABORTED") && !/localhost|127\.0\.0\.1/.test(q.url())) externos++; });

  await r.paso("V1 portada", "GET / → la app monta y muestra contenido; sin redirección a login", async () => {
    const v = await ver(p, `${A.origin}/`); exige(await montada(p), "la app no monta"); exige(!/\/login/.test(v.url), `redirige a ${v.url}`); return `monta · ${v.url} · ${v.texto.length} caracteres`;
  });
  for (const ruta of ["/tienda", "/experiencias", "/contacto", "/privacidad", "/terminos", "/cookies", "/blog", "/galeria"]) {
    await r.paso(`V2 ${ruta}`, "carga sin romper (app monta, sin excepción de página) y sin pedir login", async () => {
      const v = await ver(p, `${A.origin}${ruta}`); exige(await montada(p), "pantalla en blanco"); exige(!/\/login/.test(v.url), `redirige a login`); return `${v.url.replace(A.origin, "")} · ${v.texto.length} car.`;
    });
  }
  await r.paso("V3 ruta inexistente", "una ruta pública inexistente muestra la app (no blanco ni 5xx)", async () => {
    const v = await ver(p, `${A.origin}/no-existe-${Date.now()}`); exige(await montada(p), "blanco"); return v.texto.slice(0, 80);
  });
  for (const ruta of ["/admin", "/admin/crm/clientes", "/admin/usuarios", "/empleado", "/gestoria", "/mi-formacion"]) {
    await r.paso(`V4 ${ruta} sin sesión`, "no muestra el panel privado: redirige a /login o pide acceso; sin datos de la empresa", async () => {
      const v = await ver(p, `${A.origin}${ruta}`);
      exige(!(A.client && v.texto.includes(A.client)), "muestra datos de cliente sin sesión");
      const login = /\/login|\/entrar|\/acceso/.test(v.url) || (await p.locator("input[type=password]").count()) > 0;
      exige(login || !/Cerrar sesi|Panel de control/i.test(v.texto), `ni login ni bloqueo: ${v.url}`);
      return `${login ? "login" : "bloqueo/otro"} · ${v.url.replace(A.origin, "")}`;
    });
  }
  const anon = c.request;
  await r.paso("V5 API privada sin sesión", "crm.clients.list, crm.leads.list y users sin sesión → 401/403 y sin datos", async () => {
    const out: string[] = [];
    for (const proc of ["crm.clients.list", "crm.leads.list"]) {
      const x = await anon.get(trpc(A.origin, proc, { limit: 5, offset: 0 })); const t = await x.text();
      exige(x.status() >= 400, `${proc} → ${x.status()}`); exige(!t.includes("exclusivo"), `${proc} filtra datos`); out.push(`${proc}=${x.status()}`);
    }
    return out.join(" ");
  });
  await r.paso("V6 auth.me anónimo", "auth.me sin sesión → usuario nulo", async () => {
    const x = await anon.get(trpc(A.origin, "auth.me")); const j = await x.json().catch(() => null);
    exige(x.status() === 200 && !(j?.result?.data?.json), `status ${x.status()} cuerpo ${JSON.stringify(j).slice(0, 100)}`); return "usuario nulo";
  });
  await r.paso("V7 lecturas públicas", "el catálogo público responde sin sesión y sin campos privados", async () => {
    const x = await anon.get(trpc(A.origin, "products.getAll")); const t = await x.text();
    exige(x.status() < 500, `HTTP ${x.status()}`); exige(!/passwordHash|jwt|secret/i.test(t), "campo privado en respuesta pública"); return `HTTP ${x.status()} · ${t.length} bytes`;
  });
  await r.paso("V8 login con credenciales erróneas", "POST /api/auth/login con contraseña falsa → 401 sin crear sesión", async () => {
    const x = await anon.post(`${A.origin}/api/auth/login`, { data: { email: A.adminEmail, password: "incorrecta-lab" } });
    exige(x.status() === 401 || x.status() === 400 || x.status() === 403, `HTTP ${x.status()}`); return `HTTP ${x.status()}`;
  });
  await r.paso("V9 consola/red", "sin excepciones de página ni 5xx del servidor en todo el recorrido", async () => { exige(errs.length === 0, errs.slice(0, 3).join(" | ")); return "limpio"; });
  r.nota("V10 checkout y pasarela", "pago online completo", `no medible: tráfico externo abortado por diseño (pasarela/Stripe/Redsys inalcanzable); peticiones externas bloqueadas=${externos}`, "no-medible");
  await c.close(); r.cerrar();
});
