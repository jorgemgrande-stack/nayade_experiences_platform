/**
 * Elephant Academy, B14a (parte sin decisión): `server/academy/index.ts` es el único punto por el que el Core monta Academy, y
 * solo re-exporta lo que ya existía: mismo router tRPC (mismos procedimientos), mismas rutas HTTP y misma guarda de licencia.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { academy } from "./academy";
import { learningRouter } from "./routers/learning";
import learningRoutes from "./learningRoutes";
import { learningLicenseGuard } from "./_core/modules/routeGuard";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("punto de composición de Academy", () => {
  it("re-exporta exactamente los objetos actuales (identidad, no copia)", () => {
    expect(academy.trpcRouter).toBe(learningRouter);
    expect(academy.http.router).toBe(learningRoutes);
    expect(academy.http.guard).toBe(learningLicenseGuard);
    expect(academy.http.prefix).toBe("/api/learning");
  });

  it("el appRouter monta `learning` desde el punto de composición y conserva todos sus procedimientos", async () => {
    const { appRouter } = await import("./routers");
    const all = (appRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures;
    const own = (learningRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures;
    const mounted = Object.keys(all).filter((k) => k.startsWith("learning.")).map((k) => k.slice("learning.".length)).sort();
    expect(mounted).toEqual(Object.keys(own).sort());
    expect(mounted.length).toBeGreaterThan(50);
  }, 120_000);

  it("routers.ts y _core/index.ts solo conocen server/academy (ni routers/learning ni learningRoutes directamente)", () => {
    const routers = read("server/routers.ts");
    expect(routers).toMatch(/from "\.\/academy"/);
    expect(routers).not.toMatch(/["']\.\/routers\/learning["']/);
    const boot = read("server/_core/index.ts");
    expect(boot).toMatch(/from "\.\.\/academy"/);
    expect(boot).not.toMatch(/["']\.\.\/learningRoutes["']/);
    expect(boot).not.toMatch(/learningLicenseGuard/);
    expect(boot).toMatch(/app\.use\(academy\.http\.prefix, academy\.http\.guard\(getModuleAccess\)\);\s*\n\s*app\.use\(academy\.http\.router\);/);
  });
});
