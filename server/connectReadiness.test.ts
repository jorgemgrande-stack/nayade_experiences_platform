import { describe, expect, it } from "vitest";
import { readinessOf, serviceReady } from "@shared/connectReadiness";
import { corporateStateOf } from "@shared/connectCorporate";

const h = (provider: string, connection: string) => ({ provider, connection });

describe("estado operativo real de los conectores", () => {
  it("producto sin conector externo: la licencia basta", () => {
    expect(readinessOf(["cms-pages-forms", "cms-editor"], [])).toEqual({ kind: "not_applicable" });
    expect(serviceReady({ kind: "not_applicable" })).toBeNull();
  });
  it("conectado solo si la última comprobación o sincronización lo dice; credenciales guardadas no cuentan", () => {
    expect(readinessOf(["whatsapp-ai"], [h("whatsapp_cloud", "connected")]).kind).toBe("ready");
    const nc = readinessOf(["whatsapp-ai"], [h("whatsapp_cloud", "not_checked")]);
    expect(nc.kind).toBe("not_ready");
    expect(readinessOf(["whatsapp-ai"], []).kind).toBe("not_ready");
    const rej = readinessOf(["voice-ai"], [h("vapi", "disconnected"), h("zadarma", "not_checked")]);
    expect(rej.kind === "not_ready" && rej.reason).toContain("rechazó las credenciales");
  });
  it("la telefonía (Zadarma) basta para Voice: se comprueba con las lecturas y sincronizaciones reales", () => {
    expect(readinessOf(["voice-ai"], [h("zadarma", "connected")]).kind).toBe("ready");
    expect(readinessOf(["voice-ai"], [h("zadarma", "error")]).kind).toBe("not_ready");
  });
  it("basta un proveedor de la lista; sin poder consultar no se afirma nada", () => {
    expect(readinessOf(["email-campaigns"], [h("postmark", "error"), h("brevo_marketing", "connected")]).kind).toBe("ready");
    expect(readinessOf(["ads-manager"], null).kind).toBe("unknown");
    expect(serviceReady(readinessOf(["ads-manager"], null))).toBeNull();
  });
  it("una confirmación manual no vuelve «Activo» un servicio que no funciona", () => {
    const base = { key: "whatsapp-ai", state: "active" as const, dependencies: [] };
    expect(corporateStateOf({ ...base, serviceReady: false }, false, () => true)).toMatchObject({ label: "Activado", kind: "pending", state: "active" });
    expect(corporateStateOf({ ...base, serviceReady: true }, false, () => true)).toMatchObject({ label: "Activo", kind: "active" });
    expect(corporateStateOf({ ...base, serviceReady: null }, false, () => true).label).toBe("Activo");
  });
});

describe("productos que agrupan servicios (Elephant Voice)", () => {
  it("para abrir la configuración basta un conector; para mostrar «Activo» deben responder todos", () => {
    const h = [{ provider: "zadarma", connection: "connected" }];
    expect(readinessOf(["voice-ai"], h).kind).toBe("ready");
    expect(readinessOf(["voice-ai"], h, { display: true }).kind).toBe("not_ready");
    const both = [...h, { provider: "vapi", connection: "connected" }];
    expect(readinessOf(["voice-ai"], both, { display: true }).kind).toBe("ready");
  });
  it("la telefonía convencional (phone) depende solo del proveedor de telefonía, no de la IA", () => {
    expect(readinessOf(["phone"], [{ provider: "zadarma", connection: "connected" }], { display: true }).kind).toBe("ready");
  });
});
