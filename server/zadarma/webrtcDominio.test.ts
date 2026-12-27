import { describe, expect, it } from "vitest";
import { PbxService } from "./pbx";
import { NumbersService } from "./numbers";
import { HOLDER, makeKit } from "./testkit";

async function kit() {
  const k = makeKit();
  k.sim.scenario.registration = "created";
  await new NumbersService(k.deps).registerAccount(HOLDER);
  return k;
}

describe("dominio del teléfono web en Zadarma", () => {
  it("sin integración la crea; con ella no duplica; conserva dominios existentes", async () => {
    const k = await kit();
    const pbx = new PbxService(k.deps);
    const D = "big-elephant.app.bigelephant.es";
    expect(await pbx.webrtcStatus(D)).toMatchObject({ exists: false, domainAuthorized: false });
    expect(await pbx.webrtcEnsureDomain(D)).toMatchObject({ action: "created", domainAuthorized: true });
    expect(await pbx.webrtcEnsureDomain(D)).toMatchObject({ action: "none", domainAuthorized: true });
    expect(await pbx.webrtcEnsureDomain("otra.example.com")).toMatchObject({ action: "domain_added", domains: [D, "otra.example.com"] });
    expect(k.sim.ledger.filter((x) => x.op === "webrtc_create")).toHaveLength(1);
  });
  it("rechaza un dominio inválido", async () => {
    const pbx = new PbxService((await kit()).deps);
    await expect(pbx.webrtcEnsureDomain("no es un dominio")).rejects.toThrow(/Dominio/);
  });
});
