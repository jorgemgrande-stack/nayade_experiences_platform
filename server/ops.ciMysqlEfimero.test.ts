/**
 * MySQL efímero del CI: qué pasa ante cada fallo de registro, y qué fallos NO se pueden disfrazar de incidencia de
 * descarga. `docker` y `gh` son simulados; el guion es el real.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = path.join(__dirname, "..");
const D84 = "sha256:2eefa37102820b382a2655dd5f0d3c237dc9e7101881cf8606f0552b134676ac";
const posix = (p: string) => p.replace(/\\/g, "/");

const DOCKER = `#!/usr/bin/env bash
echo "$*" >> "$REGISTRO_LLAMADAS"
case "$1" in
  pull)
    ref="\${@: -1}"
    case "$ref" in
      mirror.gcr.io/*) r="\${F_MIRROR:-ok}" ;;
      docker.io/*) r="\${F_HUB:-ok}" ;;
      *) r="\${F_ECR:-ok}" ;;
    esac
    case "$r" in
      ok) exit 0 ;;
      cuota) echo "Error response from daemon: error from registry: Data limit exceeded" >&2 ;;
      429) echo "Error response from daemon: received unexpected HTTP status: 429 Too Many Requests" >&2 ;;
      auth) echo "Error response from daemon: unauthorized: authentication required - incorrect username or password" >&2 ;;
      lento) [ -n "\${RELOJ_SIMULADO:-}" ] && exit 124; exec sleep 20 ;;
      raro) echo "Error response from daemon: algo nunca visto" >&2 ;;
      ausente) echo "Error response from daemon: manifest unknown" >&2 ;;
      red) echo "Error response from daemon: Get https://registry: net/http: TLS handshake timeout" >&2 ;;
      integridad) echo "filesystem layer verification failed for digest" >&2 ;;
      config) echo "Cannot connect to the Docker daemon" >&2 ;;
    esac
    exit 1 ;;
  image)
    case "$*" in
      *RepoDigests*) echo "mysql@\${F_DIGEST:-${D84}}" ;;
      *) echo "\${F_PLATAFORMA:-linux/amd64}" ;;
    esac ;;
  exec)
    case "$*" in
      *mysqladmin*) [ "\${F_SALUD:-ok}" = ok ] ;;
      *) [ "\${F_CONEXION:-ok}" = ok ] || exit 1; echo "\${F_VERSION:-8.4.13}" ;;
    esac ;;
  *) exit 0 ;;
esac
`;

// Reloj simulado: `date +%s` lee un fichero y solo avanza cuando vence el plazo de `timeout`. Así el tope de descargas
// no depende de lo que tarde la máquina en arrancar cada proceso ni de en qué momento cambie el segundo.
const DATE = `#!/usr/bin/env bash
cat "$RELOJ_SIMULADO"
`;
const TIMEOUT = `#!/usr/bin/env bash
plazo="$1"; shift
echo "plazo $plazo" >> "$REGISTRO_LLAMADAS"
rc=0; "$@" || rc=$?
[ "$rc" -ne 124 ] || echo $(( $(cat "$RELOJ_SIMULADO") + plazo )) > "$RELOJ_SIMULADO"
exit $rc
`;

function correr(env: Record<string, string> = {}, relojSimulado = false) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mysql-efimero-"));
  fs.writeFileSync(path.join(tmp, "docker"), DOCKER, { mode: 0o755 });
  const llamadas = path.join(tmp, "llamadas.log");
  if (relojSimulado) {
    fs.writeFileSync(path.join(tmp, "date"), DATE, { mode: 0o755 });
    fs.writeFileSync(path.join(tmp, "timeout"), TIMEOUT, { mode: 0o755 });
    fs.writeFileSync(path.join(tmp, "reloj"), "1000\n");
    env = { ...env, RELOJ_SIMULADO: posix(path.join(tmp, "reloj")) };
  }
  const r = spawnSync("bash", ["-c", `PATH="$(cd "$SIMULADOS" && pwd):$PATH" exec bash scripts/ci/mysql-efimero.sh 8.4 registry_test`], {
    cwd: RAIZ,
    encoding: "utf8",
    env: { ...process.env, SIMULADOS: posix(tmp), REGISTRO_LLAMADAS: posix(llamadas), GITHUB_STEP_SUMMARY: "", MYSQL_ESPERA_SEGUNDOS: "0", MYSQL_TIEMPO_SALUD: "0", ...env },
  });
  const log = fs.existsSync(llamadas) ? fs.readFileSync(llamadas, "utf8").split("\n") : [];
  return { codigo: r.status, salida: r.stdout + r.stderr, pulls: log.filter((l) => l.startsWith("pull ")).map((l) => l.split(" ").pop()!.split("/")[0]), log };
}

describe("MySQL efímero: recuperación ante fallos de descarga", () => {
  it("sin incidencias usa el proveedor principal, por digest", () => {
    const r = correr();
    expect(r.codigo).toBe(0);
    expect(r.pulls).toEqual(["mirror.gcr.io"]);
    expect(r.log.join("\n")).toContain(`mirror.gcr.io/library/mysql@${D84}`);
    expect(r.salida).toContain("desde mirror.gcr.io/library");
  });

  it.each([
    ["cuota", "cuota"], // Data limit exceeded
    ["429", "cuota"],
    ["ausente", "ausente"],
    ["auth", "autenticacion"],
  ])("%s: pasa al siguiente proveedor sin reintentar", (fallo, causa) => {
    const r = correr({ F_MIRROR: fallo });
    expect(r.codigo).toBe(0);
    expect(r.pulls).toEqual(["mirror.gcr.io", "docker.io"]);
    expect(r.salida).toContain(`mirror.gcr.io/library=${causa}`);
  });

  it("descarga colgada: se corta por tiempo, reintenta una vez y pasa al siguiente", () => {
    // Aquí corta el `timeout` real; el margen evita que expire antes de que el docker simulado llegue a arrancar
    const r = correr({ F_MIRROR: "lento", MYSQL_TIEMPO_PULL: "3" });
    expect(r.codigo).toBe(0);
    expect(r.pulls).toEqual(["mirror.gcr.io", "mirror.gcr.io", "docker.io"]);
    expect(r.salida).toContain("mirror.gcr.io/library=tiempo");
  }, 30_000);

  it("el tope total de descargas corta aunque queden alternativas", () => {
    const r = correr({ F_MIRROR: "lento", MYSQL_TIEMPO_DESCARGAS: "1" }, true);
    expect(r.codigo).toBe(1);
    expect(r.salida).toContain("Agotados los 1s de descarga");
    expect(r.pulls).toEqual(["mirror.gcr.io"]);
    // La descarga recibe como plazo lo que queda del tope, no el plazo por descarga (180 s)
    expect(r.log.filter((l) => l.startsWith("plazo "))).toEqual(["plazo 1"]);
  });

  it("error de red: un reintento limitado y después el siguiente", () => {
    const r = correr({ F_MIRROR: "red", F_HUB: "cuota" });
    expect(r.codigo).toBe(0);
    expect(r.pulls).toEqual(["mirror.gcr.io", "mirror.gcr.io", "docker.io", "public.ecr.aws"]);
  });

  it("todos caídos: falla diciendo qué pasó en cada uno y no arranca nada", () => {
    const r = correr({ F_MIRROR: "cuota", F_HUB: "cuota", F_ECR: "cuota" });
    expect(r.codigo).toBe(1);
    expect(r.salida).toContain("MySQL no disponible");
    expect(r.log.some((l) => l.startsWith("run "))).toBe(false);
  });
});

describe("MySQL efímero: lo que no se puede tapar cambiando de registro", () => {
  it.each(["integridad", "config", "raro"])("fallo de %s al descargar: se aborta, no se supone que sea la red", (fallo) => {
    const r = correr({ F_MIRROR: fallo });
    expect(r.codigo).toBe(1);
    expect(r.pulls).toEqual(["mirror.gcr.io"]);
  });

  it.each([
    ["otro digest", { F_DIGEST: "sha256:0000" }],
    ["otra plataforma", { F_PLATAFORMA: "linux/arm64" }],
    ["no responde", { F_SALUD: "mal" }],
    ["otra versión", { F_VERSION: "8.0.46" }],
    ["sin la base pedida", { F_CONEXION: "mal" }],
  ])("imagen descargada con %s: falla sin probar otro proveedor", (_n, env) => {
    const r = correr(env as Record<string, string>);
    expect(r.codigo).toBe(1);
    expect(r.pulls).toEqual(["mirror.gcr.io"]);
    // Si llegó a crearse el contenedor, se retira
    const creado = r.log.findIndex((l) => l.startsWith("run "));
    if (creado >= 0) expect(r.log.slice(creado + 1).some((l) => l.startsWith("rm -fv ci-mysql"))).toBe(true);
  });

  it("publica el puerto solo en la interfaz local y conserva el contenedor cuando todo va bien", () => {
    const r = correr();
    const creado = r.log.findIndex((l) => l.startsWith("run "));
    expect(r.log[creado]).toContain("-p 127.0.0.1:3306:3306");
    expect(r.log.slice(creado + 1).some((l) => l.startsWith("rm "))).toBe(false);
  });

  it("cada trabajo que lo usa retira el contenedor aunque fallen las pruebas", () => {
    for (const f of [".github/workflows/ci.yml", ".github/workflows/suite-completa.yml"]) {
      const y = fs.readFileSync(path.join(RAIZ, f), "utf8").replace(/\r\n/g, "\n");
      const usos = y.match(/run: bash scripts\/ci\/mysql-efimero\.sh /g)!.length;
      const retiradas = y.match(/- name: Retirar MySQL\n\s+if: always\(\)\n\s+run: docker rm -fv ci-mysql/g)!.length;
      expect(retiradas, f).toBe(usos);
      expect(y, f).not.toMatch(/\n\s+services:\n/);
    }
  });

  it("una versión sin digest fijado no se descarga", () => {
    const r = spawnSync("bash", ["scripts/ci/mysql-efimero.sh", "9.0", "x"], { cwd: RAIZ, encoding: "utf8" });
    expect(r.status).toBe(2);
  });
});

describe("referencia verificada para el lanzamiento a mano", () => {
  const sh = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=ci", "-c", "user.email=ci@example.com", ...a], { cwd, encoding: "utf8" }).trim();
  const OK = "success https://github.com/o/r/actions/runs/7";

  function base(estados: string[], o: { flujo?: string; partes?: string; ref?: string } = {}) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "base-verificada-"));
    sh(tmp, "init", "-q");
    // estados[0] es el antecesor inmediato de HEAD
    const shas = [...estados].reverse().map((_, i) => (sh(tmp, "commit", "-q", "--allow-empty", "-m", `c${i}`), sh(tmp, "rev-parse", "HEAD"))).reverse();
    sh(tmp, "commit", "-q", "--allow-empty", "-m", "head");
    const casos = shas.map((s, i) => `*${s}/status*) echo "${estados[i]}" ;;`).join("\n");
    fs.writeFileSync(
      path.join(tmp, "gh"),
      `#!/usr/bin/env bash\ncase "$*" in\n${casos}\n*runs/7/jobs*) echo "${o.partes ?? "4"}" ;;\n*runs/7*) echo "${o.flujo ?? ".github/workflows/suite-completa.yml success"}" ;;\n*) echo "" ;;\nesac\n`,
      { mode: 0o755 },
    );
    const r = spawnSync("bash", ["-c", `PATH="$PWD:$PATH" sh "$GUION" "$(git rev-parse HEAD)"`], {
      cwd: tmp,
      encoding: "utf8",
      env: { ...process.env, GUION: posix(path.join(RAIZ, "scripts/ci/base-verificada.sh")), GITHUB_REPOSITORY: "o/r", GITHUB_REF: o.ref ?? "refs/heads/integration/elephant-source" },
    });
    return { dado: r.stdout.trim(), shas };
  }

  it("toma el antecesor más cercano con la suite completa ejecutada y en verde", () => {
    const r = base(["", "pending", OK, OK]);
    expect(r.dado).toBe(r.shas[2]);
  });

  it.each([
    ["un fallo posterior al último verde", ["failure x", OK], {}],
    ["ningún verde", ["", ""], {}],
    ["estado verde sin ejecución que lo respalde", ["success"], {}],
    ["estado anotado por otro flujo", [OK], { flujo: ".github/workflows/ci.yml success" }],
    ["la ejecución no terminó en verde", [OK], { flujo: ".github/workflows/suite-completa.yml failure" }],
    ["alguna parte omitida o fallida", [OK], { partes: "3" }],
    ["otra rama", [OK], { ref: "refs/heads/otra" }],
  ])("%s: validación completa", (_n, estados, o) => {
    expect(base(estados, o).dado).toBe("");
  });
});
