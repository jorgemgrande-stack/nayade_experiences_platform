/** Recorridos por PERFIL de empresa: limitada (solo Essential), vacía (sin datos), suspendida y rol acotado (agente). Un perfil por pila aislada. */
import { test } from "@playwright/test";
import { Recorrido, pila, ctx, sesion, ver, montada, vigilar, trpc, exige, PW_A } from "./helpers";

test("recorrido por perfil de empresa", async ({ browser }) => {
  const s = pila(); test.skip(s.perfil === "a", "los perfiles distintos de A");
  const A = s.companies[0]; const r = new Recorrido(`perfil-${s.perfil}`);
  const x = await sesion(browser, A, A.adminEmail, PW_A);
  if (s.perfil === "suspendida") {
    await r.paso("P1 login de empresa suspendida", "el acceso queda bloqueado según el producto (4xx) o el panel avisa del estado; nunca 5xx", async () => { exige(x.status < 500, `HTTP ${x.status}`); return `login HTTP ${x.status}`; });
    const c = await ctx(browser, x.st); const p = await c.newPage(); const errs = vigilar(p);
    for (const ruta of ["/", "/admin", "/admin/crm/clientes"]) {
      await r.paso(`P2 ${ruta}`, "muestra bloqueo/aviso de suspensión o la web; nunca blanco; no filtra datos privados", async () => {
        const v = await ver(p, `${A.origin}${ruta}`); exige(await montada(p), "blanco"); if (ruta !== "/") exige(!(A.client && v.texto.includes(A.client)), "muestra datos privados de empresa suspendida"); return `${v.url.replace(A.origin, "")} · «${v.texto.slice(0, 90)}»`;
      });
    }
    await r.paso("P3 API privada", "la API privada de una empresa suspendida no sirve datos", async () => {
      const y = await c.request.get(trpc(A.origin, "crm.clients.list", { limit: 5, offset: 0 })); const t = await y.text(); exige(!t.includes("exclusivo"), `HTTP ${y.status()} devuelve datos`); return `HTTP ${y.status()}`;
    });
    await r.paso("P4 consola/red", "sin excepciones", async () => { exige(errs.filter((e) => e.startsWith("pageerror")).length === 0, errs.join(" | ")); return "limpio"; });
    await c.close(); r.cerrar(); return;
  }
  exige(x.st, `login ${s.perfil} HTTP ${x.status}`);
  const c = await ctx(browser, x.st); const p = await c.newPage(); const errs = vigilar(p);
  if (s.perfil === "limitada") {
    for (const ruta of ["/admin", "/admin/crm/clientes", "/admin/formacion", "/admin/personal", "/admin/gestoria", "/admin/contabilidad", "/admin/productos/lego-packs"]) {
      await r.paso(`P1 ${ruta}`, "módulos no contratados: bloqueo/oferta/redirección, nunca blanco ni 5xx; Essential accesible", async () => {
        const v = await ver(p, `${A.origin}${ruta}`); exige(await montada(p), "blanco"); return `${v.url.replace(A.origin, "")} · «${v.texto.slice(0, 80)}»`;
      });
    }
    await r.paso("P2 API de módulo no contratado", "una escritura de un módulo no contratado se rechaza (4xx), no se ejecuta", async () => {
      const y = await c.request.post(`${A.origin}/api/trpc/learning.courses.create`, { data: { json: { title: "Curso prohibido lab" } } }); exige(y.status() >= 400, `HTTP ${y.status()} aceptado`); return `HTTP ${y.status()}`;
    });
  } else if (s.perfil === "vacia") {
    for (const ruta of ["/admin", "/admin/primeros-pasos", "/admin/crm/clientes", "/admin/crm/leads", "/admin/productos/experiencias", "/admin/contabilidad"]) {
      await r.paso(`P1 ${ruta}`, "estado vacío legítimo (guía/CTA), nunca blanco, error ni datos ajenos", async () => {
        const v = await ver(p, `${A.origin}${ruta}`); exige(await montada(p), "blanco"); exige(!/exclusivo [AB]/.test(v.texto), "datos sintéticos en empresa vacía"); exige(!/Algo no ha ido bien|Error interno/i.test(v.texto), "error visible"); return `${v.url.replace(A.origin, "")} · ${v.texto.length} car.`;
      });
    }
  } else if (s.perfil === "rol-acotado") {
    await r.paso("P1 rol", "auth.me devuelve rol «agente» (no admin)", async () => {
      const y = await c.request.get(trpc(A.origin, "auth.me")); const u = (await y.json())?.result?.data?.json; exige(u && u.role !== "admin", `rol ${u?.role}`); return `rol=${u.role}`;
    });
    for (const ruta of ["/admin", "/admin/crm/clientes"]) {
      await r.paso(`P2 ${ruta} (permitida)`, "el agente accede a CRM", async () => { const v = await ver(p, `${A.origin}${ruta}`); exige(await montada(p), "blanco"); exige(!/\/login/.test(v.url), "expulsado"); return v.url.replace(A.origin, ""); });
    }
    for (const ruta of ["/admin/usuarios", "/admin/configuracion", "/admin/suscripcion", "/admin/numeracion"]) {
      await r.paso(`P3 ${ruta} (restringida)`, "no gestiona usuarios/ajustes/suscripción: redirección o «sin permiso», sin datos de gestión", async () => {
        const v = await ver(p, `${A.origin}${ruta}`); exige(await montada(p), "blanco"); const dentro = v.url.includes(ruta) && !/permiso|no tienes acceso|acceso restringido|no autorizado/i.test(v.texto);
        return `${dentro ? "ATENCIÓN: muestra la pantalla" : "bloqueada/redirigida"} · ${v.url.replace(A.origin, "")} · «${v.texto.slice(0, 160)}»`;
      });
    }
    await r.paso("P4 API de administrador con rol acotado", "una escritura de ajustes de sistema se rechaza (403)", async () => {
      const y = await c.request.post(`${A.origin}/api/trpc/config.updateSystemSetting`, { data: { json: { key: "brand_location", value: "rol-acotado-lab" } } }); exige(y.status() === 403 || y.status() === 401, `HTTP ${y.status()}`); return `HTTP ${y.status()}`;
    });
  }
  await r.paso("PZ consola/red", "sin excepciones de página ni 5xx", async () => { exige(errs.length === 0, errs.slice(0, 3).join(" | ")); return "limpio"; });
  await c.close(); r.cerrar();
});
