/**
 * Servidor tRPC simulado del laboratorio de Admin 2.0 (solo lectura, datos ficticios).
 * Responde a /api/trpc/<proc>[,<proc>...] en formato batch de tRPC 11 con superjson.
 */
import superjson from "superjson";

const LISTY = /(^|\.)(list\w*|getAll\w*|search\w*|all|items|rows|history|feed|recent\w*|get[A-Z]\w*[a-z]s|\w*(Incoming|Conversations|Calls|Messages|Events|Entries|Notes|Types|Options|Rules|Templates|Contacts|Numbers|Threads|Inbox|Queue))$/;
const NO_LISTA = /(Settings|Status|Stats|Details|Progress|Address|Access|Business|Process)$/;

export function crearManejador({ obtenerEscenario, desconocidos }) {
  function valorPara(nombre, entrada) {
    const esc = obtenerEscenario();
    const f = esc.fixtures;
    if (Object.prototype.hasOwnProperty.call(f, nombre)) {
      const v = f[nombre];
      return typeof v === "function" ? v(entrada, esc) : v;
    }
    // Procedimiento sin fixture: respuesta segura (nunca null) y se anota para completar los fixtures
    if (!desconocidos.has(nombre)) desconocidos.set(nombre, 0);
    desconocidos.set(nombre, desconocidos.get(nombre) + 1);
    if (/^(.+\.)?(create|update|delete|remove|set|save|mark|dismiss|send|add|apply|import|toggle|archive|cancel|confirm|accept|reject|assign|reorder|publish|unpublish|upsert|log|track|record)/i.test(nombre.split(".").pop())) {
      return { success: true, ok: true, id: 1 };
    }
    const ult = nombre.split(".").pop();
    return LISTY.test(nombre) && !NO_LISTA.test(ult) ? [] : {};
  }

  return async function manejar(req, res) {
    const url = new URL(req.url, "http://lab.local");
    const ruta = decodeURIComponent(url.pathname.replace(/^.*\/api\/trpc\//, ""));
    const nombres = ruta.split(",").filter(Boolean);
    const batch = url.searchParams.get("batch") === "1";
    let entradas = {};
    try {
      let crudo = url.searchParams.get("input");
      if (!crudo && req.method === "POST") {
        crudo = await new Promise((ok) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => ok(b)); });
      }
      if (crudo) entradas = JSON.parse(crudo);
    } catch { /* entrada ilegible: se ignora */ }
    const resultados = nombres.map((n, i) => {
      let entrada;
      try {
        const bruto = batch ? entradas?.[String(i)] : entradas;
        entrada = bruto ? superjson.deserialize(bruto) : undefined;
      } catch { entrada = undefined; }
      let valor;
      try { valor = valorPara(n, entrada); } catch (e) { valor = {}; console.warn("[lab] fixture con error", n, e?.message); }
      return { result: { data: superjson.serialize(valor === undefined ? {} : valor) } };
    });
    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(batch ? resultados : resultados[0]));
  };
}
