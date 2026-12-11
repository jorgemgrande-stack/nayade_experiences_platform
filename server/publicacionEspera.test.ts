/**
 * Espera a las validaciones en curso antes de production (scripts/ci/esperar-validaciones.sh), con un `gh` simulado.
 * Caso real (11/12/2026): el CI del CRM lanza la publicación y, segundos después, un CI a mano sobre el mismo commit
 * del Core; la puerta veía su validación «en curso» y rechazaba la publicación.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SHA = "dcae649a16f6d42bdd13afec5297fc712d3ea5a2";
const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "..", p), "utf8").replace(/\r\n/g, "\n");

/** `respuestas`: nombres sin terminar en cada consulta sucesiva («ERROR» = la API falla); la última se repite. */
function esperar(respuestas: string[][], o: { head?: string; max?: number } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "espera-"));
  try {
    respuestas.forEach((r, i) => fs.writeFileSync(path.join(dir, `r${i}`), r.map((x) => x + "\n").join("")));
    fs.writeFileSync(path.join(dir, "n"), "0");
    fs.writeFileSync(
      path.join(dir, "gh"),
      `#!/bin/sh
D=$(dirname "$0")
case "$*" in *branches/*) echo "${o.head ?? SHA}"; exit 0;; esac
N=$(cat "$D/n"); echo $((N + 1)) > "$D/n"
[ "$N" -ge ${respuestas.length} ] && N=${respuestas.length - 1}
grep -qx ERROR "$D/r$N" && exit 1
cat "$D/r$N"
`,
      { mode: 0o755 },
    );
    const out = path.join(dir, "output");
    fs.writeFileSync(out, "");
    const script = path.resolve(__dirname, "../scripts/ci/esperar-validaciones.sh");
    const r = spawnSync("sh", [script, SHA], {
      encoding: "utf8",
      env: { ...process.env, PATH: dir + path.delimiter + process.env.PATH, GITHUB_REPOSITORY: "x/y", GITHUB_OUTPUT: out, ESPERA_PAUSA_SEGUNDOS: "1", ESPERA_MAX_SEGUNDOS: String(o.max ?? 10) },
    });
    return { code: r.status, log: r.stdout, output: fs.readFileSync(out, "utf8"), consultas: Number(fs.readFileSync(path.join(dir, "n"), "utf8")) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const VALIDACION = "Validación previa (bloqueante)";

describe("espera antes de production", () => {
  it("sin nada en curso sigue sin esperar (también si solo hay trabajos informativos)", () => {
    const r = esperar([["Calidad (informativo)"]]);
    expect(r).toMatchObject({ code: 0, consultas: 1, output: "" });
  });

  it("con otra validación del mismo commit en curso espera a que termine", () => {
    const r = esperar([[VALIDACION, "Secretos y ficheros sensibles (bloqueante)"], [VALIDACION], []]);
    expect(r).toMatchObject({ code: 0, consultas: 3, output: "" });
    expect(r.log).toContain("Validaciones terminadas");
  }, 20_000);

  it("si mientras tanto entra otro commit, no publica este", () => {
    const r = esperar([[VALIDACION], []], { head: "f".repeat(40) });
    expect(r.output.trim()).toBe("superado=true");
  }, 20_000);

  it("si GitHub falla reintenta, y agotado el plazo deja decidir a la puerta", () => {
    expect(esperar([["ERROR"], []])).toMatchObject({ code: 0, consultas: 2 });
    const r = esperar([[VALIDACION]], { max: 2 });
    expect(r).toMatchObject({ code: 0, output: "" });
    expect(r.log).toContain("agotada la espera");
  }, 20_000);

  it("el flujo espera fuera del turno de despliegue y la puerta de production sigue igual", () => {
    const pub = read(".github/workflows/publicacion.yml");
    const job = pub.slice(pub.indexOf("  esperar:"));
    expect(job).toContain("needs: [live]");
    expect(job).toContain("sh scripts/ci/esperar-validaciones.sh");
    expect(job).not.toContain("concurrency");
    expect(job).not.toContain("environment:");
    expect(pub).toContain("needs: [live, esperar]");
    expect(pub).toContain("!cancelled() && needs.live.result == 'success' && needs.esperar.outputs.superado != 'true'");
    expect(read(".github/workflows/deploy-elephant-source.yml")).toContain("El CI «${JOB}» no está en verde");
  });
});
