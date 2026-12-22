/**
 * [dinamicas] Rutas con identificador que no cubre el barrido: /admin/ampliar/:clave, /admin/ayuda/:id y la vista previa de formación
 * (curso y lección). El curso se siembra por la vía real del producto (learning.admin.authoring.*) desde el propio spec, solo con marca [LAB].
 * Estados: funcional / vacío legítimo / sin datos / no medible, con el motivo. Perfiles a (todo concedido) y limitada (Essential).
 */
import { test, type Page } from "@playwright/test";
import { Recorrido, pila, ctx, sesion, ver, montada, vigilar, exige, PW_A } from "./helpers";

test("[dinamicas] rutas con identificador", async ({ browser }) => {
  test.setTimeout(180_000);
  const s = pila(); test.skip(!["a", "limitada"].includes(s.perfil), "perfiles a y limitada");
  const A = s.companies[0]; const r = new Recorrido(`dinamicas-${s.perfil}`);
  const x = await sesion(browser, A, A.adminEmail, PW_A); exige(x.st, `login ${x.status}`);
  const c = await ctx(browser, x.st); const p = await c.newPage(); const errs = vigilar(p);
  const post = async (proc: string, input: unknown) => { const y = await c.request.post(`${A.origin}/api/trpc/${proc}`, { data: { json: input } }); const t = await y.text(); let j: any = null; try { j = JSON.parse(t); } catch {} return { st: y.status(), t: t.slice(0, 200), data: j?.result?.data?.json }; };
  const id = (d: any) => d?.id ?? d?.courseId ?? d?.moduleId ?? d?.lessonId ?? d?.insertId;

  // Siembra mínima del curso [LAB]
  let curso: number | undefined, leccion: number | undefined; let siembra = "";
  const c1 = await post("learning.admin.authoring.createCourse", { title: "[LAB] Curso de ejemplo", description: "Dato de laboratorio" });
  siembra += `createCourse=${c1.st} `; curso = id(c1.data);
  if (curso) { const m = await post("learning.admin.authoring.addModule", { courseId: curso, title: "[LAB] Módulo 1" }); siembra += `addModule=${m.st} `; const mid = id(m.data);
    if (mid) { const l = await post("learning.admin.authoring.addLesson", { moduleId: mid, title: "[LAB] Lección 1" }); siembra += `addLesson=${l.st} `; leccion = id(l.data);
      if (leccion) { const b = await post("learning.admin.authoring.addBlock", { lessonId: leccion, kind: "text", title: "[LAB] Bloque", body: "Contenido de laboratorio" }); siembra += `addBlock=${b.st}`; } } }
  r.nota("siembra curso [LAB]", "curso, módulo, lección y bloque creados por la vía del producto", `${siembra} · courseId=${curso} lessonId=${leccion} · ${c1.st !== 200 ? c1.t : ""}`);

  const medir = async (idp: string, ruta: string, esperaTexto: RegExp | null, sinDatos?: RegExp) => {
    await r.paso(idp, "estado clasificado: funcional / vacío legítimo / sin datos / no medible", async () => {
      const v = await ver(p, `${A.origin}${ruta}`); const ok = await montada(p);
      const ctrl = await p.locator("main button, main input, main a, main select, main textarea").count().catch(() => -1);
      const spin = await p.locator("[role=status], .animate-spin").count().catch(() => 0);
      let estado = "funcional"; const t = v.texto;
      if (!ok) estado = "no medible: pantalla en blanco"; else if (/\/login/.test(v.url)) estado = "no medible: redirige a login";
      else if (sinDatos && sinDatos.test(t)) estado = "sin datos (la ruta responde con «no encontrado» para ese identificador)";
      else if (/No incluido en tu plan/i.test(t)) estado = "no medible: capacidad no contratada en este perfil (puerta de plan)";
      else if (esperaTexto && !esperaTexto.test(t)) estado = "sin datos o no funcional: no aparece el contenido esperado";
      else if (spin > 0 && t.length < 400) estado = "no medible: spinner persistente";
      r.nota(`estado ${ruta}`, "clasificación", JSON.stringify({ perfil: s.perfil, estado, urlFinal: v.url.replace(A.origin, ""), caracteres: t.length, controles: ctrl, spinners: spin, muestra: t.slice(0, 200) }));
      return estado;
    });
  };
  await medir("D1 ampliar con clave válida", "/admin/ampliar/connect-finance-sync", /Finance Sync/i);
  await medir("D2 ampliar con clave válida (otra)", "/admin/ampliar/hotel-net-pms", /hotel|PMS/i);
  await medir("D3 ampliar con clave inexistente", "/admin/ampliar/no-existe-lab", null, /no existe|no encontrad|no se ha encontrado/i);
  await medir("D4 ayuda con artículo válido", "/admin/ayuda/crear-empresa", /empresa/i);
  await medir("D5 ayuda con artículo inexistente", "/admin/ayuda/no-existe-lab", null, /no existe|no encontrad|no se ha encontrado|notFound/i);
  if (curso) {
    await medir("D6 vista previa de curso", `/admin/formacion/vista-previa/curso/${curso}`, /\[LAB\] Curso de ejemplo/);
    if (leccion) await medir("D7 vista previa de lección", `/admin/formacion/vista-previa/curso/${curso}/leccion/${leccion}`, /\[LAB\] Lecci[oó]n 1|Contenido de laboratorio/);
  } else {
    r.nota("D6/D7 vista previa de curso y lección", "curso sembrado", `sin datos: el producto no permitió crear el curso en el perfil ${s.perfil} (${c1.st}: ${c1.t}); se mide el acceso con identificadores sintéticos 1`, "observado");
    await medir("D6b vista previa curso id 1 (sin curso)", "/admin/formacion/vista-previa/curso/1", null, /no existe|no encontrad|no se ha encontrado/i);
    await medir("D7b vista previa lección id 1 (sin curso)", "/admin/formacion/vista-previa/curso/1/leccion/1", null, /no existe|no encontrad|no se ha encontrado/i);
  }
  await r.paso("D9 consola/red", "sin excepciones de página ni 5xx", async () => { exige(errs.length === 0, errs.slice(0, 3).join(" | ")); return "limpio"; });
  await c.close(); r.cerrar();
});
