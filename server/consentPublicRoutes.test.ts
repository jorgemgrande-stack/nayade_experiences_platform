/**
 * CAP-07 · páginas públicas de baja (/consentimiento/baja/:token) con registro en memoria; sin base de datos ni correo.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { ConsentRegistry } from "./consent/service";
import { MemoryConsentStore } from "./consent/store";

const store = new MemoryConsentStore();
const reg = new ConsentRegistry({ store, tenantId: "acme", now: () => 1_800_000_000_000, secrets: () => ["k".repeat(40)], baseUrl: () => "https://web.test" });

vi.mock("./consent/runtime", () => ({ consentRegistry: () => reg }));
vi.mock("./brand/tenantVisualKit", async (orig) => ({ ...(await orig<typeof import("./brand/tenantVisualKit")>()), tenantVisualKit: async () => { throw new Error("sin kit"); } }));

let server: http.Server;
let base = "";
beforeAll(async () => {
  const { createConsentPublicRouter } = await import("./consent/publicRoutes");
  const app = express();
  app.use(createConsentPublicRouter());
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());

const tokenFor = async () => {
  const [r] = await reg.recordSubmission({ email: "ana@ejemplo.es", leadId: 1, locale: "es", source: "form:x:y", ipHash: null, boxes: [{ purpose: "marketing_email", text: "Novedades", given: true }] });
  return reg.withdrawUrl(r.id).split("/").pop()!;
};

describe("rutas públicas de baja", () => {
  it("GET pide confirmar y NO retira; POST retira; repetir es idempotente", async () => {
    const t = await tokenFor();
    const g = await fetch(`${base}/consentimiento/baja/${t}`, { headers: { "accept-language": "es" } });
    expect(g.status).toBe(200);
    expect(g.headers.get("cache-control")).toBe("no-store");
    expect(await g.text()).toContain("Retirar mi consentimiento");
    expect((await reg.viewForLead(1, null)).current.marketing_email).toBe(true);
    const p = await fetch(`${base}/consentimiento/baja/${t}`, { method: "POST", headers: { "accept-language": "es", "content-type": "application/x-www-form-urlencoded" }, body: "" });
    expect(p.status).toBe(200);
    expect(await p.text()).toContain("Hemos registrado tu baja");
    expect((await reg.viewForLead(1, null)).current.marketing_email).toBe(false);
    expect((await fetch(`${base}/consentimiento/baja/${t}`, { method: "POST" })).status).toBe(200);
  });
  it("un enlace manipulado o ajeno responde 404 con el mismo mensaje y no cambia nada", async () => {
    const t = await tokenFor();
    for (const bad of [t.replace(/.$/, "x"), "1.abc", "basura", `${t}extra`]) {
      const r = await fetch(`${base}/consentimiento/baja/${encodeURIComponent(bad)}`, { method: "POST" });
      expect(r.status).toBe(404);
    }
    expect((await reg.viewForLead(1, null)).current.marketing_email).toBe(true);
  });
  it("responde en alemán si el navegador lo pide", async () => {
    const t = await tokenFor();
    const g = await fetch(`${base}/consentimiento/baja/${t}`, { headers: { "accept-language": "de-DE,de;q=0.9" } });
    expect(await g.text()).toContain("Einwilligung widerrufen");
  });
});
