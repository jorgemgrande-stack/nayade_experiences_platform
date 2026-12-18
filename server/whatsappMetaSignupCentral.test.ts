/**
 * «Conectar con Meta» · origen central (connect.bigelephant.es): solo el host central sirve la ventana, el estado firmado
 * decide a qué panel vuelve el resultado, las empresas no se mezclan y el host de entrada de las empresas
 * (app.bigelephant.es) no cambia. Express real, sin red de Meta y con datos ficticios.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { metaPlatform, readState, signState, signupCentralHost } from "./whatsappCloud/metaSignup";
import { createMetaSignupCentralRouter, metaSignupCentralFromEnv } from "./whatsappCloud/metaSignupPage";

const CENTRAL = "connect.bigelephant.es";
const ENV = {
  ES_WA_APP_ID: "1464212632537578",
  ES_WA_APP_SECRET: "a".repeat(32),
  ES_WA_SIGNUP_CONFIG_ID: "1091354633916833",
  ES_WA_SIGNUP_TENANTS: "17,21",
  ES_WA_SIGNUP_ORIGIN: `https://${CENTRAL}`,
};
const PLATFORM = metaPlatform(ENV)!;

let server: http.Server;
let port = 0;
let reached: string[] = [];

/** Petición con la cabecera Host que se quiera (la pasarela conserva el Host original hacia el Core). */
const get = (host: string, path: string, method = "GET") =>
  new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path, method, headers: { host } }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text }));
    });
    req.on("error", reject);
    req.end();
  });
const open = (host: string, state: string) => get(host, `/api/whatsapp/conectar?state=${encodeURIComponent(state)}`);
const stateOf = (tenantId: string, returnOrigin: string) => signState(PLATFORM, { tenantId, userId: 5, returnOrigin }, new Date());
const cfgIn = (html: string) => JSON.parse(/var cfg=(\{.*?\}), code=null/s.exec(html)![1]) as Record<string, unknown>;

beforeAll(async () => {
  const app = express();
  // Lo que ya existe antes de este router: el acceso centralizado de app.bigelephant.es (simulado) y, después, la resolución de empresa
  app.get("/api/central/ping", (req, res, next) => (req.headers.host === "app.bigelephant.es" ? void res.json({ central: true }) : next("router")));
  app.use(createMetaSignupCentralRouter({ host: CENTRAL, platform: () => PLATFORM }));
  app.use((req, res) => {
    reached.push(`${req.headers.host}${req.path}`);
    res.status(404).type("text/plain").send("Not found");
  });
  server = await new Promise<http.Server>((r) => {
    const s = app.listen(0, "127.0.0.1", () => r(s));
  });
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("origen central de «Conectar con Meta»", () => {
  it("el host sale de ES_WA_SIGNUP_ORIGIN y solo existe con la app de Meta configurada", () => {
    expect(signupCentralHost(PLATFORM)).toBe(CENTRAL);
    expect(metaSignupCentralFromEnv(ENV)?.host).toBe(CENTRAL);
    expect(metaSignupCentralFromEnv({ ...ENV, ES_WA_SIGNUP_ORIGIN: "" })).toBeNull();
    expect(metaSignupCentralFromEnv({ ...ENV, ES_WA_SIGNUP_ORIGIN: "http://connect.bigelephant.es" })).toBeNull();
    expect(metaSignupCentralFromEnv({ ...ENV, ES_WA_SIGNUP_ORIGIN: "https://connect.bigelephant.es/ruta" })).toBeNull();
    expect(metaSignupCentralFromEnv({ ...ENV, ES_WA_APP_SECRET: "" })).toBeNull();
    expect(metaSignupCentralFromEnv({})).toBeNull();
  });

  it("en el host central sirve la ventana con el estado válido, sin caché y con CSP cerrada", async () => {
    const r = await open(CENTRAL, stateOf("17", "https://empresa-a.app.bigelephant.es"));
    expect(r.status).toBe(200);
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(r.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(r.text).toContain("Conectar con Meta");
    expect(r.text).not.toContain(ENV.ES_WA_APP_SECRET);
  });

  it("validación del origen: solo atiende en el host central; en cualquier otro la petición sigue su curso", async () => {
    reached = [];
    const state = stateOf("17", "https://empresa-a.app.bigelephant.es");
    for (const host of ["app.bigelephant.es", "empresa-a.app.bigelephant.es", "connect.bigelephant.es.evil.test", "evil.test", "bigelephant.es", "otro.example"]) {
      const r = await open(host, state);
      expect(r.status, host).toBe(404);
      expect(r.text, host).toBe("Not found");
    }
    expect(reached).toHaveLength(6);
    // el host central con mayúsculas y puerto se normaliza igual
    expect((await open("CONNECT.BigElephant.es:443", state)).status).toBe(200);
  });

  it("solo GET en la ruta exacta: otras rutas y métodos del host central no se atienden", async () => {
    reached = [];
    for (const [p, m] of [["/api/whatsapp/webhook", "GET"], ["/api/whatsapp/conectar/otra", "GET"], ["/", "GET"], ["/readyz", "GET"], ["/api/central/login", "POST"], ["/api/whatsapp/conectar?state=x", "POST"]] as const) {
      expect((await get(CENTRAL, p, m)).status, `${m} ${p}`).toBe(404);
    }
    expect(reached).toHaveLength(6);
  });

  it("state: falso, manipulado, de otra app, caducado o ausente no cargan nada de Meta", async () => {
    const good = stateOf("17", "https://empresa-a.app.bigelephant.es");
    const [body, sig] = good.split(".");
    const forgedBody = Buffer.from(JSON.stringify({ tenantId: "21", userId: 5, returnOrigin: "https://evil.test", expiresAt: Date.now() + 60_000 })).toString("base64url");
    const otherApp = signState(metaPlatform({ ...ENV, ES_WA_APP_SECRET: "b".repeat(32) })!, { tenantId: "17", userId: 5, returnOrigin: "https://empresa-a.app.bigelephant.es" }, new Date());
    const expired = signState(PLATFORM, { tenantId: "17", userId: 5, returnOrigin: "https://empresa-a.app.bigelephant.es" }, new Date(Date.now() - 31 * 60_000));
    for (const bad of ["falso.estado", `${forgedBody}.${sig}`, `${body}.${sig}x`, otherApp, expired, "", `${good}.extra`]) {
      const r = await open(CENTRAL, bad);
      expect(r.status, bad.slice(0, 20)).toBe(400);
      expect(r.text).toContain("El enlace ha caducado");
      expect(r.text).not.toContain("connect.facebook.net");
    }
    expect((await get(CENTRAL, "/api/whatsapp/conectar")).status).toBe(400);
    expect(readState(PLATFORM, expired)).toBeNull();
  });

  it("postMessage: cada ventana devuelve el resultado solo al panel de su propio estado; dos empresas no se mezclan", async () => {
    const a = await open(CENTRAL, stateOf("17", "https://empresa-a.app.bigelephant.es"));
    const b = await open(CENTRAL, stateOf("21", "https://panel.empresa-b.example"));
    expect(cfgIn(a.text).returnOrigin).toBe("https://empresa-a.app.bigelephant.es");
    expect(cfgIn(b.text).returnOrigin).toBe("https://panel.empresa-b.example");
    expect(a.text).not.toContain("empresa-b");
    expect(b.text).not.toContain("empresa-a");
    // el resultado va a un origen concreto, nunca a «*»
    expect(a.text).toContain("window.opener.postMessage(data,cfg.returnOrigin)");
    expect(a.text).not.toMatch(/postMessage\([^)]*['"]\*['"]/);
    // solo se acepta lo que llega del SDK de Facebook
    expect(a.text).toContain("facebook.com");
    // la ventana no lleva datos de empresa ni secretos: solo app, configuración, versión, destino y tipo de mensaje
    expect(Object.keys(cfgIn(a.text)).sort()).toEqual(["appId", "configId", "returnOrigin", "type", "version"]);
  });

  it("app.bigelephant.es no cambia: sigue atendiendo su acceso centralizado y no sirve la ventana de Meta", async () => {
    const c = await get("app.bigelephant.es", "/api/central/ping");
    expect(c.status).toBe(200);
    expect(JSON.parse(c.text)).toEqual({ central: true });
    expect((await get(CENTRAL, "/api/central/ping")).status).toBe(404);
    expect((await open("app.bigelephant.es", stateOf("17", "https://empresa-a.app.bigelephant.es"))).status).toBe(404);
  });
});
