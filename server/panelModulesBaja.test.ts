/** El panel ofrece la baja de un módulo contratado aparte, y de ningún otro. */
import { describe, it, expect } from "vitest";
import { panelModules, type PanelCatalogItemView } from "./panelModules";
import type { CapabilityGrant } from "./_core/capabilities/model";

const item: PanelCatalogItemView = { key: "connect-people", name: "Elephant People", family: "connect", kind: "module", metric: null, step: null, commercialStatus: "available", capabilities: ["people-hr"], monthly: null, purchasable: true };
const grant = (over: Partial<CapabilityGrant>) => ({ tenantId: "t", capabilityId: "people-hr", siteId: "", status: "active", validUntil: null, source: "module-purchase:sub_1", ...over }) as CapabilityGrant;
const run = (g: CapabilityGrant) => panelModules({ purchasesEnabled: true, items: [item] }, [g], 1_000).modules[0];

describe("baja de módulos en el panel", () => {
  it("módulo contratado aparte: se puede dar de baja", () => {
    expect(run(grant({}))).toMatchObject({ state: "active", purchasable: false, removable: true });
  });
  it("con la baja ya programada o concedido por otro origen: no se ofrece", () => {
    expect(run(grant({ validUntil: 5_000 })).removable).toBeUndefined();
    expect(run(grant({ source: "plan:enterprise" })).removable).toBeUndefined();
  });
});
