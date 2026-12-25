/**
 * Registro central de solicitudes de Elephant Connect sobre la aplicación real del plano de control (en memoria): canal firmado
 * del Core y API de operador. Datos ficticios; no sale ninguna petición ni correo.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createControlPlaneApp } from "./api";
import { hashToken } from "./auth";
import { OperatorAuthService } from "./operatorAuth";
import { MemoryOperatorStore } from "./operatorStore";
import { MemoryTenantRegistryStore } from "../_core/tenantRegistry/memoryStore";
import { TenantRegistryService } from "../_core/tenantRegistry/service";
import { keyringFromEnv } from "../_core/tenantRegistry/crypto";
import { MemoryConnectRequestStore } from "./connectRequests";
import { CONNECT_REQUEST_PATH, signConnectOp, verifyConnectOp } from "../zadarma/connectChannel";
import { PARTNER_LINK_PATH, signPartnerLinkRequest } from "../zadarma/partnerLink";
import { PARTNER_AREA_URL } from "../../shared/zadarmaSocios";

const OPERATOR = "big-elephant";

// ─── Canal firmado y API de operador (aplicación real del plano de control, en memoria) ──

const ORIGIN = "https://crm.example.test";
const SERVICE = "service-token-bbbbbbbbbbbbbbbbbbbbbbbb";
const SECRET = "valor-ficticio-que-no-debe-salir-0000000000";
const PW = { root: "Raiz-Segura-Prado-2026!" };
let base: string;
let origin: string;
let server: http.Server;
let cookie = "";
let csrf = "";

async function call(method: string, path: string, o: { session?: boolean; bearer?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { origin: ORIGIN };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.session) { headers.cookie = cookie; headers["x-csrf-token"] = csrf; }
  if (o.bearer) headers.authorization = `Bearer ${o.bearer}`;
  const r = await fetch(`${base}${path}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}
const signed = async (token: string) => {
  const r = await fetch(origin + CONNECT_REQUEST_PATH, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ token }) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};
const submitOp = (tid = "empresa-a") => signConnectOp(SECRET, { op: "submit", tid, service: "telephony", locale: "de", name: "Ana Prueba", email: "ana@example.test" });

beforeAll(async () => {
  const ring = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
  const registryStore = new MemoryTenantRegistryStore();
  const registry = new TenantRegistryService(registryStore, () => ring);
  for (const id of ["empresa-a", "empresa-b", OPERATOR]) await registry.createTenant({ id, displayName: `Ficticia ${id}` }, { type: "operator", id: "test" });
  const operators = new OperatorAuthService(new MemoryOperatorStore());
  await operators.bootstrap({ username: "root", displayName: "Raíz", password: PW.root });
  const app = createControlPlaneApp({
    tokens: [{ id: "crm-main", sha256: hashToken(SERVICE), scopes: ["tenants:read", "tenants:write"] }],
    registry,
    reader: registryStore,
    entitlements: { listEntitlements: async () => [], grant: async () => undefined, setStatus: async () => undefined, revoke: async () => undefined },
    quotas: { listQuotas: async () => [], set: async () => undefined, remove: async () => undefined },
    platformTarget: "",
    perMinute: 10_000,
    allowedOrigins: [ORIGIN],
    operators,
    cookieSecure: false,
    supportSecret: SECRET,
    connectRequests: { store: new MemoryConnectRequestStore(), env: { ZADARMA_PARTNER_TENANT: OPERATOR } as NodeJS.ProcessEnv },
  });
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  base = `${origin}/cp/v1`;
  const r = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ username: "root", password: PW.root }) });
  csrf = ((await r.json()) as { csrfToken: string }).csrfToken;
  cookie = r.headers.get("set-cookie")!.split(";")[0]!;
}, 60_000);
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

describe("canal firmado del Core", () => {
  it("rechaza lo no firmado, otro tipo de token, otro secreto, la reutilización y empresas inexistentes", async () => {
    expect((await signed("x")).status).toBe(401);
    expect((await signed(await signPartnerLinkRequest(SECRET, "empresa-a"))).status).toBe(401);
    expect((await signed(await signConnectOp("otro-secreto-de-al-menos-32-caracteres-ficticio", { op: "submit", tid: "empresa-a", service: "telephony", locale: "es", name: null, email: null }))).status).toBe(401);
    expect((await signed(await submitOp("no-existe"))).status).toBe(404);
    const t = await submitOp();
    expect((await signed(t)).status).toBe(201);
    expect((await signed(t)).status).toBe(409);
    // El token de solicitud tampoco vale en el canal del enlace de socio
    const r = await fetch(origin + PARTNER_LINK_PATH, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ token: t }) });
    expect(r.status).toBe(401);
  });

  it("pedirlo otra vez devuelve la misma solicitud abierta (200) y otra empresa tiene la suya", async () => {
    const first = await signed(await submitOp("empresa-b"));
    expect(first.status).toBe(201);
    const second = await signed(await submitOp("empresa-b"));
    expect(second.status).toBe(200);
    expect(second.body.id).toBe(first.body.id);
    expect(second.body.created).toBe(false);
  });

  it("solo la empresa operadora comunica hechos, y solo los de empresas con solicitud", async () => {
    const mk = (by: string, tid: string) => signConnectOp(SECRET, { op: "sync", tid, service: "telephony", by, facts: { registrationFiled: true, confirmed: true } });
    expect((await signed(await mk("empresa-b", "empresa-a"))).status).toBe(403);
    expect((await signed(await mk(OPERATOR, "empresa-a"))).status).toBe(200);
    expect((await signed(await mk(OPERATOR, OPERATOR))).status).toBe(404);
  });

  it("la verificación solo acepta claves de hechos conocidas con true, false o null", async () => {
    const forged = await signConnectOp(SECRET, { op: "sync", tid: "empresa-a", service: "telephony", by: OPERATOR, facts: { confirmed: "si" as never } });
    expect(await verifyConnectOp(forged, SECRET)).toBeNull();
  });
});

describe("API de operador", () => {
  it("exige sesión para leer y una persona para cambiar", async () => {
    expect((await call("GET", "/connect-requests")).status).toBe(401);
    expect((await call("GET", "/connect-requests", { session: true })).status).toBe(200);
    // Un token de servicio puede leer, pero no cambiar: hace falta una persona
    expect((await call("GET", "/connect-requests", { bearer: SERVICE })).status).toBe(200);
    const list = (await call("GET", "/connect-requests", { session: true })).body;
    expect(list.officialAreaUrl).toBe(PARTNER_AREA_URL);
    const id = list.requests.find((r: { tenantId: string }) => r.tenantId === "empresa-a").id;
    expect((await call("POST", `/connect-requests/${id}/status`, { bearer: SERVICE, body: { status: "in_progress" } })).body.error).toBe("operator_session_required");
  });

  it("gestiona estado, responsable, notas y pasos, filtra por empresa y devuelve el recorrido con verificación", async () => {
    const list = (await call("GET", "/connect-requests?tenantId=empresa-a", { session: true })).body.requests;
    expect(list.map((r: { tenantId: string }) => r.tenantId)).toEqual(["empresa-a"]);
    const id = list[0].id;
    expect((await call("POST", `/connect-requests/${id}/assign`, { session: true, body: { assignee: "Vera Ventas" } })).status).toBe(200);
    expect((await call("POST", `/connect-requests/${id}/items`, { session: true, body: { kind: "action", text: "Llamar al cliente" } })).status).toBe(200);
    expect((await call("POST", `/connect-requests/${id}/steps`, { session: true, body: { step: "recharge", by: "operator" } })).status).toBe(400);
    const v = await call("POST", `/connect-requests/${id}/steps`, { session: true, body: { step: "number_order", by: "client" } });
    expect(v.status).toBe(200);
    expect(v.body.steps.map((s: { verification: string }) => s.verification)).toEqual(["client", "api", "api", "api", "client", "operator", "api", "client"]);
    expect(v.body.request.status).toBe("requested");
    const st = await call("POST", `/connect-requests/${id}/status`, { session: true, body: { status: "in_progress" } });
    expect(st.body.request.status).toBe("in_progress");
    expect((await call("POST", `/connect-requests/${id}/status`, { session: true, body: { status: "in_progress" } })).status).toBe(409);
    expect((await call("GET", "/connect-requests/999999", { session: true })).status).toBe(404);
    expect((await call("POST", `/connect-requests/${id}/status`, { session: true, body: { status: "inventado" } })).status).toBe(400);
  });
});
