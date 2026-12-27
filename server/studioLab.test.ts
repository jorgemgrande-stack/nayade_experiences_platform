/**
 * Laboratorio local de Studio (scripts/studio-lab): el código de la aplicación no lo importa, los datos son sintéticos,
 * los escenarios están completos y nada del laboratorio necesita red ni secretos.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const LAB = path.resolve(__dirname, "..", "scripts", "studio-lab");
const leer = (...p: string[]) => fs.readFileSync(path.join(LAB, ...p), "utf8");

function recorre(dir: string, salida: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== ".lab-data") recorre(p, salida); }
    else salida.push(p);
  }
  return salida;
}

describe("laboratorio de Studio", () => {
  it("client, server y shared no importan scripts/studio-lab ni sus fixtures", () => {
    const raiz = path.resolve(__dirname, "..");
    const culpables = ["client/src", "server", "shared"]
      .flatMap((d) => recorre(path.join(raiz, d)))
      .filter((f) => /\.(ts|tsx|mjs|js)$/.test(f) && !/studioLab\.test\.ts$/.test(f))
      .filter((f) => /studio-lab|abrir-laboratorio-studio|\.lab-data/.test(fs.readFileSync(f, "utf8")));
    expect(culpables).toEqual([]);
  });

  it("los cinco escenarios existen, tienen empresas con host *.localhost y datos claramente ficticios", async () => {
    const { ESCENARIOS, NOMBRES_ESCENARIO, DESCRIPCION } = await import(path.join(LAB, "fixtures", "escenarios.mjs").replace(/\\/g, "/"));
    expect(NOMBRES_ESCENARIO).toEqual(["software", "servicios", "corporativa", "vacia", "aislamiento"]);
    for (const n of NOMBRES_ESCENARIO) {
      expect(DESCRIPCION[n]).toBeTruthy();
      for (const t of ESCENARIOS[n].tenants) {
        expect(t.host).toMatch(/^[a-z0-9-]+\.localhost$/);
        expect(t.id).toMatch(/^[a-z0-9-]+$/);
      }
    }
    // Aislamiento: dos empresas con hosts, identificadores y contenido distintos
    const [a, b] = ESCENARIOS.aislamiento.tenants;
    expect(a.host).not.toBe(b.host);
    expect(a.id).not.toBe(b.id);
    expect(a.paginas.map((p: { slug: string }) => p.slug)).not.toEqual(b.paginas.map((p: { slug: string }) => p.slug));
    expect(ESCENARIOS.vacia.tenants[0].paginas).toEqual([]);
    expect(ESCENARIOS.software.tenants[0].plans.length).toBeGreaterThan(1);
    expect(ESCENARIOS.servicios.tenants[0].colecciones.length).toBe(1);
  });

  it("los fixtures solo usan dominios ficticios, sin correos ni teléfonos reales, ni URLs externas con datos", () => {
    const texto = recorre(LAB).filter((f) => /\.(mjs|cmd|md)$/.test(f)).map((f) => fs.readFileSync(f, "utf8")).join("\n");
    const correos = texto.match(/[A-Za-z0-9._-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/g) ?? [];
    for (const c of correos) expect(c, c).toMatch(/@(ejemplo|laboratorio)\.invalid$|@(example)\.(com|org)$/);
    // Sin claves, tokens ni conexiones
    expect(texto).not.toMatch(/sk_(live|test)_|api[_-]?key\s*[:=]|password\s*[:=]\s*["'][^"']+|mysql:\/\//i);
    // Las imágenes son SVG generados aquí: sin descargas
    const fix = leer("fixtures", "escenarios.mjs") + leer("fixtures", "imagenes.mjs");
    expect(fix).not.toMatch(/https?:\/\/(?!localhost|www\.w3\.org)/);
  });

  it("el servidor escucha solo en 127.0.0.1, no hace llamadas externas y no toca el cacheDir del proyecto", () => {
    const s = leer("serve.mjs");
    expect(s).toContain('host: "127.0.0.1"');
    expect(s).toContain(".vite-studio-lab");
    expect(s).not.toMatch(/\bfetch\(|https?\.request|node:https|node:http"/);
    expect(leer("abrir-laboratorio-studio.cmd")).toContain("scripts\\studio-lab\\serve.mjs");
    expect(leer(".gitignore")).toContain(".lab-data/");
  });

  it("los procedimientos sin handler no devuelven null (el mock responde objeto, lista o éxito)", () => {
    const t = leer("mock", "trpc.mjs");
    expect(t).toContain("LISTADO.test(nombre)");
    expect(t).toMatch(/return \{ success: true, ok: true, id: 1 \}/);
    expect(t).toMatch(/\? \[\] : \{\}/);
  });
});
