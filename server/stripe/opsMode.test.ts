import { describe, expect, it } from "vitest";
import { defaultOpsStripeMode } from "./config";

describe("modo de Stripe por defecto de las órdenes de operaciones", () => {
  it("live de Elephant Source usa TEST; production y cualquier otro, el modo real", () => {
    expect(defaultOpsStripeMode({ RAILWAY_ENVIRONMENT_NAME: "live" } as never)).toBe("test");
    expect(defaultOpsStripeMode({ RAILWAY_ENVIRONMENT_NAME: " Live " } as never)).toBe("test");
    expect(defaultOpsStripeMode({ RAILWAY_ENVIRONMENT_NAME: "production" } as never)).toBe("live");
    expect(defaultOpsStripeMode({} as never)).toBe("live");
  });
});
