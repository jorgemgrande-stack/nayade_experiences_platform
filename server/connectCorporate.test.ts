import { describe, expect, it } from "vitest";
import { corporateAction, corporatePriceNote, CORPORATE_LABELS } from "@shared/connectCorporate";
import { primaryAction } from "@shared/connectShowcase";

const base = { key: "connect-people", state: "available" as const, kind: "module" as const, purchasable: true };
const view = { manageBase: "https://admin.example/#/mi-big-elephant/connect", canManage: true };

describe("acciones corporativas de Elephant Connect", () => {
  it("disponible → Activar, con destino en el CRM", () => {
    const a = corporateAction(base, view);
    expect(a.label).toBe(CORPORATE_LABELS.activate);
    expect(a.href).toBe("https://admin.example/#/mi-big-elephant/connect/connect-people");
  });
  it("con asistente de implantación → Activar y configurar; con cupos → Configurar capacidad", () => {
    expect(corporateAction({ ...base, assisted: {} }, view).label).toBe("Activar y configurar");
    expect(corporateAction({ ...base, tiers: [1] }, view).label).toBe("Configurar capacidad");
  });
  it("activo → Gestionar; bajo solicitud → Consultar requisitos", () => {
    expect(corporateAction({ ...base, state: "active" }, view).label).toBe("Gestionar");
    expect(corporateAction({ ...base, state: "on_request" }, view).label).toBe("Consultar requisitos");
  });
  it("sin permiso de gestión nada cambia: solo la ficha", () => {
    expect(corporateAction(base, { ...view, canManage: false }).kind).toBe("view");
    expect(corporateAction({ ...base, state: "active" }, { ...view, canManage: false }).kind).toBe("none");
  });
  it("primaryAction sin contexto corporativo se comporta como siempre (nunca devuelve «corporate»)", () => {
    const item = { ...base, name: "X", prices: [], tiers: null, assisted: null, openPath: null } as never;
    const a = primaryAction(item, { canPurchase: true, interestEnabled: false });
    expect(a.kind).not.toBe("corporate");
  });
  it("precio: incluido en la licencia, valor de referencia y costes externos por separado", () => {
    const n = corporatePriceNote({ prices: [{ amountCents: 2900, currency: "EUR", kind: "monthly" }], thirdPartyCosts: " Meta aparte " });
    expect(n.included).toBe("Incluido en tu licencia corporativa");
    expect(n.reference?.amountCents).toBe(2900);
    expect(n.externalCosts).toBe("Meta aparte");
    expect(corporatePriceNote({ prices: [], thirdPartyCosts: null })).toMatchObject({ reference: null, externalCosts: null });
  });
});

describe("estados corporativos del marketplace", () => {
  const none = () => false;
  it("un piloto interno autorizado nunca aparece como «Próximamente»", async () => {
    const { corporateStateOf } = await import("@shared/connectCorporate");
    expect(corporateStateOf({ key: "life-net", state: "coming_soon", dependencies: [] }, true, none)).toEqual({ state: "available", label: "Piloto interno" });
  });
  it("sin ser piloto, el desarrollo insuficiente sigue en «Próximamente»", async () => {
    const { corporateStateOf } = await import("@shared/connectCorporate");
    expect(corporateStateOf({ key: "x", state: "coming_soon", dependencies: [] }, false, none).label).toBe("Próximamente");
  });
  it("dependencias pendientes → «Requiere configuración» (también en un piloto); cumplidas, desaparece", async () => {
    const { corporateStateOf } = await import("@shared/connectCorporate");
    expect(corporateStateOf({ key: "x", state: "available", dependencies: ["bill"] }, false, none)).toEqual({ state: "not_eligible", label: "Requiere configuración" });
    expect(corporateStateOf({ key: "x", state: "coming_soon", dependencies: ["bill"] }, true, none).label).toBe("Requiere configuración");
    expect(corporateStateOf({ key: "x", state: "available", dependencies: ["bill"] }, false, (k) => k === "bill").label).toBe("Disponible");
  });
  it("licencia concedida y operativa → «Activo»; configuración incompleta → «Pendiente de configuración»", async () => {
    const { corporateStateOf } = await import("@shared/connectCorporate");
    expect(corporateStateOf({ key: "x", state: "active", dependencies: [] }, false, none).label).toBe("Activo");
    expect(corporateStateOf({ key: "x", state: "pending_setup", dependencies: [] }, true, none).label).toBe("Pendiente de configuración");
  });
});

describe("estado corporativo según el desarrollo técnico", () => {
  it("desarrollo parcial: «Disponible» aunque comercialmente sea «Próximamente» o «Bajo solicitud»; planned: «Próximamente»", async () => {
    const { corporateStateOf } = await import("@shared/connectCorporate");
    const f = () => false;
    expect(corporateStateOf({ key: "a", state: "on_request", dependencies: [], technical: "partial" }, false, f)).toEqual({ state: "available", label: "Disponible" });
    expect(corporateStateOf({ key: "a", state: "coming_soon", dependencies: [], technical: "partial" }, false, f).label).toBe("Disponible");
    expect(corporateStateOf({ key: "a", state: "on_request", dependencies: [], technical: "planned" }, false, f).label).toBe("Próximamente");
    expect(corporateStateOf({ key: "a", state: "coming_soon", dependencies: [], technical: "planned" }, false, f).label).toBe("Próximamente");
    expect(corporateStateOf({ key: "a", state: "on_request", dependencies: ["x"], technical: "partial" }, false, f).label).toBe("Requiere configuración");
  });
});
