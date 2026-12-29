import { describe, expect, it } from "vitest";
import { claimEndOfCallMetering, endOfCallClaimKey, nextCallStatus } from "./vapiEvents";

const eoc = (id?: string) => ({ message: { type: "end-of-call-report", call: id ? { id } : {} } });
/** Pool simulado de site_settings: INSERT IGNORE con clave única. */
const fakePool = () => { const keys = new Set<string>(); return { keys, execute: async (_sql: string, p: any[] = []) => { const k = String(p[0]); const first = !keys.has(k); keys.add(k); return [{ affectedRows: first ? 1 : 0 }]; } }; };

describe("estado de la llamada: nunca retrocede", () => {
  it("un aviso tardío no devuelve una llamada terminada a «en curso»", () => {
    expect(nextCallStatus("ended", "in-progress")).toBe("ended");
    expect(nextCallStatus("ended", "ringing")).toBe("ended");
    expect(nextCallStatus("in-progress", "ended")).toBe("ended");
    expect(nextCallStatus("ringing", "in-progress")).toBe("in-progress");
    expect(nextCallStatus("in-progress", "forwarding")).toBe("forwarding"); // mismo rango: avanza el último
  });
  it("sin dato nuevo conserva el actual; un estado desconocido no pisa uno conocido", () => {
    expect(nextCallStatus("ended", null)).toBe("ended");
    expect(nextCallStatus(null, "queued")).toBe("queued");
    expect(nextCallStatus("in-progress", "raro")).toBe("in-progress");
    expect(nextCallStatus("raro", "ended")).toBe("ended");
    expect(nextCallStatus(null, null)).toBeNull();
  });
});

describe("informe final: el consumo se mide una sola vez", () => {
  it("la clave solo existe para informes finales con identificador", () => {
    expect(endOfCallClaimKey(eoc("call-1"))).toMatch(/^whclaim:vapi-eoc:/);
    expect(endOfCallClaimKey(eoc())).toBeNull();
    expect(endOfCallClaimKey({ message: { type: "status-update", call: { id: "call-1" } } })).toBeNull();
    expect(endOfCallClaimKey(eoc("call-1"))).toBe(endOfCallClaimKey(eoc("call-1")));
    expect(endOfCallClaimKey(eoc("call-1"))).not.toBe(endOfCallClaimKey(eoc("call-2")));
  });
  it("entrega repetida: solo la primera mide; dos llamadas distintas miden las dos", async () => {
    const pool = fakePool();
    expect(await claimEndOfCallMetering(pool, eoc("call-1"))).toBe(true);
    expect(await claimEndOfCallMetering(pool, eoc("call-1"))).toBe(false);
    expect(await claimEndOfCallMetering(pool, eoc("call-1"))).toBe(false);
    expect(await claimEndOfCallMetering(pool, eoc("call-2"))).toBe(true);
  });
  it("concurrentes: de dos entregas simultáneas solo una gana", async () => {
    const pool = fakePool();
    const r = await Promise.all([claimEndOfCallMetering(pool, eoc("call-9")), claimEndOfCallMetering(pool, eoc("call-9"))]);
    expect(r.filter(Boolean)).toHaveLength(1);
  });
  it("sin identificador o con la base caída: se mide (mejor que perder el consumo)", async () => {
    expect(await claimEndOfCallMetering(fakePool(), eoc())).toBe(true);
    expect(await claimEndOfCallMetering({ execute: async () => { throw new Error("db caída"); } }, eoc("call-3"))).toBe(true);
  });
});
