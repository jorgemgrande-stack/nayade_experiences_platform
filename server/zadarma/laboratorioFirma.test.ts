/**
 * Firma de avisos (P0 de la matriz): el algoritmo NO está confirmado por el proveedor con un aviso real. Estas pruebas fijan las
 * variantes plausibles que se aceptan, las que se rechazan y que el procedimiento de simulación está cerrado en modo real.
 * Pendiente de confirmar con un aviso real del piloto (ver informe zlab): cuál de las dos codificaciones envía Zadarma, el formato
 * exacto de `call_start` y si NOTIFY_IVR/NOTIFY_END añaden campos.
 */
import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../db", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), getDb: async () => null }));
import { MemoryCapabilityStore } from "../_core/capabilities/store";
import { configureCapabilityAccess, _resetCapabilityAccessForTests } from "../_core/capabilities/access";
import { runWithTenant } from "../_core/tenant";
import type { TrpcContext } from "../_core/context";
import { WEBHOOK_SIGNED_FIELDS, webhookSignatureValid, webhookSignatures } from "./signing";
import { zadarmaRouter } from "./router";

const SECRET = "ci-only-placeholder-not-a-secret-1";
const body = { event: "NOTIFY_START", caller_id: "34600111222", called_did: "34910000011", call_start: "2026-12-12 10:00:00", pbx_call_id: "x1" };
const data = (b: Record<string, unknown>, f: readonly string[]) => f.map((k) => String(b[k] ?? "")).join("");
const hex = (d: string) => crypto.createHmac("sha1", SECRET).update(d).digest("hex");
const variants = (d: string) => ({
  hexThenBase64: Buffer.from(hex(d)).toString("base64"), // SDK de PHP (documentación)
  binaryBase64: crypto.createHmac("sha1", SECRET).update(d).digest("base64"), // SDK de TypeScript
  rawHex: hex(d),
  urlSafe: crypto.createHmac("sha1", SECRET).update(d).digest("base64url"),
});

describe("firma de avisos: variantes plausibles", () => {
  it("se aceptan las dos codificaciones base64 (hex→base64 y binario→base64), con espacios alrededor de la cabecera", () => {
    const v = variants(data(body, WEBHOOK_SIGNED_FIELDS.NOTIFY_START));
    expect(webhookSignatureValid("NOTIFY_START", body, v.hexThenBase64, SECRET)).toBe(true);
    expect(webhookSignatureValid("NOTIFY_START", body, v.binaryBase64, SECRET)).toBe(true);
    expect(webhookSignatureValid("NOTIFY_START", body, ` ${v.binaryBase64}\n`, SECRET)).toBe(true);
  });
  it("NO se aceptan, hasta que un aviso real lo demuestre: hex sin base64, base64url, minúsculas/mayúsculas cambiadas", () => {
    const v = variants(data(body, WEBHOOK_SIGNED_FIELDS.NOTIFY_START));
    expect(webhookSignatureValid("NOTIFY_START", body, v.rawHex, SECRET)).toBe(false);
    if (v.urlSafe !== v.binaryBase64) expect(webhookSignatureValid("NOTIFY_START", body, v.urlSafe, SECRET)).toBe(false);
    expect(webhookSignatureValid("NOTIFY_START", body, v.binaryBase64.toLowerCase(), SECRET)).toBe(false);
  });
  it.each(Object.keys(WEBHOOK_SIGNED_FIELDS))("%s: cambiar cualquier campo firmado invalida la firma; los no firmados no la afectan", (event) => {
    const full: Record<string, unknown> = { event, caller_id: "1", called_did: "2", call_start: "2026-12-12 10:00:00", destination: "3", internal: "100", pbx_call_id: "p", call_id_with_rec: "r", result: { a: 1 }, duration: 5 };
    const sig = webhookSignatures(event, full, SECRET)[0];
    expect(webhookSignatureValid(event, full, sig, SECRET)).toBe(true);
    expect(webhookSignatureValid(event, { ...full, duration: 99, disposition: "x" }, sig, SECRET)).toBe(true);
    for (const f of WEBHOOK_SIGNED_FIELDS[event]) {
      expect(webhookSignatureValid(event, { ...full, [f]: typeof full[f] === "object" ? { a: 2 } : `${String(full[f])}9` }, sig, SECRET), `${event}.${f}`).toBe(false);
    }
  });
  it("campos ausentes se firman como cadena vacía; otro secreto, otro evento o secreto vacío no valen", () => {
    const partial = { event: "NOTIFY_END", caller_id: "1", call_start: "2026-12-12 10:00:00" };
    const sig = webhookSignatures("NOTIFY_END", partial, SECRET)[0];
    expect(webhookSignatureValid("NOTIFY_END", partial, sig, SECRET)).toBe(true);
    expect(webhookSignatureValid("NOTIFY_END", partial, sig, `${SECRET}x`)).toBe(false);
    // START/INTERNAL/END firman los mismos campos: la firma no distingue el tipo de evento (repetición entre tipos posible; límite del protocolo).
    expect(webhookSignatureValid("NOTIFY_START", partial, sig, SECRET)).toBe(true);
    expect(webhookSignatureValid("NOTIFY_ANSWER", { ...partial, destination: "9" }, sig, SECRET)).toBe(false);
    expect(webhookSignatureValid("NOTIFY_END", partial, sig, "")).toBe(false);
    expect(webhookSignatureValid("NOTIFY_END", partial, "", SECRET)).toBe(false);
  });
  it("una firma de longitud distinta no lanza (comparación en tiempo constante segura)", () => {
    expect(webhookSignatureValid("NOTIFY_START", body, "a", SECRET)).toBe(false);
    expect(webhookSignatureValid("NOTIFY_START", body, "a".repeat(500), SECRET)).toBe(false);
  });
});

describe("procedimientos simulate*: cerrados fuera del recorrido de prueba", () => {
  const env = { ...process.env };
  const ctx = (): TrpcContext => ({ user: { id: 1, role: "admin" }, req: { protocol: "https", headers: {}, socket: {} }, res: { clearCookie: () => {}, cookie: () => {} } }) as unknown as TrpcContext;
  beforeEach(async () => {
    process.env.TENANT_MODE = "multi";
    const store = new MemoryCapabilityStore();
    await store.apply("emp-a", [{ capabilityId: "voice-ai", siteId: "", status: "active", validUntil: null, source: "courtesy:1" }], { actor: { type: "operator", id: "t" }, now: 1 } as never);
    configureCapabilityAccess(store, { enforce: true, ttlMs: 0 });
  });
  afterEach(() => {
    _resetCapabilityAccessForTests();
    process.env = { ...env };
  });
  it.each(["live", "off"])("con ZADARMA_MODE=%s, simulateReview y simulateExternalContract no actúan", async (mode) => {
    process.env.ZADARMA_MODE = mode;
    await runWithTenant("emp-a", async () => {
      const c = zadarmaRouter.createCaller(ctx());
      const a = await c.simulateReview({ id: 1, verdict: "approve" }).then(() => null, (e) => e);
      const b = await c.simulateExternalContract({}).then(() => null, (e) => e);
      for (const e of [a, b]) {
        expect(e, "debe fallar").not.toBeNull();
        expect(String(e.code)).toMatch(/FORBIDDEN|PRECONDITION|NOT_FOUND|INTERNAL/);
        expect(String(e.message)).not.toMatch(/simulado-ok/);
      }
    });
  });
});
