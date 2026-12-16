/**
 * Los procedimientos `trpc.zadarma.*` que usa el panel (telefonía, Voice, WhatsApp, Centralita, SMS) existen en el servidor y
 * las rutas del panel están registradas. Si una pantalla llama a un procedimiento que no existe, falla aquí y no en el navegador.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { zadarmaRouter } from "./router";

const root = path.resolve(__dirname, "../..");
const dirs = ["client/src/pages/admin/telefonia", "client/src/pages/admin/commercial", "client/src/pages/admin/voice"].map((d) => path.join(root, d)).filter((d) => fs.existsSync(d));
const files = dirs.flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith(".tsx")).map((f) => path.join(d, f)));

describe("procedimientos del panel de telefonía", () => {
  it("cada trpc.zadarma.X usado por el panel existe en el servidor", () => {
    const defined = new Set(Object.keys((zadarmaRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures));
    const used = new Map<string, string>();
    for (const f of files) for (const m of fs.readFileSync(f, "utf8").matchAll(/zadarma\.([A-Za-z]+)\b/g)) used.set(m[1], path.basename(f));
    expect(used.size).toBeGreaterThan(15);
    const missing = [...used].filter(([p]) => !defined.has(p) && !["useQuery", "useMutation", "invalidate"].includes(p)).map(([p, f]) => `${p} (${f})`);
    expect(missing).toEqual([]);
  });
  it("las rutas de telefonía están en el panel y el menú", () => {
    const app = fs.readFileSync(path.join(root, "client/src/App.tsx"), "utf8");
    for (const r of ["mis-numeros", "centralita", "sms", "telefonia", "telefonia/configurar"]) expect(app).toContain(`/admin/atencion-comercial/${r}`);
  });
});
