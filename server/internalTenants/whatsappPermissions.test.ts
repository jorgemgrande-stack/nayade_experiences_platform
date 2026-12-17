/**
 * Permiso corporativo de administración de WhatsApp IA: matriz de roles, clasificación completa de whatsappCloud.* y de las
 * credenciales del proveedor (fail-closed), y guarda de servidor común (empresa interna / cliente / soporte / sin sesión corporativa /
 * estado no verificable / sin escalada). Extremo a extremo con MySQL: whatsappPermisoCorporativo.e2e.mysql.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../routers";
import { sanitizeErrorShape } from "../_core/trpc";
import type { TrpcContext } from "../_core/context";
import { runWithTenant } from "../_core/tenant";
import { configureLicenseClassAccess } from "../_core/licenseClass/access";
import { CORPORATE_LICENSE_CLASS } from "../../shared/corporateNav";
import { CORPORATE_CAPABILITIES, CAPABILITY_LABEL, ROLE_DEFAULT_CAPABILITIES, effectiveCapabilities, isCapability, panelRoleFor, type CorporateCapability } from "./capabilities";
import { ManagementCapabilityError } from "./corporateManagement";
import { WHATSAPP_ERROR_CODE, WHATSAPP_NOT_MANAGEMENT, WHATSAPP_PROVIDER_PATHS, WhatsappCapabilityError, isWhatsappManagement } from "./whatsappPermissions";
import { TELEPHONY_ERROR_CODE, TelephonyCapabilityError } from "./telephonyPermissions";

const caps = (...c: CorporateCapability[]) => new Set<CorporateCapability>(c);
const procs = Object.keys((appRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures).filter((p) => p.startsWith("whatsappCloud."));

describe("matriz de roles: whatsapp.manage", () => {
  it("está registrada con etiqueta y ayuda, y es independiente de telephony.manage", () => {
    expect(isCapability("whatsapp.manage")).toBe(true);
    expect(CAPABILITY_LABEL["whatsapp.manage"].label).toBe("Administrar WhatsApp IA");
    expect(effectiveCapabilities("admin", { "telephony.manage": true }).has("whatsapp.manage")).toBe(false);
    expect(effectiveCapabilities("admin", { "whatsapp.manage": true }).has("telephony.manage")).toBe(false);
  });
  it("por defecto solo el superadministrador; administración y el resto, no", () => {
    expect(effectiveCapabilities("superadmin").has("whatsapp.manage")).toBe(true);
    for (const r of ["admin", "sales", "support", "readonly", "desconocido"]) expect(effectiveCapabilities(r).has("whatsapp.manage"), r).toBe(false);
    expect(ROLE_DEFAULT_CAPABILITIES.admin.length).toBe(CORPORATE_CAPABILITIES.length - 2);
  });
  it("la concesión explícita la da a cualquier rol no superadmin y se retira; al superadmin no se le quita", () => {
    for (const r of ["admin", "sales", "support", "readonly"]) {
      expect(effectiveCapabilities(r, { "whatsapp.manage": true }).has("whatsapp.manage"), r).toBe(true);
      expect(effectiveCapabilities(r, { "whatsapp.manage": false }).has("whatsapp.manage"), r).toBe(false);
    }
    expect(effectiveCapabilities("superadmin", { "whatsapp.manage": false }).has("whatsapp.manage")).toBe(true);
  });
  it("las operaciones de equipo no la necesitan (ventas conserva su bandeja) y la capacidad no cambia el rol de panel", () => {
    expect(effectiveCapabilities("sales").has("comms.manage")).toBe(true);
    expect(panelRoleFor(caps("whatsapp.manage"))).toBe("readonly");
  });
});

describe("clasificación (fail-closed)", () => {
  it("todo whatsappCloud.* es de gestión salvo la lista cerrada de equipo, y esa lista no tiene nombres obsoletos", () => {
    expect(procs.length).toBeGreaterThanOrEqual(24);
    for (const n of WHATSAPP_NOT_MANAGEMENT) expect(procs, `obsoleto: ${n}`).toContain(`whatsappCloud.${n}`);
    const management = procs.filter((p) => isWhatsappManagement(p));
    expect(management.length).toBe(procs.length - WHATSAPP_NOT_MANAGEMENT.length);
    for (const p of ["verify", "setup", "metaRequirements", "subscribe", "metaSignup", "metaStart", "metaComplete", "metaContinue", "saveSettings", "knowledge", "addKnowledge", "updateKnowledge", "archiveKnowledge"]) expect(management, p).toContain(`whatsappCloud.${p}`);
    for (const p of ["status", "templates", "settings", "conversations", "conversation", "markRead", "setNeedsHuman", "reply", "sendTemplate", "suggest", "aiLog"]) expect(management, p).not.toContain(`whatsappCloud.${p}`);
  });
  it("un procedimiento nuevo sin clasificar exige gestionar; lo ajeno no se toca", () => {
    expect(isWhatsappManagement("whatsappCloud.nuevo")).toBe(true);
    expect(isWhatsappManagement("zadarma.assign")).toBe(false);
    expect(isWhatsappManagement("whatsappButton.publish")).toBe(false);
  });
  it("las credenciales del proveedor son de gestión solo si el proveedor es whatsapp_cloud (decide la entrada)", () => {
    for (const p of WHATSAPP_PROVIDER_PATHS) {
      expect(isWhatsappManagement(p, { provider: "whatsapp_cloud" }), p).toBe(true);
      expect(isWhatsappManagement(p, { provider: "stripe" }), p).toBe(false);
      expect(isWhatsappManagement(p, undefined), p).toBe(false);
      expect(isWhatsappManagement(p, "whatsapp_cloud"), p).toBe(false);
    }
    expect(WHATSAPP_PROVIDER_PATHS.every((p) => procs.length > 0 && p.startsWith("integrations."))).toBe(true);
  });
});

const user = (role: string, loginMethod = "corporate") =>
  ({ id: 7, openId: "corp:x", email: "empleado@big.example", name: "Empleado", loginMethod, role, createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() }) as unknown as NonNullable<TrpcContext["user"]>;
const ctxOf = (role: string, corporate?: { caps: Set<CorporateCapability>; verified?: boolean } | null, loginMethod?: string): TrpcContext => ({
  user: user(role, loginMethod),
  req: { protocol: "https", headers: {} } as TrpcContext["req"],
  res: {} as TrpcContext["res"],
  ...(corporate !== undefined ? { corporate } : {}),
});
const errorOf = async (p: Promise<unknown>) => (await p.then(() => null, (x) => x)) as TRPCError | null;
const waDenied = (e: TRPCError | null) => e instanceof TRPCError && e.cause instanceof WhatsappCapabilityError;
const unverifiable = (e: TRPCError | null) => (e?.cause as { appCode?: string } | undefined)?.appCode === "CORPORATE_CAPS_UNVERIFIABLE";

describe("guarda de servidor (común con telefonía)", () => {
  const prev = process.env.TENANT_MODE;
  beforeAll(() => {
    process.env.TENANT_MODE = "multi";
    configureLicenseClassAccess({ classOf: async (t) => (t === "propia" ? CORPORATE_LICENSE_CLASS : null) });
  });
  afterAll(() => {
    configureLicenseClassAccess(null);
    if (prev === undefined) delete process.env.TENANT_MODE; else process.env.TENANT_MODE = prev;
  });
  const inTenant = <T,>(t: string, fn: () => Promise<T>) => runWithTenant(t, fn);

  it("empresa interna: la gestión sin la capacidad o sin sesión corporativa se deniega con código estable; con ella pasa la guarda", async () => {
    await inTenant("propia", async () => {
      for (const c of [{ caps: caps("usage.view", "studio.admin", "telephony.manage") }, { caps: caps() }, null, undefined]) {
        for (const call of [(x: ReturnType<typeof appRouter.createCaller>) => x.whatsappCloud.setup(), (x: ReturnType<typeof appRouter.createCaller>) => x.whatsappCloud.knowledge(), (x: ReturnType<typeof appRouter.createCaller>) => x.whatsappCloud.verify()]) {
          const e = await errorOf(call(appRouter.createCaller(ctxOf("admin", c))));
          expect(waDenied(e), JSON.stringify(c)).toBe(true);
          expect(e!.code).toBe("FORBIDDEN");
          expect(sanitizeErrorShape({ message: "x", data: { code: "FORBIDDEN" } }, e!).data).toMatchObject({ appCode: WHATSAPP_ERROR_CODE });
        }
      }
      const ok = await errorOf(appRouter.createCaller(ctxOf("admin", { caps: caps("whatsapp.manage") })).whatsappCloud.setup());
      expect(waDenied(ok)).toBe(false);
    });
  });
  it("las credenciales del proveedor: whatsapp_cloud se deniega; otro proveedor no depende de esta capacidad", async () => {
    await inTenant("propia", async () => {
      const c = appRouter.createCaller(ctxOf("admin", { caps: caps("studio.admin") }));
      for (const call of [() => c.integrations.test({ provider: "whatsapp_cloud" } as never), () => c.integrations.clear({ provider: "whatsapp_cloud" } as never), () => c.integrations.save({ provider: "whatsapp_cloud", values: {} } as never)]) {
        expect(waDenied(await errorOf(call()))).toBe(true);
      }
      expect(waDenied(await errorOf(c.integrations.test({ provider: "stripe" } as never)))).toBe(false);
      expect(waDenied(await errorOf(appRouter.createCaller(ctxOf("admin", { caps: caps("whatsapp.manage") })).integrations.test({ provider: "whatsapp_cloud" } as never)))).toBe(false);
    });
  });
  it("las operaciones de equipo no cambian: bandeja, respuesta, sugerencias y registro de IA no exigen la capacidad", async () => {
    await inTenant("propia", async () => {
      const c = appRouter.createCaller(ctxOf("agente", { caps: caps("comms.manage") }));
      for (const call of [() => c.whatsappCloud.status(), () => c.whatsappCloud.conversations({} as never), () => c.whatsappCloud.aiLog(), () => c.whatsappCloud.settings(), () => c.whatsappCloud.templates()]) {
        expect(waDenied(await errorOf(call()))).toBe(false);
      }
    });
  });
  it("empresa cliente y soporte delegado: la guarda no actúa", async () => {
    await inTenant("cliente", async () => {
      expect(waDenied(await errorOf(appRouter.createCaller(ctxOf("admin", null)).whatsappCloud.setup()))).toBe(false);
      expect(waDenied(await errorOf(appRouter.createCaller(ctxOf("admin", { caps: caps() })).whatsappCloud.setup()))).toBe(false);
    });
    await inTenant("propia", async () => {
      expect(waDenied(await errorOf(appRouter.createCaller(ctxOf("admin", undefined, "support")).whatsappCloud.setup()))).toBe(false);
    });
  });
  it("estado no verificable (CP sin respuesta): se consulta con lo último conocido, no se gestiona (mutaciones)", async () => {
    await inTenant("propia", async () => {
      const c = appRouter.createCaller(ctxOf("admin", { caps: caps("whatsapp.manage"), verified: false }));
      const m = await errorOf(c.whatsappCloud.verify());
      expect(m?.code).toBe("FORBIDDEN");
      expect(unverifiable(m)).toBe(true);
      const q = await errorOf(c.whatsappCloud.setup());
      expect(waDenied(q)).toBe(false);
      expect(unverifiable(q)).toBe(false);
    });
  });
  it("cada área exige SU capacidad: telephony.manage no abre WhatsApp ni al revés", async () => {
    await inTenant("propia", async () => {
      expect(waDenied(await errorOf(appRouter.createCaller(ctxOf("admin", { caps: caps("telephony.manage") })).whatsappCloud.setup()))).toBe(true);
      const e = await errorOf(appRouter.createCaller(ctxOf("admin", { caps: caps("whatsapp.manage") })).zadarma.overview());
      expect(e?.cause instanceof TelephonyCapabilityError).toBe(true);
      expect((e?.cause as ManagementCapabilityError).appCode).toBe(TELEPHONY_ERROR_CODE);
    });
  });
});
