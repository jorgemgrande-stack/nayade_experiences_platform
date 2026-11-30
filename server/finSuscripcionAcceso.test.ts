/**
 * QUÉ OCURRE AL TERMINAR LA SUSCRIPCIÓN (panel, web pública, tienda, formularios, exportación), comprobado con el código real
 * del ciclo de vida del tenant y de las licencias, sin red ni datos reales. Documentado en
 * auditoria_ux_panel/DISENO-BAJA-CAMBIO-PLAN-30-11.md (con fichero:línea). Lo que aquí no se demuestra, no se promete en la interfaz.
 *
 *  - Suscripción ESTÁNDAR (pedido): el pedido «cancelled» mueve el tenant a `suspended` (tenantStatus.ts) → el middleware de empresa
 *    (tenantMiddleware.ts) cierra la web pública (503) y las escrituras de negocio (403); panel, API, exportación y soporte siguen.
 *  - Contrato PERSONALIZADO (Quantum, sin pedido): nada mueve el tenant (no hay pedido) → sigue `active`: la web pública y los
 *    formularios no se cierran solos; solo las licencias pasan a solo lectura 30 días (stripeBilling.ts) y la tienda se bloquea
 *    en su checkout por la licencia. Esta diferencia es una decisión abierta de Dirección.
 */
import { describe, expect, it } from "vitest";
import type { Request, Response } from "express";
import { desiredTenantStatus } from "./orchestrator/tenantStatus";
import { accessPolicy } from "./_core/tenantRegistry/lifecycle";
import { resolveTenantMiddleware } from "./_core/tenantRegistry/tenantMiddleware";
import { capabilityForProcedure } from "./_core/capabilities/routeGuard";
import { decide, type CapabilityGrant } from "./_core/capabilities/model";
import type { CommercialOrder } from "./orchestrator/types";

const DAY = 86_400_000;
const T = Date.UTC(2026, 11, 1);
const order = (state: CommercialOrder["state"], id = 1) => ({ id, state, tenantId: "t-x", companyId: 1 }) as unknown as CommercialOrder;

/** Pasa una petición por el middleware REAL de empresa con la política del estado dado. Devuelve el código con el que responde (200 = sigue). */
async function through(status: Parameters<typeof accessPolicy>[0], method: string, path: string): Promise<number> {
  const resolver = { resolveHost: async () => ({ kind: "resolved", tenant: { tenantId: "t-x", status, registryVersion: 1, policy: accessPolicy(status), domain: "x.test", domainKind: "platform" } }) };
  const mw = resolveTenantMiddleware(resolver as never);
  let code = 200;
  const req = { headers: { host: "x.test", accept: "text/html" }, path, method, url: path } as unknown as Request;
  const res = { setHeader: () => res, status: (c: number) => { code = c; return res; }, type: () => res, send: () => res } as unknown as Response;
  await mw(req, res, () => undefined);
  return code;
}

const grant = (over: Partial<CapabilityGrant>): CapabilityGrant => ({ capabilityId: "shop-checkout", siteId: "", status: "read_only", validUntil: T + 30 * DAY, source: "subscription:1", ...over }) as CapabilityGrant;

describe("al terminar la suscripción — suscripción estándar (pedido)", () => {
  it("el pedido terminado suspende la empresa; la baja programada aún no (sigue activa hasta el fin)", () => {
    expect(desiredTenantStatus([order("cancel_scheduled")])).toMatchObject({ status: "active" });
    expect(desiredTenantStatus([order("cancelled")])).toMatchObject({ status: "suspended", reason: "commercial:subscription_ended" });
  });

  it("empresa suspendida: web pública y tienda 503; formularios públicos y escrituras 403; panel, API, exportación y soporte siguen", async () => {
    expect(accessPolicy("suspended")).toMatchObject({ publicWeb: false, admin: true, writes: false });
    // Web pública y tienda (páginas)
    expect(await through("suspended", "GET", "/")).toBe(503);
    expect(await through("suspended", "GET", "/tienda/producto")).toBe(503);
    // Formularios y checkout públicos (escritura por la API)
    expect(await through("suspended", "POST", "/api/trpc/public.submitLead")).toBe(403);
    expect(await through("suspended", "POST", "/api/trpc/reservations.createAndPay")).toBe(403);
    // Panel y lecturas de la API
    expect(await through("suspended", "GET", "/admin/suscripcion")).toBe(200);
    expect(await through("suspended", "GET", "/api/trpc/subscription.billingCenter")).toBe(200);
    // Exportación de datos, soporte e inicio de sesión: lo único que se escribe
    expect(await through("suspended", "POST", "/api/trpc/dataExport.request")).toBe(200);
    expect(await through("suspended", "POST", "/api/trpc/support.open")).toBe(200);
    expect(await through("suspended", "POST", "/api/auth/login")).toBe(200);
  });
});

describe("al terminar la suscripción — contrato personalizado (sin pedido)", () => {
  it("sin pedidos nada decide el estado de la empresa: sigue «active» y la web pública y los formularios no se cierran solos", async () => {
    expect(desiredTenantStatus([])).toBeNull();
    expect(await through("active", "GET", "/")).toBe(200);
    expect(await through("active", "POST", "/api/trpc/public.submitLead")).toBe(200);
  });

  it("las licencias propias pasan a solo lectura 30 días: se consulta, no se opera; la tienda se bloquea en el checkout; pasado el plazo, ni se consulta", () => {
    const g = [grant({})];
    expect(decide(g, "shop-checkout", { write: false, now: T + DAY })).toMatchObject({ allowed: true, status: "read_only" });
    expect(decide(g, "shop-checkout", { write: true, now: T + DAY })).toMatchObject({ allowed: false, status: "read_only" });
    expect(decide(g, "shop-checkout", { write: false, now: T + 31 * DAY })).toMatchObject({ allowed: false, status: "expired" });
    expect(capabilityForProcedure("reservations.createAndPay")).toBe("shop-checkout");
    // Los formularios públicos no dependen de ninguna licencia: solo los cierra el estado de la empresa
    expect(capabilityForProcedure("public.submitLead")).toBeUndefined();
  });
});
