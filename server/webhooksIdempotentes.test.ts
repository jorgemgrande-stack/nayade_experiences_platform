import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import http from "http";
import type { AddressInfo } from "net";

// Reproduce la entrega duplicada de Vapi y GHL sin webhooks ni asistentes reales: BD simulada en memoria.
const state = vi.hoisted(() => ({ settings: new Map<string, string>(), leads: 0, quotes: 0, docNumbers: 0, clients: 0 }));

const pool = vi.hoisted(() => ({
  execute: async (sql: string, params: any[] = []) => {
    if (/INSERT IGNORE INTO site_settings/.test(sql)) {
      if (state.settings.has(params[0])) return [{ affectedRows: 0 }];
      state.settings.set(params[0], params[1]); return [{ affectedRows: 1 }];
    }
    if (/UPDATE site_settings SET/.test(sql)) { state.settings.set(params[1], params[0]); return [{ affectedRows: 1 }]; }
    if (/DELETE FROM site_settings/.test(sql)) { state.settings.delete(params[0]); return [{ affectedRows: 1 }]; }
    if (/FROM site_settings WHERE `key` = 'vapiWebhookSecret'/.test(sql)) return [[]];
    if (/SELECT `value` FROM site_settings WHERE `key` = \?/.test(sql)) { const v = state.settings.get(params[0]); return [v === undefined ? [] : [{ value: v }]]; }
    if (/INSERT IGNORE INTO clients/.test(sql)) { state.clients++; return [{ affectedRows: 1 }]; }
    return [[]];
  },
}));
const fakeDb = vi.hoisted(() => ({
  insert: () => ({ values: (v: any) => { if (v && "quoteNumber" in v) state.quotes++; const r: any = Promise.resolve([{ insertId: 1 }]); r.onDuplicateKeyUpdate = () => Promise.resolve([{}]); return r; } }),
  update: () => ({ set: () => ({ where: () => Promise.resolve([{}]) }) }),
}));

vi.mock("./_core/legacyDb", () => ({ legacyPool: () => pool, legacyDb: () => fakeDb }));
vi.mock("./db", () => ({ createLead: async () => ++state.leads }));
vi.mock("./documentNumbers", () => ({ generateDocumentNumber: async () => `P-${++state.docNumbers}` }));
vi.mock("./_core/tenantConfig", () => ({ integrationEnv: () => "" }));
vi.mock("./_core/tenant", () => ({ isMultiTenant: () => false }));
vi.mock("./_core/credentials/health", () => ({ recordSync: async () => undefined }));
vi.mock("./_core/externalMetering", () => ({ meterVoiceCall: () => undefined }));
vi.mock("./receptionAi/vapiTools", () => ({ installReceptionTools: () => undefined, recordReceptionCallReport: async () => undefined }));
vi.mock("./voiceCallLinkDb", () => ({ recordLinkForCall: async () => undefined, syncAiFollowup: async () => false }));
vi.mock("./routers/vapiCalls", () => ({ extractFromTranscript: () => ({ name: null, email: null }) }));
vi.mock("./vapiCredentialsSource", () => ({ configuredVapiWebhookSecret: () => "" }));
vi.mock("./tenantBrand", () => ({ companyName: () => "Empresa" }));
vi.mock("./_core/productIdentity", () => ({ publicBaseUrl: () => "https://ejemplo.test" }));

async function post(app: express.Express, path: string, body: unknown) {
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json();
    await new Promise((r) => setTimeout(r, 50)); // GHL procesa tras responder
    return json as any;
  } finally { server.closeAllConnections?.(); server.close(); }
}

beforeEach(() => { state.settings.clear(); state.leads = 0; state.quotes = 0; state.docNumbers = 0; state.clients = 0; });

describe("Webhooks idempotentes", () => {
  it("Vapi: la misma llamada entregada dos veces crea un solo lead, un presupuesto y gasta un número", async () => {
    const router = (await import("./vapiWebhookRouter")).default;
    const app = express(); app.use(router);
    const body = { message: { type: "end-of-call-report", call: { id: "call-1" } }, customer: { name: "Ana", email: "ana@ejemplo.test" } };
    const a = await post(app, "/api/vapi/webhook", body);
    const b = await post(app, "/api/vapi/webhook", body);
    expect(a.event).toBe("contact_created");
    expect(b.event).toBe("duplicate");
    expect(b.presupuesto_url).toBe(a.presupuesto_url);
    expect([state.leads, state.quotes, state.docNumbers]).toEqual([1, 1, 1]);
  });
  it("Vapi: llamadas distintas siguen creando un lead cada una", async () => {
    const router = (await import("./vapiWebhookRouter")).default;
    const app = express(); app.use(router);
    await post(app, "/api/vapi/webhook", { message: { call: { id: "c-1" } }, customer: { email: "a@ejemplo.test" } });
    await post(app, "/api/vapi/webhook", { message: { call: { id: "c-2" } }, customer: { email: "a@ejemplo.test" } });
    expect(state.leads).toBe(2);
  });
  it("GHL: el mismo contacto y evento entregado dos veces crea un solo lead", async () => {
    const router = (await import("./ghlWebhookRouter")).default;
    const app = express(); app.use(router);
    const body = { type: "ContactCreate", id: "ghl-9", email: "b@ejemplo.test", firstName: "Bea" };
    await post(app, "/api/ghl/webhook", body);
    await post(app, "/api/ghl/webhook", body);
    expect(state.leads).toBe(1);
  });
  it("GHL: sin id de contacto, el payload idéntico tampoco duplica; otro contacto sí crea lead", async () => {
    const router = (await import("./ghlWebhookRouter")).default;
    const app = express(); app.use(router);
    await post(app, "/api/ghl/webhook", { type: "FormSubmit", email: "c@ejemplo.test" });
    await post(app, "/api/ghl/webhook", { type: "FormSubmit", email: "c@ejemplo.test" });
    await post(app, "/api/ghl/webhook", { type: "FormSubmit", email: "d@ejemplo.test" });
    expect(state.leads).toBe(2);
  });
});
