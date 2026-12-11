/**
 * Big Elephant CRM → Clientes SaaS → empresa → Accesos → «Invitar usuario», de extremo a extremo con una empresa real
 * (opt-in, REGISTRY_TEST_DATABASE_URL). El operador actúa por la API del plano de control; el Core ejecuta en la
 * empresa. El correo se captura (no sale nada) y el enlace recibido se usa como lo usaría la persona invitada.
 *
 *   REGISTRY_TEST_DATABASE_URL=mysql://root:ci_only@127.0.0.1:3418/registry_test \
 *     pnpm vitest run server/accesosInvitacion.e2e.mysql.test.ts
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import crypto from "node:crypto";
import mysql from "mysql2/promise";
import { startElephantStack, verifyTrialDomain, type ElephantStack } from "./elephantStack.testkit";

const sent: Array<{ to: string; html: string; text?: string; category?: string }> = [];
vi.mock("./mailer", async (original) => ({
  ...(await original<typeof import("./mailer")>()),
  sendEmail: async (m: { to: string; html: string; text?: string; category?: string }) => {
    sent.push(m);
    return true;
  },
}));

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const SECRET = `secreto-accesos-de-pruebas-${crypto.randomBytes(24).toString("hex")}`;
const PASSWORD = `clave-invitada-${crypto.randomBytes(8).toString("hex")}`;
const REASON = "Alta de un segundo responsable";

describe.skipIf(!URL_)("Accesos: invitar usuario desde Big Elephant CRM (MySQL real)", () => {
  let s: ElephantStack;
  let tenantId = "";
  let owner = "";
  const env = { MAIL_MODE: process.env.MAIL_MODE, MAIL_LIVE_AUTHORIZED: process.env.MAIL_LIVE_AUTHORIZED, MAIL_SENDING_DOMAIN: process.env.MAIL_SENDING_DOMAIN };

  const db = async <T = any>(q: string, params: unknown[] = []) => {
    const c = await s.tenantConn(tenantId);
    try {
      return (await c.query<mysql.RowDataPacket[]>(q, params))[0] as T[];
    } finally {
      await c.end();
    }
  };
  const operator = () => s.operatorTokens.admin;
  const list = (token = operator()) => s.cp("GET", `/tenants/${tenantId}/access`, { token });
  const invite = (email: string, role: string, token = operator(), name = "Persona Invitada") =>
    s.cp("POST", `/tenants/${tenantId}/access/invitations`, { token, body: { name, email, role, reason: REASON } });
  const act = (uid: number, action: string, body: Record<string, unknown> = {}) => s.cp("POST", `/tenants/${tenantId}/access/users/${uid}/${action}`, { token: operator(), body: { reason: REASON, ...body } });
  const userByEmail = async (email: string) => (await db("SELECT id, role, isActive, inviteAccepted, inviteToken FROM users WHERE email = ?", [email]))[0];
  const linkTo = (email: string) => {
    const m = sent.filter((x) => x.to === email).at(-1);
    const url = m && /https?:\/\/[^\s"'<>]+\/establecer-contrasena\?token=[^\s"'<>&]+/.exec(`${m.text ?? ""} ${m.html}`);
    if (!url) throw new Error(`Sin invitación para ${email}`);
    return new URL(url[0]).searchParams.get("token")!;
  };
  const accept = (token: string) => s.m(tenantId, "public.setPassword", { token, password: PASSWORD });
  const login = (email: string) => s.app(tenantId, "POST", "/api/auth/login", { body: { email, password: PASSWORD } });
  const events = async () => (await s.regPool.query<mysql.RowDataPacket[]>("SELECT * FROM tenant_events WHERE tenant_id = ? AND action = 'access.create_invite' ORDER BY id", [tenantId]))[0];

  beforeAll(async () => {
    Object.assign(process.env, { MAIL_MODE: "live", MAIL_LIVE_AUTHORIZED: "1", MAIL_SENDING_DOMAIN: "correo.example" });
    s = await startElephantStack(URL_!, { label: "inv", opsAccessSecret: SECRET });
    owner = `propietaria-${s.run}@invitaciones.example`;
    const r = await s.cp("POST", "/public/trial", { body: { email: owner, companyName: "Empresa Invitaciones", termsAccepted: true, termsVersion: "2026-10-21", idempotencyKey: crypto.randomBytes(12).toString("hex") } });
    expect(r.status).toBe(202);
    tenantId = String((await verifyTrialDomain(s, owner)).json.domain).split(".")[0];
    s.tenants.push(tenantId);
  }, 300_000);

  afterAll(async () => {
    await s?.close();
    for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  });

  it("ofrece los roles según el operador: «Administrador» solo a quien administra empresas", async () => {
    const full = await list();
    expect(full.status).toBe(200);
    expect(full.json.invitations.roles).toContain("admin");
    expect(full.json.invitations.roles).toContain("agente");
    expect(full.json.invitations.roles).not.toContain("user");
    expect(full.json.invitations.seats.used).toBeGreaterThanOrEqual(1);
    // Token con support:write pero sin tenants:write
    const limited = await list(s.adminToken);
    expect(limited.json.invitations.roles).not.toContain("admin");
    expect(limited.json.invitations.roles).toContain("agente");
    // Sin support:write no hay nada que conceder
    expect((await list(s.readerToken)).json.invitations.roles).toEqual([]);
  });

  it("sin permiso no se crea nada: lectura, comercial y rol no concedible", async () => {
    const email = `sin-permiso-${s.run}@invitaciones.example`;
    expect((await invite(email, "agente", s.readerToken)).status).toBe(403);
    expect((await invite(email, "agente", s.operatorTokens.sales)).status).toBe(403);
    const r = await invite(email, "admin", s.adminToken);
    expect(r.status).toBe(403);
    expect(r.json.error).toBe("role_not_allowed");
    expect((await invite(email, "superadmin")).status).toBe(400);
    expect(await userByEmail(email)).toBeUndefined();
    expect(sent.filter((x) => x.to === email)).toEqual([]);
  });

  it("el rol Soporte solo concede los roles ordinarios que admite ESA empresa", async () => {
    const support = s.operatorTokens.support;
    const offered = (await list(support)).json.invitations.roles;
    // Sin «Administrador» (permiso) y sin «Responsable de restaurante» (la empresa no tiene Restaurant Net)
    expect([...offered].sort()).toEqual(["agente", "controler", "monitor", "readonly"]);
    expect((await list()).json.invitations.roles).not.toContain("adminrest");

    const email = `soporte-${s.run}@invitaciones.example`;
    const admin = await invite(email, "admin", support);
    expect(admin.status).toBe(403);
    expect(admin.json.error).toBe("role_not_allowed");
    const restaurant = await invite(email, "adminrest", support);
    expect(restaurant.status).toBe(409);
    expect(restaurant.json.error).toBe("role_not_available");
    for (const role of ["user", "superadmin", "partner_admin", "supplier"]) expect((await invite(email, role, support)).status).toBe(400);
    expect(await userByEmail(email)).toBeUndefined();
    expect(sent.filter((x) => x.to === email)).toEqual([]);

    const ok = await invite(email, "monitor", support);
    expect(ok.status).toBe(200);
    expect(await userByEmail(email)).toMatchObject({ role: "monitor" });
    // Se revoca para no ocupar plaza en las pruebas siguientes (revocar también está al alcance de Soporte)
    expect((await s.cp("POST", `/tenants/${tenantId}/access/users/${ok.json.userId}/cancel_invite`, { token: support, body: { reason: REASON } })).status).toBe(200);
  });

  const second = () => `segunda-admin-${s.run}@invitaciones.example`;

  it("invita a un segundo administrador, que acepta el enlace y entra; queda en la auditoría con quién y qué rol", async () => {
    const r = await invite(second().toUpperCase(), "admin");
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ ok: true, mail: "sent" });
    expect(await userByEmail(second())).toMatchObject({ role: "admin", isActive: 1, inviteAccepted: 0 });
    expect((await list()).json.users.find((u: any) => u.id === r.json.userId)?.invitation).toBe("pending");

    expect((await accept(linkTo(second()))).status).toBe(200);
    expect((await login(second())).status).toBe(200);
    expect(await userByEmail(second())).toMatchObject({ inviteAccepted: 1, inviteToken: null });

    const e = (await events()).at(-1)!;
    expect(e.details).toMatchObject({ role: "admin", result: "ok", userId: r.json.userId, mail: "sent", reason: REASON });
    expect(JSON.stringify(e)).toContain("op-admin");
    expect(JSON.stringify(e.details)).not.toMatch(/@/);
  });

  it("duplicados: una cuenta existente (también la propietaria) o una invitación pendiente no se repiten", async () => {
    const existing = await invite(second(), "agente");
    expect(existing.status).toBe(409);
    expect(existing.json.error).toBe("user_exists");
    // La propietaria aún no ha aceptado su invitación de alta
    expect((await invite(owner, "agente")).json.error).toBe("invite_pending");
    expect((await userByEmail(owner)).role).toBe("admin");
    const email = `pendiente-${s.run}@invitaciones.example`;
    expect((await invite(email, "agente")).status).toBe(200);
    const again = await invite(email, "readonly");
    expect(again.status).toBe(409);
    expect(again.json.error).toBe("invite_pending");
    expect((await db("SELECT COUNT(*) AS n FROM users WHERE email = ?", [email]))[0].n).toBe(1);
    expect(sent.filter((x) => x.to === email)).toHaveLength(1);
    expect((await events()).at(-1)!.details).toMatchObject({ role: "readonly", result: "invite_pending" });
  });

  it("reenviar genera un enlace nuevo y anula el anterior", async () => {
    const email = `pendiente-${s.run}@invitaciones.example`;
    const uid = (await userByEmail(email)).id;
    const first = linkTo(email);
    const r = await act(uid, "invite", { confirmEmail: email });
    expect(r.status).toBe(200);
    expect(r.json.mail).toBe("sent");
    const renewed = linkTo(email);
    expect(renewed).not.toBe(first);
    expect((await accept(first)).status).not.toBe(200);
    expect((await userByEmail(email)).inviteAccepted).toBe(0);
  });

  it("revocar la invitación anula el enlace y libera la plaza; se puede volver a invitar", async () => {
    const email = `pendiente-${s.run}@invitaciones.example`;
    const uid = (await userByEmail(email)).id;
    const link = linkTo(email);
    const used = (await list()).json.invitations.seats.used;
    const r = await act(uid, "cancel_invite");
    expect(r.status).toBe(200);
    expect((await accept(link)).status).not.toBe(200);
    expect(await userByEmail(email)).toMatchObject({ isActive: 0, inviteToken: null, inviteAccepted: 0 });
    expect((await list()).json.invitations.seats.used).toBe(used - 1);
    expect((await act(uid, "cancel_invite")).json.error).toBe("not_pending");

    const back = await invite(email, "readonly");
    expect(back.status).toBe(200);
    expect(back.json.userId).toBe(uid);
    expect(await userByEmail(email)).toMatchObject({ role: "readonly", isActive: 1 });
    expect((await accept(linkTo(email))).status).toBe(200);
  });

  it("la propietaria sigue protegida y una invitación aceptada no se revoca", async () => {
    const o = await userByEmail(owner);
    expect((await act(o.id, "deactivate")).json.error).toBe("owner_protected");
    expect((await act(o.id, "cancel_invite")).json.error).toBe("owner_protected");
    expect((await act((await userByEmail(second())).id, "cancel_invite")).json.error).toBe("not_pending");
    expect((await userByEmail(owner)).isActive).toBe(1);
  });

  it("con las plazas del plan agotadas no se crea la cuenta ni se envía nada", async () => {
    const { seats } = (await list()).json.invitations;
    expect(typeof seats.limit).toBe("number");
    for (let i = seats.used; i < seats.limit; i++) {
      await db("INSERT INTO users (openId, name, email, loginMethod, role, isActive, inviteAccepted) VALUES (?, 'Relleno', ?, 'local', 'agente', 1, 1)", [`relleno-${crypto.randomBytes(8).toString("hex")}`, `relleno-${i}-${s.run}@invitaciones.example`]);
    }
    const email = `sin-plaza-${s.run}@invitaciones.example`;
    const r = await invite(email, "agente");
    expect(r.status).toBe(409);
    expect(r.json.error).toBe("seat_limit");
    expect(await userByEmail(email)).toBeUndefined();
    expect(sent.filter((x) => x.to === email)).toEqual([]);
    expect((await events()).at(-1)!.details).toMatchObject({ role: "agente", result: "seat_limit" });
    const after = (await list()).json.invitations.seats;
    expect(after.used).toBe(after.limit);
  });
});
