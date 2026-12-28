/**
 * Despliegue de Elephant Source en Railway desde GitHub Actions (.github/workflows/deploy-elephant-source.yml).
 *
 * AISLADO de Náyade y Skicenter: solo actúa si el token (RAILWAY_TOKEN, token de PROYECTO) pertenece al proyecto
 * de Elephant Source (deploy/railway/elephant-source.deploy.json) y al entorno pedido; si no, se detiene antes de
 * tocar nada. Sin token, no hace nada. Nunca imprime el token.
 *
 *   tsx scripts/deploy/esRailway.ts verify  --env live
 *   tsx scripts/deploy/esRailway.ts status  --env live            (despliegue activo de cada servicio: vuelta atrás)
 *   tsx scripts/deploy/esRailway.ts export  --sha <commit> --out <dir>
 *   tsx scripts/deploy/esRailway.ts deploy  --env live --service core --dir <dir> --sha <commit>
 *   tsx scripts/deploy/esRailway.ts drill   --env live --command "node dist-cp/backup-job.js migrate-tenants"
 *   tsx scripts/deploy/esRailway.ts health  --url https://... [--expect 200]
 *   tsx scripts/deploy/esRailway.ts storage --env live            (almacenamiento de cada servicio, sin secretos)
 *   tsx scripts/deploy/esRailway.ts storage-fix --env live        (almacenamiento como referencias a los buckets de live)
 *   tsx scripts/deploy/esRailway.ts mail-live --env live [--allow a@x,b@y]  (diagnóstico de Postmark; con --allow, sandbox)
 *   tsx scripts/deploy/esRailway.ts mail-access --env production --accion estado|activar|desactivar [--tenants t5-skibox]
 *   tsx scripts/deploy/esRailway.ts lead-notices-mail --env production --accion estado|activar|desactivar [--allow buzón]
 *   tsx scripts/deploy/esRailway.ts mail-production --env production --accion estado|activar   (correo real: sale del sandbox)
 *   tsx scripts/deploy/esRailway.ts connect-channel --env production --accion estado|activar   (canal del Core con el plano de control)
 *   tsx scripts/deploy/esRailway.ts contract-mail --env production --accion estado|activar [--allow buzón] [--categoria operational]
 *   tsx scripts/deploy/esRailway.ts active-sha --env live          (commit activo de los servicios ordinarios; vacío si no se sabe)
 *   tsx scripts/deploy/esRailway.ts changes --from <commit> --to <commit> [--production]  (qué exige el procedimiento protegido)
 *   tsx scripts/deploy/esRailway.ts publish --env live --dir <dir> --sha <commit>   (despliegue ordinario con vuelta atrás automática)
 *   tsx scripts/deploy/esRailway.ts functional --env live          (comprobaciones funcionales)
 *   tsx scripts/deploy/esRailway.ts access --env production        (acceso: login, recuperación y rechazo anónimo)
 *   tsx scripts/deploy/esRailway.ts revert --env live --service core   (vuelve al despliegue anterior del servicio)
 *   tsx scripts/deploy/esRailway.ts active-crm --env live          (commit del CRM activo; vacío si no se sabe)
 *   tsx scripts/deploy/esRailway.ts crm-changes --from <c> --to <c> --dir <crm> [--production]  (cambios protegidos del CRM)
 *   tsx scripts/deploy/esRailway.ts publish-crm --env live --dir <dir> --sha <commit>   (CRM ordinario con vuelta atrás)
 *   tsx scripts/deploy/esRailway.ts test-gateways --env live --only <a>,<b> --dir <dir> --sha <commit>  (pasarelas de prueba)
 *   tsx scripts/deploy/esRailway.ts platform-domain --env live [--domain live.bigelephant.es] [--apply | --variables]
 *       (comodín *.<dominio> en core-gateway: estado y registros DNS; --apply lo crea; --variables, con el DNS verificado,
 *        pone CP_PLATFORM_DOMAINS en el plano de control)
 *
 * `drill` ejecuta una orden de operación PERMITIDA (copias, simulación y aplicación de migraciones, verificación)
 * en el servicio restore-drill de la red privada, espera a que termine, muestra su registro (sin DSN ni claves) y
 * devuelve el servicio a `list`.
 */
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONTRACT_MAIL_CATEGORY, LIVE_MAIL_SERVICES, MAIL_TEST_SERVICES, SANDBOX_EXTRA_CATEGORIES, productionMailPlan, POSTMARK_WEBHOOK_TRIGGERS, contractMailPlan, leadNoticesMailPlan, mailAccessPlan, mailSandboxPlan, parseMailAllowlist } from "./esRailwayLib";
import { DRILL_END_TIMEOUT_MS, DRILL_IDLE, DRILL_WAITS_FOR_END, EXCLUDED_FROM_EXPORT, GATEWAY_COPIED_VARS, GATEWAY_TEMPLATE_SERVICE, STORAGE_BUCKETS, STORAGE_VARS, describeStorageVar, guard, checkVerifyFilesOutput, isAllowedDrill, scrub, logLineText, waitForFinOrden, meteringReferences, storageReferences, testTenantDomains, type DeployConfig, type TokenScope } from "./esRailwayLib";
import { PLAN_PRICE_CORE_SERVICE, PLAN_PRICE_PASSWORD_VAR, PLAN_PRICE_ROUTE_FLAGS, PLAN_PRICE_URL_VAR, composeCatalogUrl, generatePassword, isRailwayPrivateHost, maskCommand, parseDbUrl, railwayRef } from "./planPriceLectura";
import { ERM_DB_SERVICE, ERM_PASSWORD_VAR, LIVE_PLATFORM_DOMAIN_DEFAULT, livePlatformDomainProblems, meteringPlan, platformDomainsValue } from "./esRailwayLib";
import { PAYMENT_RECOVERY_VAR, paymentRecoveryPlan } from "./esRailwayLib";
import { ACCESS_CHECKS, ACCESS_PROBE_USER, CATALOG_STAMP_FILE, WEB_CATALOG_SITE, accessProblems } from "./esRailwayLib";
import { externalExtraordinaryChanges, extraordinaryChanges } from "./esRailwayLib";
import { ownDeployState, type OwnDeployTarget } from "./esRailwayLib";
import { CORE_COMMERCE_SCOPES, CORE_COMMERCE_TOKEN_ID, commerceChannelPlan } from "./esRailwayLib";
import { CRM_CHECKS, CRM_VERSION_FILE, CRM_VERSION_URL, externalLockedChanges, FUNCTIONAL_CHECKS, ORDINARY_SERVICES, WEB_CHECKS, crmProtectedChanges, hasMigrations, isExternalService, isNativeDeploy, protectedChanges, shaFromDeployMeta } from "./esRailwayLib";
import { REPOSITORIES } from "../../shared/repositories";
import { gitView } from "./esGitView";
import { fetchApprovals } from "./esGithub";
import { isBlocked, planRelease, renderSummary, verifyRelease, type Service } from "./esReleaseLib";

const CONFIG_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../deploy/railway/elephant-source.deploy.json");
const loadConfig = (): DeployConfig => JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));

// ── Railway (API GraphQL oficial con token de proyecto) ─────────────────────────

const API = "https://backboard.railway.com/graphql/v2";
function token(): string {
  const t = (process.env.RAILWAY_TOKEN ?? "").trim();
  if (!t) {
    console.error("Sin RAILWAY_TOKEN: no se hace nada. Hace falta el token de proyecto autorizado (secreto del entorno de GitHub).");
    process.exit(3);
  }
  return t;
}
async function api<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(API, { method: "POST", headers: { "content-type": "application/json", "Project-Access-Token": token() }, body: JSON.stringify({ query, variables }) });
  const j = (await r.json().catch(() => ({ errors: [{ message: `HTTP ${r.status}` }] }))) as { data?: T; errors?: unknown };
  if (j.errors || !j.data) throw new Error(`API de Railway: ${JSON.stringify(j.errors).slice(0, 300)}`);
  return j.data;
}

async function scope(): Promise<TokenScope> {
  const t = await api<{ projectToken: { projectId: string; environmentId: string } }>("query { projectToken { projectId environmentId } }");
  const e = await api<{ environment: { name: string } }>("query($id:String!){ environment(id:$id){ name } }", { id: t.projectToken.environmentId });
  const p = await api<{ project: { services: { edges: Array<{ node: { id: string; name: string } }> } } }>("query($id:String!){ project(id:$id){ services { edges { node { id name } } } } }", { id: t.projectToken.projectId });
  return { projectId: t.projectToken.projectId, environmentId: t.projectToken.environmentId, environmentName: e.environment.name, services: p.project.services.edges.map((x) => x.node.name) };
}

async function serviceId(name: string): Promise<string> {
  const t = await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }");
  const p = await api<{ project: { services: { edges: Array<{ node: { id: string; name: string } }> } } }>("query($id:String!){ project(id:$id){ services { edges { node { id name } } } } }", { id: t.projectToken.projectId });
  const s = p.project.services.edges.find((x) => x.node.name === name);
  if (!s) throw new Error(`servicio desconocido: ${name}`);
  return s.node.id;
}

async function latest(serviceIdValue: string, environmentId: string) {
  const d = await api<{ deployments: { edges: Array<{ node: { id: string; status: string; createdAt: string } }> } }>(
    "query($s:String!,$e:String!){ deployments(first:1, input:{serviceId:$s, environmentId:$e}){ edges { node { id status createdAt } } } }",
    { s: serviceIdValue, e: environmentId },
  );
  return d.deployments.edges[0]?.node ?? null;
}

const FINAL = new Set(["SUCCESS", "FAILED", "CRASHED", "REMOVED", "SKIPPED"]);
type OwnWait = { id: string; status: string; by?: string };
/**
 * Espera al despliegue PROPIO de una orden (subida, vuelta atrás, redespliegue), no al último del servicio: un despliegue
 * nativo que llegue a la vez no se confunde con él. Agotada la espera devuelve «TIMEOUT» (con `cancel`, cancela solo el
 * propio, nunca uno ajeno). Si el propio quedó sustituido por otro posterior, «SUPERSEDED».
 */
async function waitOwn(serviceIdValue: string, environmentId: string, target: { after: string | null } & OwnDeployTarget, o: { cancel?: boolean; what?: string; timeoutMs?: number } = {}): Promise<OwnWait> {
  const t0 = Date.now();
  const timeoutMs = o.timeoutMs ?? 25 * 60_000;
  let last: string | null = null;
  let missing = 0;
  for (;;) {
    const nodes = await deployments(serviceIdValue, environmentId, 20);
    let st = ownDeployState(nodes, target);
    // Red de seguridad: si el identificador devuelto no aparece en varias consultas seguidas pero sí hay un despliegue
    // nuevo, se sigue al primero que apareció tras el punto de partida (nunca al último)
    if ("id" in target && st.state === "pending" && st.id === null) {
      const fallback = ownDeployState(nodes, { after: target.after, first: true });
      if (target.after && (fallback.state !== "pending" || fallback.id !== null) && ++missing >= 4) {
        if (missing === 4) console.error(`AVISO: el despliegue ${target.id} de ${o.what ?? "la orden"} no aparece en Railway; se sigue al primero posterior al punto de partida`);
        st = fallback;
      }
    }
    if (st.state === "done") return { id: st.id, status: st.status };
    if (st.state === "superseded") return { id: st.id, status: "SUPERSEDED", by: st.by };
    last = st.id;
    if (Date.now() - t0 > timeoutMs) {
      if (last && o.cancel) await api("mutation($id:String!){ deploymentCancel(id:$id) }", { id: last }).catch(() => undefined);
      if (!last) console.error(`AVISO: el despliegue de ${o.what ?? "la orden"} no apareció en Railway durante la espera`);
      return { id: last ?? "?", status: "TIMEOUT" };
    }
    await new Promise((r) => setTimeout(r, 15_000));
  }
}
/** Espera a SU despliegue (el de la subida con el mensaje `mark`); agotada la espera, lo cancela. */
const waitOwnOrCancel = (serviceIdValue: string, environmentId: string, after: string | null, mark: string) => waitOwn(serviceIdValue, environmentId, { after, mark }, { cancel: true, what: `la subida «${mark}»` });
/** Redespliega la MISMA imagen de un despliegue y espera a ESE redespliegue (Railway devuelve su identificador). */
async function redeploySameImage(serviceIdValue: string, environmentId: string, deploymentId: string): Promise<OwnWait> {
  const after = (await latest(serviceIdValue, environmentId))?.id ?? null;
  const r = await api<{ deploymentRedeploy: { id?: string } | null }>("mutation($id:String!){ deploymentRedeploy(id:$id, usePreviousImageTag:true){ id } }", { id: deploymentId });
  const id = r.deploymentRedeploy?.id;
  const d = await waitOwn(serviceIdValue, environmentId, id && id !== deploymentId ? { after, id } : { after, first: true }, { what: "el redespliegue" });
  if (d.status === "SUPERSEDED") console.error(`AVISO: el redespliegue ${d.id} quedó sustituido por el despliegue posterior ${d.by}`);
  if (d.status === "TIMEOUT") console.error(`AVISO: el redespliegue ${d.id} no terminó en el tiempo de espera`);
  return d;
}

async function logs(deploymentId: string, limit = 400): Promise<string> {
  const d = await api<{ deploymentLogs: Array<{ message: string; attributes?: Array<{ key: string; value: string }> }> }>("query($id:String!,$n:Int){ deploymentLogs(deploymentId:$id, limit:$n){ message attributes { key value } } }", { id: deploymentId, n: limit });
  const run = scrub(d.deploymentLogs.map((l) => logLineText(l)).join("\n"));
  if (run.trim()) return run;
  // Si falló la construcción no hay registro de ejecución: el motivo está en el de construcción
  const b = await api<{ buildLogs: Array<{ message: string }> }>("query($id:String!,$n:Int){ buildLogs(deploymentId:$id, limit:$n){ message } }", { id: deploymentId, n: limit }).catch(() => null);
  return b ? `(registro de construcción)\n${scrub(b.buildLogs.map((l) => l.message).join("\n"))}` : "";
}

type DeploymentNode = { id: string; status: string; createdAt: string; meta: unknown };
async function deployments(serviceIdValue: string, environmentId: string, n = 10): Promise<DeploymentNode[]> {
  const d = await api<{ deployments: { edges: Array<{ node: DeploymentNode }> } }>(
    "query($s:String!,$e:String!,$n:Int){ deployments(first:$n, input:{serviceId:$s, environmentId:$e}){ edges { node { id status createdAt meta } } } }",
    { s: serviceIdValue, e: environmentId, n },
  );
  return d.deployments.edges.map((x) => x.node);
}
/** Despliegue activo (el último que terminó bien) y su commit. */
async function active(serviceIdValue: string, environmentId: string) {
  const a = (await deployments(serviceIdValue, environmentId)).find((x) => x.status === "SUCCESS");
  return a ? { id: a.id, sha: shaFromDeployMeta(a.meta, REPOSITORIES.core) } : null;
}
/**
 * Vuelve a un despliegue anterior (misma imagen) y espera a que ESA vuelta atrás quede activa: no al último despliegue
 * del servicio, que puede ser uno nativo llegado a la vez. Agotada la espera devuelve «TIMEOUT» (sin cancelarla).
 */
async function rollback(serviceIdValue: string, environmentId: string, deploymentId: string): Promise<string> {
  const list = await deployments(serviceIdValue, environmentId, 20);
  const before = list[0]?.id ?? null;
  const target = list.find((x) => x.id === deploymentId);
  if (!target) console.error(`AVISO: ${deploymentId} no está entre los últimos despliegues: se seguirá la primera vuelta atrás nueva del servicio`);
  await api("mutation($id:String!){ deploymentRollback(id:$id) }", { id: deploymentId });
  const d = await waitOwn(serviceIdValue, environmentId, { after: before, rollbackOf: target?.meta ?? null }, { what: `la vuelta atrás a ${deploymentId}` });
  return d.status === "SUPERSEDED" ? `SUPERSEDED (sustituida por el despliegue posterior ${d.by})` : d.status;
}
/** Comprobaciones funcionales del entorno; la credencial de la pasarela de live llega por ES_GATEWAY_AUTH (usuario:clave). */
async function functional(env: string, set: Record<string, Array<{ url: string; expect: number; auth?: boolean }>> = FUNCTIONAL_CHECKS): Promise<boolean> {
  const checks = set[env];
  if (!checks) throw new Error(`sin comprobaciones funcionales para «${env}»`);
  const auth = (process.env.ES_GATEWAY_AUTH ?? "").trim();
  let ok = true;
  for (const c of checks) {
    if (c.auth && !auth) {
      console.error(`${c.url}: falta ES_GATEWAY_AUTH`);
      ok = false;
      continue;
    }
    const headers: Record<string, string> = c.auth ? { authorization: "Basic " + Buffer.from(auth).toString("base64") } : {};
    let got = 0;
    for (let i = 0; i < 8 && got !== c.expect; i++) {
      if (i) await new Promise((r) => setTimeout(r, 15_000));
      got = (await fetch(c.url, { redirect: "manual", headers }).catch(() => null))?.status ?? 0;
    }
    console.log(`${got === c.expect ? "OK" : "FALLO"} ${c.url} → ${got}`);
    if (got !== c.expect) ok = false;
  }
  // El Core y el CRM comparten el plano de control: cada publicación de cualquiera de los dos comprueba el acceso
  if (set !== WEB_CHECKS && ACCESS_CHECKS[env] && !(await access(env))) ok = false;
  return ok;
}

/** Acceso al administrador central: login, recuperación, rechazo anónimo. Sin efectos (la cuenta de la sonda no existe). */
async function access(env: string): Promise<boolean> {
  const { base, resetRequired, auth } = ACCESS_CHECKS[env];
  const cp = `${base}/cp/v1`;
  const gw = (process.env.ES_GATEWAY_AUTH ?? "").trim();
  if (auth && !gw) {
    console.error(`${base}: falta ES_GATEWAY_AUTH`);
    return false;
  }
  const gate: Record<string, string> = auth ? { authorization: "Basic " + Buffer.from(gw).toString("base64") } : {};
  const json = async (r: Response | null) => {
    const raw = r ? await r.text().catch(() => "") : "";
    let body: any = null;
    try {
      body = JSON.parse(raw);
    } catch {}
    return { status: r?.status ?? 0, body, raw };
  };
  const post = (p: string, body: unknown) =>
    fetch(cp + p, { method: "POST", redirect: "manual", headers: { ...gate, "content-type": "application/json", origin: base }, body: JSON.stringify(body) }).catch(() => null);
  // Usuario inexistente distinto en cada sonda: el bloqueo por intentos fallidos de un nombre fijo convertía el 401 en 429
  const probeUser = `${ACCESS_PROBE_USER}-${crypto.randomBytes(4).toString("hex")}`;
  let problems: string[] = [];
  for (let i = 0; i < 4; i++) {
    if (i) await new Promise((r) => setTimeout(r, 15_000));
    const probe = {
      options: await json(await fetch(`${cp}/auth/options`, { headers: gate }).catch(() => null)),
      anonSession: (await fetch(`${cp}/auth/session`, { redirect: "manual", headers: gate }).catch(() => null))?.status ?? 0,
      anonPrivate: (await fetch(`${cp}/crm/companies`, { redirect: "manual", headers: gate }).catch(() => null))?.status ?? 0,
      badLogin: await json(await post("/auth/login", { username: probeUser, password: crypto.randomBytes(18).toString("base64url") })),
      reset: await json(await post("/auth/password-reset/request", { username: probeUser })),
    };
    problems = accessProblems(probe, resetRequired);
    if (!problems.length) break;
  }
  for (const p of problems) console.log(`FALLO acceso ${base}: ${p}`);
  if (!problems.length) console.log(`OK acceso ${base}: login, recuperación${resetRequired ? "" : " (informativa)"} y rechazo anónimo`);
  return problems.length === 0;
}

/**
 * ¿Sirve el dominio real del CRM el commit recién publicado? Lee el sello estático (CRM_VERSION_URL) con reintentos:
 * un despliegue en verde que no llega al dominio (caché, enrutado, otro servicio) se trata como fallo y vuelve atrás.
 */
async function servedCrmVersion(env: string, sha: string, attempts = 8): Promise<boolean> {
  const target = CRM_VERSION_URL[env];
  if (!target) throw new Error(`sin URL de versión del CRM para «${env}»`);
  const auth = (process.env.ES_GATEWAY_AUTH ?? "").trim();
  if (target.auth && !auth) {
    console.error(`${target.url}: falta ES_GATEWAY_AUTH`);
    return false;
  }
  const headers: Record<string, string> = { "cache-control": "no-cache", ...(target.auth ? { authorization: "Basic " + Buffer.from(auth).toString("base64") } : {}) };
  let got = "";
  for (let i = 0; i < attempts; i++) {
    if (i) await new Promise((r) => setTimeout(r, 15_000));
    const res = await fetch(`${target.url}?t=${Date.now()}`, { redirect: "manual", headers }).catch(() => null);
    got = res && res.status === 200 ? (await res.text()).trim().slice(0, 64) : `HTTP ${res?.status ?? 0}`;
    if (got === sha) break;
  }
  console.log(`${got === sha ? "OK" : "FALLO"} ${target.url} → ${/^[0-9a-f]{40}$/.test(got) ? got.slice(0, 12) : got.slice(0, 40)} (esperado ${sha.slice(0, 12)})`);
  return got === sha;
}

// ── Órdenes ─────────────────────────────────────────────────────────────────────

function arg(name: string, required = true): string {
  const i = process.argv.indexOf(`--${name}`);
  const v = i > 0 ? process.argv[i + 1] : undefined;
  if (!v && required) throw new Error(`Falta --${name}`);
  return v ?? "";
}

/** Servicio de otro repositorio (CRM o web comercial): repositorio del mensaje de despliegue y comprobaciones. */
function externalOf(service: string) {
  if (!isExternalService(service)) throw new Error(`servicio externo no admitido: ${service}`);
  return service === "crm" ? { service, repo: REPOSITORIES.crm, checks: CRM_CHECKS, label: "CRM" } : { service, repo: REPOSITORIES.web, checks: WEB_CHECKS, label: "Web" };
}

async function main() {
  const cmd = process.argv[2];
  const cfg = loadConfig();
  if (cmd === "export") {
    const sha = arg("sha");
    const out = path.resolve(arg("out"));
    if (!/^[0-9a-f]{7,40}$/.test(sha)) throw new Error("commit no válido");
    fs.mkdirSync(out, { recursive: true });
    // En flujo: git archive → tar (sin cargar el repositorio en memoria)
    await new Promise<void>((resolve, reject) => {
      const git = spawn("git", ["archive", "--format=tar", sha]);
      const tar = spawn("tar", ["-x", "-C", out.split(path.sep).join("/")]);
      git.stdout.pipe(tar.stdin);
      git.on("error", reject);
      tar.on("error", reject);
      tar.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`tar terminó con ${code}`))));
    });
    for (const f of EXCLUDED_FROM_EXPORT) fs.rmSync(path.join(out, f), { force: true });
    console.log(`export de ${sha} en ${out} (sin ${EXCLUDED_FROM_EXPORT.join(", ")})`);
    return;
  }
  if (cmd === "crm-changes") {
    const from = arg("from", false);
    const to = arg("to");
    const dir = path.resolve(arg("dir"));
    for (const c of [from, to]) if (c && !/^[0-9a-f]{7,40}$/.test(c)) throw new Error("commit no válido");
    if (!from) {
      console.log("No se sabe qué versión del CRM está activa: se trata como cambio protegido.");
      if (process.argv.includes("--production")) process.exit(5);
      return;
    }
    const r = spawnSync("git", ["-C", dir, "diff", "--name-only", `${from}..${to}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`git diff del CRM falló: ${(r.stderr ?? "").slice(0, 200)}`);
    const files = (r.stdout ?? "").split("\n").filter(Boolean);
    console.log(`CRM: ${files.length} ficheros cambiados entre ${from.slice(0, 12)} y ${to.slice(0, 12)}`);
    if (process.argv.includes("--production")) {
      // Dependencias e imagen son ordinarias (probadas en live, vuelta atrás automática); la pasarela, extraordinaria
      const blocked = externalExtraordinaryChanges(files);
      // Interruptores de funciones comerciales bloqueadas (checkout, autoservicio, Stripe, accesos): solo cuenta un cambio
      // EFECTIVO (lectura de la variable o fichero de configuración), nunca un comentario, un documento o una prueba
      const d = spawnSync("git", ["-C", dir, "diff", "--unified=0", `${from}..${to}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
      if (d.status !== 0) throw new Error("git diff del repositorio externo falló");
      blocked.push(...externalLockedChanges(d.stdout ?? ""));
      if (blocked.length) {
        console.error(`El CRM trae cambios que exigen el procedimiento protegido (con aprobación):\n - ${blocked.join("\n - ")}`);
        process.exit(5);
      }
      console.log("CRM: cambio ordinario (sin cambios en la pasarela ni en funciones bloqueadas).");
    }
    return;
  }
  if (cmd === "changes") {
    // Sin red: qué trae el rango. --production: falla (5) si hay algo que exige el procedimiento protegido
    const from = arg("from", false);
    const to = arg("to");
    for (const c of [from, to]) if (c && !/^[0-9a-f]{7,40}$/.test(c)) throw new Error("commit no válido");
    if (!from) {
      console.log("No se sabe qué versión está activa: se trata como cambio protegido.");
      console.log("migrations=unknown");
      if (process.argv.includes("--production")) process.exit(5);
      return;
    }
    const git = (a: string[]) => {
      const r = spawnSync("git", a, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
      if (r.status !== 0) throw new Error(`git ${a[0]} falló: ${(r.stderr ?? "").slice(0, 200)}`);
      return r.stdout ?? "";
    };
    const files = git(["diff", "--name-only", `${from}..${to}`]).split("\n").filter(Boolean);
    console.log(`${files.length} ficheros cambiados entre ${from.slice(0, 12)} y ${to.slice(0, 12)}`);
    console.log(`migrations=${hasMigrations(files) ? "yes" : "no"}`);
    if (process.argv.includes("--production")) {
      // Orden permanente del propietario (26/10/2026): migraciones aditivas, dependencias e imágenes son ordinarias
      const sqlOf = (f: string) => {
        const r = spawnSync("git", ["show", `${to}:${f}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
        return r.status === 0 ? (r.stdout ?? "") : null;
      };
      // Un interruptor que no existía en lo publicado nace desactivado (activarlo exige su variable, protegida aparte)
      const existsInBase = (name: string) => spawnSync("git", ["grep", "-q", "-w", name, from, "--", "server", "shared", "client"], { encoding: "utf8" }).status === 0;
      const blocked = extraordinaryChanges(files, git(["diff", "--unified=0", `${from}..${to}`, "--", "server", "shared", "client", ":!*.test.ts", ":!*.test.tsx"]), sqlOf, { existsInBase });
      if (blocked.length) {
        console.error(`Este despliegue es extraordinario; usa el procedimiento protegido (con aprobación):\n - ${blocked.join("\n - ")}`);
        process.exit(5);
      }
      console.log(`Cambio ordinario${hasMigrations(files) ? " con migraciones aditivas (copia, verificación y aplicación automáticas)" : ""}.`);
    }
    return;
  }
  if (cmd === "access") {
    if (!(await access(arg("env")))) process.exit(1);
    return;
  }
  if (cmd === "functional") {
    if (!(await functional(arg("env")))) process.exit(1);
    return;
  }
  if (cmd === "health") {
    const url = arg("url");
    const expect = Number(arg("expect", false) || 200);
    for (let i = 0; i < 10; i++) {
      const r = await fetch(url, { redirect: "manual" }).catch(() => null);
      if (r && r.status === expect) return void console.log(`OK ${url} → ${r.status}`);
      await new Promise((res) => setTimeout(res, 15_000));
    }
    throw new Error(`${url} no responde ${expect}`);
  }
  const env = arg("env");
  const sc = await scope();
  const service = cmd === "deploy" || cmd === "revert" ? arg("service") : cmd === "drill" ? "restore-drill" : undefined;
  if (!["verify", "status", "deploy", "drill", "active-sha", "publish", "revert", "active-crm", "publish-crm", "rollback-recorded", "storage", "storage-fix", "test-gateways", "mail-live", "backup-check", "platform-domain", "metering", "plan-price", "mail-access", "lead-notices-mail", "contract-mail", "mail-production", "connect-channel", "payment-recovery", "custom-domains", "release-plan", "release-verify"].includes(cmd)) throw new Error(`orden desconocida: ${cmd}`);
  const problems = guard(cfg, sc, { env, service });
  if (problems.length) {
    console.error(`Detenido antes de tocar nada:\n - ${problems.join("\n - ")}`);
    process.exit(2);
  }
  if (cmd === "verify") return void console.log(`Token del proyecto de Elephant Source, entorno «${env}»; servicios: ${sc.services.join(", ")}`);
  if (cmd === "storage") {
    // Solo lectura: qué almacenamiento usa cada servicio, sin imprimir nunca el valor de una clave
    const t = await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }");
    const q = "query($p:String!,$e:String!,$s:String!,$u:Boolean){ variables(projectId:$p, environmentId:$e, serviceId:$s, unrendered:$u) }";
    for (const name of sc.services) {
      const vars = { p: t.projectToken.projectId, e: sc.environmentId, s: await serviceId(name) };
      const raw = await api<{ variables: Record<string, string> }>(q, { ...vars, u: true }).catch(() => null);
      const eff = await api<{ variables: Record<string, string> }>(q, { ...vars, u: false }).catch(() => null);
      if (!raw) {
        console.log(`${name}: variables no disponibles`);
        continue;
      }
      const lines = STORAGE_VARS.filter((k) => raw.variables[k] !== undefined).map((k) => `  ${k.padEnd(34)} ${describeStorageVar(k, raw.variables[k], eff?.variables[k])}`);
      console.log(`${name}:${lines.length ? "\n" + lines.join("\n") : " sin variables de almacenamiento"}`);
      // Otras dependencias del backoffice (medición, canal interno con el Core): presencia y tipo, nunca el valor
      for (const k of ["ERM_DATABASE_URL", "CP_CORE_INTERNAL_URL", "SUPPORT_JWT_SECRET"]) {
        if (raw.variables[k] === undefined) continue;
        const ref = /\$\{\{[^}]+\}\}/.test(raw.variables[k]);
        console.log(`  ${k.padEnd(34)} definida · ${ref ? `referencia ${raw.variables[k].match(/\$\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/)?.[1] ?? ""}` : "valor fijo"}${eff?.variables[k] ? "" : " · SIN VALOR EFECTIVO"}`);
      }
    }
    return;
  }
  if (cmd === "metering") {
    // Medición del Resource Manager por referencias (ver meteringPlan). --secret: contraseña del usuario es_erm en
    // MySQL.ES_ERM_PASSWORD si falta (nunca se imprime) y su referencia en restore-drill. --refs: URL del core y del plano
    // de control; si una referencia no da valor, se restaura lo anterior y falla. Sin opciones: solo lectura.
    const crypto = await import("node:crypto");
    const t = await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }");
    const pid = t.projectToken.projectId;
    const q = "query($p:String!,$e:String!,$s:String!,$u:Boolean){ variables(projectId:$p, environmentId:$e, serviceId:$s, unrendered:$u) }";
    const vars = async (sid: string, unrendered: boolean) => (await api<{ variables: Record<string, string> }>(q, { p: pid, e: sc.environmentId, s: sid, u: unrendered })).variables;
    const upsert = (sid: string, name: string, value: string) =>
      api("mutation($i:VariableUpsertInput!){ variableUpsert(input:$i) }", { i: { projectId: pid, environmentId: sc.environmentId, serviceId: sid, name, value, skipDeploys: true } });
    const remove = (sid: string, name: string) => api("mutation($i:VariableDeleteInput!){ variableDelete(input:$i) }", { i: { projectId: pid, environmentId: sc.environmentId, serviceId: sid, name } });
    const dbSid = await serviceId(ERM_DB_SERVICE);
    const db = await vars(dbSid, true);
    const hostVar = "MYSQLHOST" in db ? "MYSQLHOST" : "RAILWAY_PRIVATE_DOMAIN";
    if (!("MYSQLPORT" in db)) throw new Error(`${ERM_DB_SERVICE} no expone MYSQLPORT: no se puede componer la URL por referencias`);
    const coreRaw = await vars(await serviceId("core"), true);
    const plan = meteringPlan(hostVar, "MYSQLPORT", coreRaw.ERM_DATABASE_URL);
    console.log(`${ERM_DB_SERVICE}: ${ERM_PASSWORD_VAR} ${db[ERM_PASSWORD_VAR] ? "definida" : "NO definida"} · host por ${hostVar}, puerto por MYSQLPORT`);
    for (const [service, wanted] of Object.entries(plan)) {
      const cur = await vars(await serviceId(service), true);
      for (const [k, v] of Object.entries(wanted)) console.log(`${service}: ${k} ${cur[k] === v ? "ya como debe" : cur[k] ? "con otro valor" : "sin definir"}`);
    }
    if (process.argv.includes("--secret") && !db[ERM_PASSWORD_VAR]) {
      await upsert(dbSid, ERM_PASSWORD_VAR, crypto.randomBytes(32).toString("base64url"));
      console.log(`${ERM_DB_SERVICE}: ${ERM_PASSWORD_VAR} creada (aleatoria, 43 caracteres; no se muestra)`);
    }
    const apply = async (services: string[]) => {
      for (const service of services) {
        const sid = await serviceId(service);
        const before = await vars(sid, true);
        const changed: string[] = [];
        for (const [k, v] of Object.entries(plan[service])) {
          if (before[k] === v) continue;
          await upsert(sid, k, v);
          changed.push(k);
        }
        const eff = await vars(sid, false);
        const empty = Object.keys(plan[service]).filter((k) => !eff[k]);
        if (empty.length) {
          for (const k of changed) {
            if (before[k] !== undefined) await upsert(sid, k, before[k]);
            else await remove(sid, k);
          }
          throw new Error(`${service}: referencias sin valor (${empty.join(", ")}); restaurados los valores anteriores`);
        }
        console.log(`${service}: ${changed.length ? `${changed.join(", ")} por referencia` : "sin cambios"} · valor efectivo presente`);
      }
    };
    if (process.argv.includes("--secret")) await apply(["restore-drill"]);
    if (process.argv.includes("--refs")) await apply(["core", "controlplane"]);
    return;
  }
  if (cmd === "plan-price") {
    // Variables de Railway de la lectura del catálogo publicado (scripts/deploy/planPriceLectura.ts). Sin opciones: SOLO LECTURA (qué hay
    // definido, sin valores). Con opción, una sola cosa por vez y siempre con skipDeploys (el redespliegue lo coordina otra persona):
    //   --secret        genera MySQL.ES_PLAN_PRICE_RO_PASSWORD si falta (aleatoria, enmascarada, nunca impresa) y su referencia en restore-drill
    //   --core          PLAN_PRICE_CATALOG_DB_URL en core (host interno de Railway; la contraseña por referencia, nunca en claro)
    //   --routes        PLAN_PRICE_ROUTE=on y QUOTE_CATALOG_ROUTE=on en core
    //   --revert-routes / --revert-core / --revert-secret   VACÍA esas variables (la inversa de cada paso). NO se usa variableDelete: su entrada
    //   (projectId, environmentId, serviceId, name) no admite skipDeploys y borrar una variable de un servicio puede redesplegarlo (en MySQL,
    //   la base de datos). variableUpsert con valor vacío y skipDeploys:true no redespliega nada; vacía equivale a no definida en el código
    //   (`!env.X`, `=== "on"`) y la acción de aplicar la vuelve a fijar. La eliminación definitiva, si se quiere, la hace una persona en Railway.
    const t = await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }");
    const pid = t.projectToken.projectId;
    const q = "query($p:String!,$e:String!,$s:String!,$u:Boolean){ variables(projectId:$p, environmentId:$e, serviceId:$s, unrendered:$u) }";
    const vars = async (sid: string, unrendered: boolean) => (await api<{ variables: Record<string, string> }>(q, { p: pid, e: sc.environmentId, s: sid, u: unrendered })).variables;
    const upsert = (sid: string, name: string, value: string) =>
      api("mutation($i:VariableUpsertInput!){ variableUpsert(input:$i) }", { i: { projectId: pid, environmentId: sc.environmentId, serviceId: sid, name, value, skipDeploys: true } });
    const empty = (sid: string, name: string) => upsert(sid, name, ""); // «borrar» sin redespliegue: valor vacío + skipDeploys
    const on = (f: string) => process.argv.includes(f);
    const dbSid = await serviceId(ERM_DB_SERVICE);
    const drillSid = await serviceId("restore-drill");
    const coreSid = await serviceId(PLAN_PRICE_CORE_SERVICE);
    const passRef = railwayRef(ERM_DB_SERVICE, PLAN_PRICE_PASSWORD_VAR);
    const state = async () => {
      const [db, drill, core] = [await vars(dbSid, true), await vars(drillSid, true), await vars(coreSid, true)];
      const kind = (v: string | undefined) => (v === undefined ? "no definida" : v === "" ? "vacía (desactivada)" : /\$\{\{[^}]+\}\}/.test(v) ? "definida (referencia)" : "definida (valor fijo)");
      console.log(`${ERM_DB_SERVICE}: ${PLAN_PRICE_PASSWORD_VAR} ${db[PLAN_PRICE_PASSWORD_VAR] ? "definida" : "no definida"}`);
      console.log(`restore-drill: ${PLAN_PRICE_PASSWORD_VAR} ${drill[PLAN_PRICE_PASSWORD_VAR] === passRef ? "ya como debe (referencia)" : kind(drill[PLAN_PRICE_PASSWORD_VAR])}`);
      console.log(`${PLAN_PRICE_CORE_SERVICE}: ${PLAN_PRICE_URL_VAR} ${kind(core[PLAN_PRICE_URL_VAR])}`);
      for (const f of PLAN_PRICE_ROUTE_FLAGS) console.log(`${PLAN_PRICE_CORE_SERVICE}: ${f} ${core[f] === undefined || core[f] === "" ? "no activa" : core[f] === "on" ? "on" : "definida (distinta de on)"}`);
      return { db, drill, core };
    };
    const effective = async (sid: string, name: string) => !!(await vars(sid, false))[name];
    const st = await state();
    if (on("--secret")) {
      if (!st.db[PLAN_PRICE_PASSWORD_VAR]) {
        const pw = generatePassword();
        const m = maskCommand(pw);
        if (m) console.log(m); // la consume el ejecutor de GitHub Actions: no aparece en el registro
        await upsert(dbSid, PLAN_PRICE_PASSWORD_VAR, pw);
        console.log(`${ERM_DB_SERVICE}: ${PLAN_PRICE_PASSWORD_VAR} creada (aleatoria, 43 caracteres; no se muestra)`);
      } else console.log(`${ERM_DB_SERVICE}: ${PLAN_PRICE_PASSWORD_VAR} ya existe: se reutiliza`);
      if (st.drill[PLAN_PRICE_PASSWORD_VAR] !== passRef) await upsert(drillSid, PLAN_PRICE_PASSWORD_VAR, passRef);
      if (!(await effective(drillSid, PLAN_PRICE_PASSWORD_VAR))) {
        if (st.drill[PLAN_PRICE_PASSWORD_VAR] !== undefined) await upsert(drillSid, PLAN_PRICE_PASSWORD_VAR, st.drill[PLAN_PRICE_PASSWORD_VAR]);
        else await empty(drillSid, PLAN_PRICE_PASSWORD_VAR);
        throw new Error("restore-drill: la referencia a la contraseña no da valor; restaurado lo anterior");
      }
      console.log(`restore-drill: ${PLAN_PRICE_PASSWORD_VAR} por referencia · valor efectivo presente`);
    }
    if (on("--core")) {
      if (!st.db[PLAN_PRICE_PASSWORD_VAR]) throw new Error(`${ERM_DB_SERVICE}.${PLAN_PRICE_PASSWORD_VAR} no existe: ejecuta antes el paso de la contraseña`);
      const crmUrl = (await vars(drillSid, false)).CRM_DATABASE_URL;
      if (!crmUrl) throw new Error("restore-drill no tiene CRM_DATABASE_URL: no se puede saber dónde está la base del CRM");
      const crm = parseDbUrl(crmUrl);
      if (!isRailwayPrivateHost(crm.host)) throw new Error("el host de la base del CRM no es de la red privada de Railway (*.railway.internal): no se fija la variable");
      const wanted = composeCatalogUrl({ host: crm.host, port: crm.port, passwordRef: passRef });
      if (st.core[PLAN_PRICE_URL_VAR] === wanted) console.log(`${PLAN_PRICE_CORE_SERVICE}: ${PLAN_PRICE_URL_VAR} ya como debe`);
      else {
        await upsert(coreSid, PLAN_PRICE_URL_VAR, wanted);
        if (!(await effective(coreSid, PLAN_PRICE_URL_VAR))) {
          if (st.core[PLAN_PRICE_URL_VAR] !== undefined) await upsert(coreSid, PLAN_PRICE_URL_VAR, st.core[PLAN_PRICE_URL_VAR]);
          else await empty(coreSid, PLAN_PRICE_URL_VAR);
          throw new Error(`${PLAN_PRICE_CORE_SERVICE}: la referencia no da valor; restaurado lo anterior`);
        }
        console.log(`${PLAN_PRICE_CORE_SERVICE}: ${PLAN_PRICE_URL_VAR} fijada (host interno, contraseña por referencia; sin redespliegue) · valor efectivo presente`);
      }
    }
    if (on("--routes")) {
      for (const f of PLAN_PRICE_ROUTE_FLAGS) {
        if (st.core[f] === "on") console.log(`${PLAN_PRICE_CORE_SERVICE}: ${f} ya en on`);
        else {
          await upsert(coreSid, f, "on");
          console.log(`${PLAN_PRICE_CORE_SERVICE}: ${f} fijada en on (sin redespliegue)`);
        }
      }
    }
    if (on("--revert-routes")) {
      for (const f of PLAN_PRICE_ROUTE_FLAGS) if (st.core[f]) { await empty(coreSid, f); console.log(`${PLAN_PRICE_CORE_SERVICE}: ${f} vaciada (sin redespliegue)`); }
    }
    if (on("--revert-core") && st.core[PLAN_PRICE_URL_VAR]) {
      await empty(coreSid, PLAN_PRICE_URL_VAR);
      console.log(`${PLAN_PRICE_CORE_SERVICE}: ${PLAN_PRICE_URL_VAR} vaciada (sin redespliegue)`);
    }
    if (on("--revert-secret")) {
      if (st.drill[PLAN_PRICE_PASSWORD_VAR]) await empty(drillSid, PLAN_PRICE_PASSWORD_VAR);
      if (st.db[PLAN_PRICE_PASSWORD_VAR]) await empty(dbSid, PLAN_PRICE_PASSWORD_VAR);
      console.log(`${PLAN_PRICE_PASSWORD_VAR} vaciada en restore-drill y en ${ERM_DB_SERVICE} (sin redespliegue: MySQL no se redespliega)`);
    }
    return;
  }
  if (cmd === "platform-domain") {
    // Subdominios automáticos de las empresas de LIVE con la misma arquitectura que production: un comodín propio en la
    // pasarela compartida (nunca un servicio por empresa). Sin opciones: solo lectura.
    const domain = (arg("domain", false) || LIVE_PLATFORM_DOMAIN_DEFAULT).toLowerCase();
    const bad = livePlatformDomainProblems(env, domain);
    if (bad.length) throw new Error(bad.join("; "));
    const wildcard = `*.${domain}`;
    const t = await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }");
    const pid = t.projectToken.projectId;
    const gw = await serviceId("core-gateway");
    type Rec = { hostlabel?: string; fqdn?: string; recordType?: string; requiredValue?: string; currentValue?: string; status?: string };
    type Dom = { id: string; domain: string; status?: { dnsRecords?: Rec[]; certificateStatus?: string } | null };
    const FULL = "customDomains { id domain status { dnsRecords { hostlabel fqdn recordType requiredValue currentValue status } certificateStatus } }";
    const read = async (): Promise<Dom[]> => {
      const q = (f: string) => api<{ domains: { customDomains: Dom[] } }>(`query($p:String!,$e:String!,$s:String!){ domains(projectId:$p, environmentId:$e, serviceId:$s){ ${f} } }`, { p: pid, e: sc.environmentId, s: gw });
      // Si la API no expone el detalle de estado, al menos los dominios
      return (await q(FULL).catch(() => q("customDomains { id domain }"))).domains.customDomains;
    };
    const show = (d: Dom) => {
      console.log(`core-gateway (${env}): ${d.domain} · certificado: ${d.status?.certificateStatus ?? "desconocido"}`);
      const recs = d.status?.dnsRecords ?? [];
      if (!recs.length) console.log("  (Railway no devuelve los registros DNS: consúltalos en Settings → Domains)");
      for (const r of recs) console.log(`  DNS ${(r.recordType ?? "").replace("DNS_RECORD_TYPE_", "")} ${r.fqdn ?? r.hostlabel} → ${r.requiredValue} · actual: ${r.currentValue || "—"} · ${(r.status ?? "").replace("DNS_RECORD_STATUS_", "")}`);
      return recs.length > 0 && recs.every((r) => /PROPAGATED|VALID/i.test(r.status ?? ""));
    };
    let mine = (await read()).find((d) => d.domain === wildcard);
    if (!mine && process.argv.includes("--apply")) {
      // Puerto de la pasarela (Caddy escucha en $PORT=8080 en Railway, como el resto de dominios de core-gateway)
      const c = await api<{ customDomainCreate: { id: string } }>("mutation($i:CustomDomainCreateInput!){ customDomainCreate(input:$i){ id } }", {
        i: { domain: wildcard, environmentId: sc.environmentId, projectId: pid, serviceId: gw, targetPort: 8080 },
      });
      console.log(`core-gateway: creado ${wildcard} (${c.customDomainCreate.id})`);
      mine = (await read()).find((d) => d.domain === wildcard);
    }
    if (!mine) {
      console.log(`core-gateway (${env}): sin ${wildcard}. Con --apply se crea (sin efecto hasta que exista el DNS).`);
      return;
    }
    let ready = show(mine);
    // Detalle completo de verificación y certificado: los campos escalares que Railway expone (por introspección; no se
    // suponen nombres). Solo lectura; no contiene secretos (estados, fechas, registros públicos de DNS y mensajes).
    {
      const typeFields = async (name: string) =>
        ((await api<{ __type: { fields: Array<{ name: string; type: { kind: string; name: string | null; ofType: { kind: string; name: string | null } | null } }> } | null }>(
          "query($n:String!){ __type(name:$n){ fields { name type { kind name ofType { kind name } } } } }",
          { n: name },
        ).catch(() => ({ __type: null }))).__type?.fields ?? []);
      const scalars = (fs: Awaited<ReturnType<typeof typeFields>>) =>
        fs.filter((f) => ["SCALAR", "ENUM"].includes(f.type.kind) || ["SCALAR", "ENUM"].includes(f.type.ofType?.kind ?? "")).map((f) => f.name);
      const domFields = scalars(await typeFields("CustomDomain"));
      const statusFields = scalars(await typeFields("CustomDomainStatus"));
      if (domFields.length || statusFields.length) {
        const sel = `customDomains { ${domFields.join(" ")} ${statusFields.length ? `status { ${statusFields.join(" ")} }` : ""} }`;
        const all = await api<{ domains: { customDomains: Array<Record<string, unknown>> } }>(
          `query($p:String!,$e:String!,$s:String!){ domains(projectId:$p, environmentId:$e, serviceId:$s){ ${sel} } }`,
          { p: pid, e: sc.environmentId, s: gw },
        ).catch((e: Error) => (console.log(`  detalle no disponible: ${scrub(e.message).slice(0, 160)}`), null));
        const d = all?.domains.customDomains.find((x) => x.domain === wildcard);
        if (d) console.log(`  detalle: ${scrub(JSON.stringify(d))}`);
        // Verificación de PROPIEDAD (TXT) que Railway exige aparte y no incluye en dnsRecords: sin ella no emite el
        // certificado aunque los CNAME estén bien (24/10/2026). Es un registro público, no un secreto.
        const st = (d?.status ?? {}) as { verified?: boolean; verificationDnsHost?: string; verificationToken?: string };
        if (st.verified === false && st.verificationDnsHost && st.verificationToken) {
          const parent = domain.split(".").slice(-2).join(".");
          console.log(`  DNS TXT ${st.verificationDnsHost}.${parent} → ${st.verificationToken} · NO VERIFICADO (obligatorio para el certificado)`);
          ready = false;
        } else if (st.verified === true) console.log("  Propiedad verificada");
      }
      // Operaciones disponibles en la API para dominios y certificados (solo se listan; ninguna se ejecuta aquí)
      if (process.argv.includes("--operaciones")) {
        const m = await api<{ __type: { fields: Array<{ name: string; args: Array<{ name: string; type: { name: string | null; ofType: { name: string | null } | null } }> }> } | null }>(
          "query { __type(name:\"Mutation\"){ fields { name args { name type { name ofType { name } } } } } }",
        ).catch(() => ({ __type: null }));
        for (const f of (m.__type?.fields ?? []).filter((x) => /domain|certificate|cert/i.test(x.name)))
          console.log(`  operación ${f.name}(${f.args.map((a) => `${a.name}: ${a.type.name ?? a.type.ofType?.name ?? "?"}`).join(", ")})`);
      }
    }
    if (process.argv.includes("--emitir-certificado")) {
      // Nuevo intento de emisión con la operación de Railway (customDomainIssueCertificate), sin recrear el dominio (los
      // CNAME no cambian). Solo con la propiedad verificada y sin certificado válido.
      const st = (await api<{ domains: { customDomains: Array<{ id: string; domain: string; status: { verified: boolean | null; certificateStatus: string | null } | null }> } }>(
        "query($p:String!,$e:String!,$s:String!){ domains(projectId:$p, environmentId:$e, serviceId:$s){ customDomains { id domain status { verified certificateStatus } } } }",
        { p: pid, e: sc.environmentId, s: gw },
      )).domains.customDomains.find((x) => x.domain === wildcard);
      if (!st?.status?.verified) throw new Error("la propiedad del dominio no está verificada: no se pide el certificado");
      if (/VALID|ISSUED/.test(st.status.certificateStatus ?? "") && !/FAILED/.test(st.status.certificateStatus ?? "")) {
        console.log(`core-gateway: el certificado ya está en ${st.status.certificateStatus}`);
      } else {
        await api("mutation($id:String!){ customDomainIssueCertificate(id:$id) }", { id: st.id });
        console.log(`core-gateway: pedida la emisión del certificado de ${wildcard} (antes: ${st.status.certificateStatus})`);
      }
    }
    if (process.argv.includes("--variables")) {
      if (!ready) throw new Error("el DNS y el certificado aún no están verificados: no se cambia CP_PLATFORM_DOMAINS");
      const cp = await serviceId("controlplane");
      const q = "query($p:String!,$e:String!,$s:String!,$u:Boolean){ variables(projectId:$p, environmentId:$e, serviceId:$s, unrendered:$u) }";
      const cur = (await api<{ variables: Record<string, string> }>(q, { p: pid, e: sc.environmentId, s: cp, u: true })).variables;
      const value = platformDomainsValue(domain, cur.CP_PLATFORM_DOMAINS || cur.CP_PLATFORM_DOMAIN);
      if (cur.CP_PLATFORM_DOMAINS === value) return void console.log(`controlplane: CP_PLATFORM_DOMAINS ya es ${value}`);
      // Sin skipDeploys: Railway vuelve a desplegar el plano de control con la variable nueva (mismo código)
      await api("mutation($i:VariableUpsertInput!){ variableUpsert(input:$i) }", { i: { projectId: pid, environmentId: sc.environmentId, serviceId: cp, name: "CP_PLATFORM_DOMAINS", value } });
      console.log(`controlplane: CP_PLATFORM_DOMAINS = ${value} (antes: ${cur.CP_PLATFORM_DOMAINS ?? cur.CP_PLATFORM_DOMAIN ?? "—"})`);
    }
    return;
  }
  if (cmd === "storage-fix") {
    // Variables de almacenamiento → referencias a los buckets del entorno. Sin desplegar (lo hace el paso siguiente).
    // Si una referencia no da valor, se restaura el valor anterior y se detiene: nunca se deja un servicio sin almacenamiento.
    const buckets = STORAGE_BUCKETS[env];
    if (!buckets) throw new Error(`sin buckets definidos para «${env}»`);
    // Los buckets no siempre figuran como servicios: su existencia la prueba el valor efectivo de cada referencia (abajo)
    const t = await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }");
    const q = "query($p:String!,$e:String!,$s:String!,$u:Boolean){ variables(projectId:$p, environmentId:$e, serviceId:$s, unrendered:$u) }";
    const upsert = (sid: string, name: string, value: string) =>
      api("mutation($i:VariableUpsertInput!){ variableUpsert(input:$i) }", { i: { projectId: t.projectToken.projectId, environmentId: sc.environmentId, serviceId: sid, name, value, skipDeploys: true } });
    for (const [service, wanted] of Object.entries({ ...storageReferences(env), ...meteringReferences(env) })) {
      if (!sc.services.includes(service)) throw new Error(`el servicio ${service} no existe en el entorno`);
      const sid = await serviceId(service);
      const vars = { p: t.projectToken.projectId, e: sc.environmentId, s: sid };
      const before = (await api<{ variables: Record<string, string> }>(q, { ...vars, u: true })).variables;
      const changed: string[] = [];
      for (const [name, value] of Object.entries(wanted)) {
        if (before[name] === value) continue;
        await upsert(sid, name, value);
        changed.push(name);
      }
      const eff = (await api<{ variables: Record<string, string> }>(q, { ...vars, u: false })).variables;
      const empty = Object.keys(wanted).filter((k) => !eff[k]);
      if (empty.length) {
        for (const name of changed) {
          if (before[name] !== undefined) await upsert(sid, name, before[name]);
          else await api("mutation($i:VariableDeleteInput!){ variableDelete(input:$i) }", { i: { projectId: t.projectToken.projectId, environmentId: sc.environmentId, serviceId: sid, name } });
        }
        throw new Error(`${service}: referencias sin valor (${empty.join(", ")}); restaurados los valores anteriores`);
      }
      console.log(`${service}: ${changed.length ? `${changed.length} variables pasan a referencia` : "ya usaba referencias"}`);
      for (const k of Object.keys(wanted)) console.log(`  ${k.padEnd(34)} ${describeStorageVar(k, wanted[k], eff[k])}`);
    }
    return;
  }
  if (cmd === "test-gateways") {
    // Pasarelas de las empresas de prueba, SOLO en live: se crean en este entorno (environmentId) si no existen, con la
    // construcción y las variables de core-gateway, se despliegan desde el mismo export y reciben <empresa>.up.railway.app
    const t = await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }");
    const p = t.projectToken.projectId;
    const dir = path.resolve(arg("dir"));
    const sha = arg("sha");
    for (const f of EXCLUDED_FROM_EXPORT) if (fs.existsSync(path.join(dir, f))) throw new Error(`el export contiene ${f}: no se despliega`);
    const tplId = await serviceId(GATEWAY_TEMPLATE_SERVICE);
    const tplInstance = await api<{ serviceInstance: { builder: string | null; dockerfilePath: string | null; rootDirectory: string | null; healthcheckPath: string | null } }>(
      "query($e:String!,$s:String!){ serviceInstance(environmentId:$e, serviceId:$s){ builder dockerfilePath rootDirectory healthcheckPath } }",
      { e: sc.environmentId, s: tplId },
    );
    const tplVars = (await api<{ variables: Record<string, string> }>("query($p:String!,$e:String!,$s:String!){ variables(projectId:$p, environmentId:$e, serviceId:$s, unrendered:true) }", { p, e: sc.environmentId, s: tplId })).variables;
    for (const k of GATEWAY_COPIED_VARS) if (!tplVars[k]) throw new Error(`${GATEWAY_TEMPLATE_SERVICE} no tiene ${k}`);
    const cfg = tplInstance.serviceInstance;
    for (const g of testTenantDomains(env, arg("only"))) {
      let sid: string;
      const known = (await scope()).services.includes(g.service);
      if (known) sid = await serviceId(g.service);
      else {
        const c = await api<{ serviceCreate: { id: string } }>("mutation($i:ServiceCreateInput!){ serviceCreate(input:$i){ id } }", { i: { projectId: p, environmentId: sc.environmentId, name: g.service } });
        sid = c.serviceCreate.id;
        console.log(`${g.service}: creada en «${env}»`);
      }
      for (const k of GATEWAY_COPIED_VARS) {
        await api("mutation($i:VariableUpsertInput!){ variableUpsert(input:$i) }", { i: { projectId: p, environmentId: sc.environmentId, serviceId: sid, name: k, value: tplVars[k], skipDeploys: true } });
      }
      await api("mutation($s:String!,$e:String!,$i:ServiceInstanceUpdateInput!){ serviceInstanceUpdate(serviceId:$s, environmentId:$e, input:$i) }", {
        s: sid,
        e: sc.environmentId,
        i: { ...(cfg.builder ? { builder: cfg.builder } : {}), dockerfilePath: cfg.dockerfilePath, rootDirectory: cfg.rootDirectory, healthcheckPath: cfg.healthcheckPath },
      });
      const before = (await latest(sid, sc.environmentId))?.id ?? null;
      const gwMark = `${REPOSITORIES.core} ${sha}`;
      const r = spawnSync("railway", ["up", dir, "--path-as-root", "-s", g.service, "-e", env, "--detach", "-m", gwMark], { encoding: "utf8", env: process.env });
      if (r.status !== 0) throw new Error(`railway up falló: ${scrub(r.stderr || r.stdout || "").slice(0, 400)}`);
      const d = await waitOwn(sid, sc.environmentId, { after: before, mark: gwMark }, { what: `la subida «${gwMark}»` });
      console.log(`${g.service}: despliegue ${d.id} → ${d.status}`);
      if (d.status !== "SUCCESS") {
        if (d.id !== "?") console.log((await logs(d.id, 120)).split("\n").slice(-40).join("\n"));
        process.exit(1);
      }
      const dm = await api<{ domains: { serviceDomains: Array<{ id: string; domain: string }> } }>(
        "query($p:String!,$e:String!,$s:String!){ domains(projectId:$p, environmentId:$e, serviceId:$s){ serviceDomains { id domain } } }",
        { p, e: sc.environmentId, s: sid },
      );
      const current = dm.domains.serviceDomains[0];
      if (current?.domain === g.domain) {
        console.log(`${g.service}: ya sirve ${g.domain}`);
        continue;
      }
      if (current) {
        await api("mutation($i:ServiceDomainUpdateInput!){ serviceDomainUpdate(input:$i) }", { i: { serviceDomainId: current.id, domain: g.domain, environmentId: sc.environmentId, serviceId: sid } });
      } else {
        const c = await api<{ serviceDomainCreate: { id: string } }>("mutation($i:ServiceDomainCreateInput!){ serviceDomainCreate(input:$i){ id } }", { i: { environmentId: sc.environmentId, serviceId: sid } });
        await api("mutation($i:ServiceDomainUpdateInput!){ serviceDomainUpdate(input:$i) }", { i: { serviceDomainId: c.serviceDomainCreate.id, domain: g.domain, environmentId: sc.environmentId, serviceId: sid } });
      }
      console.log(`${g.service}: ${current ? current.domain : "sin dominio"} → ${g.domain}`);
    }
    return;
  }
  if (cmd === "mail-live") {
    // Correo de pruebas en live con Postmark. Sin --allow: solo diagnóstico (lectura). Con --allow: MAIL_MODE=sandbox
    // limitado a esos destinatarios, webhook de Postmark y nada más. Nunca imprime el valor de un token.
    if (env !== "live") throw new Error("mail-live solo existe en live");
    const crypto = await import("node:crypto");
    const t = await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }");
    const p = t.projectToken.projectId;
    const q = "query($p:String!,$e:String!,$s:String!,$u:Boolean){ variables(projectId:$p, environmentId:$e, serviceId:$s, unrendered:$u) }";
    const huella = (v: string) => crypto.createHash("sha256").update(v).digest("hex").slice(0, 8);
    const vars: Record<string, Record<string, string>> = {};
    for (const svc of [...MAIL_TEST_SERVICES, "crm"]) {
      if (!sc.services.includes(svc)) throw new Error(`el servicio ${svc} no existe en el entorno`);
      vars[svc] = (await api<{ variables: Record<string, string> }>(q, { p, e: sc.environmentId, s: await serviceId(svc), u: false })).variables;
      const shown = Object.keys(vars[svc]).filter((k) => /^(MAIL_|POSTMARK_)/.test(k)).sort();
      console.log(`${svc}: ${shown.length ? "" : "sin variables de correo"}`);
      for (const k of shown) console.log(`  ${k.padEnd(28)} ${/TOKEN/.test(k) ? `definido · huella ${huella(vars[svc][k])}` : vars[svc][k]}`);
    }
    // Postmark: estado real del servidor y webhooks (con el token ya configurado)
    const token = MAIL_TEST_SERVICES.map((svc) => vars[svc].POSTMARK_SERVER_TOKEN).find((v) => v && v.trim());
    const pm = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(`https://api.postmarkapp.com${path}`, { method, headers: { Accept: "application/json", "Content-Type": "application/json", "X-Postmark-Server-Token": token! }, body: body ? JSON.stringify(body) : undefined });
      const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      return { status: r.status, j };
    };
    let webhooks: Array<{ ID: number; Url: string }> = [];
    const webhookHeaderFp: Record<number, string> = {};
    if (!token) console.log("Postmark: sin token de servidor en live");
    else {
      const sv = await pm("GET", "/server");
      console.log(`Postmark servidor: HTTP ${sv.status} · ${sv.status === 200 ? `«${sv.j.Name}» · color ${sv.j.Color ?? "—"} · entrada ${sv.j.InboundAddress ? "sí" : "no"}` : String(sv.j.Message ?? "")}`);
      const wh = await pm("GET", "/webhooks?MessageStream=outbound");
      webhooks = ((wh.j.Webhooks as Array<{ ID: number; Url: string }>) ?? []);
      console.log(`Postmark webhooks: ${webhooks.length ? webhooks.map((w) => w.Url).join(", ") : "ninguno"}`);
      // ¿La cabecera de cada webhook lleva el token actual del plano de control? Solo huellas, nunca valores
      const cpToken = vars.controlplane.POSTMARK_WEBHOOK_TOKEN ?? "";
      for (const w of webhooks) {
        const det = await pm("GET", `/webhooks/${w.ID}`);
        const h = ((det.j.HttpHeaders as Array<{ Name: string; Value: string }>) ?? []).find((x) => x.Name.toLowerCase() === "x-elephant-webhook-token");
        webhookHeaderFp[w.ID] = h ? huella(h.Value) : "";
        console.log(`  webhook ${w.ID}: token ${h ? `huella ${huella(h.Value)}` : "AUSENTE"} · plano de control ${cpToken ? `huella ${huella(cpToken)}` : "sin token"} → ${h && cpToken && huella(h.Value) === huella(cpToken) ? "coinciden" : "NO coinciden"}`);
        const tr = (det.j.Triggers as Record<string, { Enabled?: boolean }>) ?? {};
        console.log(`  webhook ${w.ID}: eventos activos ${Object.entries(tr).filter(([, v]) => v?.Enabled).map(([k]) => k).join(", ") || "ninguno"}`);
      }
      // El plano de control registra cada llamada del webhook (MailWebhook processed/rejected/apply_failed)
      {
        const sid = await serviceId("controlplane");
        const cur = (await deployments(sid, sc.environmentId)).find((x) => x.status === "SUCCESS");
        const lines = cur ? (await logs(cur.id, 3000)).split("\n").filter((l) => /MailWebhook/.test(l)) : [];
        console.log(`Registro del plano de control (despliegue activo): ${lines.length} líneas MailWebhook`);
        for (const l of lines.slice(-15)) console.log(`  ${l.slice(0, 240)}`);
      }
      // Prueba del lado propio: el evento de entrega REAL del último mensaje entregado (sus metadatos de Postmark),
      // enviado al webhook con la cabecera configurada. Respuesta del plano de control: recibidos/aplicados/ignorados
      if (webhooks.length) {
        const last = await pm("GET", "/messages/outbound?count=1&offset=0&status=sent");
        const m = ((last.j.Messages as Array<{ MessageID: string; Recipients?: string[] }>) ?? [])[0];
        const det = m ? await pm("GET", `/messages/outbound/${m.MessageID}/details`) : null;
        const hook = await pm("GET", `/webhooks/${webhooks[0].ID}`);
        const h = ((hook.j.HttpHeaders as Array<{ Name: string; Value: string }>) ?? []).find((x) => x.Name.toLowerCase() === "x-elephant-webhook-token");
        if (m && det && h) {
          const ev = { RecordType: "Delivery", MessageID: m.MessageID, Recipient: m.Recipients?.[0], DeliveredAt: new Date().toISOString(), Details: "prueba del webhook", Metadata: det.j.Metadata ?? {}, MessageStream: "outbound" };
          const r = await fetch(webhooks[0].Url, { method: "POST", headers: { "content-type": "application/json", "x-elephant-webhook-token": h.Value }, body: JSON.stringify(ev) });
          const txt = (await r.text()).slice(0, 200);
          console.log(`Prueba del webhook: metadatos ${Object.keys((det.j.Metadata as object) ?? {}).join(",") || "NINGUNO"} → HTTP ${r.status} ${scrub(txt)}`);
        } else console.log("Prueba del webhook: sin mensaje entregado o sin cabecera");
      }
      const out = await pm("GET", "/messages/outbound?count=100&offset=0");
      console.log(`Postmark envíos registrados: ${out.status === 200 ? out.j.TotalCount : `HTTP ${out.status}`}`);
      // Estado real de cada mensaje (evidencia sin depender del webhook): destinatario enmascarado, asunto y eventos
      const msgs = ((out.j.Messages as Array<{ MessageID: string; Subject: string; Status: string; To: Array<{ Email: string }>; ReceivedAt: string }>) ?? []);
      const mask = (e: string) => e.replace(/^(.).*(@.*)$/, "$1***$2");
      const tally: Record<string, number> = {};
      for (const m of msgs) {
        const det = await pm("GET", `/messages/outbound/${m.MessageID}/details`);
        const events = ((det.j.MessageEvents as Array<{ Type: string }>) ?? []).map((e) => e.Type);
        const final = events.includes("Bounced") ? "Bounced" : events.includes("Delivered") ? "Delivered" : m.Status;
        tally[final] = (tally[final] ?? 0) + 1;
        console.log(`  ${m.ReceivedAt.slice(0, 19)} ${final.padEnd(10)} ${mask(m.To?.[0]?.Email ?? "")} · ${m.Subject.slice(0, 90)}`);
      }
      console.log(`Postmark por estado: ${JSON.stringify(tally)}`);
    }
    const allowRaw = arg("allow", false);
    if (!allowRaw) return;
    const plan = mailSandboxPlan(env, vars, parseMailAllowlist(allowRaw));
    if (plan.problems.length) throw new Error(`No se configura el sandbox:\n - ${plan.problems.join("\n - ")}`);
    const upsert = async (svc: string, name: string, value: string) =>
      api("mutation($i:VariableUpsertInput!){ variableUpsert(input:$i) }", { i: { projectId: p, environmentId: sc.environmentId, serviceId: await serviceId(svc), name, value, skipDeploys: true } });
    let webhookToken = vars.controlplane.POSTMARK_WEBHOOK_TOKEN ?? "";
    for (const c of plan.changes) {
      const value = c.generate ? crypto.randomBytes(32).toString("base64url") : c.copyFrom ? vars[c.copyFrom].POSTMARK_SERVER_TOKEN : c.value!;
      if (c.service === "controlplane" && c.name === "POSTMARK_WEBHOOK_TOKEN") webhookToken = value;
      await upsert(c.service, c.name, value);
      console.log(`${c.service}: ${c.name} → ${/TOKEN/.test(c.name) ? (c.generate ? "generado" : `copiado de ${c.copyFrom}`) : value}`);
    }
    // Webhook en Postmark hacia el CRM de live (mismo origen que el plano de control), con la cabecera de su token
    const dm = await api<{ domains: { customDomains: Array<{ domain: string }>; serviceDomains: Array<{ domain: string }> } }>(
      "query($p:String!,$e:String!,$s:String!){ domains(projectId:$p, environmentId:$e, serviceId:$s){ customDomains { domain } serviceDomains { domain } } }",
      { p, e: sc.environmentId, s: await serviceId("crm") },
    );
    const crmHost = dm.domains.customDomains[0]?.domain ?? dm.domains.serviceDomains[0]?.domain;
    if (!crmHost) throw new Error("el CRM de live no tiene dominio");
    const url = `https://${crmHost}/cp/v1/mail/postmark/webhook`;
    const hook = { Url: url, MessageStream: "outbound", HttpHeaders: [{ Name: "x-elephant-webhook-token", Value: webhookToken }], Triggers: POSTMARK_WEBHOOK_TRIGGERS };
    const existing = webhooks.find((w) => w.Url === url);
    const tokenChanged = plan.changes.some((c) => c.service === "controlplane" && c.name === "POSTMARK_WEBHOOK_TOKEN");
    // Se reescribe si el token cambió o si la cabecera guardada no lleva el token actual (o falta)
    const headerOk = !!existing && !!webhookToken && webhookHeaderFp[existing.ID] === huella(webhookToken);
    if (existing && !tokenChanged && headerOk) console.log(`Postmark webhook ya configurado: ${url} (sin cambios)`);
    else {
      const r = existing ? await pm("PUT", `/webhooks/${existing.ID}`, hook) : await pm("POST", "/webhooks", hook);
      // Postmark verifica el destino al guardar: si la pasarela del CRM aún no abre la ruta (imagen anterior a su
      // excepción), no se guarda, pero el correo de pruebas puede seguir (la entrega se comprueba por la API de Postmark)
      if (r.status !== 200) console.log(`AVISO: Postmark no guardó el webhook (HTTP ${r.status}: ${String(r.j.Message ?? "")}). Revisar la pasarela del CRM; se continúa.`);
      else console.log(`Postmark webhook ${existing ? "actualizado" : "creado"}: ${url} (entrega, rebote, queja y baja)`);
    }
    // El CRM (otro repositorio) toma su variable al redesplegar la MISMA imagen que ya sirve (sin recompilar su código)
    if (plan.changes.some((c) => c.service === "crm")) {
      const crmId = await serviceId("crm");
      const before = await latest(crmId, sc.environmentId);
      if (!before) throw new Error("el CRM de live no tiene despliegue que redesplegar");
      const d = await redeploySameImage(crmId, sc.environmentId, before.id);
      console.log(`crm: redesplegado con su misma imagen → ${d.status}`);
      if (d.status !== "SUCCESS") process.exit(1);
    }
    return;
  }
  if (cmd === "mail-access") {
    // Correo de ACCESO limitado en production (CORREO_ACCESO_EMPRESAS.md). estado: solo lectura (variables sin valores
    // secretos y validez del token de Postmark, sin enviar nada). activar: solo core, solo las empresas indicadas y solo
    // invitación/restablecimiento/aviso. desactivar: MAIL_MODE=off. Nunca imprime ni copia un token.
    const accion = arg("accion");
    if (!["estado", "activar", "desactivar"].includes(accion)) throw new Error("--accion estado|activar|desactivar");
    const tenants = (arg("tenants", false) || "").split(",").map((x) => x.trim()).filter(Boolean);
    const crypto = await import("node:crypto");
    const huella = (v: string) => crypto.createHash("sha256").update(v).digest("hex").slice(0, 8);
    const t = await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }");
    const p = t.projectToken.projectId;
    const q = "query($p:String!,$e:String!,$s:String!){ variables(projectId:$p, environmentId:$e, serviceId:$s, unrendered:false) }";
    const vars: Record<string, Record<string, string>> = {};
    for (const svc of ["core", "controlplane"]) {
      vars[svc] = (await api<{ variables: Record<string, string> }>(q, { p, e: sc.environmentId, s: await serviceId(svc) })).variables;
      const shown = Object.keys(vars[svc]).filter((k) => /^(MAIL_|POSTMARK_)/.test(k)).sort();
      console.log(`${svc}: ${shown.length ? "" : "sin variables de correo"}`);
      for (const k of shown) console.log(`  ${k.padEnd(28)} ${/TOKEN|KEY|PASS/.test(k) ? `definido · huella ${huella(vars[svc][k])}` : vars[svc][k]}`);
    }
    const token = (vars.core.POSTMARK_SERVER_TOKEN ?? "").trim();
    let tokenOk = false;
    if (!token) console.log("Postmark: core NO tiene POSTMARK_SERVER_TOKEN");
    else {
      const r = await fetch("https://api.postmarkapp.com/server", { headers: { Accept: "application/json", "X-Postmark-Server-Token": token } });
      const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      tokenOk = r.status === 200;
      console.log(`Postmark servidor (token de core): HTTP ${r.status} · ${tokenOk ? `«${j.Name}»` : String(j.Message ?? "token no válido")}`);
      if (tokenOk) {
        const wh = await fetch("https://api.postmarkapp.com/webhooks?MessageStream=outbound", { headers: { Accept: "application/json", "X-Postmark-Server-Token": token } });
        const hooks = (((await wh.json().catch(() => ({}))) as { Webhooks?: Array<{ Url: string }> }).Webhooks ?? []).map((w) => w.Url);
        console.log(`Postmark webhooks de ese servidor: ${hooks.length ? hooks.join(", ") : "ninguno"}`);
        if (hooks.some((u) => /live/.test(u))) console.log("AVISO: el servidor envía sus eventos a live. Production debe usar un servidor propio de Postmark.");
        // Últimos envíos y su estado real en Postmark (destinatario enmascarado; nunca el contenido ni el enlace)
        const pmGet = async (p: string) => (await (await fetch(`https://api.postmarkapp.com${p}`, { headers: { Accept: "application/json", "X-Postmark-Server-Token": token } })).json().catch(() => ({}))) as Record<string, unknown>;
        const msgs = ((await pmGet("/messages/outbound?count=10&offset=0")).Messages as Array<{ MessageID: string; Subject: string; Status: string; To: Array<{ Email: string }>; ReceivedAt: string }>) ?? [];
        console.log(`Postmark últimos envíos: ${msgs.length}`);
        for (const m of msgs) {
          const det = await pmGet(`/messages/outbound/${m.MessageID}/details`);
          const ev = ((det.MessageEvents as Array<{ Type: string; ReceivedAt: string }>) ?? []).map((e) => `${e.Type}@${e.ReceivedAt.slice(0, 19)}`).join(", ");
          console.log(`  ${m.ReceivedAt.slice(0, 19)} · ${(m.To?.[0]?.Email ?? "").replace(/^(.).*(@.*)$/, "$1***$2")} · ${m.Subject.slice(0, 70)} · ${m.Status} · ${ev || "sin eventos"}`);
        }
      }
    }
    const plan = mailAccessPlan(env, vars, { action: accion === "desactivar" ? "desactivar" : "activar", tenants: tenants.length ? tenants : accion === "estado" ? ["t5-skibox"] : [] });
    if (accion === "estado") {
      console.log(plan.problems.length ? `Falta para activar:\n - ${plan.problems.join("\n - ")}` : "Requisitos técnicos para activar: cumplidos");
      console.log(`Cambios que haría la activación (core): ${plan.changes.map((x) => `${x.name}=${x.value}`).join(" · ") || "ninguno"}`);
      return;
    }
    if (plan.problems.length) throw new Error(`No se cambia nada:\n - ${plan.problems.join("\n - ")}`);
    if (accion === "activar" && !tokenOk) throw new Error("No se cambia nada: el token de Postmark de core no es válido");
    if (!plan.changes.length) return void console.log("Sin cambios: ya estaba así");
    const coreId = await serviceId("core");
    for (const x of plan.changes) {
      await api("mutation($i:VariableUpsertInput!){ variableUpsert(input:$i) }", { i: { projectId: p, environmentId: sc.environmentId, serviceId: coreId, name: x.name, value: x.value!, skipDeploys: true } });
      console.log(`core: ${x.name} → ${x.value}`);
    }
    // El Core toma las variables al redesplegar la MISMA imagen que ya sirve (sin compilar ni cambiar de commit)
    const before = await latest(coreId, sc.environmentId);
    if (!before) throw new Error("core no tiene despliegue que redesplegar");
    const d = await redeploySameImage(coreId, sc.environmentId, before.id);
    console.log(`core: redesplegado con su misma imagen → ${d.status}`);
    if (d.status !== "SUCCESS") process.exit(1);
    return;
  }
  if (cmd === "payment-recovery") {
    // Interruptor de la recuperación de pagos por empresa (solo la variable del core). El esquema lo comprueba antes
    // `backup-job payment-recovery comprobar` en restore-drill; aquí nunca se toca ninguna base.
    const accion = arg("accion");
    if (!["estado", "activar", "desactivar"].includes(accion)) throw new Error("--accion estado|activar|desactivar");
    const tenant = arg("tenant");
    const p = (await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }")).projectToken.projectId;
    const coreId = await serviceId("core");
    const read = async () =>
      (await api<{ variables: Record<string, string> }>("query($p:String!,$e:String!,$s:String!){ variables(projectId:$p, environmentId:$e, serviceId:$s, unrendered:false) }", { p, e: sc.environmentId, s: coreId })).variables[PAYMENT_RECOVERY_VAR] ?? "";
    const write = (value: string) => api("mutation($i:VariableUpsertInput!){ variableUpsert(input:$i) }", { i: { projectId: p, environmentId: sc.environmentId, serviceId: coreId, name: PAYMENT_RECOVERY_VAR, value, skipDeploys: true } });
    const current = await read();
    console.log(`core (${env}): ${PAYMENT_RECOVERY_VAR} = «${current}» · ${tenant}: ${current.split(",").map((s) => s.trim()).includes(tenant) ? "ACTIVADA" : "desactivada"}`);
    if (accion === "estado") return;
    const plan = paymentRecoveryPlan(env, current, { action: accion as "activar" | "desactivar", tenant });
    if (plan.problems.length) throw new Error(`No se cambia nada:\n - ${plan.problems.join("\n - ")}`);
    if (!plan.change) return void console.log("Sin cambios: ya estaba así");
    const before = await latest(coreId, sc.environmentId);
    if (!before) throw new Error("core no tiene despliegue que redesplegar");
    await write(plan.value);
    console.log(`core: ${PAYMENT_RECOVERY_VAR} «${current}» → «${plan.value}»`);
    // El core lee la variable al arrancar (y solo entonces registra el barrido): se redespliega la MISMA imagen
    const d = await redeploySameImage(coreId, sc.environmentId, before.id);
    console.log(`core: redesplegado con su misma imagen → ${d.status}`);
    if (d.status !== "SUCCESS") {
      await write(current);
      console.error(`El redespliegue no terminó bien: ${PAYMENT_RECOVERY_VAR} vuelve a «${current}» (comprueba qué sirve core)`);
      process.exit(1);
    }
    return;
  }
  if (cmd === "lead-notices-mail") {
    // Avisos INTERNOS de solicitudes web en production (docs/runbooks/AVISOS_SOLICITUDES_WEB.md): estado (lectura, sin
    // valores secretos ni envíos), activar (plano de control en sandbox: solo los buzones indicados, solo la categoría
    // lead_request_notice, servidor de Postmark de production con su webhook hacia el CRM de production) y desactivar
    // (MAIL_MODE=off en el plano de control). Nunca toca core (correo de acceso de Skibox) ni imprime un token.
    const accion = arg("accion");
    if (!["estado", "activar", "desactivar"].includes(accion)) throw new Error("--accion estado|activar|desactivar");
    if (env !== "production") throw new Error("lead-notices-mail solo existe en production");
    const recipients = accion === "activar" ? parseMailAllowlist(arg("allow")) : [];
    const crypto = await import("node:crypto");
    const huella = (v: string) => crypto.createHash("sha256").update(v).digest("hex").slice(0, 8);
    const t = await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }");
    const p = t.projectToken.projectId;
    const q = "query($p:String!,$e:String!,$s:String!){ variables(projectId:$p, environmentId:$e, serviceId:$s, unrendered:false) }";
    const vars: Record<string, Record<string, string>> = {};
    for (const svc of ["controlplane", "core", "crm"]) {
      vars[svc] = (await api<{ variables: Record<string, string> }>(q, { p, e: sc.environmentId, s: await serviceId(svc) })).variables;
      const shown = Object.keys(vars[svc]).filter((k) => /^(MAIL_|POSTMARK_|CP_CRM_URL|CP_LEAD_NOTICES)/.test(k)).sort();
      console.log(`${svc}: ${shown.length ? "" : "sin variables de correo"}`);
      for (const k of shown) console.log(`  ${k.padEnd(28)} ${/TOKEN|KEY|PASS/.test(k) ? `definido · huella ${huella(vars[svc][k])}` : vars[svc][k]}`);
    }
    const token = (vars.controlplane.POSTMARK_SERVER_TOKEN || vars.core.POSTMARK_SERVER_TOKEN || "").trim();
    const pm = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(`https://api.postmarkapp.com${path}`, { method, headers: { Accept: "application/json", "Content-Type": "application/json", "X-Postmark-Server-Token": token }, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, j: (await r.json().catch(() => ({}))) as Record<string, unknown> };
    };
    let webhooks: Array<{ ID: number; Url: string }> = [];
    let serverOk = false;
    if (!token) console.log("Postmark: sin token de servidor en production");
    else {
      const sv = await pm("GET", "/server");
      serverOk = sv.status === 200;
      console.log(`Postmark servidor: HTTP ${sv.status} · ${serverOk ? `«${sv.j.Name}»` : String(sv.j.Message ?? "token no válido")}`);
      if (serverOk) {
        webhooks = ((await pm("GET", "/webhooks?MessageStream=outbound")).j.Webhooks as Array<{ ID: number; Url: string }>) ?? [];
        console.log(`Postmark webhooks: ${webhooks.length ? webhooks.map((w) => w.Url).join(", ") : "ninguno"}`);
        const msgs = ((await pm("GET", "/messages/outbound?count=10&offset=0&tag=lead_request_notice")).j.Messages as Array<{ MessageID: string; Subject: string; To: Array<{ Email: string }>; ReceivedAt: string }>) ?? [];
        console.log(`Postmark avisos de solicitudes recientes: ${msgs.length}`);
        for (const m of msgs) {
          const det = await pm("GET", `/messages/outbound/${m.MessageID}/details`);
          const ev = ((det.j.MessageEvents as Array<{ Type: string; ReceivedAt: string }>) ?? []).map((e) => `${e.Type}@${e.ReceivedAt.slice(0, 19)}`).join(", ");
          console.log(`  ${m.ReceivedAt.slice(0, 19)} · ${(m.To?.[0]?.Email ?? "").replace(/^(.).*(@.*)$/, "$1***$2")} · ${m.Subject.slice(0, 80)} · ${ev || "sin eventos"}`);
        }
      }
    }
    const crmHost = "admin.bigelephant.es";
    const hookUrl = `https://${crmHost}/cp/v1/mail/postmark/webhook`;
    const plan = leadNoticesMailPlan(env, vars, { action: accion === "desactivar" ? "desactivar" : "activar", recipients: accion === "estado" ? ["estado@ejemplo.invalid"] : recipients });
    // El servidor de production nunca debe mandar sus eventos a live
    // (mismo criterio que el correo de acceso: un webhook hacia live delata un servidor compartido con live)
    if (webhooks.some((w) => /live/.test(w.Url))) plan.problems.push("el servidor de Postmark envía eventos a live: production necesita su propio servidor");
    if (token && !serverOk) plan.problems.push("el token de Postmark no es válido");
    if ((vars.crm.POSTMARK_WEBHOOK_PUBLIC ?? "") !== "1") plan.changes.push({ service: "crm", name: "POSTMARK_WEBHOOK_PUBLIC", value: "1" });
    if (accion === "estado") {
      console.log(plan.problems.length ? `Falta para activar:\n - ${plan.problems.join("\n - ")}` : "Requisitos técnicos para activar: cumplidos");
      console.log(`Cambios que haría la activación: ${plan.changes.filter((c) => c.name !== "MAIL_SANDBOX_ALLOWLIST").map((c) => `${c.service}.${c.name}${c.value ? `=${c.value}` : c.generate ? " (generado)" : " (copiado de core)"}`).join(" · ") || "ninguno"}`);
      return;
    }
    if (plan.problems.length) throw new Error(`No se cambia nada:\n - ${plan.problems.join("\n - ")}`);
    if (accion === "desactivar") plan.changes = plan.changes.filter((c) => c.service === "controlplane");
    // El webhook se (re)crea si falta o si cambia su token, aunque no haya variables que cambiar
    const existingHook = webhooks.find((w) => w.Url === hookUrl);
    const needsHook = accion === "activar" && (!existingHook || plan.changes.some((c) => c.name === "POSTMARK_WEBHOOK_TOKEN"));
    if (!plan.changes.length && !needsHook) return void console.log("Sin cambios: ya estaba así");
    const upsert = async (svc: string, name: string, value: string) =>
      api("mutation($i:VariableUpsertInput!){ variableUpsert(input:$i) }", { i: { projectId: p, environmentId: sc.environmentId, serviceId: await serviceId(svc), name, value, skipDeploys: true } });
    let webhookToken = vars.controlplane.POSTMARK_WEBHOOK_TOKEN ?? "";
    for (const c of plan.changes) {
      const value = c.generate ? crypto.randomBytes(32).toString("base64url") : c.copyFrom ? vars[c.copyFrom].POSTMARK_SERVER_TOKEN : c.value!;
      if (c.service === "controlplane" && c.name === "POSTMARK_WEBHOOK_TOKEN") webhookToken = value;
      await upsert(c.service, c.name, value);
      console.log(`${c.service}: ${c.name} → ${/TOKEN/.test(c.name) ? (c.generate ? "generado" : `copiado de ${c.copyFrom}`) : c.name === "MAIL_SANDBOX_ALLOWLIST" ? `${value.split(",").length} buzón(es)` : value}`);
    }
    // Primero los redespliegues: Postmark verifica el webhook al guardarlo, y la ruta solo responde cuando el CRM ya
    // tiene POSTMARK_WEBHOOK_PUBLIC y el plano de control su token (antes se creaba antes y Postmark lo rechazaba)
    for (const svc of Array.from(new Set(plan.changes.map((c) => c.service)))) {
      const id = await serviceId(svc);
      const before = await latest(id, sc.environmentId);
      if (!before) throw new Error(`${svc} no tiene despliegue que redesplegar`);
      const d = await redeploySameImage(id, sc.environmentId, before.id);
      console.log(`${svc}: redesplegado con su misma imagen → ${d.status}`);
      if (d.status !== "SUCCESS") process.exit(1);
    }
    if (needsHook) {
      if (webhookToken.length < 32) throw new Error("el plano de control no tiene POSTMARK_WEBHOOK_TOKEN: no se crea el webhook");
      // Webhook del servidor de production hacia el CRM de production, con la cabecera del token del plano de control
      const hook = { Url: hookUrl, MessageStream: "outbound", HttpHeaders: [{ Name: "x-elephant-webhook-token", Value: webhookToken }], Triggers: POSTMARK_WEBHOOK_TRIGGERS };
      const r = existingHook ? await pm("PUT", `/webhooks/${existingHook.ID}`, hook) : await pm("POST", "/webhooks", hook);
      if (r.status !== 200) {
        console.error(`Postmark no guardó el webhook (HTTP ${r.status}: ${String(r.j.Message ?? "")}). El correo restringido sigue activo; sin webhook, entregas y rebotes solo se ven en Postmark.`);
        process.exit(1);
      }
      console.log(`Postmark webhook ${existingHook ? "actualizado" : "creado"}: ${hookUrl} (entrega, rebote, queja y baja)`);
    }
    return;
  }
  if (cmd === "custom-domains") {
    // Dominios propios de las empresas (solo lectura): si el plano de control tiene CP_RAILWAY_DOMAIN_TOKEN, si la API
    // de Railway lo acepta, si es del mismo proyecto y entorno, y si devuelve los registros DNS reales de los dominios
    // de core-gateway. Nunca imprime el token ni crea, cambia o borra dominios.
    const t = await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }");
    const p = t.projectToken.projectId;
    const q = "query($p:String!,$e:String!,$s:String!,$u:Boolean){ variables(projectId:$p, environmentId:$e, serviceId:$s, unrendered:$u) }";
    const cpId = await serviceId("controlplane");
    const raw = (await api<{ variables: Record<string, string> }>(q, { p, e: sc.environmentId, s: cpId, u: true })).variables;
    const eff = (await api<{ variables: Record<string, string> }>(q, { p, e: sc.environmentId, s: cpId, u: false })).variables;
    const domainToken = (eff.CP_RAILWAY_DOMAIN_TOKEN ?? "").trim();
    if (domainToken && process.env.GITHUB_ACTIONS) console.log(`::add-mask::${domainToken}`);
    const kind = raw.CP_RAILWAY_DOMAIN_TOKEN === undefined ? "sin definir" : /\$\{\{[^}]+\}\}/.test(raw.CP_RAILWAY_DOMAIN_TOKEN) ? "definida (referencia)" : "definida (valor fijo)";
    console.log(`controlplane.CP_RAILWAY_DOMAIN_TOKEN   ${kind}${raw.CP_RAILWAY_DOMAIN_TOKEN !== undefined && !domainToken ? " · SIN VALOR EFECTIVO" : ""}`);
    console.log(`controlplane.CP_DOMAIN_CHECKS_SECONDS  ${eff.CP_DOMAIN_CHECKS_SECONDS ?? "sin definir (300 por defecto)"}`);
    if (!domainToken) {
      console.log(`Proveedor de dominios: MANUAL. Para el alta automática: Railway → proyecto → Settings → Tokens → token de proyecto del entorno «${sc.environmentName}»; guardarlo como CP_RAILWAY_DOMAIN_TOKEN en el servicio controlplane y redesplegarlo.`);
      return;
    }
    const withToken = async <T>(query: string, variables: Record<string, unknown> = {}): Promise<T> => {
      const r = await fetch(API, { method: "POST", headers: { "content-type": "application/json", "Project-Access-Token": domainToken }, body: JSON.stringify({ query, variables }) });
      const j = (await r.json().catch(() => ({ errors: [{ message: `HTTP ${r.status}` }] }))) as { data?: T; errors?: Array<{ message?: string }> };
      if (j.errors || !j.data) throw new Error(`la API de Railway rechaza el token: ${String(j.errors?.[0]?.message ?? `HTTP ${r.status}`).slice(0, 160)}`);
      return j.data;
    };
    const own = await withToken<{ projectToken: { projectId: string; environmentId: string } }>("query { projectToken { projectId environmentId } }").catch((e: Error) => e);
    if (own instanceof Error) {
      console.log(`API de Railway: ${own.message}`);
      process.exit(1);
    }
    const sameProject = own.projectToken.projectId === p;
    const sameEnv = own.projectToken.environmentId === sc.environmentId;
    console.log(`API de Railway: responde · token de proyecto ${sameProject ? "de este proyecto" : "de OTRO proyecto"} · entorno ${sameEnv ? `«${sc.environmentName}»` : "DISTINTO"}`);
    if (!sameProject || !sameEnv) process.exit(1);
    const gwId = await serviceId("core-gateway");
    const d = await withToken<{ domains: { customDomains: Array<{ domain: string; status?: { certificateStatus?: string; dnsRecords?: Array<{ recordType?: string; hostlabel?: string; requiredValue?: string; status?: string; purpose?: string }> } | null }> } }>(
      "query($p:String!,$e:String!,$s:String!){ domains(projectId:$p, environmentId:$e, serviceId:$s){ customDomains { domain status { certificateStatus dnsRecords { recordType hostlabel requiredValue status purpose } } } } }",
      { p, e: sc.environmentId, s: gwId },
    );
    const list = d.domains.customDomains;
    console.log(`core-gateway: ${list.length} dominios propios en Railway`);
    for (const c of list) {
      const recs = c.status?.dnsRecords ?? [];
      const shown = recs.map((r) => `${String(r.recordType ?? "").replace(/^DNS_RECORD_TYPE_/, "")} ${r.hostlabel || "@"} ${r.requiredValue ? "con valor" : "SIN VALOR"} ${/PROPAGATED/.test(String(r.status)) ? "propagado" : "pendiente"}`);
      console.log(`  ${c.domain.padEnd(40)} certificado ${String(c.status?.certificateStatus ?? "?").replace(/^CERTIFICATE_STATUS_TYPE_/, "")} · ${shown.length ? shown.join(" · ") : "sin registros DNS"}`);
    }
    console.log("Alta automática: el token es de proyecto y de este entorno, el tipo que admite customDomainCreate/customDomainDelete (esta acción no lo prueba: no crea nada).");
    return;
  }
  if (cmd === "connect-channel") {
    // Canal del Core con el plano de control (catálogo de Elephant Connect, compra, desistimiento y soporte desde el
    // panel): estado (lectura; sin valores secretos) y activar (token propio del Core en CP_TOKENS conservando las demás
    // entradas, y CP_COMMERCE_URL/TOKEN en core; redespliega controlplane y después core con su misma imagen).
    // Nunca imprime el token ni toca CP_COMMERCE_PURCHASES_ENABLED.
    const accion = arg("accion");
    if (!["estado", "activar"].includes(accion)) throw new Error("--accion estado|activar");
    const t = await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }");
    const p = t.projectToken.projectId;
    const q = "query($p:String!,$e:String!,$s:String!,$u:Boolean){ variables(projectId:$p, environmentId:$e, serviceId:$s, unrendered:$u) }";
    const read = async (svc: string, unrendered: boolean) => (await api<{ variables: Record<string, string> }>(q, { p, e: sc.environmentId, s: await serviceId(svc), u: unrendered })).variables;
    const raw = { controlplane: await read("controlplane", true), core: await read("core", true) };
    // El token del Core se compara por su valor efectivo (por si fuera una referencia); solo se usa su hash
    const coreToken = (await read("core", false)).CP_COMMERCE_TOKEN ?? "";
    const newToken = crypto.randomBytes(32).toString("base64url");
    // En GitHub Actions el token nuevo queda enmascarado en el registro aunque algo llegara a imprimirlo
    if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${newToken}`);
    const plan = commerceChannelPlan({ controlplane: raw.controlplane, core: { ...raw.core, CP_COMMERCE_TOKEN: coreToken } }, { newTokenSha256: crypto.createHash("sha256").update(newToken).digest("hex") });
    const s = plan.status;
    console.log(`core.CP_COMMERCE_URL    ${s.url ?? "sin definir"}`);
    console.log(`core.CP_COMMERCE_TOKEN  ${s.tokenDefined ? "definido" : "sin definir"} · ${s.acceptedBy ? `aceptado por «${s.acceptedBy}» (${s.scopes.join(", ")})` : "el plano de control no lo acepta"}`);
    console.log(`controlplane.CP_COMMERCE_PURCHASES_ENABLED  ${s.purchasesEnabled ? "1 (compra en línea abierta)" : "apagada (sin compras ni cobros desde el panel)"}`);
    const summary = [...(plan.cpTokens ? [`controlplane.CP_TOKENS += «${CORE_COMMERCE_TOKEN_ID}» (${CORE_COMMERCE_SCOPES.join(", ")}; se conservan las demás entradas)`] : []), ...plan.core.map((c) => `core.${c.name}${c.generate ? " (generado)" : ` = ${c.value}`}`)];
    if (accion === "estado") {
      if (plan.problems.length) console.log(`Falta para activar:\n - ${plan.problems.join("\n - ")}`);
      return void console.log(summary.length ? `Cambios que haría la activación: ${summary.join(" · ")}` : "Canal activo: el Core ya consulta el catálogo del plano de control");
    }
    if (plan.problems.length) throw new Error(`No se cambia nada:\n - ${plan.problems.join("\n - ")}`);
    if (!summary.length) return void console.log("Sin cambios: el canal ya estaba activo");
    const upsert = async (svc: string, name: string, value: string) =>
      api("mutation($i:VariableUpsertInput!){ variableUpsert(input:$i) }", { i: { projectId: p, environmentId: sc.environmentId, serviceId: await serviceId(svc), name, value, skipDeploys: true } });
    const redeploy = async (svc: string) => {
      const id = await serviceId(svc);
      const before = await latest(id, sc.environmentId);
      if (!before) throw new Error(`${svc} no tiene despliegue que redesplegar`);
      const d = await redeploySameImage(id, sc.environmentId, before.id);
      console.log(`${svc}: redesplegado con su misma imagen → ${d.status}`);
      if (d.status !== "SUCCESS") process.exit(1);
    };
    // Primero el plano de control (acepta el token nuevo); si falla, core no se toca
    if (plan.cpTokens) {
      await upsert("controlplane", "CP_TOKENS", plan.cpTokens);
      console.log(`controlplane: CP_TOKENS con «${CORE_COMMERCE_TOKEN_ID}» (${JSON.parse(plan.cpTokens).length} entradas)`);
      await redeploy("controlplane");
    }
    for (const c of plan.core) {
      await upsert("core", c.name, c.generate ? newToken : c.value!);
      console.log(`core: ${c.name} → ${c.generate ? "generado" : c.value}`);
    }
    if (plan.core.length) await redeploy("core");
    const after = await read("controlplane", true);
    console.log(`controlplane.CP_COMMERCE_PURCHASES_ENABLED después: ${after.CP_COMMERCE_PURCHASES_ENABLED === "1" ? "1" : "apagada"}`);
    return;
  }
  if (cmd === "mail-production") {
    // Correo REAL de production (plano de control y Core): estado (lectura, sin valores secretos) y activar (sale del
    // sandbox con la lista explícita de categorías y sin ámbito de empresas; ver productionMailPlan). Nunca toca Postmark.
    const accion = arg("accion");
    if (!["estado", "activar"].includes(accion)) throw new Error("--accion estado|activar");
    if (env !== "production") throw new Error("mail-production solo existe en production");
    const t = await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }");
    const p = t.projectToken.projectId;
    const q = "query($p:String!,$e:String!,$s:String!){ variables(projectId:$p, environmentId:$e, serviceId:$s, unrendered:false) }";
    const vars: Record<string, Record<string, string>> = {};
    for (const s of LIVE_MAIL_SERVICES) vars[s] = (await api<{ variables: Record<string, string> }>(q, { p, e: sc.environmentId, s: await serviceId(s) })).variables;
    for (const s of LIVE_MAIL_SERVICES) {
      const v = vars[s];
      console.log(`${s}: MAIL_MODE=${v.MAIL_MODE ?? "off"} · MAIL_LIVE_AUTHORIZED=${v.MAIL_LIVE_AUTHORIZED ?? "—"} · MAIL_SCOPE_TENANTS=${v.MAIL_SCOPE_TENANTS ?? "—"} · MAIL_SCOPE_CATEGORIES=${v.MAIL_SCOPE_CATEGORIES ?? "—"} · dominio=${v.MAIL_SENDING_DOMAIN ?? "—"} · Postmark=${(v.POSTMARK_SERVER_TOKEN ?? "").trim() ? "sí" : "no"}`);
    }
    const plan = productionMailPlan(env, vars);
    for (const c of plan.changes) console.log(`${accion === "estado" ? "haría" : "cambia"} ${c.service}.${c.name}${c.remove ? " (se borra)" : ` → ${c.value}`}`);
    if (plan.problems.length) {
      if (accion === "estado") return void console.log(`Falta para activar:\n - ${plan.problems.join("\n - ")}`);
      throw new Error(`No se cambia nada:\n - ${plan.problems.join("\n - ")}`);
    }
    if (accion === "estado") return void console.log(plan.changes.length ? "Requisitos para activar el correo real: cumplidos" : "El correo real ya está activo");
    if (!plan.changes.length) return void console.log("Sin cambios: el correo real ya estaba activo");
    for (const c of plan.changes) {
      const i = { projectId: p, environmentId: sc.environmentId, serviceId: await serviceId(c.service), name: c.name };
      if (c.remove) await api("mutation($i:VariableDeleteInput!){ variableDelete(input:$i) }", { i });
      else await api("mutation($i:VariableUpsertInput!){ variableUpsert(input:$i) }", { i: { ...i, value: c.value!, skipDeploys: true } });
    }
    for (const s of Array.from(new Set(plan.changes.map((c) => c.service)))) {
      const id = await serviceId(s);
      const before = await latest(id, sc.environmentId);
      if (!before) throw new Error(`${s} no tiene despliegue que redesplegar`);
      const d = await redeploySameImage(id, sc.environmentId, before.id);
      console.log(`${s}: redesplegado con su misma imagen → ${d.status}`);
      if (d.status !== "SUCCESS") process.exit(1);
    }
    return;
  }
  if (cmd === "contract-mail") {
    // Correo de CONTRATOS de servicios externos en production: estado (lectura: variables de correo sin secretos y los
    // envíos de Postmark con la etiqueta contract_invitation y sus eventos) y activar (AÑADE la categoría y los buzones
    // indicados al sandbox del plano de control; nunca live, nunca quita nada). Nunca imprime un token ni una dirección.
    const accion = arg("accion");
    if (!["estado", "activar"].includes(accion)) throw new Error("--accion estado|activar");
    if (env !== "production") throw new Error("contract-mail solo existe en production");
    // --categoria operational: alertas administrativas internas (mismo sandbox, mismos límites)
    const category = (arg("categoria", false) || CONTRACT_MAIL_CATEGORY) as (typeof SANDBOX_EXTRA_CATEGORIES)[number];
    if (!(SANDBOX_EXTRA_CATEGORIES as readonly string[]).includes(category)) throw new Error(`--categoria ${SANDBOX_EXTRA_CATEGORIES.join("|")}`);
    const recipients = accion === "activar" ? parseMailAllowlist(arg("allow")) : [];
    const t = await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }");
    const p = t.projectToken.projectId;
    const q = "query($p:String!,$e:String!,$s:String!){ variables(projectId:$p, environmentId:$e, serviceId:$s, unrendered:false) }";
    const vars: Record<string, Record<string, string>> = { controlplane: (await api<{ variables: Record<string, string> }>(q, { p, e: sc.environmentId, s: await serviceId("controlplane") })).variables };
    const cp = vars.controlplane;
    const mask = (a: string) => a.replace(/^(.).*(@.*)$/, "$1***$2");
    console.log(`controlplane: MAIL_MODE=${cp.MAIL_MODE ?? "off"} · MAIL_SCOPE_TENANTS=${cp.MAIL_SCOPE_TENANTS ?? "—"} · MAIL_SCOPE_CATEGORIES=${cp.MAIL_SCOPE_CATEGORIES ?? "—"} · permitidos: ${(cp.MAIL_SANDBOX_ALLOWLIST ?? "").split(",").filter(Boolean).map(mask).join(", ") || "ninguno"}`);
    const token = (cp.POSTMARK_SERVER_TOKEN ?? "").trim();
    if (token) {
      const pm = async (path: string) => (await (await fetch(`https://api.postmarkapp.com${path}`, { headers: { Accept: "application/json", "X-Postmark-Server-Token": token } })).json().catch(() => ({}))) as Record<string, unknown>;
      const msgs = ((await pm(`/messages/outbound?count=10&offset=0&tag=${category}`)).Messages as Array<{ MessageID: string; Subject: string; To: Array<{ Email: string }>; ReceivedAt: string }>) ?? [];
      console.log(`Postmark ${category} enviados recientes: ${msgs.length}`);
      for (const m of msgs) {
        const ev = (((await pm(`/messages/outbound/${m.MessageID}/details`)).MessageEvents as Array<{ Type: string; ReceivedAt: string }>) ?? []).map((e) => `${e.Type}@${e.ReceivedAt.slice(0, 19)}`).join(", ");
        console.log(`  ${m.ReceivedAt.slice(0, 19)} · ${mask(m.To?.[0]?.Email ?? "")} · ${m.Subject.slice(0, 80)} · ${ev || "sin eventos"}`);
      }
    }
    const plan = contractMailPlan(env, vars, { recipients: accion === "estado" ? ["estado@ejemplo.invalid"] : recipients, category });
    if (accion === "estado") {
      console.log(plan.problems.length ? `Falta para activar:\n - ${plan.problems.join("\n - ")}` : "Requisitos para activar el correo de contratos: cumplidos");
      return;
    }
    if (plan.problems.length) throw new Error(`No se cambia nada:\n - ${plan.problems.join("\n - ")}`);
    if (!plan.changes.length) return void console.log("Sin cambios: el correo de contratos ya estaba abierto para esos buzones");
    for (const c of plan.changes) {
      await api("mutation($i:VariableUpsertInput!){ variableUpsert(input:$i) }", { i: { projectId: p, environmentId: sc.environmentId, serviceId: await serviceId(c.service), name: c.name, value: c.value!, skipDeploys: true } });
      console.log(`controlplane: ${c.name} → ${c.name === "MAIL_SANDBOX_ALLOWLIST" ? `${c.value!.split(",").length} buzón(es)` : c.value}`);
    }
    const id = await serviceId("controlplane");
    const before = await latest(id, sc.environmentId);
    if (!before) throw new Error("controlplane no tiene despliegue que redesplegar");
    const d = await redeploySameImage(id, sc.environmentId, before.id);
    console.log(`controlplane: redesplegado con su misma imagen → ${d.status}`);
    if (d.status !== "SUCCESS") process.exit(1);
    return;
  }
  if (cmd === "backup-check") {
    // Verificación INDEPENDIENTE de las copias (solo lectura): con las credenciales de restore-drill, qué objetos hay en el
    // bucket de copias de las últimas 24 h, por carpeta (empresa o base de plataforma). Nunca imprime una clave.
    const { S3Client, ListObjectsV2Command } = await import("@aws-sdk/client-s3");
    const t = await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }");
    const v = (await api<{ variables: Record<string, string> }>("query($p:String!,$e:String!,$s:String!){ variables(projectId:$p, environmentId:$e, serviceId:$s, unrendered:false) }", { p: t.projectToken.projectId, e: sc.environmentId, s: await serviceId("restore-drill") })).variables;
    for (const k of ["BACKUP_S3_BUCKET", "BACKUP_S3_ACCESS_KEY", "BACKUP_S3_SECRET_KEY"]) if (!v[k]) throw new Error(`restore-drill no tiene ${k}`);
    const client = new S3Client({ region: v.BACKUP_S3_REGION || "auto", endpoint: v.BACKUP_S3_ENDPOINT || undefined, forcePathStyle: v.BACKUP_S3_FORCE_PATH_STYLE === "1", credentials: { accessKeyId: v.BACKUP_S3_ACCESS_KEY, secretAccessKey: v.BACKUP_S3_SECRET_KEY } });
    const prefix = (v.BACKUP_S3_PREFIX ?? "").replace(/^\/+/, "");
    const since = Date.now() - 24 * 3600_000;
    const recent: Array<{ key: string; bytes: number; at: number }> = [];
    let total = 0;
    let token: string | undefined;
    do {
      const r = await client.send(new ListObjectsV2Command({ Bucket: v.BACKUP_S3_BUCKET, Prefix: prefix, ContinuationToken: token }));
      for (const o of r.Contents ?? []) {
        total++;
        const at = o.LastModified ? o.LastModified.getTime() : 0;
        if (at >= since && o.Key) recent.push({ key: o.Key.slice(prefix.length), bytes: Number(o.Size ?? 0), at });
      }
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
    const byFolder = new Map<string, { n: number; bytes: number; last: number }>();
    for (const o of recent) {
      const folder = o.key.split("/").slice(0, 2).join("/");
      const cur = byFolder.get(folder) ?? { n: 0, bytes: 0, last: 0 };
      byFolder.set(folder, { n: cur.n + 1, bytes: cur.bytes + o.bytes, last: Math.max(cur.last, o.at) });
    }
    console.log(`Bucket de copias: ${total} objetos en total; ${recent.length} de las últimas 24 h`);
    for (const [folder, x] of Array.from(byFolder.entries()).sort()) console.log(`  ${folder.padEnd(48)} ${String(x.n).padStart(4)} objetos · ${(x.bytes / 1024 / 1024).toFixed(2)} MB · último ${new Date(x.last).toISOString()}`);
    if (!recent.length) {
      console.error("No hay ninguna copia de las últimas 24 h: no se puede continuar con las migraciones.");
      process.exit(1);
    }
    return;
  }
  if (cmd === "status") {
    // Punto de vuelta atrás: despliegue activo y mensaje (repo y commit) de cada servicio, antes de tocar nada
    for (const name of Object.keys(cfg.services).filter((n) => sc.services.includes(n))) {
      const sid = await serviceId(name);
      const d = await api<{ deployments: { edges: Array<{ node: { id: string; status: string; createdAt: string; meta: Record<string, unknown> | null } }> } }>(
        "query($s:String!,$e:String!){ deployments(first:5, input:{serviceId:$s, environmentId:$e}){ edges { node { id status createdAt meta } } } }",
        { s: sid, e: sc.environmentId },
      );
      const active = d.deployments.edges.map((x) => x.node).find((x) => x.status === "SUCCESS");
      console.log(`${name.padEnd(14)} ${active ? `${active.id} ${active.createdAt} «${String(active.meta?.commitMessage ?? active.meta?.reason ?? "").slice(0, 80)}»${active.meta?.commitHash ? ` commit ${String(active.meta.commitHash).slice(0, 12)}` : ""}` : "sin despliegue activo"}`);
    }
    // Imagen base REAL de cada despliegue activo (registro de construcción): versión de Node.js y huella de la imagen
    console.log(`\nImagen base de cada servicio activo («${env}»):`);
    for (const name of sc.services) {
      const sid = await serviceId(name).catch(() => null);
      if (!sid) continue;
      const cur = (await deployments(sid, sc.environmentId).catch(() => [])).find((x) => x.status === "SUCCESS");
      if (!cur) continue;
      const b = await api<{ buildLogs: Array<{ message: string }> }>("query($id:String!,$n:Int){ buildLogs(deploymentId:$id, limit:$n){ message } }", { id: cur.id, n: 3000 }).catch(() => null);
      const lines = (b?.buildLogs ?? []).map((l) => l.message);
      const from = [...new Set(lines.filter((l) => /\b(FROM|resolve|load metadata for)\b.*(node|caddy)[:@]/i.test(l)).map((l) => scrub(l).trim().slice(0, 180)))].slice(0, 4);
      const nodeV = lines.map((l) => /\bv?(2[0-9]\.\d+\.\d+)\b.*node|node[^\n]{0,20}\bv?(2[0-9]\.\d+\.\d+)\b/i.exec(l)).find(Boolean);
      console.log(`  ${name.padEnd(14)} ${cur.createdAt}${nodeV ? ` · node ${nodeV[1] ?? nodeV[2]}` : ""}${from.length ? "" : " · sin registro de la imagen base"}`);
      for (const l of from) console.log(`      ${l}`);
    }
    // Indicios relacionados con el aviso de Node.js de 21/10/2026 (Brotli/zlib, memoria, TLS/DNS) y caídas: historial de
    // despliegues (fallidos o caídos) y registro de ejecución del despliegue activo. Solo lectura; registro saneado.
    const SIGNS = /brotli|Z_DATA_ERROR|Z_BUF_ERROR|zlib|ERR_ZLIB|SIGSEGV|SIGABRT|segmentation fault|out of memory|heap out of memory|core dumped|ERR_TLS_CERT_ALTNAME|ERR_INVALID_IP|ENOTFOUND .*\\0|uncaughtException|unhandledRejection/i;
    const since = Date.parse("2026-10-14T00:00:00Z");
    console.log(`\nIndicios en los registros («${env}», desde el 14/10):`);
    for (const name of sc.services) {
      const sid = await serviceId(name).catch(() => null);
      if (!sid) continue;
      const list = await deployments(sid, sc.environmentId, 50).catch(() => []);
      const recent = list.filter((x) => Date.parse(x.createdAt) >= since);
      const bad = recent.filter((x) => x.status === "CRASHED" || x.status === "FAILED");
      const cur = list.find((x) => x.status === "SUCCESS");
      const run = cur ? await api<{ deploymentLogs: Array<{ message: string }> }>("query($id:String!,$n:Int){ deploymentLogs(deploymentId:$id, limit:$n){ message } }", { id: cur.id, n: 5000 }).catch(() => null) : null;
      const hits = (run?.deploymentLogs ?? []).map((l) => l.message).filter((m) => SIGNS.test(m));
      console.log(`  ${name.padEnd(14)} despliegues ${recent.length} · fallidos/caídos ${bad.length}${bad.length ? ` (${bad.map((x) => `${x.status} ${x.createdAt.slice(0, 16)}`).slice(0, 4).join(", ")})` : ""} · líneas con indicios ${hits.length}`);
      for (const h of hits.slice(0, 5)) console.log(`      ${scrub(h).slice(0, 200)}`);
    }
    // Qué dominios sirve ESTE entorno (todos los servicios del proyecto): fija cuál es el de ensayo y cuál el comercial
    const t = await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }");
    console.log(`\nDominios del entorno «${env}»:`);
    for (const name of sc.services) {
      const dm = await api<{ domains: { customDomains: Array<{ domain: string }>; serviceDomains: Array<{ domain: string }> } }>(
        "query($p:String!,$e:String!,$s:String!){ domains(projectId:$p, environmentId:$e, serviceId:$s){ customDomains { domain } serviceDomains { domain } } }",
        { p: t.projectToken.projectId, e: sc.environmentId, s: await serviceId(name) },
      ).catch((e: Error) => (console.log(`${name.padEnd(14)} dominios no disponibles: ${scrub(e.message).slice(0, 120)}`), null));
      if (!dm) continue;
      const custom = dm.domains.customDomains.map((x) => x.domain);
      const generated = dm.domains.serviceDomains.map((x) => x.domain);
      if (custom.length || generated.length) console.log(`${name.padEnd(14)} propios: ${custom.join(", ") || "—"} · generados: ${generated.join(", ") || "—"}`);
    }
    return;
  }
  if (cmd === "active-sha") {
    // Commit de referencia de los servicios ordinarios: el común o, si difieren, su antepasado común (el diff desde
    // ahí cubre lo de todos). Vacío si alguno no se sabe o no está en la historia (se tratará como protegido).
    // --before <commit>: lo que servía ANTES de ese commit (despliegue nativo de Railway, que ya lo ha publicado)
    const before = arg("before", false);
    const shas: Array<string | null> = [];
    for (const name of ORDINARY_SERVICES) {
      const sid = await serviceId(name);
      const sha = before
        ? ((await deployments(sid, sc.environmentId, 30)).filter((x) => x.status === "SUCCESS" || x.status === "REMOVED").map((x) => shaFromDeployMeta(x.meta, REPOSITORIES.core)).find((x) => x && x !== before) ?? null)
        : ((await active(sid, sc.environmentId))?.sha ?? null);
      console.error(`${name}: ${sha ?? "desconocido"}`);
      shas.push(sha);
    }
    const known = shas.filter((x): x is string => !!x);
    let base = "";
    if (known.length === shas.length) {
      if (new Set(known).size === 1) base = known[0];
      else {
        const r = spawnSync("git", ["merge-base", "--octopus", ...new Set(known)], { encoding: "utf8" });
        base = r.status === 0 && /^[0-9a-f]{40}$/.test((r.stdout ?? "").trim()) ? r.stdout.trim() : "";
        console.error(`servicios en commits distintos; referencia: ${base || "ninguna (se trata como protegido)"}`);
      }
    }
    console.log(base);
    return;
  }
  if (cmd === "release-plan" || cmd === "release-verify") {
    // Estado REAL por servicio (Railway) frente al commit de destino. release-plan decide qué exige production (cada
    // servicio contra SU commit, con las aprobaciones de contenido verificables de GitHub); release-verify comprueba, tras
    // publicar, que cada servicio sirve el destino. Sin dato fiable: «desconocido», nunca éxito.
    const to = arg("to");
    if (!/^[0-9a-f]{40}$/.test(to)) throw new Error("commit no válido");
    const activeBy = {} as Record<Service, string | null>;
    for (const name of ORDINARY_SERVICES) {
      try {
        activeBy[name] = (await active(await serviceId(name), sc.environmentId))?.sha ?? null;
      } catch (e) {
        console.error(`${name}: no se pudo leer el despliegue activo (${scrub((e as Error).message).slice(0, 120)})`);
        activeBy[name] = null;
      }
      console.error(`${name}: ${activeBy[name] ?? "desconocido"}`);
    }
    const out = process.env.RUNNER_TEMP ? path.join(process.env.RUNNER_TEMP, "release.json") : null;
    if (cmd === "release-verify") {
      const v = verifyRelease(to, activeBy);
      for (const n of ORDINARY_SERVICES) console.log(`${n}=${v[n]} (${activeBy[n]?.slice(0, 12) ?? "desconocido"})`);
      if (out) fs.writeFileSync(out, JSON.stringify({ env, target: to, active: activeBy, verified: v }));
      process.exit(ORDINARY_SERVICES.every((n) => v[n] === "verificado") ? 0 : 1);
    }
    let approvals: ReturnType<typeof fetchApprovals>["approvals"] = [];
    try {
      const repo = process.env.GITHUB_REPOSITORY;
      if (!repo) throw new Error("sin GITHUB_REPOSITORY");
      const r = fetchApprovals(repo, (sha) => {
        const x = spawnSync("git", ["rev-parse", "--verify", "--quiet", `${sha}^{commit}`], { encoding: "utf8" });
        return x.status === 0 && /^[0-9a-f]{40}$/.test(x.stdout.trim()) ? x.stdout.trim() : null;
      });
      approvals = r.approvals;
      console.error(`aprobaciones protegidas verificables: ${approvals.length} (ejecuciones revisadas: ${r.scanned})`);
    } catch (e) {
      console.error(`AVISO: no se pudieron leer las aprobaciones (${(e as Error).message}); se trata como sin aprobaciones (bloqueo seguro)`);
    }
    let plan: ReturnType<typeof planRelease>;
    try {
      plan = planRelease({ environment: env, target: to, active: activeBy, git: gitView(), approvals });
    } catch (e) {
      console.error(`Bloqueo: no se pudo evaluar el cambio (${(e as Error).message.slice(0, 160)})`);
      console.log("decision=bloqueado-desconocido");
      process.exit(5);
    }
    console.log(`decision=${plan.decision}`);
    console.log(`migrations=${plan.migrations}`);
    for (const s of plan.services) console.log(`${s.service}: ${s.state} · sirve ${s.active?.slice(0, 12) ?? "desconocido"}${s.missing.length ? ` · falta aprobar: ${s.missing.join("; ")}` : ""}${s.covered.length ? ` · ya aprobado (run ${s.covered.map((c) => c.runId).join(",")})` : ""}`);
    if (plan.reasons.length) console.error(`Bloqueo:\n - ${plan.reasons.join("\n - ")}`);
    if (out) fs.writeFileSync(out, JSON.stringify({ plan }));
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${renderSummary({ target: to, outcomes: [], plans: [plan] })}\n`);
    process.exit(isBlocked(plan.decision) ? 5 : 0);
  }
  if (cmd === "publish") {
    // Despliegue ORDINARIO: solo sube el código de los servicios ordinarios (sin variables, migraciones ni
    // infraestructura). Si un servicio no queda bien o fallan las comprobaciones funcionales, todos los publicados en
    // esta ejecución vuelven a su despliegue anterior.
    const dir = path.resolve(arg("dir"));
    const sha = arg("sha");
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("commit no válido");
    for (const f of EXCLUDED_FROM_EXPORT) if (fs.existsSync(path.join(dir, f))) throw new Error(`el export contiene ${f}: no se despliega`);
    const done: Array<{ name: string; sid: string; prev: string | null }> = [];
    const rollbackAll = async () => {
      for (const d of done.reverse()) {
        if (!d.prev) {
          console.error(`${d.name}: sin despliegue anterior al que volver`);
          continue;
        }
        console.error(`${d.name}: vuelta atrás a ${d.prev} → ${await rollback(d.sid, sc.environmentId, d.prev)}`);
      }
    };
    for (const name of ORDINARY_SERVICES) {
      if (!sc.services.includes(name)) throw new Error(`el servicio ${name} no existe en el entorno`);
      const sid = await serviceId(name);
      const cur = await active(sid, sc.environmentId);
      if (cur?.sha === sha) {
        console.log(`${name}: ya sirve ${sha.slice(0, 12)}`);
        continue;
      }
      const before = (await latest(sid, sc.environmentId))?.id ?? null;
      done.push({ name, sid, prev: cur?.id ?? null });
      const mark = `${REPOSITORIES.core} ${sha}`;
      const r = spawnSync("railway", ["up", dir, "--path-as-root", "-s", name, "-e", env, "--detach", "-m", mark], { encoding: "utf8", env: process.env });
      const d = r.status === 0 ? await waitOwnOrCancel(sid, sc.environmentId, before, mark) : null;
      console.log(`${name}: ${d ? `despliegue ${d.id} → ${d.status}` : `railway up falló: ${scrub(r.stderr || r.stdout || "").slice(0, 300)}`}`);
      if (d?.status === "SUPERSEDED") {
        // Otro despliegue posterior (p. ej. el nativo de una fusión nueva) sustituyó al nuestro: no se vuelve atrás
        console.error(`${name}: sustituido por el despliegue posterior ${d.by}; no se vuelve atrás. Publica el commit nuevo cuando termine su CI.`);
        const earlier = done.slice(0, -1).map((x) => x.name);
        if (earlier.length) console.error(`AVISO: ${earlier.join(", ")} ya se publicaron con ${sha.slice(0, 12)} en esta ejecución: hasta la publicación nueva puede haber versiones mezcladas.`);
        process.exit(1);
      }
      if (d?.status !== "SUCCESS") {
        if (d && d.status !== "TIMEOUT") console.log((await logs(d.id, 120)).split("\n").slice(-40).join("\n"));
        await rollbackAll();
        process.exit(1);
      }
    }
    if (!(await functional(env))) {
      await rollbackAll();
      process.exit(1);
    }
    // Lo publicado en esta ejecución y su despliegue anterior: si después falla el CRM, el Core vuelve con él
    // (rollback-recorded) y Core y CRM nunca quedan en versiones que no se probaron juntas
    const record = arg("record", false);
    if (record) fs.writeFileSync(record, JSON.stringify(done.map(({ name, prev }) => ({ name, prev }))));
    console.log(`Publicado ${sha.slice(0, 12)} en ${env}`);
    return;
  }
  if (cmd === "active-crm") {
    // Commit activo de un servicio de otro repositorio (--service crm, por defecto, o web)
    const ext = externalOf(arg("service", false) || "crm");
    const sid = await serviceId(ext.service);
    const cur = (await deployments(sid, sc.environmentId)).find((x) => x.status === "SUCCESS");
    const extSha = cur ? shaFromDeployMeta(cur.meta, ext.repo) : null;
    console.error(`${ext.service}: ${extSha ?? "desconocido"}`);
    console.log(extSha ?? "");
    return;
  }
  /** Versión del catálogo publicado en el export de la web: invalida la caché de compilación cuando el catálogo cambia. */
  async function stampWebCatalog(dir: string): Promise<string | null> {
    const url = WEB_CATALOG_SITE[env];
    if (!url) return null;
    const r = await fetch(url, { headers: { Accept: "application/json", Origin: new URL(url).origin } });
    if (r.status !== 200) throw new Error(`no se pudo leer el catálogo publicado (${url} → HTTP ${r.status}): la web no se compila sin él`);
    const version = String(((await r.json()) as { version?: string }).version ?? "");
    if (!/^[0-9a-f]{8,64}$/.test(version)) throw new Error("el catálogo publicado no trae una versión válida");
    fs.writeFileSync(path.join(dir, CATALOG_STAMP_FILE), `${version}\n`);
    console.log(`web: catálogo publicado ${version}`);
    return version;
  }
  if (cmd === "publish-crm") {
    // CRM ORDINARIO: solo sube su código (sin variables ni infraestructura); si no queda bien o fallan sus
    // comprobaciones, vuelve a su despliegue anterior
    const dir = path.resolve(arg("dir"));
    const sha = arg("sha");
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("commit no válido");
    const ext = externalOf(arg("service", false) || "crm");
    if (!sc.services.includes(ext.service)) throw new Error(`el servicio ${ext.service} no existe en el entorno`);
    // Web: la versión del catálogo publicado va en el export y en la nota del despliegue (otro catálogo = otro despliegue)
    const catalog = ext.service === "web" ? await stampWebCatalog(dir) : null;
    const note = `${ext.repo} ${sha}${catalog ? ` catalogo:${catalog}` : ""}`;
    const sid = await serviceId(ext.service);
    // CRM conectado a GitHub: si Railway aún compila el despliegue nativo de este commit, se espera (no se sube otro)
    if (ext.service === "crm") {
      const building = (await deployments(sid, sc.environmentId, 3)).find((x) => !FINAL.has(x.status) && isNativeDeploy(x.meta) && shaFromDeployMeta(x.meta, ext.repo) === sha);
      if (building) {
        console.log(`${ext.service}: Railway ya despliega ${sha.slice(0, 12)} en nativo; se espera a que termine`);
        await waitOwn(sid, sc.environmentId, { after: null, id: building.id }, { what: `el despliegue nativo de ${sha.slice(0, 12)}` }).catch(() => null);
      }
    }
    const curNode = (await deployments(sid, sc.environmentId)).find((x) => x.status === "SUCCESS");
    if (curNode && shaFromDeployMeta(curNode.meta, ext.repo) === sha && (!catalog || JSON.stringify(curNode.meta ?? "").includes(`catalogo:${catalog}`))) {
      console.log(`${ext.service}: ya sirve ${sha.slice(0, 12)}`);
      return;
    }
    // CRM conectado a GitHub en Railway: el despliegue nativo de ese commit ES la publicación (no se vuelve a subir);
    // solo se comprueba. La web no entra aquí: su compilación lleva la versión del catálogo publicado.
    if (ext.service === "crm" && curNode && isNativeDeploy(curNode.meta) && shaFromDeployMeta(curNode.meta, ext.repo) === sha) {
      const ok = (await functional(env, ext.checks)) && (await servedCrmVersion(env, sha));
      console.log(`${ext.service}: despliegue nativo de ${sha.slice(0, 12)} → ${ok ? "comprobado" : "comprobaciones fallidas"}`);
      if (!ok) process.exit(1);
      return;
    }
    // CRM: el commit va sellado en un fichero estático para comprobar después qué sirve el dominio REAL
    if (ext.service === "crm") {
      fs.mkdirSync(path.dirname(path.join(dir, CRM_VERSION_FILE)), { recursive: true });
      fs.writeFileSync(path.join(dir, CRM_VERSION_FILE), `${sha}\n`);
    }
    const before = (await latest(sid, sc.environmentId))?.id ?? null;
    const r = spawnSync("railway", ["up", dir, "--path-as-root", "-s", ext.service, "-e", env, "--detach", "-m", note], { encoding: "utf8", env: process.env });
    const d = r.status === 0 ? await waitOwnOrCancel(sid, sc.environmentId, before, note) : null;
    console.log(`${ext.service}: ${d ? `despliegue ${d.id} → ${d.status}` : `railway up falló: ${scrub(r.stderr || r.stdout || "").slice(0, 300)}`}`);
    if (d?.status === "SUPERSEDED") {
      console.error(`${ext.service}: sustituido por el despliegue posterior ${d.by}; no se vuelve atrás.`);
      process.exit(1);
    }
    const ok = d?.status === "SUCCESS" && (await functional(env, ext.checks)) && (ext.service !== "crm" || (await servedCrmVersion(env, sha)));
    if (!ok) {
      if (d && d.status !== "SUCCESS" && d.status !== "TIMEOUT") console.log((await logs(d.id, 120)).split("\n").slice(-40).join("\n"));
      if (curNode) console.error(`${ext.service}: vuelta atrás a ${curNode.id} → ${await rollback(sid, sc.environmentId, curNode.id)}`);
      process.exit(1);
    }
    console.log(`${ext.label} publicado ${sha.slice(0, 12)} en ${env}`);
    return;
  }
  if (cmd === "revert") {
    // Vuelta atrás rápida: el despliegue anterior del servicio (ya construido), sin compilar de nuevo
    const sid = await serviceId(service!);
    const list = await deployments(sid, sc.environmentId, 20);
    const i = list.findIndex((x) => x.status === "SUCCESS");
    const repo = service === "crm" ? REPOSITORIES.crm : service === "web" ? REPOSITORIES.web : REPOSITORIES.core;
    const prev = i >= 0 ? list.slice(i + 1).find((x) => x.status === "REMOVED" && shaFromDeployMeta(x.meta, repo)) : undefined;
    if (!prev) throw new Error(`${service}: no hay un despliegue anterior al que volver`);
    const reverted = await rollback(sid, sc.environmentId, prev.id);
    console.log(`${service}: vuelve a ${prev.id} (commit ${shaFromDeployMeta(prev.meta, repo)?.slice(0, 12)}) → ${reverted}`);
    // Una vuelta atrás que no queda activa es un fallo, aunque lo que sigue sirviendo responda bien
    if (reverted !== "SUCCESS") process.exit(1);
    if (!(await functional(env))) process.exit(1);
    return;
  }
  if (cmd === "rollback-recorded") {
    // Vuelta atrás emparejada: devuelve al despliegue anterior los servicios del Core publicados en ESTA ejecución
    const file = arg("file");
    if (!fs.existsSync(file)) {
      console.log("Nada que devolver: esta ejecución no publicó servicios del Core");
      return;
    }
    const list = JSON.parse(fs.readFileSync(file, "utf8")) as Array<{ name: string; prev: string | null }>;
    let ok = true;
    for (const d of list.reverse()) {
      if (!(ORDINARY_SERVICES as readonly string[]).includes(d.name)) throw new Error(`servicio no admitido: ${d.name}`);
      if (!d.prev) {
        console.error(`${d.name}: sin despliegue anterior al que volver`);
        ok = false;
        continue;
      }
      const status = await rollback(await serviceId(d.name), sc.environmentId, d.prev);
      console.error(`${d.name}: vuelta atrás a ${d.prev} → ${status}`);
      if (status !== "SUCCESS") ok = false;
    }
    if (!ok || !(await functional(env))) process.exit(1);
    console.log("Core devuelto a la versión emparejada con el CRM en servicio");
    return;
  }
  if (cmd === "deploy") {
    const dir = path.resolve(arg("dir"));
    const sha = arg("sha");
    // El CRM se despliega SOLO desde su repositorio (--repo crm) y ese código solo va al servicio crm
    const repoArg = arg("repo", false);
    const repo = repoArg === "crm" ? REPOSITORIES.crm : repoArg === "web" ? REPOSITORIES.web : REPOSITORIES.core;
    if ((service === "crm") !== (repo === REPOSITORIES.crm)) throw new Error("el servicio crm solo se despliega con --repo crm, y --repo crm solo en el servicio crm");
    if ((service === "web") !== (repo === REPOSITORIES.web)) throw new Error("el servicio web solo se despliega con --repo web, y --repo web solo en el servicio web");
    for (const f of EXCLUDED_FROM_EXPORT) if (fs.existsSync(path.join(dir, f))) throw new Error(`el export contiene ${f}: no se despliega`);
    const webCatalog = service === "web" ? await stampWebCatalog(dir) : null;
    const sid = await serviceId(service!);
    const before = (await latest(sid, sc.environmentId))?.id ?? null;
    const upMark = `${repo} ${sha}${webCatalog ? ` catalogo:${webCatalog}` : ""}`;
    const r = spawnSync("railway", ["up", dir, "--path-as-root", "-s", service!, "-e", env, "--detach", "-m", upMark], { encoding: "utf8", env: process.env });
    if (r.status !== 0) throw new Error(`railway up falló: ${scrub(r.stderr || r.stdout || "").slice(0, 400)}`);
    const d = await waitOwn(sid, sc.environmentId, { after: before, mark: upMark }, { what: `la subida «${upMark}»` });
    console.log(`${service}: despliegue ${d.id} → ${d.status}${d.by ? ` (por ${d.by})` : ""}`);
    if (d.id !== "?") console.log((await logs(d.id, 120)).split("\n").slice(-60).join("\n"));
    if (d.status !== "SUCCESS") process.exit(1);
    return;
  }
  if (cmd === "drill") {
    const command = arg("command");
    if (!isAllowedDrill(command)) throw new Error(`orden no permitida: ${command}`);
    const sid = await serviceId("restore-drill");
    // Las migraciones van DENTRO de la imagen de restore-drill: con una imagen anterior «aplicaría» 0 migraciones y diría
    // que todo está al día. --expect-sha exige que la última imagen subida (los redespliegues de drill la reutilizan) sea
    // la de ese commit; si no, se detiene sin ejecutar nada.
    const expectSha = arg("expect-sha", false);
    if (expectSha) {
      const img = (await deployments(sid, sc.environmentId, 30)).map((x) => shaFromDeployMeta(x.meta, REPOSITORIES.core)).find(Boolean) ?? null;
      if (img !== expectSha) {
        console.error(`restore-drill tiene la imagen de ${img ? img.slice(0, 12) : "un commit desconocido"}, no la de ${expectSha.slice(0, 12)}: despliégalo antes de migrar. No se ejecuta «${command}».`);
        process.exit(1);
      }
    }
    // Una sola compilación por imagen: el contenedor arranca con `sh -c "$ES_DRILL_COMMAND"` y cada orden solo cambia esa
    // variable y RELANZA la imagen ya compilada (segundos, sin compilar). Antes cada orden cambiaba el arranque y pedía un
    // despliegue nuevo, que recompilaba la imagen (3-6 min por orden, dos veces: la orden y la vuelta al reposo). Solo la
    // primera vez (servicio sin este arranque o sin ninguna imagen) se fija el arranque y se despliega compilando.
    const RUNNER = 'sh -c "$ES_DRILL_COMMAND"';
    const projectId = (await api<{ projectToken: { projectId: string } }>("query { projectToken { projectId } }")).projectToken.projectId;
    const inst = await api<{ serviceInstance: { startCommand: string | null } | null }>("query($s:String!,$e:String!){ serviceInstance(serviceId:$s, environmentId:$e){ startCommand } }", { s: sid, e: sc.environmentId });
    let runnerReady = inst.serviceInstance?.startCommand === RUNNER;
    const setAndDeploy = async (start: string) => {
      const before = (await latest(sid, sc.environmentId))?.id ?? null;
      await api("mutation($i:VariableUpsertInput!){ variableUpsert(input:$i) }", { i: { projectId, environmentId: sc.environmentId, serviceId: sid, name: "ES_DRILL_COMMAND", value: start, skipDeploys: true } });
      // Imagen ya compilada que relanzar: el último despliegue que llegó a arrancar (terminado, retirado o detenido)
      const built = (await deployments(sid, sc.environmentId, 20)).find((x) => ["SUCCESS", "REMOVED", "CRASHED"].includes(x.status));
      let own: string | undefined;
      if (runnerReady && built) {
        own = (await api<{ deploymentRedeploy: { id?: string } | null }>("mutation($id:String!){ deploymentRedeploy(id:$id, usePreviousImageTag:true){ id } }", { id: built.id })).deploymentRedeploy?.id;
        if (own === built.id) own = undefined;
      } else {
        await api("mutation($s:String!,$e:String!,$i:ServiceInstanceUpdateInput!){ serviceInstanceUpdate(serviceId:$s, environmentId:$e, input:$i) }", { s: sid, e: sc.environmentId, i: { startCommand: RUNNER } });
        const v2 = (await api<{ serviceInstanceDeployV2: unknown }>("mutation($s:String!,$e:String!){ serviceInstanceDeployV2(serviceId:$s, environmentId:$e) }", { s: sid, e: sc.environmentId })).serviceInstanceDeployV2;
        own = typeof v2 === "string" && v2 ? v2 : undefined;
        runnerReady = true;
      }
      return waitOwn(sid, sc.environmentId, own ? { after: before, id: own } : { after: before, first: true }, { what: "la orden de restore-drill" });
    };
    const d = await setAndDeploy(command);
    if (d.status === "TIMEOUT") {
      // Como antes: no se relanza el reposo por encima de una orden que puede seguir en curso
      console.error(`La orden «${command}» no terminó en el tiempo de espera: el paso falla (restore-drill NO se devuelve a «${DRILL_IDLE}»).`);
      process.exit(1);
    }
    // Las órdenes largas (verify-files) se esperan hasta su marca «FIN-ORDEN codigo=N»: SUCCESS de Railway solo dice que el contenedor
    // arrancó. Sin la marca en 45 min el paso FALLA y NO se redespliega el reposo: la orden podría seguir ejecutándose.
    let out: string;
    let endCode: number | null = null;
    if (DRILL_WAITS_FOR_END.test(command) && d.id !== "?") {
      const end = await waitForFinOrden(() => logs(d.id, 5000), { timeoutMs: DRILL_END_TIMEOUT_MS });
      console.log(`restore-drill «${command}» → ${d.status}\n${end.out}`);
      if (end.state === "timeout") {
        console.error(`La orden «${command}» no mostró «FIN-ORDEN» en ${DRILL_END_TIMEOUT_MS / 60_000} min: el paso falla y restore-drill NO se devuelve a «${DRILL_IDLE}» (la orden puede seguir en curso; revisa el despliegue ${d.id} en Railway).`);
        process.exit(1);
      }
      out = end.out;
      endCode = end.code;
      const chk = /backup-job\.js verify-files /.test(command) ? checkVerifyFilesOutput(out) : null;
      if (chk) console.log(`verify-files: ${chk.ok ? "COMPROBADO" : "NO COMPROBADO"} · objetos=${chk.files} bytes=${chk.bytes} fallos=${chk.failures} digest=${chk.digest}${chk.problems.length ? ` · ${chk.problems.join("; ")}` : ""}`);
      if (chk && !chk.ok) out += "\nOrden fallida: la comprobación de la salida no es íntegra";
    } else {
      // El registro tarda en estar completo tras terminar la orden: se espera un poco antes de leerlo
      await new Promise((r) => setTimeout(r, 20_000));
      out = d.id === "?" ? "" : await logs(d.id);
      console.log(`restore-drill «${command}» → ${d.status}\n${out}`);
    }
    const idle = await setAndDeploy(DRILL_IDLE);
    if (idle.status === "SUCCESS") console.log(`restore-drill devuelto a «${DRILL_IDLE}»`);
    else console.error(`AVISO: restore-drill no quedó en «${DRILL_IDLE}» (${idle.status})`);
    // Una orden que no termina bien (p. ej. una copia que no se sube) es un FALLO del paso, nunca un éxito
    // El contenedor puede salir con error después de que Railway lo dé por bueno: la marca del registro manda
    const failed = /Orden fallida:/.test(out) || (endCode !== null && endCode !== 0);
    if (d.status !== "SUCCESS" || failed) {
      console.error(`La orden «${command}» terminó en ${d.status}${failed ? " con «Orden fallida»" : ""}: el paso falla.`);
      process.exit(1);
    }
    return;
  }
  throw new Error(`orden desconocida: ${cmd}`);
}

main().catch((e) => {
  console.error(scrub(e instanceof Error ? e.message : String(e)));
  process.exit(1);
});
