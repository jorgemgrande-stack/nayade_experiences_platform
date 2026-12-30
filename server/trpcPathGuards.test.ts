/**
 * Los guardianes de `/api/trpc` deben leer el nombre del procedimiento igual que el adaptador de tRPC (último segmento de la
 * ruta, decodificado): cualquier forma de escribir la ruta que tRPC ejecute tiene que pasar por la misma comprobación.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { initTRPC } from "@trpc/server";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { CapabilityAccess } from "./_core/capabilities/access";
import { capabilityRouteGuard } from "./_core/capabilities/routeGuard";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import { moduleRouteGuard } from "./_core/modules/routeGuard";
import { classifyTrpcPath } from "./_core/publicEndpointGuards";
import { runWithTenant } from "./_core/tenant";

const t = initTRPC.create();
const appRouter = t.router({
  knowledge: t.router({ list: t.procedure.query(() => "datos") }),
  hotel: t.router({ list: t.procedure.query(() => "datos") }),
});

/** Formas de escribir `ns.list` que el adaptador de tRPC ejecuta como `ns.list`. */
const spellings = (ns: string) => {
  const encodedFirst = `%${ns.charCodeAt(0).toString(16)}${ns.slice(1)}`;
  return [`${ns}.list`, `${ns}%2Elist`, `${encodedFirst}.list`, `x/${ns}.list`, `x/y/${ns}%2Elist`, `/${ns}.list`, `${ns}.list#x`];
};

let server: http.Server;
beforeAll(async () => {
  const access = new CapabilityAccess(new MemoryCapabilityStore(), { enforce: true });
  const modules = { isModuleAvailable: async () => false } as never;
  const app = express();
  app.use("/api/trpc", (_req, _res, next) => runWithTenant("empresa-a", () => next()));
  app.use("/api/trpc", moduleRouteGuard(() => modules, { hotel: "hotel" }));
  app.use("/api/trpc", capabilityRouteGuard(() => access, { knowledge: "knowledge" }));
  app.use("/api/trpc", createExpressMiddleware({ router: appRouter }));
  server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
});
afterAll(() => new Promise((r) => server.close(r)));

/** Petición sin normalizar la ruta (fetch la reescribiría). */
const call = (path: string) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, path: `/api/trpc/${path}` }, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      })
      .on("error", reject);
  });

describe("guardianes de licencia: misma lectura de la ruta que tRPC", () => {
  it.each([...spellings("knowledge"), ...spellings("hotel")])("sin licencia no se ejecuta: %s", async (path) => {
    const r = await call(path);
    expect(r.body).not.toContain("datos");
    expect(r.status).not.toBe(200);
  });
});

describe("límite de peticiones públicas: misma lectura de la ruta que tRPC", () => {
  it.each(["/public.submitLead", "/public%2EsubmitLead", "/x/public.submitLead", "/x/y/public%2EsubmitLead"])("cuenta %s", (path) => {
    expect(classifyTrpcPath(path).form).toBe(1);
  });
});

describe("peticiones equivalentes sin `path` (ruta de agentes de Studio)", () => {
  it("el guardián sigue leyendo el procedimiento de `url`", async () => {
    const access = new CapabilityAccess(new MemoryCapabilityStore(), { enforce: true });
    let status = 200;
    const res = { status: (s: number) => ((status = s), res), json: () => res } as never;
    await runWithTenant("empresa-a", () =>
      capabilityRouteGuard(() => access, { knowledge: "knowledge" })({ method: "GET", url: "/knowledge.list" } as never, res, () => undefined) as unknown as Promise<void>);
    expect(status).toBe(403);
  });
});
