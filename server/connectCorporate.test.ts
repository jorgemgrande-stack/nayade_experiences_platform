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
    expect(corporateStateOf({ key: "life-net", state: "coming_soon", dependencies: [] }, true, none)).toMatchObject({ state: "available", label: "Piloto interno" });
  });
  it("sin ser piloto, el desarrollo insuficiente sigue en «Próximamente»", async () => {
    const { corporateStateOf } = await import("@shared/connectCorporate");
    expect(corporateStateOf({ key: "x", state: "coming_soon", dependencies: [] }, false, none).label).toBe("Próximamente");
  });
  it("dependencias pendientes → «Requiere configuración» (también en un piloto); cumplidas, desaparece", async () => {
    const { corporateStateOf } = await import("@shared/connectCorporate");
    expect(corporateStateOf({ key: "x", state: "available", dependencies: ["bill"] }, false, none)).toMatchObject({ state: "not_eligible", label: "Requiere configuración" });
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
    expect(corporateStateOf({ key: "a", state: "on_request", dependencies: [], technical: "partial" }, false, f)).toEqual({ state: "available", label: "Disponible", kind: "available" });
    expect(corporateStateOf({ key: "a", state: "coming_soon", dependencies: [], technical: "partial" }, false, f).label).toBe("Disponible");
    expect(corporateStateOf({ key: "a", state: "on_request", dependencies: [], technical: "planned" }, false, f).label).toBe("Próximamente");
    expect(corporateStateOf({ key: "a", state: "coming_soon", dependencies: [], technical: "planned" }, false, f).label).toBe("Próximamente");
    expect(corporateStateOf({ key: "a", state: "on_request", dependencies: ["x"], technical: "partial" }, false, f).label).toBe("Requiere configuración");
  });
});

describe("filtros del escaparate corporativo", () => {
  it("cada situación cae en su filtro; los comerciales («Bajo solicitud», «Contratados») no existen", async () => {
    const { corporateStateOf, filterByCorporateKind, CORPORATE_FILTERS } = await import("@shared/connectCorporate");
    const none = () => false;
    const k = (state: never, pilot = false, technical: string | null = null, deps: string[] = []) => corporateStateOf({ key: "a", state, dependencies: deps, technical }, pilot, none).kind;
    expect(k("active" as never)).toBe("active");
    expect(k("pending_setup" as never)).toBe("pending");
    expect(k("available" as never)).toBe("available");
    expect(k("available" as never, true)).toBe("pilot");
    expect(k("coming_soon" as never, true)).toBe("pilot");
    expect(k("available" as never, true, null, ["x"])).toBe("pending");
    expect(k("coming_soon" as never)).toBe("upcoming");
    expect(k("on_request" as never, false, "planned")).toBe("upcoming");
    expect(k("incident" as never)).toBeNull();
    expect(CORPORATE_FILTERS.map((f) => f.id)).toEqual(["all", "active", "available", "pilot", "pending", "upcoming"]);
    const items = [{ n: 1, corporateKind: "pilot" as const }, { n: 2, corporateKind: "active" as const }, { n: 3, corporateKind: null }];
    expect(filterByCorporateKind(items, "all")).toHaveLength(3);
    expect(filterByCorporateKind(items, "pilot").map((i) => i.n)).toEqual([1]);
  });
});

describe("buscador del marketplace", () => {
  it("«telefonía» (con o sin tilde) y «centralita» encuentran Elephant Voice, que incluye la telefonía", async () => {
    const { filterConnectItems } = await import("@shared/connectMarketplace");
    const items = [
      { key: "connect-voice", name: "Elephant Voice", tagline: "Centralita y llamadas con IA.", family: "connect", kind: "module" as const, state: "available" as const },
      { key: "connect-seo", name: "Elephant SEO Control", tagline: "Posicionamiento.", family: "connect", kind: "module" as const, state: "available" as const },
    ];
    for (const q of ["telefonía", "TELEFONIA", "  centralita ", "zadarma"]) expect(filterConnectItems(items, { query: q }).map((i) => i.key), q).toEqual(["connect-voice"]);
    expect(filterConnectItems(items, { query: "contabilidad" })).toEqual([]);
  });
});

describe("menú de la empresa interna", () => {
  it("la sección de módulos se llama «Módulos activados» (no se contrata) y la comercial no cambia", async () => {
    const { corporateNavSections } = await import("@shared/corporateNav");
    const secs = [{ id: "contratados", label: "Módulos contratados", items: [] }, { id: "suscripcion", label: "Suscripción", items: [{ key: "t-suscripcion", label: "Suscripción" }] }];
    const out = corporateNavSections(secs, { sectionLabel: "Mi licencia", itemLabel: "Mi licencia" });
    expect(out[0].label).toBe("Módulos activados");
    expect(secs[0].label).toBe("Módulos contratados");
  });
});

describe("módulos internos: la telefonía la abre Phone o Voice", () => {
  it("Phone o Voice muestran «Telefonía»; Phone no muestra Voice AI; sin ninguna, nada", async () => {
    const { activeInternalModules } = await import("../shared/corporateNav");
    const ids = (...caps: string[]) => activeInternalModules(new Set(caps)).map((m) => m.id);
    expect(ids("phone")).toEqual(["telephony"]);
    expect(ids("voice-ai")).toEqual(["voice-ai", "telephony"]);
    expect(ids("phone", "voice-ai")).toEqual(["voice-ai", "telephony"]);
    expect(ids("whatsapp-ai")).toEqual(["whatsapp-ai"]);
    expect(ids()).toEqual([]);
  });
});
