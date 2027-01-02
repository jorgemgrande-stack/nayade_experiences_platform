import { describe, expect, it, vi } from "vitest";
import { apexRedirectMiddleware } from "./_core/tenantRegistry/apexRedirect";

const domains = [
  { domain: "cliente.es", status: "active", isPrimary: false },
  { domain: "www.cliente.es", status: "active", isPrimary: true },
];
async function run(o: { host: string; url?: string; method?: string; list?: typeof domains; kind?: string; fail?: boolean }) {
  const res = { redirect: vi.fn() };
  const next = vi.fn();
  const mw = apexRedirectMiddleware({
    resolver: { resolveHost: async () => ({ kind: o.kind ?? "resolved", tenant: { tenantId: "t1" } }) as never },
    listDomains: async () => { if (o.fail) throw new Error("x"); return o.list ?? domains; },
  });
  await mw({ method: o.method ?? "GET", headers: { host: o.host }, originalUrl: o.url ?? "/" } as never, res as never, next);
  return { res, next };
}

describe("dominio raíz a www", () => {
  it("301 conservando ruta y parámetros", async () => {
    const { res, next } = await run({ host: "Cliente.es:443", url: "/es/cursos?a=1&b=2" });
    expect(res.redirect).toHaveBeenCalledWith(301, "https://www.cliente.es/es/cursos?a=1&b=2");
    expect(next).not.toHaveBeenCalled();
  });
  it("una ruta que empieza por // no cambia de host", async () => {
    const { res } = await run({ host: "cliente.es", url: "//otro.example/x" });
    expect(res.redirect).toHaveBeenCalledWith(301, "https://www.cliente.es//otro.example/x");
  });
  it.each([
    ["www no redirige", { host: "www.cliente.es" }],
    ["POST no redirige", { host: "cliente.es", method: "POST" }],
    ["host desconocido", { host: "cliente.es", kind: "unknown_domain" }],
    ["sin principal www", { host: "cliente.es", list: [{ domain: "cliente.es", status: "active", isPrimary: true }] }],
    ["www no activo", { host: "cliente.es", list: [{ domain: "www.cliente.es", status: "disabled", isPrimary: true }] }],
    ["fallo del registro", { host: "cliente.es", fail: true }],
  ])("%s", async (_n, o) => {
    const { res, next } = await run(o);
    expect(res.redirect).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledOnce();
  });
});
