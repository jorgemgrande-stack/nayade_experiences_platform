import { describe, expect, it } from "vitest";
import { MANAGED_PROVISIONING_ENABLED, voiceConnectionInfo } from "./voiceProvider";

describe("proveedor de voz y modalidad", () => {
  it("hoy solo existe customer_owned: managed se pide pero no se concede", () => {
    expect(MANAGED_PROVISIONING_ENABLED).toBe(false);
    for (const asked of [undefined, null, "", "customer_owned", "managed", "reseller"]) {
      expect(voiceConnectionInfo(asked)).toEqual({ provider: "vapi", mode: "customer_owned", accountOwner: "customer", managedAvailable: false });
    }
  });
});
