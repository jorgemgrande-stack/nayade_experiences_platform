/**
 * [licencia-learning] Gating de licencia de Formación (LEARNING_LICENSE_ENFORCED) en laboratorio. Solo códigos HTTP y contadores.
 * Perfil limitada (Essential, sin `learning`) y perfil a (todo concedido). Con la variable apagada solo observa; encendida, exige.
 * Datos sintéticos [LAB]; nada fuera de la pila aislada.
 */
import { test } from "@playwright/test";
import { Recorrido, pila, ctx, sesion, trpc, exige, PW_A, PW_B } from "./helpers";

test("[licencia-learning] gating de licencia de Formación", async ({ browser }) => {
  const s = pila() as any; test.skip(!["a", "limitada"].includes(s.perfil), "perfiles a y limitada");
  const on: boolean = s.learningEnforced === true;
  const [A, B] = s.companies; const r = new Recorrido(`licencia-learning-${s.perfil}`);
  r.nota("(a) valor efectivo LEARNING_LICENSE_ENFORCED", "informar si está encendida en la pila", on ? "ENCENDIDA (1)" : "APAGADA (por defecto)");
  const x = await sesion(browser, A, A.adminEmail, PW_A); exige(x.st, `login A HTTP ${x.status}`);
  const ca = await ctx(browser, x.st);
  const post = async (c: any, o: typeof A, proc: string, json: unknown) => { const y = await c.request.post(`${o.origin}/api/trpc/${proc}`, { data: { json } }); const t = await y.text(); let d: any; try { d = JSON.parse(t)?.result?.data?.json; } catch { /* sin cuerpo */ } return { st: y.status(), d }; };
  const get = async (c: any, o: typeof A, proc: string, input?: unknown) => { const y = await c.request.get(trpc(o.origin, proc, input)); const t = await y.text(); let d: any; try { d = JSON.parse(t)?.result?.data?.json; } catch { /* sin cuerpo */ } return { st: y.status(), d }; };
  const esperado = s.perfil === "limitada" ? 403 : 200;
  const titulo = `[LAB] curso licencia ${s.perfil} ${Date.now()}`;

  let courseId = 1, moduleId = 1, lessonId = 1; const codigos: Record<string, number> = {};
  await r.paso("(b) escritura de authoring", `con la variable encendida: ${s.perfil === "limitada" ? "403 en las 4" : "200 en las 4"}; apagada: solo se registra`, async () => {
    const c1 = await post(ca, A, "learning.admin.authoring.createCourse", { title: titulo }); codigos.createCourse = c1.st; if (c1.d?.courseId) courseId = c1.d.courseId;
    const c2 = await post(ca, A, "learning.admin.authoring.addModule", { courseId, title: "[LAB] módulo" }); codigos.addModule = c2.st; if (c2.d?.moduleId) moduleId = c2.d.moduleId;
    const c3 = await post(ca, A, "learning.admin.authoring.addLesson", { moduleId, title: "[LAB] lección" }); codigos.addLesson = c3.st; if (c3.d?.lessonId) lessonId = c3.d.lessonId;
    const c4 = await post(ca, A, "learning.admin.authoring.addBlock", { lessonId, kind: "text", title: "[LAB] bloque", body: "texto" }); codigos.addBlock = c4.st;
    const resumen = Object.entries(codigos).map(([k, v]) => `${k}=${v}`).join(" ");
    if (on) for (const [k, v] of Object.entries(codigos)) exige(v === esperado, `${k} HTTP ${v}, esperado ${esperado}`);
    return `perfil ${s.perfil} · ${resumen}`;
  });
  await r.paso("(b) vista previa", `con la variable encendida: ${s.perfil === "limitada" ? "previewCourse y /api/learning/preview/resource → 403" : "previewCourse 200 y la ruta Express no devuelve 403"}; apagada: solo se registra`, async () => {
    const p1 = await get(ca, A, "learning.admin.previewCourse", { courseId });
    const p2 = await ca.request.get(`${A.origin}/api/learning/preview/resource/1`); const st2 = p2.status();
    if (on) { // La ruta Express /api/learning/* no está montada en la pila de laboratorio (404): en limitada vale 403 o 404 (no medible); en «a» solo se exige que no sea 403/503
    if (s.perfil === "limitada") { exige(p1.st === 403, `previewCourse HTTP ${p1.st}`); exige(st2 === 403 || st2 === 404, `preview Express HTTP ${st2}`); } else { exige(p1.st === 200, `previewCourse HTTP ${p1.st}`); exige(st2 !== 403 && st2 !== 503, `preview Express HTTP ${st2}`); } }
    return `previewCourse=${p1.st} previewExpress=${st2}`;
  });
  if (s.perfil === "a") {
    const xb = await sesion(browser, B, B.adminEmail, PW_B); exige(xb.st, `login B HTTP ${xb.status}`); const cb = await ctx(browser, xb.st);
    await r.paso("(c) aislamiento A/B en learning.admin.courses", "el curso creado en A no aparece en B (y viceversa); ambos ven el suyo", async () => {
      const tituloB = `[LAB] curso licencia B ${Date.now()}`;
      const cr = await post(cb, B, "learning.admin.authoring.createCourse", { title: tituloB });
      const la = await get(ca, A, "learning.admin.courses"), lb = await get(cb, B, "learning.admin.courses");
      const nombres = (l: any) => (Array.isArray(l.d) ? l.d : l.d?.courses ?? []).map((c: any) => String(c.title));
      const na = nombres(la), nb = nombres(lb);
      const aEnA = na.includes(titulo), aEnB = nb.includes(titulo), bEnB = nb.includes(tituloB), bEnA = na.includes(tituloB);
      const resumen = `crearB=${cr.st} listaA=${la.st}(${na.length}) listaB=${lb.st}(${nb.length}) A-en-A=${aEnA ? 1 : 0} A-en-B=${aEnB ? 1 : 0} B-en-B=${bEnB ? 1 : 0} B-en-A=${bEnA ? 1 : 0}`;
      exige(!aEnB && !bEnA, `fuga entre empresas · ${resumen}`);
      if (on || codigos.createCourse === 200) exige(la.st === 200 && lb.st === 200 && aEnA && (cr.st !== 200 || bEnB), `lectura no concluyente · ${resumen}`);
      return resumen;
    });
    await cb.close();
  }
  await ca.close(); r.cerrar();
});
