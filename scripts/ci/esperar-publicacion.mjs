// Antes de production (publicacion.yml): espera a que terminen las validaciones del commit que exige la puerta y,
// solo si ha tenido que esperar, comprueba si una publicación posterior se ha adelantado.
//  - publicar: nada posterior publicó en production ninguno de estos componentes. La puerta decide como siempre.
//  - omitir: publicaciones posteriores ya publicaron en production TODOS los componentes pendientes. También cuentan
//    las del mismo commit del Core: production publica el último CRM y la última web que pasaron live con él, así que
//    una posterior ya sirvió esa versión o una más reciente.
//  - parcial: un commit posterior publicó solo algunos. Publicar devolvería esos a una versión anterior y omitir dejaría
//    el resto sin publicar: el trabajo falla (y avisa) para recuperarlo a mano.
import fs from "node:fs";
import { pathToFileURL } from "node:url";

export const VALIDACIONES = ["Validación previa (bloqueante)", "Suites del Core multiempresa (bloqueante)", "Secretos y ficheros sensibles (bloqueante)"];
/** Qué publica cada valor de «solo» en publicacion.yml. */
export const COMPONENTES = { todos: ["core", "crm", "web"], crm: ["crm"], web: ["web"] };
/** Pasos de deploy-elephant-source.yml que acreditan cada publicación. */
export const PASOS = {
  coreVerificado: "Publicar — verificar qué commit sirve cada servicio",
  resultado: "Resultado de la publicación (explícito por entorno)",
  vueltaAtras: "Publicar — vuelta atrás emparejada del Core si falló el CRM",
  crm: "Publicar — CRM (vuelta atrás automática si algo falla)",
  web: "Publicar — web (vuelta atrás automática si algo falla)",
};
/** Avisos con los que un paso termina bien sin haber publicado (exige el procedimiento protegido). */
export const NO_PUBLICADO = { crm: "CRM no publicado en production", web: "Web no publicada en production" };

/** Componentes que un trabajo de production dejó publicados. `avisos`: títulos de sus anotaciones. */
export function publicados(job, avisos = []) {
  const ok = (nombre) => !!job.steps?.some((s) => s.name === nombre && s.conclusion === "success");
  const out = [];
  // «resultado» sin verificación y en verde: el Core no tenía cambios respecto a lo activo
  if (!ok(PASOS.vueltaAtras) && (ok(PASOS.coreVerificado) || (job.conclusion === "success" && ok(PASOS.resultado)))) out.push("core");
  if (ok(PASOS.crm) && !avisos.includes(NO_PUBLICADO.crm)) out.push("crm");
  if (ok(PASOS.web) && !avisos.includes(NO_PUBLICADO.web)) out.push("web");
  return out;
}

/** `deOtroCommit`: los cubiertos por un commit posterior del Core (volver a publicarlos desde este los haría retroceder). */
export function decidir(servicios, cubiertos, deOtroCommit = new Set()) {
  const pendientes = COMPONENTES[servicios] ?? COMPONENTES.todos;
  const hechos = pendientes.filter((c) => cubiertos.has(c));
  if (!hechos.length) return "publicar";
  if (hechos.length === pendientes.length) return "omitir";
  return hechos.some((c) => deOtroCommit.has(c)) ? "parcial" : "publicar";
}

async function validacionesEnCurso(api, repo, sha) {
  const out = [];
  for (let page = 1; ; page++) {
    const { check_runs } = await api(`repos/${repo}/commits/${sha}/check-runs?filter=latest&per_page=100&page=${page}`);
    out.push(...check_runs.filter((c) => c.status !== "completed" && VALIDACIONES.includes(c.name)).map((c) => c.name));
    if (check_runs.length < 100) return out;
  }
}

/** Lo publicado en PRODUCTION por ejecuciones lanzadas después de esta, del mismo commit o de otro. */
async function publicacionesPosteriores(api, repo, sha, runId) {
  const mia = await api(`repos/${repo}/actions/runs/${runId}`);
  const cubiertos = new Set();
  const deOtroCommit = new Set();
  let enCurso = false;
  for (const flujo of ["publicacion.yml", "ci.yml"]) {
    const { workflow_runs } = await api(`repos/${repo}/actions/workflows/${flujo}/runs?branch=integration%2Felephant-source&event=workflow_dispatch&per_page=30`);
    for (const run of workflow_runs) {
      if (run.id === mia.id || Date.parse(run.created_at) <= Date.parse(mia.created_at)) continue;
      const { jobs } = await api(`repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`);
      for (const job of jobs.filter((j) => j.name.endsWith("publicar (production)"))) {
        if (job.status !== "completed") {
          enCurso = true;
          continue;
        }
        const avisos = (await api(`repos/${repo}/check-runs/${job.id}/annotations?per_page=100`)).map((a) => a.title);
        for (const c of publicados(job, avisos)) {
          cubiertos.add(c);
          if (run.head_sha !== sha) deOtroCommit.add(c);
        }
      }
    }
  }
  return { cubiertos, deOtroCommit, enCurso };
}

export async function esperar({ api, repo, sha, runId, servicios, pausa = 60, limite = 4200, dormir = (s) => new Promise((r) => setTimeout(r, s * 1000)), log = console.log }) {
  let esperado = 0;
  let faltaComparar = false;
  for (;;) {
    let motivo;
    try {
      const enCurso = await validacionesEnCurso(api, repo, sha);
      if (enCurso.length) {
        motivo = `validaciones en curso: ${enCurso.join(", ")}`;
      } else if (!esperado) {
        return { decision: "publicar", esperado, cubiertos: [] };
      } else {
        faltaComparar = true;
        const p = await publicacionesPosteriores(api, repo, sha, runId);
        if (!p.enCurso) return { decision: decidir(servicios, p.cubiertos, p.deOtroCommit), esperado, cubiertos: [...p.cubiertos].sort() };
        motivo = "una publicación posterior está publicando en production";
      }
    } catch (e) {
      motivo = `no se pudo consultar GitHub (${e.message})`;
    }
    if (esperado >= limite) {
      // Con las validaciones aún pendientes decide la puerta. Sin saber si otra se adelantó, no se publica.
      log(`::warning title=Espera agotada::${motivo} tras ${limite} s`);
      return { decision: faltaComparar ? "parcial" : "publicar", esperado, cubiertos: [] };
    }
    log(`Esperando (${esperado} s): ${motivo}`);
    await dormir(pausa);
    esperado += pausa;
  }
}

async function main() {
  const { GITHUB_REPOSITORY: repo, GITHUB_SHA: sha, GITHUB_RUN_ID: runId, GITHUB_OUTPUT: salida, GH_TOKEN: token, SERVICIOS: servicios = "todos" } = process.env;
  const api = async (ruta) => {
    const r = await fetch(`https://api.github.com/${ruta}`, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  };
  const r = await esperar({ api, repo, sha, runId, servicios });
  const detalle = `pendiente: ${servicios}; publicado después: ${r.cubiertos.join(", ") || "nada"}`;
  if (r.decision === "omitir") {
    console.log(`::notice title=Publicación ya cubierta::${sha}: una publicación posterior ya dejó en production lo mismo (${detalle})`);
    fs.appendFileSync(salida, "omitir=true\n");
  } else if (r.decision === "parcial") {
    console.log(`::error title=Publicación sin completar::${sha}: no se publica ni se puede dar por cubierta (${detalle}). Recuperar a mano.`);
    process.exit(1);
  } else {
    console.log(`Se continúa con la publicación (${detalle}; espera de ${r.esperado} s)`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
