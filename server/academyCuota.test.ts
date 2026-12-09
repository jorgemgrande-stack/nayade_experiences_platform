/**
 * Cuota de almacenamiento Learning de Elephant Academy: 10 GB por empresa con la compra (10/12/2026), por Elephant Resource Manager.
 * Se concede solo con una suscripción, una sola vez por producto, no toca a quien ya lo tiene por otro origen y nunca borra nada.
 */
import { describe, expect, it } from "vitest";
import { BUSINESS_POLICIES } from "./_core/erm/policy";
import type { CapabilityGrant } from "./_core/capabilities/model";
import { businessLimit, moduleIncluded } from "./quotaPolicyCatalog";
import { checkUpload, spaceLevel } from "../shared/learningMaterials";

const NOW = Date.UTC(2026, 11, 10, 12);
const GB = 1024 ** 3;
const policy = BUSINESS_POLICIES.find((p) => p.metric === "learning_storage_gb")!;
const grant = (source: string, o: Partial<CapabilityGrant> = {}): CapabilityGrant => ({ tenantId: "t", capabilityId: "learning", siteId: "", status: "active", validUntil: null, source, updatedAt: NOW, updatedBy: "x", ...o });
const limitOf = (grants: CapabilityGrant[], exceptions: Parameters<typeof businessLimit>[1]["exceptions"] = []) => businessLimit(policy, { grants, contracted: [], exceptions, now: NOW }, "business");

describe("Academy · cuota de 10 GB de almacenamiento Learning", () => {
  it("sin Academy, el valor por defecto sigue siendo 0 (no se sube contenido sin concesión)", () => {
    expect(limitOf([]).limit).toBe(0);
    expect(limitOf([]).source).toBe("default");
  });

  it("con la compra (capacidad sostenida por una suscripción): 10 GB por empresa", () => {
    const l = limitOf([grant("subscription:7")]);
    expect(l).toMatchObject({ limit: 10, source: "plan", unit: "GB", enforcement: "hard" });
    expect(l.modules).toEqual(["connect-academy"]);
  });

  it("una sola vez: renovar, repetir o duplicar concesiones no suma", () => {
    expect(limitOf([grant("subscription:7"), grant("subscription:8"), grant("subscription:7", { siteId: "s1" })]).limit).toBe(10);
    expect(moduleIncluded([grant("subscription:7"), grant("subscription:9")], "learning_storage_gb", NOW)).toEqual({ included: 10, modules: ["connect-academy"] });
  });

  it("licencia del equipo (Quantum), prueba, caducada o cancelada: no cambia nada (siguen sus condiciones)", () => {
    expect(limitOf([grant("operator")]).limit).toBe(0);
    expect(limitOf([grant("trial:3")]).limit).toBe(0);
    expect(limitOf([grant("subscription:7", { validUntil: NOW - 1 })]).limit).toBe(0);
    expect(limitOf([grant("subscription:7", { status: "cancelled" })]).limit).toBe(0);
  });

  it("la excepción del operador sigue mandando sobre la cuota (no se rebaja ni se sube a quien ya la tiene)", () => {
    const exc = { id: 1, tenantId: "t", metric: "learning_storage_gb", period: "total" as const, originalLimit: 0, newLimit: 50, reason: "Quantum", operator: "jorge", startsAt: NOW - 1000, expiresAt: NOW + 1e9, status: "active" as const, revokedAt: null, createdAt: NOW - 1000 } as never;
    expect(limitOf([grant("operator")], [exc]).limit).toBe(50);
    expect(limitOf([grant("subscription:7")], [exc]).limit).toBe(50);
  });

  it("espacio usado y disponible, y rechazo al superar el límite sin tocar lo existente", () => {
    const limitGb = 10;
    const mp4 = { kind: "video", mimeType: "video/mp4", maxBytes: 2048 * 1024 * 1024, limitGb };
    expect(checkUpload({ ...mp4, sizeBytes: 1.5 * GB, usedBytes: 2 * GB })).toEqual({ ok: true });
    expect(spaceLevel(2 * GB, limitGb)).toBe("ok");
    expect(spaceLevel(8.5 * GB, limitGb)).toBe("warning");
    expect(spaceLevel(9.6 * GB, limitGb)).toBe("critical");
    // 9,5 GB usados: un fichero de 1 GB ya no cabe y se rechaza con el espacio que queda
    const over = checkUpload({ ...mp4, sizeBytes: 1 * GB, usedBytes: 9.5 * GB });
    expect(over).toMatchObject({ ok: false, problem: "QUOTA_EXCEEDED" });
    expect((over as { message: string }).message).toMatch(/No hay espacio: el fichero ocupa .*GB y quedan .*MB disponibles/);
    // Por encima del tope (p. ej. tras bajar el cupo) las subidas nuevas se rechazan; el uso existente no se recorta
    expect(spaceLevel(11 * GB, limitGb)).toBe("exceeded");
    expect(checkUpload({ ...mp4, sizeBytes: 1, usedBytes: 11 * GB })).toMatchObject({ ok: false, problem: "QUOTA_EXCEEDED" });
    // Sin Academy ni concesión: sin espacio
    expect(checkUpload({ ...mp4, sizeBytes: 1024, usedBytes: 0, limitGb: 0 })).toMatchObject({ ok: false, problem: "NO_QUOTA" });
  });
});
