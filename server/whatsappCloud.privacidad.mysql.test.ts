/**
 * Privacidad de WhatsApp IA con la aplicación REAL sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL), dos empresas
 * ficticias y datos 100 % sintéticos: exportación, eliminación individual completa, restricciones por rol,
 * separación entre empresas (mismo identificador interno en las dos), eliminaciones simultáneas, reversión ante
 * fallos inyectados en cada sentencia de la transacción real, auditoría sin datos personales y plazo de retención
 * que se guarda por empresa sin borrar nada (el job está desactivado por defecto). Ninguna llamada sale a la red.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { startEssentialApp, data, errCode, type Co, type EssentialApp } from "./essentialApp.testkit";

// Fallo inyectado SIN privilegios de BD: la transacción es la real; solo la N-ésima sentencia de la transacción lanza.
const fault = vi.hoisted(() => ({ at: 0 }));
vi.mock("./_core/dbRegistry", async (orig) => {
  const real = await orig<typeof import("./_core/dbRegistry")>();
  return {
    ...real,
    getTenantDatabase: async (...args: Parameters<typeof real.getTenantDatabase>) => {
      const db = await real.getTenantDatabase(...args);
      if (!db) return db;
      return new Proxy(db as object, {
        get(t, p) {
          const v = Reflect.get(t, p, t);
          if (p !== "transaction" || typeof v !== "function") return typeof v === "function" ? v.bind(t) : v;
          return (fn: (tx: any) => Promise<unknown>, ...rest: unknown[]) =>
            (v as any).call(t, (tx: any) => {
              let n = 0;
              return fn(
                new Proxy(tx, {
                  get(tt, pp) {
                    const x = Reflect.get(tt, pp, tt);
                    if (pp !== "execute" || typeof x !== "function") return typeof x === "function" ? x.bind(tt) : x;
                    return (...a: unknown[]) => (fault.at && ++n === fault.at ? Promise.reject(new Error("fallo inyectado de prueba")) : (x as any).apply(tt, a));
                  },
                }),
              );
            }, ...rest);
        },
      });
    },
  };
});

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const CAP = "whatsapp-ai";
const ID = 7001; // mismo identificador interno en las dos empresas
const CREDS = { phoneNumberId: "1110000000501", wabaId: "2110000000501", accessToken: "EAAG-token-de-prueba-privacidad-0501", appSecret: "secretoappprivacidad000000000000501", verifyToken: "verificacion-privacidad-000000000501" };
const WA_A = "34600000501";
const WA_B = "34600000502";

describe.skipIf(!URL_)("WhatsApp AI · privacidad (aplicación real, dos empresas, datos sintéticos)", () => {
  let ess: EssentialApp;
  let adA: string;
  let agA: string;
  let usA: string;
  let adB: string;
  const m = (proc: string, input: unknown, cookie = adA, co: Co = "a") => ess.m(co, `whatsappCloud.${proc}`, input, cookie);
  const q = (proc: string, input?: unknown, cookie = adA, co: Co = "a") => ess.q(co, `whatsappCloud.${proc}`, input, cookie);
  const ok = async (p: Promise<{ status: number; json: any; text: string }>) => {
    const r = await p;
    if (r.status !== 200) throw new Error(`${r.status}: ${r.text.slice(0, 400)}`);
    return data(r);
  };
  const n = async (co: Co, table: string, col: string, id: number) => Number((await ess.sql(co, `SELECT COUNT(*) AS n FROM ${table} WHERE ${col} = ${id}`))[0].n);
  const counts = async (co: Co, id = ID) => ({ conv: await n(co, "whatsapp_conversations", "id", id), msgs: await n(co, "whatsapp_messages", "conversation_id", id), log: await n(co, "whatsapp_ai_log", "conversation_id", id) });
  const seed = async (co: Co, id: number, waId: string, name: string, pnid = "9990000000501", daysAgo = 0) => {
    await ess.sql(co, "INSERT INTO whatsapp_conversations (id, phone_number_id, wa_id, customer_name, status, last_message_at) VALUES (?, ?, ?, ?, 'open', DATE_SUB(NOW(3), INTERVAL ? DAY))", [id, pnid, waId, name, daysAgo]);
    await ess.sql(co, "INSERT INTO whatsapp_messages (conversation_id, direction, body, origin, status) VALUES (?, 'in', ?, 'customer', 'received'), (?, 'out', ?, 'human', 'sent')", [id, `mensaje ficticio de ${name}`, id, `respuesta ficticia a ${name}`]);
    await ess.sql(co, "INSERT INTO whatsapp_ai_log (conversation_id, mode, outcome, reply) VALUES (?, 'auto', 'sent', ?)", [id, `borrador ficticio para ${name}`]);
  };
  const privacyErrors = async (co: Co) => Number((await ess.sql(co, "SELECT COUNT(*) AS n FROM integration_events WHERE kind = 'privacy' AND outcome = 'error'"))[0].n);

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "waprivacidad");
    adA = await ess.login("a", "admin");
    agA = await ess.login("a", "agente");
    usA = await ess.login("a", "user");
    adB = await ess.login("b", "admin");
    for (const co of ["a", "b"] as Co[]) {
      await ess.setCapability(co, CAP, "active");
      await ok(ess.m(co, "integrations.save", { provider: "whatsapp_cloud", values: CREDS }, co === "a" ? adA : adB));
    }
    await seed("a", ID, WA_A, "Contacto Alfa");
    await seed("b", ID, WA_B, "Contacto Beta");
  }, 300_000);

  afterAll(async () => {
    fault.at = 0;
    await ess?.close();
  });

  it("exportación: la administración obtiene conversación, mensajes y registro de IA de su empresa, sin credenciales; con el mismo id, B obtiene lo suyo", async () => {
    const a = await ok(q("exportConversation", { id: ID }));
    expect(a.conversation).toMatchObject({ id: ID, waId: WA_A, customerName: "Contacto Alfa" });
    expect(a.messages.map((x: any) => x.body).sort()).toEqual(["mensaje ficticio de Contacto Alfa", "respuesta ficticia a Contacto Alfa"]);
    expect(a.aiLog).toHaveLength(1);
    expect(JSON.stringify(a)).not.toMatch(new RegExp(`${CREDS.accessToken}|${CREDS.appSecret}|${CREDS.verifyToken}|Contacto Beta|${WA_B}`));
    const b = await ok(q("exportConversation", { id: ID }, adB, "b"));
    expect(b.conversation).toMatchObject({ waId: WA_B });
    expect(JSON.stringify(b)).not.toMatch(/Contacto Alfa/);
    // un identificador que no existe en la empresa es «no encontrada», nunca datos de otra
    expect(errCode(await q("exportConversation", { id: ID + 1 }, adB, "b"))).toBe("NOT_FOUND");
  });

  it("restricciones por rol: ni el equipo de ventas ni el usuario restringido exportan, eliminan ni cambian el plazo", async () => {
    for (const cookie of [agA, usA]) {
      expect((await q("exportConversation", { id: ID }, cookie)).status).not.toBe(200);
      expect((await m("eraseConversation", { id: ID, confirm: true }, cookie)).status).not.toBe(200);
      expect((await m("saveRetentionPolicy", { days: 90 }, cookie)).status).not.toBe(200);
      expect((await q("retentionPolicy", undefined, cookie)).status).not.toBe(200);
    }
    // sin confirmación explícita tampoco elimina la administración
    expect((await m("eraseConversation", { id: ID, confirm: false })).status).not.toBe(200);
    expect(await counts("a")).toEqual({ conv: 1, msgs: 2, log: 1 });
  });

  it("reversión: un fallo en cualquiera de las tres sentencias de la transacción real no pierde nada y se audita como error sin datos personales", async () => {
    const before = await privacyErrors("a");
    for (const at of [1, 2, 3]) {
      fault.at = at;
      try {
        expect((await m("eraseConversation", { id: ID, confirm: true })).status).not.toBe(200);
      } finally {
        fault.at = 0;
      }
      expect(await counts("a")).toEqual({ conv: 1, msgs: 2, log: 1 });
      expect(await counts("b")).toEqual({ conv: 1, msgs: 2, log: 1 });
    }
    expect(await privacyErrors("a")).toBe(before + 3);
    expect(await privacyErrors("b")).toBe(0);
    const ev = await ess.sql("a", "SELECT message, actor FROM integration_events WHERE kind = 'privacy'");
    expect(JSON.stringify(ev)).not.toMatch(new RegExp(`${WA_A}|Contacto Alfa|fallo inyectado|mensaje ficticio`));
  });

  it("la retención configurada se guarda solo en su empresa y NO borra nada (el job sigue desactivado por defecto)", async () => {
    await seed("a", ID + 1, "34600000503", "Contacto Antiguo A", "9990000000501", 400);
    await seed("b", ID + 1, "34600000504", "Contacto Antiguo B", "9990000000501", 400);
    expect(await ok(q("retentionPolicy"))).toMatchObject({ days: 0, min: 30, max: 3650 });
    expect(await ok(m("saveRetentionPolicy", { days: 90 }))).toEqual({ days: 90 });
    expect((await ok(q("retentionPolicy"))).days).toBe(90);
    expect((await ok(q("retentionPolicy", undefined, adB, "b"))).days).toBe(0);
    expect((await m("saveRetentionPolicy", { days: 7 })).status).not.toBe(200); // fuera de rango
    expect(await counts("a", ID + 1)).toEqual({ conv: 1, msgs: 2, log: 1 });
    expect(await counts("b", ID + 1)).toEqual({ conv: 1, msgs: 2, log: 1 });
    expect(await ok(m("saveRetentionPolicy", { days: 0 }))).toEqual({ days: 0 });
  });

  it("eliminaciones simultáneas de la misma conversación: una elimina y la otra recibe «no encontrada»; B conserva su conversación con el mismo identificador", async () => {
    const [x, y] = await Promise.all([m("eraseConversation", { id: ID, confirm: true }), m("eraseConversation", { id: ID, confirm: true })]);
    const statuses = [x.status, y.status].sort();
    expect(statuses).toEqual([200, 404]);
    expect(await counts("a")).toEqual({ conv: 0, msgs: 0, log: 0 });
    expect(await counts("b")).toEqual({ conv: 1, msgs: 2, log: 1 });
    expect((await ok(q("exportConversation", { id: ID }, adB, "b"))).conversation.waId).toBe(WA_B);
    const ev = await ess.sql("a", "SELECT outcome, message, actor FROM integration_events WHERE kind = 'privacy' AND outcome = 'ok'");
    expect(ev).toHaveLength(1);
    expect(ev[0].message).toMatch(/2 mensajes, 1 registros de IA/);
    expect(ev[0].actor).toMatch(/^user:\d+$/);
    expect(JSON.stringify(ev)).not.toMatch(new RegExp(`${WA_A}|Contacto Alfa|mensaje ficticio`));
  });

  it("límite documentado: «un contacto» es una conversación; el mismo número de cliente en otro número de la empresa es otra conversación y exige su propia eliminación", async () => {
    await seed("a", ID + 10, WA_A, "Contacto Alfa", "9990000000502");
    await seed("a", ID + 11, WA_A, "Contacto Alfa", "9990000000503");
    await ok(m("eraseConversation", { id: ID + 10, confirm: true }));
    expect(await counts("a", ID + 10)).toEqual({ conv: 0, msgs: 0, log: 0 });
    expect(await counts("a", ID + 11)).toEqual({ conv: 1, msgs: 2, log: 1 });
    await ok(m("eraseConversation", { id: ID + 11, confirm: true }));
    expect(await counts("a", ID + 11)).toEqual({ conv: 0, msgs: 0, log: 0 });
  });
});
