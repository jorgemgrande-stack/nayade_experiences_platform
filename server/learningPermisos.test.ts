/**
 * Elephant Academy · Fase 2B (permisos y seguridad): matriz roles × operaciones SIN base de datos (dobles en memoria).
 * Cubre: `learning.manage` (explícito/implícito/ausente), licencia por capacidad en solo lectura, aislamiento por empresa,
 * cobertura de TODAS las mutaciones de `learning.admin.*` y las subidas REST. Ninguna activa LEARNING_LICENSE_ENFORCED.
 * La prueba de punta a punta con MySQL está en learningPermisos.mysql.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { runWithTenant } from "./_core/tenant";
import type { CapabilityGrant } from "./_core/capabilities/model";

type Rbac = { perms: string[] | "throw"; roleKeys: string[] };
const world = {
  rbac: new Map<number, Rbac>(),
  grants: new Map<string, CapabilityGrant[]>(), // por empresa
  listFails: false,
  session: null as null | { id: number; role: string; isActive?: boolean },
};
const now = Date.now();
const grant = (tenantId: string, status: CapabilityGrant["status"], validUntil: number | null = null): CapabilityGrant => ({ tenantId, capabilityId: "learning", siteId: "", status, validUntil, source: "subscription:t", updatedAt: now, updatedBy: "t" });

vi.mock("./_core/rbac", () => ({
  getUserPermissions: async (id: number, role?: string) => {
    const r = world.rbac.get(id);
    if (!r) return role === "admin" ? ["settings.manage"] : [];
    if (r.perms === "throw") throw new Error("RBAC no disponible");
    return r.perms;
  },
  getUserRoles: async (id: number) => (world.rbac.get(id)?.roleKeys ?? []).map((key, i) => ({ id: i + 1, key, name: key, isLegacy: false })),
  checkRbacOrLegacy: async (id: number, role: string, key: string, fallback: string[]) => {
    const r = world.rbac.get(id);
    if (!r) return key === "settings.manage" ? role === "admin" : false;
    if (r.perms === "throw") return fallback.includes(role);
    return r.perms.includes(key);
  },
}));
vi.mock("./_core/capabilities/access", () => ({
  getCapabilityAccess: () => ({
    list: async (t: string) => {
      if (world.listFails) throw new Error("registro caído");
      return world.grants.get(t) ?? [];
    },
    currentTime: () => now,
  }),
}));
vi.mock("./_core/expressAuth", () => ({ resolveSessionUser: async () => world.session }));
vi.mock("./learningMaterials", () => ({ stageFile: vi.fn(async () => ({ fileId: 1, duplicateOf: null })), previewFile: async () => null }));
// Cuerpo de las subidas: dobles que cuentan llamadas, para probar que se ALCANZA (200) o NO (0 llamadas)
const bodyCalls = { putFile: 0, db: 0 };
vi.mock("./_core/files/service", async (orig) => ({
  ...(await orig<typeof import("./_core/files/service")>()),
  objectStorageEnabled: () => true,
  fileService: () => ({ putFile: async () => { bodyCalls.putFile++; return { objectId: "o1", contentType: "application/pdf" }; }, meta: { usedBytes: async () => 0 } }),
}));
vi.mock("./_core/files/limits", async (orig) => ({ ...(await orig<typeof import("./_core/files/limits")>()), learningStorageLimit: async () => ({ limitGb: 25 }) as never }));
vi.mock("./learningDb", async (orig) => ({ ...(await orig<typeof import("./learningDb")>()), attachResourceFile: vi.fn(async () => ({ resourceId: 1, duplicateOf: null })) }));
vi.mock("./db", async (orig) => ({ ...(await orig<typeof import("./db")>()), getDb: async () => { bodyCalls.db++; return { execute: async () => [[{ kind: "pdf" }]] } as never; } }));

import { authorizeLearningWrite, hasLearningManage, learningWriteMiddleware } from "./learningAccess";

beforeEach(() => {
  process.env.TENANT_MODE = "multi";
  world.rbac.clear();
  world.grants.clear();
  world.listFails = false;
  world.session = null;
  bodyCalls.putFile = 0;
  bodyCalls.db = 0;
});
afterEach(() => {
  delete process.env.TENANT_MODE;
  delete process.env.LEARNING_LICENSE_ENFORCED;
});

const inTenant = <T,>(t: string, fn: () => Promise<T>) => runWithTenant(t, fn);
const ADMIN = { id: 1, role: "admin" };
/* eslint-disable @typescript-eslint/no-explicit-any */

describe("learning.manage: quién lo tiene", () => {
  it("administración heredada sin roles RBAC: implícito (Quantum hoy)", async () => {
    expect(await hasLearningManage(ADMIN)).toBe(true);
  });
  it("rol RBAC admin: implícito, aunque users.role sea otro", async () => {
    world.rbac.set(2, { perms: ["settings.manage"], roleKeys: ["admin"] });
    expect(await hasLearningManage({ id: 2, role: "user" })).toBe(true);
  });
  it("rol RBAC con settings.manage pero SIN learning.manage: no", async () => {
    world.rbac.set(3, { perms: ["settings.manage", "crm.view"], roleKeys: ["gestor"] });
    expect(await hasLearningManage({ id: 3, role: "agente" })).toBe(false);
  });
  it("rol RBAC con learning.manage explícito: sí (LATENTE: hoy el permiso no está sembrado, solo alcanzable cuando se siembre)", async () => {
    world.rbac.set(4, { perms: ["learning.manage"], roleKeys: ["formacion"] });
    expect(await hasLearningManage({ id: 4, role: "agente" })).toBe(true);
  });
  it("admin heredado con un rol RBAC limitado asignado: no (manda RBAC, como en settings.manage)", async () => {
    world.rbac.set(5, { perms: ["crm.view"], roleKeys: ["solo-crm"] });
    expect(await hasLearningManage({ id: 5, role: "admin" })).toBe(false);
  });
  it("fallo transitorio de getUserRoles (devuelve [] sin error) con un rol limitado asignado: NO abre (falla cerrado)", async () => {
    // permisos responden (rol «solo-crm», sin settings.manage) pero la lista de roles llega vacía, como cuando getUserRoles traga un error
    expect(await hasLearningManage({ id: 8, role: "admin" }, { permissions: async () => ["crm.view"], roles: async () => [] })).toBe(false);
    // el admin heredado sin roles RBAC (con settings.manage) sigue pudiendo
    expect(await hasLearningManage({ id: 8, role: "admin" }, { permissions: async () => ["settings.manage"], roles: async () => [] })).toBe(true);
  });
  it("RBAC no disponible: respaldo heredado (admin sí; el resto no)", async () => {
    world.rbac.set(6, { perms: "throw", roleKeys: [] });
    world.rbac.set(7, { perms: "throw", roleKeys: [] });
    expect(await hasLearningManage({ id: 6, role: "admin" })).toBe(true);
    expect(await hasLearningManage({ id: 7, role: "readonly" })).toBe(false);
    expect(await hasLearningManage({ id: 7, role: "user" })).toBe(false);
  });
});

describe("licencia por capacidad en solo lectura", () => {
  it("sin licencia por capacidad (Quantum, licencia por módulo): escribe", async () => {
    expect(await inTenant("quantum", () => authorizeLearningWrite(ADMIN))).toEqual({ allowed: true });
  });
  it("activa: escribe", async () => {
    world.grants.set("quantum", [grant("quantum", "active")]);
    expect((await inTenant("quantum", () => authorizeLearningWrite(ADMIN))).allowed).toBe(true);
  });
  for (const status of ["read_only", "suspended", "cancelled", "contracted", "pending_setup"] as const) {
    it(`${status}: no escribe`, async () => {
      world.grants.set("con", [grant("con", status)]);
      const v = await inTenant("con", () => authorizeLearningWrite(ADMIN));
      expect(v).toMatchObject({ allowed: false, reason: "license_read_only" });
    });
  }
  it("solo lectura vencida o activa caducada: no escribe", async () => {
    world.grants.set("v1", [grant("v1", "read_only", now - 1000)]);
    world.grants.set("v2", [grant("v2", "active", now - 1000)]);
    expect((await inTenant("v1", () => authorizeLearningWrite(ADMIN))).allowed).toBe(false);
    expect((await inTenant("v2", () => authorizeLearningWrite(ADMIN))).allowed).toBe(false);
  });
  it("registro caído: sin LEARNING_LICENSE_ENFORCED no cambia nada; con ella se cierra", async () => {
    world.listFails = true;
    expect((await inTenant("x", () => authorizeLearningWrite(ADMIN))).allowed).toBe(true);
    process.env.LEARNING_LICENSE_ENFORCED = "1";
    expect(await inTenant("x", () => authorizeLearningWrite(ADMIN))).toMatchObject({ allowed: false, reason: "license_unverifiable" });
  });
  it("modo single: no hay licencias por capacidad", async () => {
    process.env.TENANT_MODE = "single";
    world.grants.set("default", [grant("default", "read_only")]);
    expect((await authorizeLearningWrite(ADMIN)).allowed).toBe(true);
  });
});

describe("middleware tRPC: solo las mutaciones", () => {
  const mw = (type: string, user = ADMIN) => learningWriteMiddleware({ ctx: { user }, type, next: async () => "pasa" });
  it("consultas pasan aunque la licencia esté en solo lectura o falte learning.manage", async () => {
    world.grants.set("con", [grant("con", "read_only")]);
    world.rbac.set(3, { perms: ["settings.manage"], roleKeys: ["gestor"] });
    expect(await inTenant("con", () => mw("query"))).toBe("pasa");
    expect(await inTenant("con", () => mw("query", { id: 3, role: "agente" }))).toBe("pasa");
  });
  it("mutación sin learning.manage: FORBIDDEN", async () => {
    world.rbac.set(3, { perms: ["settings.manage"], roleKeys: ["gestor"] });
    await expect(inTenant("q", () => mw("mutation", { id: 3, role: "agente" }))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("mutación con licencia en solo lectura: FORBIDDEN; en otra empresa: pasa", async () => {
    world.grants.set("con", [grant("con", "read_only")]);
    await expect(inTenant("con", () => mw("mutation"))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await inTenant("otra", () => mw("mutation"))).toBe("pasa");
  });
});

describe("router learning: TODAS las mutaciones de administración quedan protegidas", () => {
  const ctxFor = (user: object) => ({ user: { loginMethod: "local", ...user }, req: {}, res: {} }) as any;
  it("con licencia en solo lectura, cada learning.admin.* que muta responde FORBIDDEN", async () => {
    const { learningRouter } = await import("./routers/learning");
    const procs = (learningRouter as any)._def.procedures as Record<string, any>;
    const muts = Object.keys(procs).filter((k) => k.startsWith("admin.") && procs[k]._def.type === "mutation");
    expect(muts.length).toBeGreaterThan(30);
    world.grants.set("con", [grant("con", "read_only")]);
    const caller: any = learningRouter.createCaller(ctxFor({ id: 1, role: "admin" }));
    const leaks: string[] = [];
    bodyCalls.db = 0;
    await inTenant("con", async () => {
      for (const name of muts) {
        const fn = name.split(".").reduce((o: any, k) => o[k], caller);
        const err = await fn({}).then(() => null, (e: any) => e);
        // FORBIDDEN POR LA GUARDA DE LICENCIA (su mensaje), no por otro motivo
        if (err?.code !== "FORBIDDEN" || !String(err?.message).includes("solo lectura")) leaks.push(`${name}:${err?.code}:${String(err?.message).slice(0, 40)}`);
      }
    });
    expect(leaks).toEqual([]);
    // y ningún cuerpo de mutación llegó a ejecutarse (ninguna toca la BD sin pasar antes por getDb)
    expect(bodyCalls.db).toBe(0);
  });
  it("licencia activa: la guarda deja pasar (el error ya es de validación de entrada)", async () => {
    const { learningRouter } = await import("./routers/learning");
    world.grants.set("act", [grant("act", "active")]);
    const caller: any = learningRouter.createCaller(ctxFor({ id: 1, role: "admin" }));
    const err = await inTenant("act", () => caller.admin.authoring.createCourse({}).then(() => null, (e: any) => e));
    expect(err?.code).toBe("BAD_REQUEST");
  });
  it("el rol readonly, el agente y el alumno no administran (defensa previa)", async () => {
    const { learningRouter } = await import("./routers/learning");
    for (const role of ["readonly", "agente", "user"]) {
      const caller: any = learningRouter.createCaller(ctxFor({ id: 9, role }));
      await expect(inTenant("act", () => caller.admin.authoring.createCourse({ title: "x" }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });
  it("rol con settings.manage sin learning.manage: mutación no; consulta no recibe FORBIDDEN", async () => {
    const { learningRouter } = await import("./routers/learning");
    world.rbac.set(3, { perms: ["settings.manage"], roleKeys: ["gestor"] });
    const caller: any = learningRouter.createCaller(ctxFor({ id: 3, role: "agente" }));
    await expect(inTenant("act", () => caller.admin.authoring.createCourse({ title: "x" }))).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("learning.manage") });
    const q = await inTenant("act", async () => (await caller.admin.rules().then(() => null, (e: any) => e))?.code);
    expect(q).not.toBe("FORBIDDEN");
  });
  it("el alumno conserva sus procedimientos aunque la licencia esté en solo lectura", async () => {
    const { learningRouter } = await import("./routers/learning");
    world.grants.set("con", [grant("con", "read_only")]);
    const procs = (learningRouter as any)._def.procedures as Record<string, any>;
    expect(Object.keys(procs)).toEqual(expect.arrayContaining(["my.courses", "my.course", "my.lesson", "my.progress", "my.activate"]));
    const caller: any = learningRouter.createCaller(ctxFor({ id: 50, role: "user" }));
    const err = await inTenant("con", () => caller.my.progress({}).then(() => null, (e: any) => e));
    expect(err?.code).toBe("BAD_REQUEST"); // validación de entrada: llega al procedimiento, sin FORBIDDEN de licencia ni de permisos
  });
});

describe("REST: subidas de materiales", () => {
  async function serve() {
    const router = (await import("./learningRoutes")).default;
    const app = express();
    app.use((req, _res, next) => runWithTenant(String(req.headers["x-test-tenant"] ?? "act"), () => next()));
    app.use(router);
    const server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    const post = (path: string, tenant: string) =>
      new Promise<number>((resolve, reject) => {
        const body = '--b\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4\r\n--b--\r\n';
        const rq = http.request({ host: "127.0.0.1", port, path, method: "POST", headers: { "x-test-tenant": tenant, "content-type": "multipart/form-data; boundary=b", "content-length": Buffer.byteLength(body) } }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode ?? 0)); });
        rq.on("error", reject);
        rq.end(body);
      });
    return { post, close: async () => { server.closeAllConnections(); await new Promise<void>((r) => server.close(() => r())); } };
  }
  const paths = ["/api/learning/upload/1", "/api/learning/materials/1/stage"];

  it("sin sesión 401; alumno/readonly/agente 403; admin pasa; admin con RBAC limitado 403; solo lectura 403", async () => {
    const s = await serve();
    try {
      for (const p of paths) {
        bodyCalls.putFile = 0;
        world.session = null;
        expect(await s.post(p, "act"), `anónimo ${p}`).toBe(401);
        for (const role of ["user", "readonly", "agente"]) {
          world.session = { id: 20, role };
          expect(await s.post(p, "act"), `${role} ${p}`).toBe(403);
        }
        world.session = { id: 1, role: "admin" };
        expect(await s.post(p, "act"), `admin ${p}`).toBe(200);
        expect(bodyCalls.putFile).toBeGreaterThan(0);
        world.rbac.set(5, { perms: ["crm.view"], roleKeys: ["solo-crm"] });
        world.session = { id: 5, role: "admin" };
        expect(await s.post(p, "act"), `admin limitado ${p}`).toBe(403);
        world.rbac.clear();
        const before = bodyCalls.putFile;
        world.grants.set("con", [grant("con", "read_only")]);
        world.session = { id: 1, role: "admin" };
        expect(await s.post(p, "con"), `solo lectura ${p}`).toBe(403);
        expect(bodyCalls.putFile, "la subida denegada no llegó a almacenar").toBe(before);
        expect(await s.post(p, "otra"), `otra empresa ${p}`).toBe(200);
        world.grants.clear();
      }
    } finally {
      await s.close();
    }
  });
});
