/**
 * CAP-08 · CONTRATO de estados públicos del alta con verificación (`/prueba-gratuita`), sobre el motor que ya existe en el
 * plano de control (server/trials). No añade lógica: fija qué puede mostrar una página web con lo que el motor publica
 * (códigos HTTP y cuerpos de `createPublicTrialRouter`), con correo en memoria y datos ficticios. Sin red, sin altas reales.
 *
 * Estados de la página y cómo se reconocen:
 *   pendiente → 202 `status: pending_verification` al enviar el alta (y al reenviar, siempre la misma respuesta)
 *   lista     → 200 `state: active` (o 200 `activationPending: true` mientras se prepara)
 *   caducada  → 403 `invalid_link` con `renewable: true` (solo para quien tiene el enlace)
 *   cerrada   → 403 `invalid_link` SIN `renewable` (mismo cuerpo que un enlace falso: a propósito, no enumera)
 *   límite    → 429 `rate_limited` (límites por IP); el límite de reenvíos por solicitud NO se publica (202 idéntico)
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryTrialStore } from "./store";
import { TrialService } from "./service";
import { TrialOnboardingService } from "./onboarding";
import { createPublicTrialRouter } from "./api";
import { normalizeProfile } from "./profile";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 18, 9, 0);

function harness() {
  let clock = T0;
  const store = new MemoryTrialStore();
  const trials = new TrialService({ store, now: () => clock });
  const links: Array<{ to: string; trialId: number; token: string; resend?: boolean }> = [];
  const ob = new TrialOnboardingService({
    trials, now: () => clock, platformDomain: "app.example",
    notify: { verification: async (to: string, p: { trialId: number; token: string; resend?: boolean }) => void links.push({ to, ...p }), welcome: async () => undefined, expiryNotice: async () => undefined },
    provision: async (req: { tenantId: string }) => ({ status: "completed", tenantId: req.tenantId, domain: `${req.tenantId}.app.example`, adminInviteToken: "inv" }),
    priceOf: async () => 7,
    companies: { byTenant: async () => null, create: async (i: { name: string; tenantId: string }) => ({ id: 1, name: i.name, tenantId: i.tenantId }) },
    subscriptions: { list: async () => [], create: async () => ({ id: 1, status: "trialing" }) },
    licensing: { apply: async () => ({ applied: [], desired: [] }) },
  } as unknown as ConstructorParameters<typeof TrialOnboardingService>[0]);
  return { store, trials, ob, links, tick: (ms: number) => void (clock += ms) };
}
const servers: http.Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
});
async function serve(ob: TrialOnboardingService, o: { perIpHour?: number; resendPerIpHour?: number } = {}) {
  const app = express();
  app.use(express.json());
  app.use("/trial", createPublicTrialRouter({ onboarding: ob, autoProvision: true, ...o }));
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/trial`;
  const post = async (path: string, body: unknown) => {
    const r = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json().catch(() => null)) as Record<string, any> | null };
  };
  return { post };
}
const signup = (email: string, extra: Record<string, unknown> = {}) => ({ email, companyName: "Empresa Ficticia", fullName: "Persona Ficticia", country: "ES", termsAccepted: true, termsVersion: "2026-10-21", idempotencyKey: `k-${email.replace(/[^a-z0-9]/gi, "")}`.padEnd(20, "0"), ...extra });
const flush = () => new Promise((r) => setTimeout(r, 30));

describe("CAP-08 · estados de la página de alta con verificación", () => {
  it("pendiente: el alta responde 202 con el aviso «revisa tu correo» y manda UN enlace al correo (en memoria)", async () => {
    const h = harness();
    const { post } = await serve(h.ob);
    const r = await post("/", signup("ana@ejemplo.test"));
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({ status: "pending_verification" });
    await flush();
    expect(h.links).toHaveLength(1);
    expect(h.links[0].to).toBe("ana@ejemplo.test");
  });

  it("sin aceptar las condiciones no hay alta: 400 y nada se crea ni se envía", async () => {
    const h = harness();
    const { post } = await serve(h.ob);
    const r = await post("/", signup("sin@ejemplo.test", { termsAccepted: false }));
    expect(r.status).toBe(400);
    expect((await h.store.list({})).length).toBe(0);
    expect(h.links).toHaveLength(0);
  });

  it("lista: verificar con el enlace vigente devuelve 200 «active» con su dominio", async () => {
    const h = harness();
    await h.ob.register({ email: "eva@ejemplo.test", companyName: "Empresa Ficticia", idempotencyKey: "k-eva-0000000000000000" });
    const { post } = await serve(h.ob);
    const r = await post("/verify", { id: h.links[0].trialId, token: h.links[0].token });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ state: "active", activationPending: false, domain: expect.stringContaining(".app.example") });
  });

  it("caducada: 403 «invalid_link» con renewable:true solo para quien tiene el enlace; renovar manda otro al MISMO correo", async () => {
    const h = harness();
    await h.ob.register({ email: "lia@ejemplo.test", companyName: "Empresa Ficticia", idempotencyKey: "k-lia-0000000000000000" });
    const old = h.links[0];
    h.tick(2 * DAY);
    const { post } = await serve(h.ob);
    const r = await post("/verify", { id: old.trialId, token: old.token });
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ error: "invalid_link", renewable: true });
    expect((await post("/renew", { id: old.trialId, token: old.token })).status).toBe(202);
    await flush();
    expect(h.links[1]).toMatchObject({ to: "lia@ejemplo.test", resend: true });
  });

  it("cerrada: una solicitud cancelada responde igual que un enlace falso (403 sin «renewable»): la página no puede distinguirlas", async () => {
    const h = harness();
    await h.ob.register({ email: "cer@ejemplo.test", companyName: "Empresa Ficticia", idempotencyKey: "k-cer-0000000000000000" });
    const link = h.links[0];
    const t = await h.trials.must(link.trialId);
    await h.trials.cancel(t.id, t.version, "prueba de contrato", "qa");
    const { post } = await serve(h.ob);
    const closed = await post("/verify", { id: link.trialId, token: link.token });
    const fake = await post("/verify", { id: link.trialId, token: "x".repeat(43) });
    expect(closed.status).toBe(403);
    expect(closed.body).toEqual({ error: "invalid_link", message: "El enlace no es válido o ha caducado" });
    expect(closed.body).toEqual(fake.body);
    expect((await post("/renew", { id: link.trialId, token: link.token })).status).toBe(202);
    await flush();
    expect(h.links).toHaveLength(1); // cerrada: no se manda nada
  });

  it("límite visible: superar los intentos por IP devuelve 429 «rate_limited» (alta y reenvío)", async () => {
    const h = harness();
    const { post } = await serve(h.ob, { perIpHour: 3, resendPerIpHour: 2 });
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) statuses.push((await post("/resend", { email: `x${i}@ejemplo.test` })).status);
    expect(statuses).toEqual([202, 202, 429]);
  });

  it("límite NO visible: el tope de reenvíos por solicitud y 24 h no cambia la respuesta pública (202 idéntico) pero deja de enviar", async () => {
    const h = harness();
    await h.ob.register({ email: "tope@ejemplo.test", companyName: "Empresa Ficticia", idempotencyKey: "k-top-0000000000000000" });
    const { post } = await serve(h.ob, { resendPerIpHour: 50, perIpHour: 50 });
    const answers: unknown[] = [];
    for (let i = 0; i < 5; i++) {
      h.tick(3 * 60_000);
      answers.push((await post("/resend", { email: "tope@ejemplo.test" })).body);
      await flush();
    }
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(h.links.length).toBe(1 + 3); // el alta + 3 reenvíos permitidos en 24 h; los demás, ni correo ni aviso
  });

  it("país: el alta admite el código ISO de 2 letras y rechaza lo que no lo es (la lista de 18 países y prefijos es dato de la página)", async () => {
    const h = harness();
    const { post } = await serve(h.ob);
    expect((await post("/", signup("es@ejemplo.test", { country: "ES" }))).status).toBe(202);
    expect((await post("/", signup("zz@ejemplo.test", { country: "Narnia" }))).status).toBe(400);
    // Observación: el motor NO valida el código contra una lista (ZZ pasa): la lista de 18 países debe validarla la página o decidirse en el motor
    expect((await post("/", signup("zy@ejemplo.test", { country: "ZZ" }))).status).toBe(202);
  });
});

/**
 * Lo que hace la página pública ACTUAL (www.bigelephant.es/prueba-gratuita, script `trial.*.js`, solo lectura) con cada respuesta
 * del motor. Es una transcripción de su tabla de estados, no código de producto: sirve para comprobar que el motor sigue dando
 * lo que esa página espera y para fijar los mensajes neutrales (no confirman si existe una cuenta).
 */
function pageKind(status: number, body: Record<string, any> | null): { kind: string; renewable?: boolean; already?: boolean } {
  const n = body ?? {};
  if (status === 200 || status === 202) {
    const already = n.alreadyVerified === true ? { already: true } : {};
    return n.activationPending === false && n.state === "active" ? { kind: "ready", ...already } : { kind: "pending", ...already };
  }
  if (status === 403) return n.renewable === true ? { kind: "invalid", renewable: true } : { kind: "invalid" };
  if (status === 400) return { kind: "invalid" };
  if (status === 404) return { kind: "closed" };
  if (status === 429) return { kind: "rate_limited" };
  return { kind: "error" };
}

/** Los 18 países de la página actual (código ISO y prefijo), tal como los publica; es la fuente canónica disponible, no una suposición. */
const LIVE_COUNTRIES: ReadonlyArray<[string, string]> = [["ES", "+34"], ["PT", "+351"], ["AD", "+376"], ["FR", "+33"], ["IT", "+39"], ["DE", "+49"], ["GB", "+44"], ["IE", "+353"], ["NL", "+31"], ["BE", "+32"], ["CH", "+41"], ["MX", "+52"], ["AR", "+54"], ["CO", "+57"], ["CL", "+56"], ["PE", "+51"], ["UY", "+598"], ["US", "+1"]];

describe("CAP-08 · el motor sirve lo que la página actual espera", () => {
  it("cada estado del motor cae en el estado de página previsto", async () => {
    const h = harness();
    await h.ob.register({ email: "mapa@ejemplo.test", companyName: "Empresa Ficticia", idempotencyKey: "k-map-0000000000000000" });
    const link = h.links[0];
    const { post } = await serve(h.ob, { perIpHour: 50, resendPerIpHour: 50 });
    const pending = await post("/", signup("otra@ejemplo.test"));
    expect(pageKind(pending.status, pending.body)).toEqual({ kind: "pending" });
    const fake = await post("/verify", { id: link.trialId, token: "z".repeat(43) });
    expect(pageKind(fake.status, fake.body)).toEqual({ kind: "invalid" });
    const ok = await post("/verify", { id: link.trialId, token: link.token });
    expect(pageKind(ok.status, ok.body)).toEqual({ kind: "ready" });
    const again = await post("/verify", { id: link.trialId, token: link.token });
    expect(pageKind(again.status, again.body)).toEqual({ kind: "ready", already: true });
    h.tick(2 * DAY);
    await h.ob.register({ email: "cad@ejemplo.test", companyName: "Empresa Ficticia", idempotencyKey: "k-cad-0000000000000000" });
    const cad = h.links[h.links.length - 1];
    h.tick(2 * DAY);
    const expired = await post("/verify", { id: cad.trialId, token: cad.token });
    expect(pageKind(expired.status, expired.body)).toEqual({ kind: "invalid", renewable: true });
    const bad = await post("/", { email: "mal" });
    expect(pageKind(bad.status, bad.body)).toEqual({ kind: "invalid" });
  });

  it("enlace cerrado e inválido: mismo cuerpo neutral, sin confirmar si existe la cuenta ni su estado", async () => {
    const h = harness();
    await h.ob.register({ email: "neutro@ejemplo.test", companyName: "Empresa Ficticia", idempotencyKey: "k-neu-0000000000000000" });
    const link = h.links[0];
    const t = await h.trials.must(link.trialId);
    await h.trials.cancel(t.id, t.version, "contrato", "qa");
    const { post } = await serve(h.ob);
    const cerrado = await post("/verify", { id: link.trialId, token: link.token });
    const inexistente = await post("/verify", { id: 987654, token: link.token });
    const falso = await post("/verify", { id: link.trialId, token: "q".repeat(43) });
    for (const r of [cerrado, inexistente, falso]) expect(r.body).toEqual({ error: "invalid_link", message: "El enlace no es válido o ha caducado" });
    expect(JSON.stringify([cerrado.body, inexistente.body, falso.body])).not.toMatch(/ejemplo\.test|cancel|cerrad|existe|rechaz/i);
  });

  it("límite: el 429 es lo único que la página puede acreditar; el motor manda Retry-After y no revela datos privados", async () => {
    const h = harness();
    const app = express();
    app.use(express.json());
    app.use("/trial", createPublicTrialRouter({ onboarding: h.ob, autoProvision: true, resendPerIpHour: 1 }));
    const server = http.createServer(app);
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/trial/resend`;
    const hit = () => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "limite@ejemplo.test" }) });
    expect((await hit()).status).toBe(202);
    const limited = await hit();
    expect(limited.status).toBe(429);
    const retry = Number(limited.headers.get("retry-after"));
    expect(Number.isInteger(retry) && retry > 0 && retry <= 3600).toBe(true); // espera acreditada por el motor, como máximo una hora
    const text = await limited.text();
    expect(JSON.parse(text)).toEqual({ error: "rate_limited" });
    expect(text).not.toMatch(/ejemplo|@/);
  });

  it("países: los 18 de la página actual (y su prefijo con teléfono) los acepta la validación del motor tal cual; no se cambia ninguno por suposición", () => {
    expect(LIVE_COUNTRIES).toHaveLength(18);
    for (const [code, dial] of LIVE_COUNTRIES) {
      const p = normalizeProfile({ fullName: "Persona Ficticia", country: code, phone: `${dial} 600 000 000`, termsAccepted: true, termsVersion: "2026-10-21" }, T0);
      expect([code, p.country]).toEqual([code, code]);
    }
    // El motor valida la FORMA del código (2 letras), no la pertenencia a la lista: restringirla a estos 18 es decisión pendiente (no se ha tocado)
    expect(normalizeProfile({ fullName: "Persona Ficticia", country: "ZZ", termsAccepted: true }, T0).country).toBe("ZZ");
    expect(() => normalizeProfile({ fullName: "Persona Ficticia", country: "ESP", termsAccepted: true }, T0)).toThrow();
  });
});
