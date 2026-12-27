/**
 * Permiso corporativo de gestión de telefonía: matriz de roles, clasificación completa de `zadarma.*` (fail-closed) y guarda de
 * servidor (empresa interna / cliente / soporte / sin sesión corporativa). La prueba de extremo a extremo con MySQL está en
 * telefoniaPermisoCorporativo.e2e.mysql.test.ts. Diseño: docs/telefonia-permiso-gestion-corporativa.md
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../routers";
import { sanitizeErrorShape } from "../_core/trpc";
import type { TrpcContext } from "../_core/context";
import { runWithTenant } from "../_core/tenant";
import { configureLicenseClassAccess } from "../_core/licenseClass/access";
import { effectiveSessionCaps } from "../_core/corporate/currentCaps";
import { CORPORATE_LICENSE_CLASS } from "../../shared/corporateNav";
import { CORPORATE_CAPABILITIES, CAPABILITY_LABEL, ROLE_DEFAULT_CAPABILITIES, effectiveCapabilities, isCapability, panelRoleFor, type CorporateCapability } from "./capabilities";
import { TELEPHONY_ERROR_CODE, TELEPHONY_NOT_MANAGEMENT, TelephonyCapabilityError, isTelephonyManagement, telephonyManageAllowed } from "./telephonyPermissions";

const caps = (...c: CorporateCapability[]) => new Set<CorporateCapability>(c);
const zadarmaProcs = Object.keys((appRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures).filter((p) => p.startsWith("zadarma."));

describe("matriz de roles: telephony.manage", () => {
  it("está registrada como capacidad con etiqueta y ayuda", () => {
    expect(isCapability("telephony.manage")).toBe(true);
    expect(CORPORATE_CAPABILITIES).toContain("telephony.manage");
    expect(CAPABILITY_LABEL["telephony.manage"].label).toBe("Gestionar telefonía");
  });
  it("por defecto solo el superadministrador; administración y el resto, no (D1); no se crea telephony.view (D2)", () => {
    expect(effectiveCapabilities("superadmin").has("telephony.manage")).toBe(true);
    for (const r of ["admin", "sales", "support", "readonly", "desconocido"]) expect(effectiveCapabilities(r).has("telephony.manage"), r).toBe(false);
    expect(ROLE_DEFAULT_CAPABILITIES.admin.length).toBe(CORPORATE_CAPABILITIES.length - 2); // sin telephony.manage ni whatsapp.manage (permisos de gestión por área)
    expect((CORPORATE_CAPABILITIES as readonly string[]).includes("telephony.view")).toBe(false);
  });
  it("la concesión explícita por persona la da a cualquier rol que no sea superadmin y se puede retirar; al superadmin no se le quita", () => {
    for (const r of ["admin", "sales", "support", "readonly"]) {
      expect(effectiveCapabilities(r, { "telephony.manage": true }).has("telephony.manage"), r).toBe(true);
      expect(effectiveCapabilities(r, { "telephony.manage": false }).has("telephony.manage"), r).toBe(false);
    }
    expect(effectiveCapabilities("superadmin", { "telephony.manage": false }).has("telephony.manage")).toBe(true);
  });
  it("el resto de capacidades de administración no cambia (no regresión)", () => {
    const rest = (r: string) => Array.from(effectiveCapabilities(r)).filter((c) => c !== "telephony.manage" && c !== "whatsapp.manage").sort();
    expect(rest("admin")).toEqual(CORPORATE_CAPABILITIES.filter((c) => c !== "telephony.manage" && c !== "whatsapp.manage").sort());
    expect(rest("sales")).toEqual(["catalog.edit", "comms.manage", "content.edit", "modules.view", "usage.view"]);
  });
  it("la capacidad no cambia el rol de panel: sin escalada", () => {
    expect(panelRoleFor(caps("telephony.manage"))).toBe("readonly");
    expect(panelRoleFor(caps("telephony.manage", "content.edit"))).toBe("agente");
  });
});

describe("clasificación de zadarma.* (fail-closed)", () => {
  it("todo lo que no está en la lista cerrada es de gestión, y la lista no tiene nombres obsoletos", () => {
    expect(zadarmaProcs.length).toBeGreaterThan(40);
    for (const n of TELEPHONY_NOT_MANAGEMENT) expect(zadarmaProcs, `obsoleto: ${n}`).toContain(`zadarma.${n}`);
    const management = zadarmaProcs.filter((p) => isTelephonyManagement(p));
    expect(management.length).toBe(zadarmaProcs.length - TELEPHONY_NOT_MANAGEMENT.length);
    for (const p of ["zadarma.assign", "zadarma.orderNumber", "zadarma.overview", "zadarma.registerAccount", "zadarma.saveVoiceTransfer"]) expect(management, p).toContain(p);
  });
  it("un procedimiento nuevo de zadarma.* sin clasificar exige gestionar; lo ajeno a zadarma no se toca", () => {
    expect(isTelephonyManagement("zadarma.procedimientoNuevo")).toBe(true);
    expect(isTelephonyManagement("zadarma.calls")).toBe(false);
    expect(isTelephonyManagement("cms.publishPage")).toBe(false);
    expect(isTelephonyManagement("zadarmaOtro.assign")).toBe(false);
  });
  it("la comprobación de la capacidad exige que la lleve la sesión", () => {
    expect(telephonyManageAllowed(null)).toBe(false);
    expect(telephonyManageAllowed(undefined)).toBe(false);
    expect(telephonyManageAllowed(caps("usage.view"))).toBe(false);
    expect(telephonyManageAllowed(caps("telephony.manage"))).toBe(true);
  });
});

const user = (role: string, loginMethod = "corporate") =>
  ({ id: 7, openId: "corp:x", email: "empleado@big.example", name: "Empleado", loginMethod, role, createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() }) as unknown as NonNullable<TrpcContext["user"]>;
const ctxOf = (role: string, corporate?: Set<CorporateCapability> | null, loginMethod?: string): TrpcContext => ({
  user: user(role, loginMethod),
  req: { protocol: "https", headers: {} } as TrpcContext["req"],
  res: {} as TrpcContext["res"],
  ...(corporate !== undefined ? { corporate: corporate ? { caps: corporate } : null } : {}),
});
const errorOf = async (p: Promise<unknown>) => (await p.then(() => null, (x) => x)) as TRPCError | null;
const isTelephonyDenied = (e: TRPCError | null) => e instanceof TRPCError && e.cause instanceof TelephonyCapabilityError;

describe("guarda de servidor", () => {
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

  it("empresa interna: sin la capacidad, o sin sesión corporativa, se deniega con código estable; con ella pasa la guarda", async () => {
    await inTenant("propia", async () => {
      for (const c of [caps("usage.view", "studio.admin"), caps(), null, undefined]) {
        const e = await errorOf(appRouter.createCaller(ctxOf("admin", c)).zadarma.overview());
        expect(isTelephonyDenied(e), String(c && [...c])).toBe(true);
        expect(e!.code).toBe("FORBIDDEN");
        expect(sanitizeErrorShape({ message: "x", data: { code: "FORBIDDEN" } }, e!).data).toMatchObject({ appCode: TELEPHONY_ERROR_CODE });
      }
      // Con la capacidad la guarda deja pasar (la licencia y el rol los decide el procedimiento: no es nuestro error)
      const ok = await errorOf(appRouter.createCaller(ctxOf("admin", caps("telephony.manage"))).zadarma.overview());
      expect(isTelephonyDenied(ok)).toBe(false);
    });
  });
  it("empresa cliente: la guarda no actúa (con o sin sesión corporativa); el soporte delegado tampoco", async () => {
    await inTenant("cliente", async () => {
      expect(isTelephonyDenied(await errorOf(appRouter.createCaller(ctxOf("admin", null)).zadarma.overview()))).toBe(false);
      expect(isTelephonyDenied(await errorOf(appRouter.createCaller(ctxOf("admin", caps())).zadarma.overview()))).toBe(false);
    });
    await inTenant("propia", async () => {
      expect(isTelephonyDenied(await errorOf(appRouter.createCaller(ctxOf("admin", undefined, "support")).zadarma.overview()))).toBe(false);
    });
  });
  it("sin sesión de usuario no es esta guarda la que responde (error de autenticación de siempre)", async () => {
    await inTenant("propia", async () => {
      const e = await errorOf(appRouter.createCaller({ user: null, req: { protocol: "https", headers: {} } as never, res: {} as never }).zadarma.overview());
      expect(e?.code).toBe("UNAUTHORIZED");
    });
  });
  it("plano de control sin respuesta (verified=false): se consulta con lo último conocido, pero no se gestiona (mutaciones) hasta poder verificar", async () => {
    await inTenant("propia", async () => {
      const c = appRouter.createCaller({ ...ctxOf("admin", caps("telephony.manage")), corporate: { caps: caps("telephony.manage"), verified: false } });
      const m = await errorOf(c.zadarma.assign({ numberId: 1, module: "pbx", target: null, confirmReplace: false }));
      expect(m?.code).toBe("FORBIDDEN");
      expect((m?.cause as { appCode?: string } | undefined)?.appCode).toBe("CORPORATE_CAPS_UNVERIFIABLE");
      // La consulta no es esta guarda la que la frena
      const q = await errorOf(c.zadarma.overview());
      expect(isTelephonyDenied(q)).toBe(false);
      expect((q?.cause as { appCode?: string } | undefined)?.appCode).not.toBe("CORPORATE_CAPS_UNVERIFIABLE");
    });
  });
  it("los procedimientos de equipo (D2) no exigen la capacidad", async () => {
    await inTenant("propia", async () => {
      for (const call of [(c: ReturnType<typeof appRouter.createCaller>) => c.zadarma.status(), (c: ReturnType<typeof appRouter.createCaller>) => c.zadarma.calls()]) {
        expect(isTelephonyDenied(await errorOf(call(appRouter.createCaller(ctxOf("agente", caps("usage.view"))))))).toBe(false);
      }
    });
  });
  it("sin escalada: tener la capacidad no basta si el rol de panel no administra", async () => {
    await inTenant("propia", async () => {
      const e = await errorOf(appRouter.createCaller(ctxOf("agente", caps("telephony.manage"))).zadarma.overview());
      expect(isTelephonyDenied(e)).toBe(false);
      // El rol de panel lo comprueba adminProcedure (con BD); el caso completo está en el e2e (ventas con la capacidad no administra)
    });
  });
});

describe("cookie obsoleta y plano de control (sobre la recorte de #1415)", () => {
  const base = { tenant: "propia", email: "p@big.example", cookieCaps: caps("telephony.manage", "usage.view") };
  const env = { CP_COMMERCE_URL: "https://cp.example", CP_COMMERCE_TOKEN: "t" } as NodeJS.ProcessEnv;
  it("lo revocado en el plano de control se recorta de la cookie; nunca se amplía", async () => {
    const f = async () => ({ status: 200, json: async () => ({ capabilities: ["usage.view", "studio.admin"] }) });
    const r = await effectiveSessionCaps({ ...base, issuedAtMs: Date.now(), env, fetchImpl: f });
    const eff = r.caps;
    expect(r.verified).toBe(true);
    expect(telephonyManageAllowed(eff)).toBe(false);
    expect(eff.has("studio.admin")).toBe(false);
  });
  it("persona desactivada (404) o plano de control caído sin margen: sin capacidades (cerrado)", async () => {
    const nf = async () => ({ status: 404, json: async () => ({}) });
    expect(telephonyManageAllowed((await effectiveSessionCaps({ ...base, tenant: "propia404", issuedAtMs: Date.now(), env, fetchImpl: nf })).caps)).toBe(false);
    const down = async () => { throw new Error("caído"); };
    expect(telephonyManageAllowed((await effectiveSessionCaps({ ...base, tenant: "propiaCaida", issuedAtMs: Date.now() - 3_600_000, env, fetchImpl: down })).caps)).toBe(false);
  });
});
