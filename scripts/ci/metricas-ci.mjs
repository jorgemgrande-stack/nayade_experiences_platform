// Métricas de CI/CD a partir de la API de GitHub (solo lectura, con `gh` ya autenticado). Sin servicios externos.
// Uso: node scripts/ci/metricas-ci.mjs <desde AAAA-MM-DD> <hasta AAAA-MM-DD> [owner/repo] > metricas.json
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// El nombre del repositorio del Core solo vive en shared/repositories.ts (un .mjs no puede importar TypeScript: se lee)
const core = readFileSync(new URL("../../shared/repositories.ts", import.meta.url), "utf8").match(/\bcore:\s*"([^"]+)"/)[1];
const [desde, hasta, repo = `jorgemgrande-stack/${core}`] = process.argv.slice(2);
if (!/^\d{4}-\d{2}-\d{2}$/.test(desde ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(hasta ?? "")) {
  console.error("Uso: node scripts/ci/metricas-ci.mjs AAAA-MM-DD AAAA-MM-DD [owner/repo]");
  process.exit(2);
}

function api(ruta, jq, extra = []) {
  for (let i = 1; ; i++) {
    try {
      return execFileSync("gh", ["api", ...extra, ruta, "--jq", jq], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      if (i === 3) throw e;
    }
  }
}
const lineas = (t) => t.split("\n").filter(Boolean).map((l) => JSON.parse(l));
const seg = (a, b) => (a && b ? Math.max(0, (Date.parse(b) - Date.parse(a)) / 1000) : 0);
const mediana = (v) => (v.length ? [...v].sort((a, b) => a - b)[v.length >> 1] : null);

// La API corta en 1.000 resultados por consulta: se pide en tramos de 6 h
const runs = [];
for (let d = new Date(`${desde}T00:00:00Z`); d <= new Date(`${hasta}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
  const dia = d.toISOString().slice(0, 10);
  for (const [a, b] of [["00", "05"], ["06", "11"], ["12", "17"], ["18", "23"]]) {
    runs.push(...lineas(api(`repos/${repo}/actions/runs?created=${dia}T${a}:00:00Z..${dia}T${b}:59:59Z&per_page=100`,
      ".workflow_runs[] | {id, name, event, sha: .head_sha, intento: .run_attempt, fin: .conclusion, creado: .created_at}", ["--paginate"])));
  }
}

// Los trabajos solo se consultan de las ejecuciones que hicieron algo (las omitidas no consumen)
const jobs = [];
for (const r of runs.filter((r) => r.fin !== "skipped")) {
  jobs.push(...lineas(api(`repos/${repo}/actions/runs/${r.id}/jobs?filter=all&per_page=100`,
    ".jobs[] | {run: .run_id, name, fin: .conclusion, ini: .started_at, hasta: .completed_at, pasos: [.steps[]? | {n: .name, c: .conclusion, ini: .started_at, hasta: .completed_at}]}")));
}

const corridos = jobs.filter((j) => j.fin !== "skipped");
const esMysql = (p) => p.n === "Initialize containers" || p.n === "MySQL de pruebas";
const preparacion = corridos.flatMap((j) => j.pasos.filter((p) => esMysql(p) && p.c === "success" && p.hasta).map((p) => seg(p.ini, p.hasta)));
const fallosDescarga = corridos.filter((j) => j.pasos.some((p) => esMysql(p) && p.c === "failure"));
// Por ejecución y no por trabajo: con la validación repartida, la espera es la de la última máquina y el consumo, la suma
const porRun = new Map();
for (const j of corridos) porRun.set(j.run, [...(porRun.get(j.run) ?? []), j]);
const completas = [], acotadas = [];
for (const js of porRun.values()) {
  const val = js.filter((j) => j.name.startsWith("Validación previa"));
  if (!val.some((j) => j.name === "Validación previa (bloqueante)" && j.fin === "success")) continue;
  const todoMysql = val.some((j) => j.name.includes("MySQL completo") || j.pasos.some((p) => p.n.startsWith("Impacto incierto") && p.c === "success"));
  const espera = seg(val.map((j) => j.ini).sort()[0], val.map((j) => j.hasta).sort().at(-1));
  (todoMysql ? completas : acotadas).push({ espera, maquinas: val.reduce((s, j) => s + seg(j.ini, j.hasta), 0) });
}
const resumen = (v) => ({
  n: v.length,
  medianaEsperaSeg: mediana(v.map((x) => x.espera)),
  maximoEsperaSeg: v.length ? Math.max(...v.map((x) => x.espera)) : null,
  medianaMinutosDeRunner: v.length ? Math.round(mediana(v.map((x) => x.maquinas)) / 60) : null,
  totalMinutosDeRunner: Math.round(v.reduce((s, x) => s + x.maquinas, 0) / 60),
});

// Recuperaciones automáticas y proveedor: las anota el guion como aviso del trabajo
const recuperaciones = {};
for (const j of jobs.filter((j) => j.pasos.some((p) => p.n === "MySQL de pruebas" && p.c !== "skipped"))) j.conGuion = true;
for (const r of new Set(jobs.filter((j) => j.conGuion).map((j) => j.run))) {
  const ids = lineas(api(`repos/${repo}/actions/runs/${r}/jobs?filter=all&per_page=100`, ".jobs[] | {id}"));
  for (const { id } of ids) {
    for (const a of lineas(api(`repos/${repo}/check-runs/${id}/annotations`, '.[] | select(.title == "MySQL: fallo de descarga") | {m: .message}'))) {
      recuperaciones[a.m] = (recuperaciones[a.m] ?? 0) + 1;
    }
  }
}

const ci = runs.filter((r) => r.name.startsWith("CI") && r.fin !== "skipped");
const porCommit = {};
for (const r of ci) porCommit[r.sha] = (porCommit[r.sha] ?? 0) + r.intento;

// PR fusionadas en el periodo: de abrirse a fusionarse, y de fusionarse a superar live (si el commit lo superó)
const prs = lineas(api(`search/issues?q=repo:${repo}+is:pr+is:merged+base:integration/elephant-source+merged:${desde}..${hasta}&per_page=100`,
  ".items[] | {n: .number, abierta: .created_at, fusionada: .pull_request.merged_at}", ["--paginate"]));
const hastaLive = [];
for (const p of prs) {
  const sha = api(`repos/${repo}/pulls/${p.n}`, ".merge_commit_sha").trim();
  const live = api(`repos/${repo}/commits/${sha}/statuses?per_page=100`, "[.[] | select(.context == \"elephant-source/live\" and .state == \"success\") | .created_at] | first // \"\"").trim();
  if (live) hastaLive.push(seg(p.fusionada, live));
}

console.log(JSON.stringify({
  desde, hasta,
  ejecuciones: runs.length,
  ejecucionesConTrabajo: runs.filter((r) => r.fin !== "skipped").length,
  minutosDeRunner: Math.round(corridos.reduce((s, j) => s + seg(j.ini, j.hasta), 0) / 60),
  validacionCompleta: resumen(completas),
  validacionAcotada: resumen(acotadas),
  preparacionMysql: { n: preparacion.length, medianaSeg: mediana(preparacion), maximoSeg: preparacion.length ? Math.max(...preparacion) : null },
  trabajosSinMysql: fallosDescarga.length,
  avisosDeProveedor: recuperaciones,
  pr: { fusionadas: prs.length, medianaMinutosHastaFusion: Math.round((mediana(prs.map((p) => seg(p.abierta, p.fusionada))) ?? 0) / 60),
    conLive: hastaLive.length, medianaMinutosFusionALive: hastaLive.length ? Math.round(mediana(hastaLive) / 60) : null },
  ciRepetidasSobreElMismoCommit: Object.values(porCommit).filter((n) => n > 1).length,
  ciLanzadasAMano: ci.filter((r) => r.event === "workflow_dispatch").length,
}, null, 2));
