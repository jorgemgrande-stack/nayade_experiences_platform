/**
 * Servidor tRPC simulado del laboratorio de Studio (formato batch de tRPC 11 con superjson), derivado del de Admin 2.0.
 * Diferencias: la empresa sale del Host; los procedimientos pueden ser asíncronos y escribir en la memoria del laboratorio;
 * los errores de dominio se devuelven como errores tRPC; un procedimiento sin handler nunca devuelve null.
 */
import superjson from "superjson";
import { crearHandlers, LabError, LISTADO, NO_LISTA } from "./handlers.mjs";

const HTTP = { BAD_REQUEST: 400, NOT_FOUND: 404, CONFLICT: 409, PRECONDITION_FAILED: 412, FORBIDDEN: 403, INTERNAL_SERVER_ERROR: 500 };
const MUTACION = /^(create|update|delete|remove|set|save|mark|dismiss|send|add|apply|import|toggle|archive|cancel|confirm|accept|reject|assign|reorder|publish|unpublish|upsert|log|track|record|submit|discard|restore|duplicate|request|start)/i;

export function crearManejador({ gestor, desconocidos }) {
  const H = crearHandlers(gestor);

  async function valorPara(nombre, entrada, req) {
    const T = gestor.tenantDeHost(req.headers.host);
    const ctx = { T, g: gestor };
    if (Object.prototype.hasOwnProperty.call(H, nombre)) {
      const v = H[nombre];
      return typeof v === "function" ? await v(entrada, ctx) : v;
    }
    desconocidos.set(nombre, (desconocidos.get(nombre) ?? 0) + 1);
    const ult = nombre.split(".").pop();
    if (MUTACION.test(ult)) return { success: true, ok: true, id: 1 };
    return LISTADO.test(nombre) && !NO_LISTA.test(ult) ? [] : {};
  }

  return async function manejar(req, res) {
    const url = new URL(req.url, "http://lab.local");
    const ruta = decodeURIComponent(url.pathname.replace(/^.*\/api\/trpc\//, ""));
    const nombres = ruta.split(",").filter(Boolean);
    const batch = url.searchParams.get("batch") === "1";
    let entradas = {};
    try {
      let crudo = url.searchParams.get("input");
      if (!crudo && req.method === "POST") crudo = await new Promise((ok) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => ok(b)); });
      if (crudo) entradas = JSON.parse(crudo);
    } catch { /* entrada ilegible: se ignora */ }
    const resultados = [];
    for (let i = 0; i < nombres.length; i++) {
      const n = nombres[i];
      let entrada;
      try { const bruto = batch ? entradas?.[String(i)] : entradas; entrada = bruto ? superjson.deserialize(bruto) : undefined; } catch { entrada = undefined; }
      try {
        const valor = await valorPara(n, entrada, req);
        resultados.push({ result: { data: superjson.serialize(valor === undefined ? {} : valor) } });
      } catch (e) {
        const codigo = e instanceof LabError ? e.code : "INTERNAL_SERVER_ERROR";
        if (!(e instanceof LabError)) console.warn("[studio-lab] error en", n, e?.stack ?? e);
        resultados.push({ error: superjson.serialize({ message: e?.message ?? "Error", code: -32603, data: { code: codigo, httpStatus: HTTP[codigo] ?? 500, path: n } }) });
      }
    }
    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(batch ? resultados : resultados[0]));
  };
}
