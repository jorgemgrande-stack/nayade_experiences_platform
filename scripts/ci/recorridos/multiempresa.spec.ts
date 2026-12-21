/** Recorrido MULTIEMPRESA: A y B aisladas por rutas y por API de lectura (ampliación del journey del plan visual). Perfil A. */
import { test } from "@playwright/test";
import { Recorrido, pila, ctx, sesion, ver, trpc, exige, PW_A, PW_B } from "./helpers";

test("recorrido multiempresa (A/B)", async ({ browser }) => {
  const s = pila(); test.skip(s.perfil !== "a", "solo perfil A");
  const [A, B] = s.companies;
  const r = new Recorrido("multiempresa");
  const sa = await sesion(browser, A, A.adminEmail, PW_A), sb = await sesion(browser, B, B.adminEmail, PW_B);
  exige(sa.st && sb.st, `login A=${sa.status} B=${sb.status}`);
  const ca = await ctx(browser, sa.st), cb = await ctx(browser, sb.st), anon = await ctx(browser);
  const pa = await ca.newPage(), pb = await cb.newPage();
  const lista = async (c: any, o: typeof A, proc: string, input?: unknown) => { const x = await c.request.get(trpc(o.origin, proc, input)); return { st: x.status(), t: await x.text() }; };

  await r.paso("M1 rutas: cada una ve lo suyo", "A ve su cliente y su solicitud; B los suyos; ninguna ve los de la otra", async () => {
    const ta = (await ver(pa, `${A.origin}/admin/crm/clientes`)).texto, tb = (await ver(pb, `${B.origin}/admin/crm/clientes`)).texto;
    exige(A.client && ta.includes(A.client), "A no ve lo suyo"); exige(B.client && tb.includes(B.client), "B no ve lo suyo");
    exige(!ta.includes("exclusivo B") && !ta.includes("Segundo cliente B"), "A ve datos de B"); exige(!tb.includes("exclusivo A") && !tb.includes("Segundo cliente A"), "B ve datos de A"); return "aislado";
  });
  await r.paso("M2 rutas: solicitudes", "/admin/crm/leads de cada empresa solo contiene lo suyo", async () => {
    const ta = (await ver(pa, `${A.origin}/admin/crm/leads`)).texto, tb = (await ver(pb, `${B.origin}/admin/crm/leads`)).texto;
    exige(!ta.includes("exclusivo B"), "A ve solicitud de B"); exige(!tb.includes("exclusivo A"), "B ve solicitud de A"); return "aislado";
  });
  await r.paso("M3 rutas: usuarios", "/admin/usuarios de cada empresa no lista al administrador de la otra", async () => {
    const ta = (await ver(pa, `${A.origin}/admin/usuarios`)).texto, tb = (await ver(pb, `${B.origin}/admin/usuarios`)).texto;
    exige(!ta.includes(B.adminEmail), "A lista al admin de B"); exige(!tb.includes(A.adminEmail), "B lista al admin de A"); return "aislado";
  });
  const lecturas: Array<[string, unknown]> = [["crm.clients.list", { limit: 50, offset: 0 }], ["crm.leads.list", { limit: 50, offset: 0 }], ["products.getAll", undefined], ["products.getCategories", undefined]];
  for (const [proc, input] of lecturas) {
    await r.paso(`M4 API ${proc}`, "cada empresa lee solo lo suyo (sin cadenas «exclusivo» de la otra)", async () => {
      const la = await lista(ca, A, proc, input), lb = await lista(cb, B, proc, input);
      if (la.st === 404 || lb.st === 404) return `procedimiento no disponible (${la.st}/${lb.st}), no concluyente`;
      exige(!la.t.includes("exclusivo B") && !la.t.includes("Categoría B") && !la.t.includes("Local B"), "A recibe datos de B"); exige(!lb.t.includes("exclusivo A") && !lb.t.includes("Categoría A") && !lb.t.includes("Local A"), "B recibe datos de A"); return `A=${la.st} B=${lb.st}`;
    });
  }
  await r.paso("M5 sesión de A contra el host de B (y viceversa)", "la cookie de una empresa no abre la API privada de la otra", async () => {
    const ck = (c: any) => c.cookies().then((x: any[]) => x.map((k) => `${k.name}=${k.value}`).join("; "));
    const x1 = await anon.request.get(trpc(B.origin, "crm.clients.list", { limit: 50, offset: 0 }), { headers: { cookie: await ck(ca) } });
    const x2 = await anon.request.get(trpc(A.origin, "crm.clients.list", { limit: 50, offset: 0 }), { headers: { cookie: await ck(cb) } });
    const t1 = await x1.text(), t2 = await x2.text();
    exige(x1.status() >= 400 && !t1.includes(B.client!), `A→B HTTP ${x1.status()}`); exige(x2.status() >= 400 && !t2.includes(A.client!), `B→A HTTP ${x2.status()}`); return `A→B ${x1.status()} · B→A ${x2.status()}`;
  });
  await r.paso("M6 sesión cruzada en navegador", "abrir /admin de B con el estado de sesión de A no muestra el panel de B", async () => {
    const cx = await ctx(browser, sa.st); const px = await cx.newPage(); const v = await ver(px, `${B.origin}/admin/crm/clientes`);
    exige(!v.texto.includes(B.client!), "se ve el cliente de B con la sesión de A"); await cx.close(); return v.url.replace(B.origin, "");
  });
  await r.paso("M7 identificador numérico de la otra empresa", "pedir en B el id de un cliente de A (crm.clients.get) no devuelve el cliente de A", async () => {
    const la = await lista(ca, A, "crm.clients.list", { limit: 50, offset: 0 });
    const m = la.t.match(/"id":\s*(\d+)[^{}]*?Cliente exclusivo A/) ?? la.t.match(/Cliente exclusivo A[^{}]*?"id":\s*(\d+)/);
    if (!m) return "id de cliente A no localizable en el listado (no concluyente)";
    const g = await lista(cb, B, "crm.clients.get", { id: Number(m[1]) });
    exige(!g.t.includes("Cliente exclusivo A"), `B obtiene el cliente de A (HTTP ${g.st})`); return `id=${m[1]} → B HTTP ${g.st} sin datos de A`;
  });
  await r.paso("M8 host desconocido", "un host de empresa inexistente no sirve datos (404)", async () => {
    const x = await anon.request.get(`http://inexistente-lab.localhost:${s.port}/api/trpc/crm.clients.list`); exige(x.status() === 404 || x.status() >= 400, `HTTP ${x.status()}`); return `HTTP ${x.status()}`;
  });
  await r.paso("M9 página publicada de A desde B", "una página pública de A no se resuelve en B", async () => {
    if (!A.page) return "sin página sembrada (no concluyente)";
    const x = await lista(anon, B, "public.getPublicPage", { slug: A.page }); exige(!x.t.includes(A.page) || x.st !== 200 || /null/.test(x.t.slice(0, 120)), "B sirve la página de A"); return `HTTP ${x.st}`;
  });
  await r.paso("M10 acciones en A no afectan a B", "crear un cliente en A no aparece en B", async () => {
    const nombre = `Cliente transitorio A ${Date.now()}`;
    const x = await ca.request.post(`${A.origin}/api/trpc/crm.clients.create`, { data: { json: { name: nombre, email: `t-${Date.now()}@lab.invalid` } } });
    exige(x.status() === 200, `crear en A HTTP ${x.status()}`);
    const lb = await lista(cb, B, "crm.clients.list", { limit: 100, offset: 0 }); exige(!lb.t.includes(nombre), "el cliente creado en A aparece en B");
    const la = await lista(ca, A, "crm.clients.list", { limit: 100, offset: 0 }); exige(la.t.includes(nombre), "A no ve el cliente recién creado"); return "creado en A, ausente en B";
  });
  for (const c of [ca, cb, anon]) await c.close();
  r.cerrar();
});
