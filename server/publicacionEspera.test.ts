/**
 * Espera antes de production (scripts/ci/esperar-publicacion.mjs), con la API de GitHub simulada.
 * Caso real (10 y 11/12/2026): el CI del CRM lanza la publicación y un CI a mano sobre el mismo commit del Core deja su
 * validación «en curso»; la puerta de production rechazaba la publicación.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error módulo .mjs sin tipos
import { NO_PUBLICADO, PASOS, esperar } from "../scripts/ci/esperar-publicacion.mjs";

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "..", p), "utf8").replace(/\r\n/g, "\n");
const SHA = "dcae649a16f6d42bdd13afec5297fc712d3ea5a2";
const NUEVO = "f".repeat(40);
const MIA = { id: 100, head_sha: SHA, created_at: "2026-12-11T03:24:47Z" };
const VALIDACION = "Validación previa (bloqueante)";

type Parte = "core" | "crm" | "web";
/** Trabajo de publicación de un entorno, con los pasos que ejecutó. */
const trabajo = (publica: Parte[], o: { entorno?: string; status?: string; conclusion?: string; id?: number } = {}) => {
  const paso = (name: string, ok: boolean) => ({ name, conclusion: ok ? "success" : "skipped" });
  const entorno = o.entorno ?? "production";
  return {
    id: o.id ?? 1,
    name: `Publicar en ${entorno} (ordinario) / publicar (${entorno})`,
    status: o.status ?? "completed",
    conclusion: o.conclusion ?? "success",
    steps: [paso(PASOS.coreVerificado, publica.includes("core")), paso(PASOS.resultado, publica.includes("core")), paso(PASOS.crm, publica.includes("crm")), paso(PASOS.web, publica.includes("web"))],
  };
};

interface Escena {
  /** Cuántas consultas seguidas ven la validación en curso. */
  enCurso: number;
  /** Ejecuciones posteriores o anteriores, con sus trabajos (una lista por consulta sucesiva si cambian). */
  otras?: Array<{ id: number; head_sha?: string; created_at?: string; jobs: unknown[] | unknown[][]; avisos?: string[] }>;
}

function correr(servicios: "todos" | "crm" | "web", escena: Escena, o: { limite?: number; falla?: boolean } = {}) {
  let consultas = 0;
  const vistas = new Map<number, number>();
  const api = async (ruta: string): Promise<unknown> => {
    if (ruta.includes(`/commits/${SHA}/check-runs`)) {
      return { check_runs: consultas++ < escena.enCurso ? [{ name: VALIDACION, status: "in_progress" }, { name: "Calidad (informativo)", status: "queued" }] : [{ name: VALIDACION, status: "completed" }] };
    }
    if (o.falla) throw new Error("HTTP 502");
    if (ruta.endsWith(`/actions/runs/${MIA.id}`)) return MIA;
    if (ruta.includes("/workflows/publicacion.yml/runs")) return { workflow_runs: [MIA, ...(escena.otras ?? []).map((r) => ({ head_sha: NUEVO, created_at: "2026-12-11T03:40:00Z", ...r }))] };
    if (ruta.includes("/workflows/ci.yml/runs")) return { workflow_runs: [] };
    const run = (escena.otras ?? []).find((r) => ruta.includes(`/actions/runs/${r.id}/jobs`));
    if (run) {
      const n = vistas.get(run.id) ?? 0;
      vistas.set(run.id, n + 1);
      const series = Array.isArray(run.jobs[0]) ? (run.jobs as unknown[][]) : [run.jobs];
      return { jobs: series[Math.min(n, series.length - 1)] };
    }
    if (ruta.includes("/annotations")) return (escena.otras ?? []).flatMap((r) => r.avisos ?? []).map((title) => ({ title }));
    throw new Error(`sin simular: ${ruta}`);
  };
  return esperar({ api, repo: "x/y", sha: SHA, runId: String(MIA.id), servicios, pausa: 60, limite: o.limite ?? 4200, dormir: async () => {}, log: () => {} });
}

describe("espera antes de production", () => {
  it("sin nada en curso publica sin esperar", async () => {
    expect(await correr("crm", { enCurso: 0 })).toMatchObject({ decision: "publicar", esperado: 0 });
  });

  it("con otra validación del mismo commit en curso espera y después publica", async () => {
    expect(await correr("crm", { enCurso: 3 })).toMatchObject({ decision: "publicar", esperado: 180 });
  });
});

describe("publicación del CRM que espera mientras entra un commit nuevo", () => {
  it("si el commit nuevo publica OTROS componentes (Core y web), el CRM pendiente no se omite", async () => {
    const r = await correr("crm", { enCurso: 2, otras: [{ id: 200, jobs: [trabajo(["core", "web"])] }] });
    expect(r).toMatchObject({ decision: "publicar", cubiertos: ["core", "web"] });
  });

  it("si solo publica la web, tampoco", async () => {
    expect(await correr("crm", { enCurso: 1, otras: [{ id: 200, jobs: [trabajo(["web"])] }] })).toMatchObject({ decision: "publicar" });
  });

  it("si publica el CRM en production, se omite", async () => {
    const r = await correr("crm", { enCurso: 1, otras: [{ id: 200, jobs: [trabajo(["core", "crm", "web"])] }] });
    expect(r).toMatchObject({ decision: "omitir", cubiertos: ["core", "crm", "web"] });
  });

  it("publicar el CRM en live no cubre production", async () => {
    const jobs = [trabajo(["core", "crm", "web"], { entorno: "live" }), trabajo(["core"], { id: 2 })];
    expect(await correr("crm", { enCurso: 1, otras: [{ id: 200, jobs }] })).toMatchObject({ decision: "publicar", cubiertos: ["core"] });
  });

  it("un CRM retenido por el procedimiento protegido no cuenta, aunque su paso termine en verde", async () => {
    const r = await correr("crm", { enCurso: 1, otras: [{ id: 200, jobs: [trabajo(["core", "crm"])], avisos: [NO_PUBLICADO.crm] }] });
    expect(r).toMatchObject({ decision: "publicar", cubiertos: ["core"] });
  });

  it("una ejecución posterior sin trabajo de production no cubre nada", async () => {
    expect(await correr("crm", { enCurso: 1, otras: [{ id: 200, jobs: [] }] })).toMatchObject({ decision: "publicar" });
  });

  it("no cuentan las ejecuciones anteriores", async () => {
    const otras = [{ id: 90, created_at: "2026-12-11T03:00:00Z", jobs: [trabajo(["crm"])] }];
    expect(await correr("crm", { enCurso: 1, otras })).toMatchObject({ decision: "publicar", cubiertos: [] });
  });

  it("si la posterior está publicando ahora, espera a ver qué publica", async () => {
    const jobs = [[trabajo([], { status: "in_progress" })], [trabajo(["crm"])]];
    expect(await correr("crm", { enCurso: 1, otras: [{ id: 200, jobs }] })).toMatchObject({ decision: "omitir", esperado: 120 });
  });
});

/**
 * Ejecuta el paso real «Publicar — CRM, commit a publicar» de production. `gh` simulado: el estado combinado de GitHub
 * devuelve solo el último crm-live del commit del Core (`registrados` va en orden de llegada).
 */
function crmQuePublicaria(registrados: string[]): string {
  const dep = read(".github/workflows/deploy-elephant-source.yml");
  const paso = dep.slice(dep.indexOf(`- name: ${"Publicar — CRM, commit a publicar"}`));
  const guion = paso.slice(paso.indexOf("run: |\n") + 7, paso.indexOf("\n\n")).replace(/^ {10}/gm, "");
  expect(guion).toContain('/commits/${ES_DEPLOY_SHA}/status"');
  const salida = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "es-crm-")), "env").replace(/\\/g, "/");
  execFileSync("bash", ["-c", `gh() { echo "crm ${registrados.at(-1)}"; }\n${guion}`], { env: { ...process.env, ES_ENV: "production", ES_SERVICES: "crm", ES_DEPLOY_SHA: SHA, GITHUB_REPOSITORY: "x/y", GITHUB_ENV: salida } });
  return /ES_CRM_REF=(\w+)/.exec(fs.readFileSync(salida, "utf8"))![1];
}

describe("dos publicaciones consecutivas del CRM sobre el mismo commit del Core", () => {
  const V1 = "1".repeat(40);
  const V2 = "2".repeat(40);
  const segunda = (jobs: unknown[], avisos?: string[]) => ({ id: 200, head_sha: SHA, jobs, avisos });

  it("la segunda publica en production la versión nueva y la primera, al reanudarse, se da por cubierta", async () => {
    const live = [V1]; // la primera pasa live con V1 y queda esperando
    live.push(V2); // la segunda pasa live con V2
    const servida = crmQuePublicaria(live); // y publica en production
    expect(servida).toBe(V2);

    const primera = await correr("crm", { enCurso: 2, otras: [segunda([trabajo(["crm"])])] });
    expect(primera).toMatchObject({ decision: "omitir", cubiertos: ["crm"] });
    expect(servida).toBe(V2);
  });

  it("aunque la primera llegara a publicar, serviría la versión nueva y no la suya", () => {
    expect(crmQuePublicaria([V1, V2])).toBe(V2);
  });

  it("si la segunda no llegó a publicar el CRM, la primera no se omite y publica la versión nueva", async () => {
    const retenida = segunda([trabajo(["crm"])], [NO_PUBLICADO.crm]);
    expect(await correr("crm", { enCurso: 1, otras: [retenida] })).toMatchObject({ decision: "publicar" });
    expect(crmQuePublicaria([V1, V2])).toBe(V2);
  });

  it("una publicación completa pendiente no falla porque otra del mismo commit publicara solo el CRM: no hay retroceso", async () => {
    expect(await correr("todos", { enCurso: 1, otras: [segunda([trabajo(["crm"])])] })).toMatchObject({ decision: "publicar" });
  });
});

describe("cobertura parcial y límites", () => {
  it("publicación completa pendiente y la posterior solo publicó el CRM: ni se publica ni se omite en silencio", async () => {
    expect(await correr("todos", { enCurso: 1, otras: [{ id: 200, jobs: [trabajo(["crm"])] }] })).toMatchObject({ decision: "parcial" });
  });

  it("publicación completa cubierta entre dos posteriores: se omite", async () => {
    const otras = [{ id: 200, jobs: [trabajo(["core"])] }, { id: 201, jobs: [trabajo(["crm", "web"], { id: 2 })] }];
    expect(await correr("todos", { enCurso: 1, otras })).toMatchObject({ decision: "omitir" });
  });

  it("agotada la espera con la validación aún en curso, decide la puerta de production", async () => {
    expect(await correr("crm", { enCurso: 99 }, { limite: 120 })).toMatchObject({ decision: "publicar", esperado: 120 });
  });

  it("si no puede saber qué publicó la posterior, no publica", async () => {
    expect(await correr("crm", { enCurso: 1 }, { limite: 180, falla: true })).toMatchObject({ decision: "parcial" });
  });
});

describe("el flujo", () => {
  const pub = read(".github/workflows/publicacion.yml");
  const dep = read(".github/workflows/deploy-elephant-source.yml");

  it("espera fuera del turno de despliegue, y su fallo lo recoge la alerta de despliegue", () => {
    const job = pub.slice(pub.indexOf("  esperar:"));
    expect(job).toContain("name: Publicar en production · esperar validaciones");
    expect(job).toContain("needs: [live]");
    expect(job).toContain("SERVICIOS: ${{ inputs.solo || 'todos' }}");
    expect(job).not.toContain("concurrency");
    expect(job).not.toContain("environment:");
    expect(pub).toContain("needs: [live, esperar]");
    expect(pub).toContain("if: needs.esperar.outputs.omitir != 'true' && github.event_name != 'deployment_status'");
  });

  it("los pasos y avisos que acreditan cada publicación existen en el flujo de despliegue", () => {
    for (const nombre of Object.values(PASOS)) expect(dep).toContain(`- name: ${nombre}`);
    for (const titulo of Object.values(NO_PUBLICADO)) expect(dep).toContain(`title=${titulo}::`);
    expect(dep).toContain("El CI «${JOB}» no está en verde");
  });
});
