/**
 * Gestión del correo contratado: recorrido, permisos entre empresas, proveedor caído, confirmaciones de borrado y que
 * las contraseñas no queden en ningún sitio. Proveedor SIMULADO (no se contacta con Dinahosting).
 */
import { describe, expect, it } from "vitest";
import { claveDePrueba } from "./mailTestKit.testkit";
import { createMailAdmin, memoryMailAudit, parseUsedSpace, type MailCall } from "./commerce/mailAdmin";
import { DomainOrderError } from "./commerce/domainOrders";
import { simulatedMail } from "./controlPlane/dinahostingMailSim";
import { createDinahostingServices, mailForm } from "./controlPlane/dinahostingServices";
import { MAIL_OPS } from "../shared/mailAdmin";
import { SUPPORT_POLICY_NAMES } from "./_core/support/policy";
import type { MailBoxesView, MailBoxView, MailDomainView, MailProtectionView } from "../shared/mailAdmin";

const [PASS, OTRA, ORIGEN, DESTINO] = [claveDePrueba(), claveDePrueba(), claveDePrueba(), claveDePrueba()];
function setup(over?: (inner: MailCall) => MailCall) {
  const sim = simulatedMail();
  const sent: Array<{ command: string; params: Record<string, unknown> }> = [];
  const base: MailCall = async (command, params) => {
    sent.push({ command, params });
    return sim.call(command, params);
  };
  const call = over ? over(base) : base;
  const audit = memoryMailAudit();
  const logs: unknown[] = [];
  // Servicio 1 de la empresa «a» (uno.example) y servicio 2 de la empresa «b» (dos.example)
  const owner: Record<number, [string, string]> = { 1: ["a", "uno.example"], 2: ["b", "dos.example"] };
  const admin = createMailAdmin({
    resolve: async (tenantId, id) => {
      const s = owner[id];
      if (!s || s[0] !== tenantId) throw new DomainOrderError(404, "not_found", "Pedido no encontrado");
      return { domain: s[1], call, dnsManaged: async () => true };
    },
    audit,
    log: (...args) => logs.push(args),
  });
  const act = (op: string, params: Record<string, unknown> = {}, confirm?: string, tenant = "a", id = 1) => admin.act(tenant, id, { op, params, confirm, actor: "user:1" });
  const boxes = async () => ((await admin.view("a", 1, "boxes")) as MailBoxesView).boxes;
  return { admin, act, boxes, audit, sent, logs, sim };
}

describe("gestión del correo", () => {
  it("recorrido: crear, restablecer contraseña, reenviar con copia, desactivar y reactivar", async () => {
    const t = setup();
    await expect(t.act("box.create", { account: "Info", password: PASS })).resolves.toEqual({ result: "applied" });
    await expect(t.act("box.password", { account: "info", password: OTRA })).resolves.toEqual({ result: "applied" });
    await expect(t.act("box.copy.set", { account: "info", destination: ["copia@otro.example"] })).resolves.toEqual({ result: "applied" });
    await expect(t.act("redirect.create", { alias: "ventas", destination: ["info@uno.example"] })).resolves.toEqual({ result: "applied" });
    await t.act("box.deactivate", { account: "info" });
    expect((await t.boxes())[0]).toMatchObject({ account: "info", disabled: true, usedSpace: "0 MB" });
    expect(((await t.admin.view("a", 1, "box", { account: "info" })) as MailBoxView).autoReply).toEqual({ ok: true, value: null });
    // Desactivar conserva el buzón y su configuración
    expect(((await t.admin.view("a", 1, "box", { account: "info" })) as MailBoxView).copyTo).toEqual({ ok: true, value: ["copia@otro.example"] });
    await t.act("box.activate", { account: "info" });
    expect((await t.boxes())[0]!.disabled).toBe(false);
    const domain = (await t.admin.view("a", 1, "domain")) as MailDomainView;
    expect(domain.redirects).toMatchObject({ ok: true, value: [{ alias: "ventas", destination: ["info@uno.example"] }] });
    expect(t.audit.rows.map((r) => [r.op, r.target, r.result])).toContainEqual(["box.password", "info@uno.example", "applied"]);
  });

  it("las contraseñas no quedan en el historial, en las respuestas ni en los registros", async () => {
    const t = setup();
    await t.act("box.create", { account: "info", password: PASS });
    await t.act("import.imap", { originEmailAddress: "viejo@otro.example", originPassword: ORIGEN, originServer: "imap.otro.example", create: true, destinationUser: "viejo", destinationPassword: DESTINO });
    await expect(t.act("box.password", { account: "info", password: "corta" })).rejects.toThrow(/Revisa los datos/);
    const seen = JSON.stringify([t.audit.rows, t.logs, await t.admin.view("a", 1, "history"), await t.boxes()]);
    for (const secret of [PASS, ORIGEN, DESTINO]) expect(seen).not.toContain(secret);
  });

  it("otra empresa no ve ni toca el servicio, y un buzón ajeno no existe", async () => {
    const t = setup();
    await t.act("box.create", { account: "info", password: PASS });
    await expect(t.admin.view("b", 1, "boxes")).rejects.toMatchObject({ status: 404 });
    await expect(t.act("box.delete", { account: "info" }, "info@uno.example", "b", 1)).rejects.toMatchObject({ status: 404 });
    // En su propio servicio, ese nombre no es un buzón suyo
    await expect(t.act("box.delete", { account: "info" }, "info@dos.example", "b", 2)).rejects.toMatchObject({ status: 404 });
    expect(await t.boxes()).toHaveLength(1);
    expect(t.sent.some((s) => s.command === "Hosting_Email_Account_Delete")).toBe(false);
  });

  it("vaciar y eliminar exigen escribir la dirección exacta; son órdenes distintas", async () => {
    const t = setup();
    await t.act("box.create", { account: "info", password: PASS });
    for (const confirm of [undefined, "", "info", "otro@uno.example"]) {
      await expect(t.act("box.delete", { account: "info" }, confirm)).rejects.toMatchObject({ code: "confirmation_required" });
      await expect(t.act("box.empty", { account: "info" }, confirm)).rejects.toMatchObject({ code: "confirmation_required" });
    }
    await t.act("box.empty", { account: "info" }, "info@uno.example");
    expect(await t.boxes()).toHaveLength(1);
    await t.act("box.delete", { account: "info" }, " INFO@uno.example ");
    expect(await t.boxes()).toHaveLength(0);
    expect(t.sent.filter((s) => /Account_(Empty|Delete)$/.test(s.command)).map((s) => s.command)).toEqual(["Hosting_Email_Account_Empty", "Hosting_Email_Account_Delete"]);
    // Toda operación destructiva del catálogo pide confirmación
    expect(Object.entries(MAIL_OPS).filter(([, o]) => o.kind === "destructive").map(([k]) => k).sort()).toEqual(["autoreply.delete", "backup.restore", "box.delete", "box.empty", "filter.delete", "redirect.delete", "retention.set"]);
  });

  it("sin respuesta del proveedor no se repite: se comprueba leyendo, y si no se puede saber queda «revisar»", async () => {
    let drop = true;
    // La orden se ejecuta pero la respuesta se pierde
    const t = setup((inner) => async (command, params) => {
      const reply = await inner(command, params);
      if (drop && /Account_(Create|Empty)$/.test(command)) throw new Error("timeout");
      return reply;
    });
    await expect(t.act("box.create", { account: "info", password: PASS })).resolves.toEqual({ result: "applied" });
    await expect(t.act("box.empty", { account: "info" }, "info@uno.example")).resolves.toEqual({ result: "review" });
    expect(t.sent.filter((s) => s.command === "Hosting_Email_Account_Create")).toHaveLength(1);
    drop = false;
  });

  it("proveedor caído: nada se da por hecho ni se envía a ciegas", async () => {
    const t = setup(() => async () => {
      throw new Error("sin red");
    });
    await expect(t.admin.view("a", 1, "boxes")).rejects.toMatchObject({ code: "provider_unavailable" });
    await expect(t.act("box.delete", { account: "info" }, "info@uno.example")).rejects.toMatchObject({ code: "provider_unavailable" });
    const protection = (await t.admin.view("a", 1, "protection")) as MailProtectionView;
    expect(protection.antispam).toEqual({ ok: false, reason: "unavailable" });
    expect(t.audit.rows).toHaveLength(0);
  });

  it("un rechazo del proveedor se muestra como tal (el plan puede no incluirlo) y queda anotado", async () => {
    const t = setup((inner) => async (command, params) => (/Dkim|Antivirus/.test(command) ? { code: 2201, data: null } : inner(command, params)));
    await expect(t.act("dkim.on")).rejects.toMatchObject({ code: "provider_rejected" });
    expect(((await t.admin.view("a", 1, "domain")) as MailDomainView).dkim).toEqual({ ok: false, reason: "rejected", code: 2201 });
    expect(t.audit.rows.at(-1)).toMatchObject({ op: "dkim.on", result: "rejected", providerCode: 2201 });
  });

  it("la importación queda pendiente; ajustes del dominio, retención, filtros y restauración", async () => {
    const t = setup();
    await t.act("box.create", { account: "info", password: PASS });
    await expect(t.act("import.pop", { originEmailAddress: "a@otro.example", originPassword: ORIGEN, originServer: "pop.otro.example", create: false, destinationUser: "info" })).resolves.toEqual({ result: "pending" });
    await t.act("catchall.set", { destination: ["info@uno.example"] });
    await t.act("filter.create", { searchSubject: "EmailFrom", searchObject: "spam@x.example", action: "delete" });
    const rules = ((await t.admin.view("a", 1, "protection")) as MailProtectionView).filters;
    expect(rules).toMatchObject({ ok: true, value: [{ field: "EmailFrom", action: "delete" }] });
    await expect(t.act("filter.delete", { ruleId: 999 }, "uno.example")).rejects.toMatchObject({ status: 404 });
    await expect(t.act("retention.set", { alias: "info", scope: "read", antique: "year", ifExceedsSize: "any" })).rejects.toMatchObject({ code: "confirmation_required" });
    await expect(t.act("retention.set", { alias: "info", scope: "read", antique: "year", ifExceedsSize: "any" }, "info@uno.example")).resolves.toEqual({ result: "applied" });
    await expect(t.act("backup.restore", { date: "2026-12-05 03:00:00", account: "info", notificationEmail: "a@uno.example" }, "info@uno.example")).resolves.toEqual({ result: "pending" });
    expect(t.sent.at(-1)!.params).toMatchObject({ hosting: "uno.example", emailAccounts: "info" });
  });

  it("no se cuelan operaciones fuera del catálogo ni parámetros de más (p. ej. otro hosting)", async () => {
    const t = setup();
    await expect(t.act("Billing_Buy_Hosting", {})).rejects.toThrow(/no disponible/);
    await expect(t.act("box.create", { account: "info", password: PASS, hosting: "dos.example" })).rejects.toThrow(/Revisa los datos/);
    expect(t.sent).toHaveLength(0);
    expect(SUPPORT_POLICY_NAMES.forbidden).toContain("domains.mailAction");
  });

  it("proveedor real: solo comandos de correo permitidos, listas indexadas y lectura tolerante del espacio", async () => {
    const bodies: string[] = [];
    const real = createDinahostingServices({ username: "u", password: "p", client: {} as never, fetch: (async (_url: unknown, init: { body: URLSearchParams }) => {
      bodies.push(String(init.body));
      return new Response(JSON.stringify({ responseCode: 1000, data: null }), { status: 200 });
    }) as unknown as typeof fetch });
    await expect(real.mailCall("Billing_Buy_Hosting", {})).rejects.toThrow(/no permitido/);
    expect(bodies).toHaveLength(0);
    await real.mailCall("Hosting_Email_Account_SetCopyTo", { hosting: "uno.example", account: "info", destination: ["a@x.example", "b@x.example"] });
    expect(new URLSearchParams(bodies[0]).get("destination[1]")).toBe("b@x.example");
    expect(mailForm({ active: false, ruleId: 3 })).toEqual({ active: "false", ruleId: "3" });
    expect(parseUsedSpace("raro")).toEqual({ total: null, byAccount: new Map() });
    expect(parseUsedSpace([{ alias: "info", used: 12 }]).byAccount.get("info")).toBe("12");
  });
});

describe("todas las operaciones del catálogo", () => {
  it("cada una llega al proveedor simulado con su comando y queda anotada", async () => {
    const t = setup();
    const box = "info";
    const run: Array<[string, Record<string, unknown>, string?]> = [
      ["box.create", { account: box, password: PASS }], ["box.password", { account: box, password: OTRA }], ["box.deactivate", { account: box }], ["box.activate", { account: box }],
      ["box.copy.set", { account: box, destination: ["c@x.example"] }], ["box.copy.remove", { account: box }],
      ["redirect.create", { alias: "ventas", destination: ["c@x.example"] }], ["redirect.update", { alias: "ventas", destination: ["d@x.example"] }], ["redirect.delete", { alias: "ventas" }, "ventas@uno.example"],
      ["catchall.set", { destination: ["c@x.example"] }], ["catchall.off", {}],
      ["autoreply.save", { alias: box, text: "Fuera", start: "2026-12-20 00:00:00", end: "2026-12-27 00:00:00" }], ["autoreply.deactivate", { alias: box }], ["autoreply.activate", { alias: box }], ["autoreply.delete", { alias: box }, "info@uno.example"],
      ["retention.set", { alias: box, scope: "all", antique: "year", ifExceedsSize: "1GB" }, "info@uno.example"], ["retention.remove", { alias: box }],
      ["filter.create", { searchSubject: "EmailSubject", searchObject: "oferta", action: "mark", markLabel: "Publi" }], ["filter.spam", { action: "reject" }], ["filter.delete", { ruleId: 1 }, "uno.example"], ["filter.geo", { active: true }],
      ["antispam.off", {}], ["antispam.on", {}], ["antispam.action", { action: "delete" }], ["antispam.score", { score: 7 }],
      ["antispam.allow", { domain: "bueno.example" }], ["antispam.allow.remove", { domain: "bueno.example" }], ["antispam.block", { domain: "malo.example" }], ["antispam.block.remove", { domain: "malo.example" }],
      ["antivirus.action", { action: "mark" }], ["antivirus.file", { tag: "exe", action: "deny" }],
      ["dkim.on", {}], ["dkim.off", {}], ["tls.on", {}], ["tls.off", {}],
      ["import.imap", { originEmailAddress: "a@x.example", originPassword: ORIGEN, originServer: "imap.x.example", create: false, destinationUser: box }],
      ["import.pop", { originEmailAddress: "a@x.example", originPassword: ORIGEN, originServer: "pop.x.example", create: false, destinationUser: box }],
      ["backup.restore", { date: "2026-12-05 03:00:00", account: box, notificationEmail: "a@uno.example" }, "info@uno.example"],
      ["box.empty", { account: box }, "info@uno.example"], ["box.delete", { account: box }, "info@uno.example"],
    ];
    for (const [op, params, confirm] of run) await expect(t.act(op, params, confirm), op).resolves.toHaveProperty("result");
    expect(new Set(run.map(([op]) => op))).toEqual(new Set(Object.keys(MAIL_OPS)));
    expect(new Set(t.audit.rows.map((r) => r.op))).toEqual(new Set(Object.keys(MAIL_OPS)));
    expect(t.audit.rows.every((r) => r.result === "applied" || r.result === "pending")).toBe(true);
  });
});
