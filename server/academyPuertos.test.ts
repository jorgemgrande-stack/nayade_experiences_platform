/**
 * Elephant Academy, capa A, paso R2: cada puerto delega en la función actual del Core con los mismos argumentos, y todavía
 * nadie usa los puertos (no cambia ningún comportamiento).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const spy = vi.hoisted(() => {
  const calls: Array<[string, unknown[]]> = [];
  const f = (name: string, result: unknown = name) => (...args: unknown[]) => {
    calls.push([name, args]);
    return result;
  };
  return { calls, f };
});

vi.mock("./_core/expressAuth", () => ({ resolveSessionUser: spy.f("resolveSessionUser") }));
vi.mock("./communitiesDb", () => ({ ensureAccount: spy.f("ensureAccount") }));
vi.mock("./learningAccess", () => ({ hasLearningManage: spy.f("hasLearningManage"), learningLicenseAllowsWrite: spy.f("learningLicenseAllowsWrite") }));
vi.mock("./learningLicense", () => ({ learningLicensed: spy.f("learningLicensed") }));
vi.mock("./_core/files/limits", () => ({ learningStorageLimit: spy.f("learningStorageLimit") }));
vi.mock("./_core/files/service", () => ({
  fileService: () => ({
    putFile: spy.f("putFile"), find: spy.f("find"), read: spy.f("read"), openStream: spy.f("openStream"),
    storage: { presign: spy.f("presign") },
    meta: { usedBytes: spy.f("usedBytes", 7) },
  }),
}));
vi.mock("./db", () => ({ getDb: spy.f("getDb") }));
vi.mock("./shopOrdersDb", () => ({ appendOrderLogEntries: spy.f("appendOrderLogEntries") }));
vi.mock("./orderSupplements", () => ({
  paidOrderSupplements: spy.f("paidOrderSupplements"), linkSupplementEnrollment: spy.f("linkSupplementEnrollment"),
  markSupplementRefunded: spy.f("markSupplementRefunded"), markOrderSupplementsRefunded: spy.f("markOrderSupplementsRefunded"),
}));
vi.mock("./mailer", () => ({ sendEmail: spy.f("sendEmail") }));
vi.mock("./tenantBrand", () => ({ companyName: spy.f("companyName", "Empresa") }));
vi.mock("./_core/productIdentity", () => ({ publicBaseUrl: spy.f("publicBaseUrl", "https://x.example") }));
vi.mock("./checkoutExtrasDb", () => ({ resolveBuyerLocale: spy.f("resolveBuyerLocale") }));
vi.mock("./config", () => ({ getSystemSetting: spy.f("getSystemSetting") }));
vi.mock("./_core/tenantRegistry/scheduler", () => ({ scheduleTenantInterval: spy.f("scheduleTenantInterval") }));
vi.mock("./_core/metering", () => ({ meter: spy.f("meter") }));
vi.mock("./_core/ops/log", () => ({ opsLog: spy.f("opsLog") }));

import { coreAcademyPorts } from "./academy/coreAdapters";

const ROOT = path.resolve(__dirname, "..");
const last = () => spy.calls[spy.calls.length - 1];

describe("puertos de Academy: delegan en el Core", () => {
  const p = coreAcademyPorts();
  const req = { headers: {} } as never;
  const handler = () => undefined;
  const cases: Array<[string, () => unknown, string, unknown[]]> = [
    ["identity.sessionUser", () => p.identity.sessionUser(req), "resolveSessionUser", [req]],
    ["identity.ensureAccount", () => p.identity.ensureAccount("N", "a@b.example"), "ensureAccount", ["N", "a@b.example"]],
    ["permissions.hasManage", () => p.permissions.hasManage({ id: 1, role: "admin" }), "hasLearningManage", [{ id: 1, role: "admin" }]],
    ["plan.licensed", () => p.plan.licensed(), "learningLicensed", []],
    ["plan.writeAllowed", () => p.plan.writeAllowed(), "learningLicenseAllowsWrite", []],
    ["plan.storageLimit", () => p.plan.storageLimit(), "learningStorageLimit", []],
    ["plan.db", () => p.plan.db(), "getDb", []],
    ["orders.appendOrderLog", () => p.orders.appendOrderLog("M1", []), "appendOrderLogEntries", ["M1", []]],
    ["orders.paidSupplements", () => p.orders.paidSupplements("M1"), "paidOrderSupplements", ["M1"]],
    ["orders.linkSupplementEnrollment", () => p.orders.linkSupplementEnrollment(1, 2), "linkSupplementEnrollment", [1, 2]],
    ["orders.markSupplementRefunded", () => p.orders.markSupplementRefunded("M1", "g", "r"), "markSupplementRefunded", ["M1", "g", "r"]],
    ["orders.markOrderSupplementsRefunded", () => p.orders.markOrderSupplementsRefunded("M1", "r"), "markOrderSupplementsRefunded", ["M1", "r"]],
    ["storage.putFile", () => p.storage.putFile({ category: "learning-content" } as never), "putFile", [{ category: "learning-content" }]],
    ["storage.find", () => p.storage.find("o"), "find", ["o"]],
    ["storage.read", () => p.storage.read("o"), "read", ["o"]],
    ["storage.openStream", () => p.storage.openStream("o"), "openStream", ["o"]],
    ["storage.presign", () => p.storage.presign("k", 60, { contentType: "a/b", disposition: "inline" }), "presign", ["k", 60, { contentType: "a/b", disposition: "inline" }]],
    ["mail.send", () => p.mail.send({ to: "a@b.example", subject: "s", html: "h", category: "user_invite" }), "sendEmail", [{ to: "a@b.example", subject: "s", html: "h", category: "user_invite" }]],
    ["mail.buyerLocale", () => p.mail.buyerLocale(null), "resolveBuyerLocale", [null]],
    ["settings.get", () => p.settings.get("k", "f"), "getSystemSetting", ["k", "f"]],
    ["scheduler.everyPerTenant", () => p.scheduler.everyPerTenant("learning-sweep", 10, 5, handler), "scheduleTenantInterval", ["learning-sweep", 10, 5, handler]],
    ["erm.meter", () => p.erm.meter("academy.delivery.bytes", 3, "byte", { via: "stream" }), "meter", ["academy.delivery.bytes", 3, "byte", { via: "stream" }]],
    ["audit.log", () => p.audit.log("info", "evento", { n: 1 }), "opsLog", ["info", "Learning", "evento", { n: 1 }]],
  ];

  it.each(cases)("%s", async (_name, call, target, args) => {
    spy.calls.length = 0;
    await call();
    expect(last()).toEqual([target, args]);
  });

  it("uso, marca, idioma y empresa en curso", async () => {
    expect(await p.storage.usedBytes()).toBe(7);
    expect(p.mail.brand()).toEqual({ company: "Empresa", baseUrl: "https://x.example" });
    expect(p.i18n.fill("Hola {n}", { n: "Ana" })).toBe("Hola Ana");
    expect(p.i18n.texts("de")).toHaveProperty("emLearnBadge");
    expect(p.plan.tenantId()).toBeNull();
    expect(p.storage.deliveryMode()).toBe("stream");
  });
});

describe("puertos de Academy: nadie los usa todavía", () => {
  it("ningún fichero de producción importa server/academy/", () => {
    const walk = (dir: string): string[] =>
      fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) return e.name === "node_modules" || rel === "server/academy" ? [] : walk(rel);
        return /\.tsx?$/.test(e.name) && !/\.(test|spec|testkit)\.tsx?$/.test(e.name) ? [rel] : [];
      });
    const users = ["server", "shared", "client/src"].flatMap(walk).filter((rel) => /from\s+["'][^"']*\/academy\/(ports|coreAdapters)["']/.test(fs.readFileSync(path.join(ROOT, rel), "utf8")));
    expect(users).toEqual([]);
  }, 120_000);
});
