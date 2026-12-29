import { describe, expect, it, vi } from "vitest";
import { classifyVapiFailure, incidentMessage, reportVapiIncident } from "./vapiIncidents";
import { claimWebhookEvent, releaseWebhookClaim, webhookClaimKey, type ClaimPool } from "./webhookClaim";
import { claimEndOfCallMetering, nextCallStatus } from "./vapiEvents";

/** Base simulada con INSERT IGNORE atómico sobre una clave única (como site_settings.key). */
function fakePool(): ClaimPool & { rows: Set<string> } {
  const rows = new Set<string>();
  return {
    rows,
    execute: async (sql: string, params: any[] = []) => {
      await new Promise((r) => setTimeout(r, Math.random() * 3)); // entregas que se pisan
      if (/^INSERT IGNORE/.test(sql)) { const k = params[0]; if (rows.has(k)) return [{ affectedRows: 0 }]; rows.add(k); return [{ affectedRows: 1 }]; }
      if (/^DELETE/.test(sql)) { rows.delete(params[0]); return [{ affectedRows: 1 }]; }
      return [{ affectedRows: 0 }];
    },
  };
}
const eoc = (id: string) => ({ message: { type: "end-of-call-report", call: { id } } });

describe("incidencias del proveedor de voz", () => {
  it("clasifica errores SIP/HTTP, caídas y timeouts", () => {
    expect(classifyVapiFailure({ status: 401 }).kind).toBe("auth_rejected");
    expect(classifyVapiFailure({ status: 403 }).retryable).toBe(false);
    expect(classifyVapiFailure({ status: 404 }).kind).toBe("not_found");
    expect(classifyVapiFailure({ status: 429 })).toMatchObject({ kind: "rate_limited", retryable: true });
    expect(classifyVapiFailure({ status: 503 })).toMatchObject({ kind: "provider_down", retryable: true });
    expect(classifyVapiFailure({ error: Object.assign(new Error("x"), { name: "AbortError" }) }).kind).toBe("timeout");
    expect(classifyVapiFailure({ error: new Error("connect ETIMEDOUT") }).kind).toBe("timeout");
    expect(classifyVapiFailure({ error: new Error("fetch failed") }).kind).toBe("provider_down");
    expect(classifyVapiFailure({ error: new Error("boom") }).kind).toBe("processing_error");
    expect(classifyVapiFailure({}).kind).toBe("unknown");
  });
  it("el mensaje no lleva datos de la llamada", () => {
    const m = incidentMessage(classifyVapiFailure({ status: 503 }), "Webhook de llamadas");
    expect(m).toBe("Webhook de llamadas: provider_down (HTTP 503) · reintentable");
  });
  it("el registro nunca lanza aunque falle el almacén", async () => {
    const rec = vi.fn().mockRejectedValue(new Error("db caída"));
    await expect(reportVapiIncident({ kind: "timeout", retryable: true, httpStatus: null }, "x", rec as any)).resolves.toBeUndefined();
    expect(rec).toHaveBeenCalledWith("vapi", false, expect.stringContaining("timeout"));
  });
});

describe("concurrencia e idempotencia de los avisos", () => {
  it("20 entregas simultáneas del mismo informe final: el consumo se mide una sola vez", async () => {
    const pool = fakePool();
    const r = await Promise.all(Array.from({ length: 20 }, () => claimEndOfCallMetering(pool, eoc("call-A"))));
    expect(r.filter(Boolean)).toHaveLength(1);
  });
  it("llamadas simultáneas distintas no se pisan: cada una se mide una vez", async () => {
    const pool = fakePool();
    const ids = ["c1", "c2", "c3", "c4"];
    const r = await Promise.all(ids.flatMap((id) => [claimEndOfCallMetering(pool, eoc(id)), claimEndOfCallMetering(pool, eoc(id))]));
    expect(r.filter(Boolean)).toHaveLength(4);
  });
  it("dos llamadas consecutivas del mismo número (ids distintos) son dos llamadas", async () => {
    const pool = fakePool();
    expect(await claimEndOfCallMetering(pool, eoc("c-1"))).toBe(true);
    expect(await claimEndOfCallMetering(pool, eoc("c-2"))).toBe(true);
  });
  it("si el proceso falla se libera el reclamo y el reintento legítimo procesa", async () => {
    const pool = fakePool();
    const key = webhookClaimKey("vapi-eoc", "call-X");
    expect(await claimWebhookEvent(pool, key)).toBe(true);
    expect(await claimWebhookEvent(pool, key)).toBe(false);
    await releaseWebhookClaim(pool, key);
    expect(await claimWebhookEvent(pool, key)).toBe(true);
  });
  it("si la base falla al reclamar, se mide igualmente (no se pierde consumo)", async () => {
    const broken: ClaimPool = { execute: async () => { throw new Error("db caída"); } };
    expect(await claimEndOfCallMetering(broken, eoc("c"))).toBe(true);
  });
  it("avisos tardíos o repetidos no retroceden el estado", () => {
    let s: string | null = null;
    for (const inc of ["in-progress", "ended", "in-progress", "ringing", "ended", "ended"]) s = nextCallStatus(s, inc);
    expect(s).toBe("ended");
  });
});
