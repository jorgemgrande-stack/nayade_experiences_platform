/**
 * Validación previa repartida: el control «Validación previa (bloqueante)» solo queda en verde si todo lo que tocaba
 * ejecutar terminó en verde. Se ejecuta el guion real del flujo.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ci = fs.readFileSync(path.join(__dirname, "..", ".github/workflows/ci.yml"), "utf8").replace(/\r\n/g, "\n");
const guion = ci
  .match(/- name: Todo lo que tocaba, en verde\n[\s\S]*?run: \|\n((?:(?: {10}[^\n]*)?\n)+)/)![1]!
  .replace(/^ {10}/gm, "");

const control = (BASE: string, MYSQL: string, MODO: string, PROBADO = "") =>
  spawnSync("bash", ["-c", guion], { env: { ...process.env, BASE, MYSQL, MODO, PROBADO }, encoding: "utf8" }).status;

describe("control final de la validación previa", () => {
  it.each([
    ["completa con las tres partes en verde", "success", "success", "completa", ""],
    ["afectadas sin batería completa", "success", "skipped", "afectadas", ""],
    ["solo documentación", "success", "skipped", "documentacion", ""],
    ["árbol ya validado en su PR", "success", "skipped", "", "true"],
  ])("verde: %s", (_n, base, mysql, modo, probado) => {
    expect(control(base, mysql, modo, probado)).toBe(0);
  });

  it.each([
    ["una parte fallida", "success", "failure", "completa"],
    ["batería completa omitida cuando tocaba", "success", "skipped", "completa"],
    ["batería cancelada", "success", "cancelled", "completa"],
    ["compilación fallida", "failure", "skipped", ""],
    ["trabajo base omitido", "skipped", "skipped", ""],
    ["batería fallida en modo afectadas", "success", "failure", "afectadas"],
  ])("rojo: %s", (_n, base, mysql, modo) => {
    expect(control(base, mysql, modo)).toBe(1);
  });

  it("reparte en tres partes todas las pruebas con MySQL y lo exigen los dos consumidores", () => {
    expect(ci).toContain("parte: [1, 2, 3]");
    expect(ci).toContain("vitest run mysql --no-file-parallelism --testTimeout=20000 --hookTimeout=60000 --shard=${{ matrix.parte }}/3");
    expect(ci).toContain("needs: [validacion-base, validacion-mysql]");
    expect(ci.match(/name: Validación previa \(bloqueante\)/g)).toHaveLength(1);
    expect(ci).toContain("needs: [quality, core-suites, validacion, secrets]");
  });
});
