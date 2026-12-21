/**
 * Laboratorio de aislamiento multiempresa de telefonía y WhatsApp IA con la aplicación REAL sobre MySQL (opt-in,
 * REGISTRY_TEST_DATABASE_URL). Datos 100 % ficticios; Zadarma y Meta simulados (ninguna llamada sale a la red).
 *
 * El banco de pruebas aprovisiona dos empresas reales (a y b). Los seis perfiles del laboratorio se reproducen sobre la
 * empresa «a» cambiando su estado de licencias entre fases, con la empresa «b» como TESTIGO fijo (licenciada, con sus
 * datos): lo que ve «a» en cada perfil no puede incluir nada de «b», y «b» no cambia en ningún momento.
 *
 *   A  Telefonía + WhatsApp IA       D  sin módulos
 *   B  Telefonía sin WhatsApp IA     E  licencia suspendida
 *   C  WhatsApp sin Telefonía        F  configuración incompleta (licenciada, sin credenciales)
 */
import crypto from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, errCode, isLicenseDenied, type Co, type EssentialApp } from "./essentialApp.testkit";
import { setCentralReader } from "./zadarma/centralConfig";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const WA = "whatsapp-ai";
const VOICE = "voice-ai";
const PATH = "/api/whatsapp/webhook";
const CENTRAL = { mode: "simulated" as const, modalities: ["existing_account" as const], orderingCountries: ["ES"], partnerPublicUrl: null, pilotTenants: [] };
const CRED = (n: string) => ({ phoneNumberId: `11100000009${n}`, wabaId: `21100000009${n}`, accessToken: `EAAG-token-de-prueba-lab-${n}-0001`, appSecret: `secretoapplab${n}000000000000000001`, verifyToken: `verificacion-lab-${n}-000000000001` });
const ENV_KEYS = ["ZADARMA_MODE", "ZADARMA_MODALITIES", "ZADARMA_REAL_ACTIONS", "ZADARMA_PILOT_TENANTS"];
const keepEnv: Record<string, string | undefined> = {};
type St = "active" | "read_only" | "suspended" | null;
interface Profile { id: string; wa: St; voice: St }
const PROFILES: Profile[] = [
  { id: "F configuración incompleta", wa: "active", voice: null },
  { id: "D sin módulos", wa: null, voice: null },
  { id: "E licencia suspendida", wa: "suspended", voice: "suspended" },
  { id: "C WhatsApp sin telefonía", wa: "active", voice: null },
  { id: "B telefonía sin WhatsApp IA", wa: null, voice: "active" },
  { id: "A telefonía + WhatsApp IA", wa: "active", voice: "active" },
];

describe.skipIf(!URL_)("Aislamiento multiempresa · telefonía y WhatsApp IA (laboratorio, aplicación real)", () => {
  let ess: EssentialApp;
  let adA: string;
  let agA: string;
  let usA: string;
  let adB: string;
  const run = crypto.randomBytes(2).toString("hex");
  const q = (co: Co, proc: string, input?: unknown, cookie = co === "a" ? adA : adB) => ess.q(co, proc, input, cookie);
  const m = (co: Co, proc: string, input?: unknown, cookie = co === "a" ? adA : adB) => ess.m(co, proc, input, cookie);
  const ok = (r: { status: number; text: string; json: any }) => {
    if (r.status !== 200) throw new Error(`${r.status}: ${r.text.slice(0, 300)}`);
    return data(r as never);
  };
  const apply = async (p: Profile) => {
    await ess.setCapability("a", WA, p.wa);
    await ess.setCapability("a", VOICE, p.voice);
  };
  const witness = async () => {
    // «b» (testigo): sigue licenciada y solo ve lo suyo
    const l = ok(await q("b", "whatsappCloud.conversations"));
    expect(l.total).toBe(1);
    expect(l.rows[0].waId).toBe("34600009002");
    expect(JSON.stringify(l)).not.toMatch(/34600009001|Contacto Laboratorio A/);
    expect(ok(await q("b", "zadarma.overview")).access.voice.allowed).toBe(true);
    expect(ok(await q("b", "zadarma.numbers"))).toEqual([]);
  };

  beforeAll(async () => {
    for (const k of ENV_KEYS) keepEnv[k] = process.env[k];
    process.env.ZADARMA_MODE = "simulated"; // Zadarma simulado: nada sale a la red
    process.env.ZADARMA_MODALITIES = "existing_account";
    delete process.env.ZADARMA_REAL_ACTIONS;
    delete process.env.ZADARMA_PILOT_TENANTS;
    setCentralReader(async () => CENTRAL);
    ess = await startEssentialApp(URL_!, "aislalab");
    adA = await ess.login("a", "admin");
    agA = await ess.login("a", "agente");
    usA = await ess.login("a", "user");
    adB = await ess.login("b", "admin");
    // credenciales distintas por empresa y una conversación ficticia en cada una
    // «b» (testigo) con credenciales; «a» no las guarda hasta salir del perfil F (configuración incompleta)
    await ess.setCapability("b", WA, "active");
    ok(await ess.m("b", "integrations.save", { provider: "whatsapp_cloud", values: CRED("2") }, adB));
    await ess.setCapability("b", VOICE, "active");
    await ess.sql("a", "INSERT INTO whatsapp_conversations (id, phone_number_id, wa_id, customer_name, status) VALUES (1, ?, '34600009001', 'Contacto Laboratorio A', 'open')", [CRED("1").phoneNumberId]);
    await ess.sql("b", "INSERT INTO whatsapp_conversations (id, phone_number_id, wa_id, customer_name, status) VALUES (1, ?, '34600009002', 'Contacto Laboratorio B', 'open')", [CRED("2").phoneNumberId]);
    await ess.sql("a", "INSERT INTO whatsapp_messages (conversation_id, direction, body, origin, status) VALUES (1, 'in', 'mensaje ficticio A', 'customer', 'received')");
    await ess.sql("b", "INSERT INTO whatsapp_messages (conversation_id, direction, body, origin, status) VALUES (1, 'in', 'mensaje ficticio B', 'customer', 'received')");
  }, 300_000);

  afterAll(async () => {
    setCentralReader(null);
    for (const k of ENV_KEYS) {
      if (keepEnv[k] === undefined) delete process.env[k];
      else process.env[k] = keepEnv[k];
    }
    await ess?.close();
  });

  for (const p of PROFILES) {
    it(`perfil ${p.id}: «a» solo accede a lo que su licencia incluye y nunca ve datos de «b»; «b» no cambia`, async () => {
      await apply(p);
      const susp = p.wa === "suspended";
      const waOn = p.wa === "active";
      const voiceOn = p.voice === "active";
      // WhatsApp IA
      const conv = await q("a", "whatsappCloud.conversations");
      if (waOn) {
        const d = ok(conv);
        expect(d.rows.map((r: any) => r.waId)).toEqual(["34600009001"]);
        expect(JSON.stringify(d)).not.toMatch(/34600009002|Contacto Laboratorio B|mensaje ficticio B/);
        // ventas ve la bandeja; el usuario restringido no
        expect((await q("a", "whatsappCloud.conversations", undefined, agA)).status).toBe(200);
        expect((await q("a", "whatsappCloud.conversations", undefined, usA)).status).not.toBe(200);
        // las operaciones de administración son solo de la administración
        expect((await m("a", "whatsappCloud.eraseConversation", { id: 1, confirm: true }, agA)).status).not.toBe(200);
        // una conversación de B nunca se alcanza con una sesión de A (mismo id interno, otra empresa → su propio dato)
        expect(JSON.stringify(ok(await q("a", "whatsappCloud.conversation", { id: 1 })))).not.toMatch(/34600009002|Contacto Laboratorio B|mensaje ficticio B/);
        // estado: nunca devuelve credenciales
        const st = ok(await q("a", "whatsappCloud.status"));
        expect(JSON.stringify(st)).not.toMatch(/EAAG-token|secretoapplab|verificacion-lab/);
        if (p.id.startsWith("F")) {
          // configuración incompleta: el panel responde, no está listo y no muestra nada de «b»
          expect(st.ready).toBe(false);
          expect(JSON.stringify(st)).not.toContain(CRED("2").phoneNumberId);
          ok(await ess.m("a", "integrations.save", { provider: "whatsapp_cloud", values: CRED("1") }, adA)); // a partir de aquí, «a» queda configurada
        }
      } else {
        expect(isLicenseDenied(conv, WA)).toBe(true);
        expect(JSON.stringify(conv.json)).not.toMatch(/34600009001|34600009002/);
      }
      // Telefonía
      const ov = await q("a", "zadarma.overview");
      if (voiceOn) {
        const a = ok(ov);
        expect(a.access.voice.allowed).toBe(true);
        expect(a.access.whatsapp.allowed).toBe(waOn);
        expect(ok(await q("a", "zadarma.numbers"))).toEqual([]); // sin números de «b» (b no tiene tampoco, pero sí su propia tabla)
        expect(JSON.stringify(a)).not.toMatch(/34600009002/);
      } else {
        expect(ov.status).toBe(waOn ? 200 : 403);
        if (waOn) expect(ok(ov).access.voice.allowed).toBe(false);
        if (susp) expect(ov.status).toBe(403);
      }
      // WhatsApp suspendida: tampoco entra el webhook (no se guarda nada)
      if (!waOn) {
        const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: CRED("1").phoneNumberId }, contacts: [{ wa_id: "34600009009", profile: { name: "Intruso" } }], messages: [{ id: `wamid.LAB${run}${p.id[0]}`, from: "34600009009", timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "no debe guardarse" } }] } }] }] });
        const sig = `sha256=${crypto.createHmac("sha256", CRED("1").appSecret).update(raw).digest("hex")}`;
        const r = await ess.call("a", "POST", PATH, { raw, headers: { "x-hub-signature-256": sig } });
        expect(r.json).toEqual({ ok: true, ignored: "not_licensed" });
        expect(await ess.sql("a", "SELECT COUNT(*) AS n FROM whatsapp_conversations WHERE wa_id = '34600009009'")).toEqual([{ n: 0 }]);
      }
      await witness();
    });
  }

  it("cambio de empresa y de usuario: la sesión de una empresa no sirve en el dominio de la otra y cerrar sesión la invalida", async () => {
    await apply(PROFILES[PROFILES.length - 1]);
    // cookie de A presentada en el dominio de B, y viceversa
    expect((await ess.q("b", "whatsappCloud.conversations", undefined, adA)).status).not.toBe(200);
    expect((await ess.q("a", "whatsappCloud.conversations", undefined, adB)).status).not.toBe(200);
    // usuario con rol inferior de la misma empresa: no hereda lo del administrador
    expect((await ess.m("a", "whatsappCloud.eraseConversation", { id: 1, confirm: true }, agA)).status).not.toBe(200);
    // cierre de sesión: el servidor ordena borrar la cookie (la sesión es un JWT sin revocación en servidor: ver informe)
    const cookie = await ess.login("a", "admin");
    expect((await ess.q("a", "whatsappCloud.conversations", undefined, cookie)).status).toBe(200);
    const out = await ess.call("a", "POST", "/api/auth/logout", { cookie });
    expect(out.status).toBe(200);
    expect(out.headers?.["set-cookie"]).toBeTruthy();
    await witness();
  });

  it("cachés de licencia: retirar o suspender a «a» surte efecto en la siguiente petición y no altera a «b»; restaurar la reabre", async () => {
    await ess.setCapability("a", WA, "active");
    expect((await q("a", "whatsappCloud.conversations")).status).toBe(200);
    await ess.setCapability("a", WA, "suspended");
    expect(isLicenseDenied(await q("a", "whatsappCloud.conversations"), WA)).toBe(true);
    await witness();
    await ess.setCapability("a", WA, "active");
    expect((await q("a", "whatsappCloud.conversations")).status).toBe(200);
  });

  it("solicitudes simultáneas de las dos empresas: cada respuesta contiene solo los datos de su empresa", async () => {
    await apply(PROFILES[PROFILES.length - 1]);
    const jobs: Array<Promise<{ co: Co; r: any }>> = [];
    for (let i = 0; i < 12; i++) {
      const co: Co = i % 2 ? "b" : "a";
      jobs.push(q(co, "whatsappCloud.conversations").then((r) => ({ co, r })));
    }
    for (const { co, r } of await Promise.all(jobs)) {
      const d = ok(r);
      expect(d.rows.map((x: any) => x.waId)).toEqual([co === "a" ? "34600009001" : "34600009002"]);
    }
  });

  it("eventos duplicados y recuperación tras desconexión: el reenvío de Meta no duplica, un evento firmado por otra empresa se rechaza y, tras licencia suspendida y reactivada, se vuelve a recibir", async () => {
    await apply(PROFILES[PROFILES.length - 1]);
    const ev = (phone: string, wamid: string, from: string) =>
      JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: phone }, contacts: [{ wa_id: from, profile: { name: "Dup Lab" } }], messages: [{ id: wamid, from, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "evento ficticio" } }] } }] }] });
    const sign = (raw: string, secret: string) => `sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}`;
    const send = (co: Co, raw: string, secret: string) => ess.call(co, "POST", PATH, { raw, headers: { "x-hub-signature-256": sign(raw, secret) } });
    const raw = ev(CRED("1").phoneNumberId, `wamid.DUP${run}`, "34600009010");
    // simultáneo: dos entregas idénticas del mismo evento → una sola fila
    await Promise.all([send("a", raw, CRED("1").appSecret), send("a", raw, CRED("1").appSecret), send("a", raw, CRED("1").appSecret)]);
    expect(await ess.sql("a", `SELECT COUNT(*) AS n FROM whatsapp_messages WHERE wamid = 'wamid.DUP${run}'`)).toEqual([{ n: 1 }]);
    // firmado con el secreto de B y entregado en el dominio de A: rechazado, y nada llega a B
    expect((await send("a", raw, CRED("2").appSecret)).status).toBe(401);
    expect(await ess.sql("b", "SELECT COUNT(*) AS n FROM whatsapp_messages WHERE wamid LIKE 'wamid.DUP%'")).toEqual([{ n: 0 }]);
    // desconexión (licencia suspendida): el evento se ignora sin guardarse; al reactivar, el reintento de Meta entra
    await ess.setCapability("a", WA, "suspended");
    const raw2 = ev(CRED("1").phoneNumberId, `wamid.REC${run}`, "34600009011");
    expect((await send("a", raw2, CRED("1").appSecret)).json).toEqual({ ok: true, ignored: "not_licensed" });
    expect(await ess.sql("a", `SELECT COUNT(*) AS n FROM whatsapp_messages WHERE wamid = 'wamid.REC${run}'`)).toEqual([{ n: 0 }]);
    await ess.setCapability("a", WA, "active");
    expect((await send("a", raw2, CRED("1").appSecret)).json).toMatchObject({ ok: true, received: 1 });
    expect(await ess.sql("a", `SELECT COUNT(*) AS n FROM whatsapp_messages WHERE wamid = 'wamid.REC${run}'`)).toEqual([{ n: 1 }]);
    expect(errCode(await q("b", "whatsappCloud.conversation", { id: 999999 }))).toBe("NOT_FOUND");
    await witness();
  });
});
